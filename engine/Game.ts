/**
 * Ties everything together: Engine (3D), ClientWorld (data), ChunkMeshes,
 * the Ghost, the GameSocket (network) and pointer input.
 *
 * The server is authoritative: clicking sends place/delete, and the world only
 * changes when the server's broadcast comes back (usually a few ms later).
 *
 * React reads `game.state` (a Store) for the HUD and calls the public methods.
 */
import { voxelToColumn } from "@/shared/chunks";
import { CHUNK_SIZE } from "@/shared/world";
import { lonLatToVoxel, voxelToLonLat, type LonLat, type VoxelPos } from "@/shared/coords";
import { DEFAULT_COLOR, type ColorIndex } from "@/shared/palette";
import { GameSocket, type SocketStatus } from "@/lib/socket";
import { Store } from "@/lib/store";
import { ChunkMeshes } from "./ChunkMeshes";
import { ColumnTracker } from "./ColumnTracker";
import { Engine } from "./Engine";
import { Ghost } from "./Ghost";
import { pickTarget, type PickMode } from "./picking";
import { PlayerAvatars } from "./PlayerAvatars";
import { cameraPose, PoseThrottle } from "./pose";
import { ClientWorld } from "./world/ClientWorld";
import { createMesher, type Mesher } from "./world/MeshWorkers";

/** Columns loaded around the player (radius in columns of 16 voxels). */
const VIEW_RADIUS = 5;
/** Columns are dropped only once they're this far away (see ColumnTracker). */
const UNLOAD_RADIUS = VIEW_RADIUS + 1;
/** A press that moves less than this many pixels counts as a click, not a drag. */
const CLICK_SLOP_PX = 6;

export interface GameState {
  status: SocketStatus;
  username: string | null;
  mode: PickMode;
  color: ColorIndex;
  /** Where the camera is looking. */
  target: { voxel: VoxelPos; lonLat: LonLat };
  /** Latest server error, shown briefly as a toast. */
  error: { message: string; at: number } | null;
  stats: { chunks: number; columns: number; pending: number; fps: number };
  /** Other players currently in view. */
  players: number;
}

export interface GameOptions {
  spawn: LonLat;
  socketUrl: string;
}

export class Game {
  readonly state: Store<GameState>;

  readonly #engine: Engine;
  readonly #world = new ClientWorld();
  readonly #mesher: Mesher;
  readonly #meshes: ChunkMeshes;
  readonly #ghost: Ghost;
  readonly #avatars: PlayerAvatars;
  readonly #poseThrottle = new PoseThrottle();
  readonly #socket: GameSocket;
  readonly #columns = new ColumnTracker(VIEW_RADIUS, UNLOAD_RADIUS);
  readonly #canvas: HTMLCanvasElement;
  readonly #cleanup: (() => void)[] = [];

  /** Last mouse position over the canvas (null for touch / when outside). */
  #hover: { x: number; y: number } | null = null;
  #press: { x: number; y: number; id: number } | null = null;
  /** Frames counted for the FPS readout, and since when. */
  #fps = { frames: 0, since: performance.now() };

  constructor(canvas: HTMLCanvasElement, { spawn, socketUrl }: GameOptions) {
    this.#canvas = canvas;
    const origin = { ...lonLatToVoxel(spawn), y: 0 };

    this.state = new Store<GameState>({
      status: "connecting",
      username: null,
      mode: "place",
      color: DEFAULT_COLOR,
      target: { voxel: origin, lonLat: spawn },
      error: null,
      stats: { chunks: 0, columns: 0, pending: 0, fps: 0 },
      players: 0,
    });

    this.#engine = new Engine(canvas, origin);
    this.#engine.setViewRange(VIEW_RADIUS * CHUNK_SIZE);
    this.#mesher = createMesher();
    this.#meshes = new ChunkMeshes(this.#world, this.#mesher, origin);
    this.#ghost = new Ghost(origin);
    this.#avatars = new PlayerAvatars(origin);
    this.#engine.scene.add(this.#meshes.group, this.#ghost.object, this.#avatars.group);
    this.#engine.onFrame((dt) => this.#frame(dt));
    this.#engine.onRebase((o) => {
      this.#meshes.setOrigin(o);
      this.#ghost.setOrigin(o);
      this.#avatars.setOrigin(o);
    });

    this.#socket = new GameSocket({ url: socketUrl });
    this.#listen();
    this.#bindInput();
    this.#socket.connect();
  }

  // --- Public API (used by the HUD) ---------------------------------------------

  setMode(mode: PickMode) {
    this.state.set({ mode });
  }

  toggleMode() {
    this.setMode(this.state.get().mode === "place" ? "delete" : "place");
  }

  setColor(color: ColorIndex) {
    this.state.set({ color, mode: "place" });
  }

  claim(username: string) {
    this.#socket.claim(username);
  }

  dispose() {
    this.#cleanup.forEach((fn) => fn());
    this.#socket.close();
    this.#meshes.dispose();
    this.#mesher.dispose();
    this.#ghost.dispose();
    this.#avatars.dispose();
    this.#engine.dispose();
  }

  // --- Network --------------------------------------------------------------------

  #listen() {
    const s = this.#socket;
    this.#cleanup.push(
      s.onStatus((status) => {
        this.state.set({ status });
        // A new connection starts with nobody in view, and the server needs
        // our pose again, even if we haven't moved.
        this.#avatars.clear();
        this.#poseThrottle.reset();
      }),
      s.on("player:join", (m) => this.#avatars.join(m.id, m.username, m.pose)),
      s.on("player:pose", (m) => this.#avatars.move(m.id, m.pose)),
      s.on("player:leave", (m) => this.#avatars.leave(m.id)),
      s.on("welcome", (m) => this.state.set({ username: m.user.username })),
      // Columns and voxels we no longer want can still arrive: the server may
      // have sent them before it saw our unsubscribe, and it always echoes our
      // own edits. Storing those would leak chunks nobody unloads.
      s.on("column", (m) => {
        if (this.#columns.has(m)) this.#world.loadColumn(m.cx, m.cz, m.voxels);
      }),
      s.on("voxel", (m) => {
        if (!this.#columns.has(voxelToColumn(m))) return;
        if (m.action === "place") this.#world.set(m);
        else this.#world.remove(m);
      }),
      s.on("error", (m) => {
        // "occupied"/"empty" just mean someone was faster; not worth a toast.
        if (m.code === "occupied" || m.code === "empty") return;
        this.state.set({ error: { message: m.message, at: Date.now() } });
      }),
    );
  }

  // --- Per frame --------------------------------------------------------------------

  #frame(dt: number) {
    // Load/unload columns as the camera target moves.
    const target = this.#engine.targetVoxel();
    const change = this.#columns.update(voxelToColumn(target));
    if (change) {
      for (const c of change.remove) this.#world.unloadColumn(c.cx, c.cz);
      this.#socket.unsubscribe(change.remove);
      this.#socket.subscribe(change.add);
      this.state.set({ target: { voxel: target, lonLat: voxelToLonLat(target) } });
    }

    this.#meshes.update();
    this.#engine.setPickTargets(this.#meshes.meshes);
    this.#avatars.update(dt, this.#engine.camera.position);
    this.#sendPose();

    // Re-aim the ghost every frame: the world under the cursor may have changed.
    this.#ghost.show(this.#hover ? this.#pick(this.#hover.x, this.#hover.y) : null, this.state.get().mode, this.state.get().color);

    this.#updateStats();
  }

  /** Tells the server where our camera is (throttled, only when it moved). */
  #sendPose() {
    if (this.state.get().status !== "ready") return;
    const { camera, origin } = this.#engine;
    const pose = cameraPose(camera.position, camera.quaternion.toArray() as [number, number, number, number], origin);
    const toSend = this.#poseThrottle.poll(performance.now(), pose);
    if (toSend) this.#socket.pose(toSend);
  }

  #updateStats() {
    const now = performance.now();
    this.#fps.frames++;
    let fps = this.state.get().stats.fps;
    if (now - this.#fps.since >= 500) {
      fps = Math.round((this.#fps.frames * 1000) / (now - this.#fps.since));
      this.#fps = { frames: 0, since: now };
    }
    const next = { chunks: this.#meshes.count, pending: this.#meshes.backlog, columns: this.#columns.loadedCount, fps };
    const prev = this.state.get().stats;
    if (Object.keys(next).some((k) => next[k as keyof typeof next] !== prev[k as keyof typeof prev])) {
      this.state.set({ stats: next });
    }
    this.state.set({ players: this.#avatars.count }); // no-op unless it changed
  }

  #pick(clientX: number, clientY: number): VoxelPos | null {
    const hit = this.#engine.raycast(clientX, clientY);
    if (!hit) return null;
    return pickTarget(this.state.get().mode, hit.point, hit.normal, this.#engine.origin);
  }

  // --- Input ------------------------------------------------------------------------

  #bindInput() {
    const c = this.#canvas;

    const onMove = (e: PointerEvent) => {
      this.#hover = e.pointerType === "mouse" ? { x: e.clientX, y: e.clientY } : null;
    };
    const onLeave = () => (this.#hover = null);
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      this.#press = { x: e.clientX, y: e.clientY, id: e.pointerId };
    };
    const onUp = (e: PointerEvent) => {
      const press = this.#press;
      this.#press = null;
      if (!press || press.id !== e.pointerId || e.button !== 0) return;
      // Dragging pans the camera; only a (nearly) stationary press is a click.
      if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > CLICK_SLOP_PX) return;
      this.#act(e.clientX, e.clientY);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      if (e.code === "KeyX") this.toggleMode();
    };

    c.addEventListener("pointermove", onMove);
    c.addEventListener("pointerleave", onLeave);
    c.addEventListener("pointerdown", onDown);
    c.addEventListener("pointerup", onUp);
    window.addEventListener("keydown", onKey);
    this.#cleanup.push(() => {
      c.removeEventListener("pointermove", onMove);
      c.removeEventListener("pointerleave", onLeave);
      c.removeEventListener("pointerdown", onDown);
      c.removeEventListener("pointerup", onUp);
      window.removeEventListener("keydown", onKey);
    });
  }

  #act(clientX: number, clientY: number) {
    if (this.state.get().status !== "ready") return;
    const target = this.#pick(clientX, clientY);
    if (!target) return;
    const { mode, color } = this.state.get();
    if (mode === "place") this.#socket.place(target, color);
    else this.#socket.delete(target);
  }
}
