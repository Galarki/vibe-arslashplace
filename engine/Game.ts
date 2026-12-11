/**
 * Ties everything together: Engine (3D), ClientWorld (data), ChunkMeshes,
 * the Ghost, the GameSocket (network), pointer input and AR (ARSession).
 *
 * The server is authoritative: clicking sends place/delete, and the world only
 * changes when the server's broadcast comes back (usually a few ms later).
 *
 * React reads `game.state` (a Store) for the HUD and calls the public methods.
 *
 * In AR the same loop runs, with three differences: the camera is the phone,
 * the aim is the screen centre (a voxel, else the measured floor), and a tap on the screen places or deletes.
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
import { arTarget } from "./xr/aim";
import { worldTransform, type Anchor } from "./xr/anchor";
import { ARSession, type ARStatus } from "./xr/ARSession";
import { requestLocation, watchLocationPermission, type LocationPermission } from "./xr/sensors";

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
  /** When (this device's clock, ms) the next edit is allowed, or null: no cooldown. */
  cooldownEndsAt: number | null;
  /** Whether the device thinks it has a network connection (navigator.onLine). */
  online: boolean;
  ar: ARState;
}

export interface ARState {
  /** This device can run AR, so the HUD offers "Enter AR". */
  supported: boolean;
  /** An AR session is running. */
  active: boolean;
  /** Hint or problem to show, e.g. "Point at the floor" or "Scanning the floor". */
  message: string | null;
  /** GPS accuracy in metres. */
  accuracy: number | null;
  /** Compass heading the camera faces, degrees clockwise from north. */
  heading: number | null;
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
  #disposed = false;

  #ar: ARSession | null = null;
  #arStarting = false;
  #arStatus: ARStatus | null = null;
  /** The voxel the AR crosshair points at (what a tap would place/delete). */
  #arTarget: VoxelPos | null = null;
  #location: LocationPermission = "unknown";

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
      cooldownEndsAt: null,
      online: typeof navigator === "undefined" ? true : navigator.onLine,
      ar: { supported: false, active: false, message: null, accuracy: null, heading: null },
    });

    this.#engine = new Engine(canvas, origin);
    this.#engine.setViewRange(VIEW_RADIUS * CHUNK_SIZE);
    this.#mesher = createMesher();
    this.#meshes = new ChunkMeshes(this.#world, this.#mesher, origin);
    this.#ghost = new Ghost(origin);
    this.#avatars = new PlayerAvatars(origin);
    this.#engine.world.add(this.#meshes.group, this.#ghost.object, this.#avatars.group);
    this.#engine.onFrame((dt, frame) => this.#frame(dt, frame));
    this.#engine.onRebase((o) => {
      this.#meshes.setOrigin(o);
      this.#ghost.setOrigin(o);
      this.#avatars.setOrigin(o);
    });

    this.#socket = new GameSocket({ url: socketUrl });
    this.#listen();
    this.#watchNetwork();
    this.#bindInput();
    this.#socket.connect();

    // Offer AR only where it works (phones with ARCore); desktops see no change.
    ARSession.isSupported().then((supported) => {
      if (!supported || this.#disposed) return;
      this.#cleanup.push(watchLocationPermission((p) => (this.#location = p)));
      this.#setAR({ supported: true });
    });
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

  /**
   * Starts AR with `overlay` (the HUD) drawn over the camera image. Call it
   * straight from a click handler: browsers only start AR on a user gesture.
   */
  enterAR(overlay: HTMLElement) {
    if (this.#ar || this.#arStarting) return;
    // AR needs GPS. Ask for it here, outside AR, where the browser can show its prompt.
    if (this.#location === "denied") {
      this.#setAR({ message: "Location access is blocked. Allow it in the site settings to use AR." });
      return;
    }
    if (this.#location === "prompt") {
      this.#setAR({ message: "Allow location access, then tap Enter AR again." });
      requestLocation().then(
        () => {
          this.#location = "granted";
          this.#setAR({ message: "Location allowed. Tap Enter AR to start." });
        },
        (e: GeolocationPositionError) =>
          this.#setAR({ message: e.code === e.PERMISSION_DENIED ? "GPS permission denied" : "Couldn't get your location" }),
      );
      return;
    }

    this.#arStarting = true;
    this.#setAR({ message: null });
    ARSession.start(this.#engine, overlay, {
      onAnchor: (anchor) => this.#placeWorld(anchor),
      onSelect: () => {
        if (this.#arTarget) this.#edit(this.#arTarget);
      },
      onStatus: (status) => {
        this.#arStatus = status;
        this.#setAR({ accuracy: status.accuracy, heading: status.heading });
      },
      onEnd: () => this.#leftAR(),
    })
      .then(
        (session) => {
          this.#ar = session;
          this.#setAR({ active: true });
        },
        (err: unknown) => {
          const message = `Couldn't start AR: ${err instanceof Error ? err.message : String(err)}`;
          this.state.set({ error: { message, at: Date.now() } });
        },
      )
      .finally(() => (this.#arStarting = false));
  }

  exitAR() {
    this.#ar?.end();
  }

  /** Turns the AR world by `degrees` around the player (positive = counter-clockwise). */
  rotateAR(degrees: number) {
    this.#ar?.rotate(degrees);
  }

  /** Forgets the measured floor height and measures it again. */
  rescanFloorAR() {
    this.#ar?.rescanFloor();
  }

  /** Re-anchors the AR world from a new GPS fix and compass heading. */
  recenterAR() {
    this.#ar?.recenter();
  }

  dispose() {
    this.#disposed = true;
    this.#ar?.end();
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
      // The server says how long to wait (a duration, so our clock doesn't matter).
      s.on("cooldown", (m) => this.state.set({ cooldownEndsAt: Date.now() + m.ms })),
      s.on("error", (m) => {
        // "occupied"/"empty" just mean someone was faster, and the HUD already
        // counts down a cooldown: neither is worth a toast.
        if (m.code === "occupied" || m.code === "empty" || m.code === "cooldown") return;
        this.state.set({ error: { message: m.message, at: Date.now() } });
      }),
    );
  }

  /**
   * Follows the device's own idea of being online, for the HUD's offline
   * banner. Coming back online starts a fresh connection at once: the old one
   * may have lost messages without noticing, and the socket's next automatic
   * retry can be up to 10 s away.
   */
  #watchNetwork() {
    if (typeof window === "undefined") return;
    const onOnline = () => {
      this.state.set({ online: true });
      this.#socket.reconnectNow();
    };
    const onOffline = () => this.state.set({ online: false });
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    this.#cleanup.push(() => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    });
  }

  // --- Per frame --------------------------------------------------------------------

  #frame(dt: number, frame?: XRFrame) {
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
    const camera = this.#engine.cameraInWorld();
    this.#avatars.update(dt, camera.position);
    this.#sendPose(camera);

    // Re-aim the ghost every frame: the world under the cursor may have changed.
    const aim = this.#ar && frame ? this.#aimAR(frame) : this.#hover ? this.#pick(this.#hover.x, this.#hover.y) : null;
    this.#ghost.show(aim, this.state.get().mode, this.state.get().color);

    this.#updateStats();
  }

  /**
   * Tells the server where our camera is (throttled, only when it moved).
   * `camera` is in world-group space, so in AR this is the phone's real-world spot.
   */
  #sendPose(camera: ReturnType<Engine["cameraInWorld"]>) {
    if (this.state.get().status !== "ready") return;
    if (this.#engine.inXR && !this.#ar?.anchor) return; // not placed on the map yet
    const quaternion = camera.quaternion.toArray() as [number, number, number, number];
    const pose = cameraPose(camera.position, quaternion, this.#engine.origin);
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
    const target = this.#pick(clientX, clientY);
    if (target) this.#edit(target);
  }

  /** Places or deletes at `target`, depending on the mode. */
  #edit(target: VoxelPos) {
    if (this.state.get().status !== "ready") return;
    // Still cooling down: the server would refuse it, and the HUD shows the countdown.
    const { cooldownEndsAt } = this.state.get();
    if (cooldownEndsAt !== null && Date.now() < cooldownEndsAt) return;
    const { mode, color } = this.state.get();
    if (mode === "place") this.#socket.place(target, color);
    else this.#socket.delete(target);
  }

  // --- AR ---------------------------------------------------------------------------

  /**
   * What the AR crosshair (screen centre) points at (see xr/aim.ts), and the
   * hint to show when it points at nothing useful.
   */
  #aimAR(frame: XRFrame): VoxelPos | null {
    const ar = this.#ar!;
    const { floor, trackingLost } = ar.update(frame);
    const mode = this.state.get().mode;
    // `floor` is null until the floor height is confirmed (voxel aiming works regardless).
    const target =
      ar.anchor && !trackingLost ? arTarget(mode, this.#engine.origin, this.#engine.raycastCenter(), floor) : null;
    this.#arTarget = target;

    // The session's own hints (GPS, compass, scanning, tracking) come first.
    const aimHint = mode === "place" ? "Point at the floor" : "Point at a voxel";
    this.#setAR({ message: this.#arStatus?.message ?? (ar.anchor && !target ? aimHint : null) });
    return target;
  }

  /**
   * Places the voxel world on the real one. The render origin moves to the
   * anchor first, so scene numbers stay small (see Engine.ts).
   */
  #placeWorld(anchor: Anchor) {
    const origin = { x: Math.floor(anchor.center.x), y: 0, z: Math.floor(anchor.center.z) };
    this.#engine.setOrigin(origin);
    this.#engine.setWorldTransform(worldTransform(anchor, origin));
  }

  /** The AR session ended; the engine has already restored the normal view. */
  #leftAR() {
    this.#ar = null;
    this.#arStatus = null;
    this.#arTarget = null;
    this.#setAR({ active: false, message: null, accuracy: null, heading: null });
  }

  /** Updates part of state.ar (only notifies the HUD if something changed). */
  #setAR(patch: Partial<ARState>) {
    const ar = this.state.get().ar;
    const changed = (Object.keys(patch) as (keyof ARState)[]).some((k) => !Object.is(patch[k], ar[k]));
    if (changed) this.state.set({ ar: { ...ar, ...patch } });
  }
}
