/**
 * The Three.js side: renderer, scene, camera, controls, ground and raycasting.
 * It knows nothing about the network or game rules (that's Game.ts).
 *
 * Render origin: real voxel coordinates are huge (Amsterdam is around
 * x = 544,753, z = -6,867,870). GPUs work in 32-bit floats, which can't place
 * things precisely at that size, so the scene is drawn relative to an integer
 * `origin` near the player. Scene position (0,0,0) = world voxel `origin`.
 * When the camera travels far from it, the origin is moved ("re-based", see
 * origin.ts) and listeners shift their objects to match.
 *
 * World group: everything that lives in voxel space (chunks, ghost, avatars)
 * goes in `world`. In the normal view it sits at the scene root unchanged. In
 * AR it is scaled, turned and moved so voxels land on the real world (see
 * xr/anchor.ts), while the camera is driven by the phone's pose in metres.
 */
import * as THREE from "three";
import { MapControls } from "three/addons/controls/MapControls.js";
import type { VoxelPos } from "@/shared/coords";
import { rebaseShift } from "./origin";
import type { Vec3 } from "./picking";

export interface RayHit {
  /** Hit point in world-group space (voxel units, relative to the render origin). */
  point: Vec3;
  /** Face normal (axis-aligned). */
  normal: Vec3;
  /** Distance from the camera, in scene units (metres in AR). */
  distance: number;
}

/** What AR changes, kept so leaving AR can put it all back. */
interface SavedView {
  origin: VoxelPos;
  cameraPosition: THREE.Vector3;
  cameraQuaternion: THREE.Quaternion;
  target: THREE.Vector3;
  background: THREE.Scene["background"];
  fog: THREE.Scene["fog"];
}

const SKY = 0xbfdcf2;
const GROUND = 0x7d9a6a;
/** Re-base once the camera target is this many voxels from the origin. */
const REBASE_DISTANCE = 512;

export class Engine {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: MapControls;
  /** Holds everything in voxel space; see the header. */
  readonly world = new THREE.Group();

  readonly #canvas: HTMLCanvasElement;
  readonly #raycaster = new THREE.Raycaster();
  readonly #groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  readonly #ground: THREE.Mesh;
  readonly #grid: THREE.GridHelper;
  readonly #resize: ResizeObserver;
  readonly #keys = new Set<string>();
  readonly #timer = new THREE.Timer();
  #pickTargets: THREE.Object3D[] = [];
  #onFrame: ((dt: number, frame?: XRFrame) => void) | null = null;
  #onRebase: ((origin: VoxelPos) => void) | null = null;
  #origin: VoxelPos;
  #viewRange = 80;
  /** Set while in AR. */
  #saved: SavedView | null = null;

  constructor(canvas: HTMLCanvasElement, origin: VoxelPos) {
    this.#canvas = canvas;
    this.#origin = { ...origin };

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

    this.scene.background = new THREE.Color(SKY);
    this.scene.fog = new THREE.Fog(SKY, 40, 80); // adjusted every frame, see #updateFog

    this.camera = new THREE.PerspectiveCamera(60, 1, 0.1, 500);
    this.camera.position.set(12, 14, 18);

    this.controls = new MapControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.minDistance = 3;
    this.controls.maxDistance = 120;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.05; // stay above the ground
    this.controls.target.set(0.5, 0, 0.5);

    // A big ground plane and a 1-voxel grid that follow the camera target.
    this.#ground = new THREE.Mesh(
      new THREE.PlaneGeometry(1000, 1000).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: GROUND }),
    );
    this.#ground.position.y = -0.01; // just below voxel bottoms, avoids z-fighting
    this.scene.add(this.#ground);

    this.#grid = new THREE.GridHelper(64, 64, 0x5c7a4c, 0x6d8b5c);
    this.scene.add(this.#grid, this.world);

    this.#resize = new ResizeObserver(() => this.#fit());
    this.#resize.observe(canvas);
    this.#fit();

    window.addEventListener("keydown", this.#onKeyDown);
    window.addEventListener("keyup", this.#onKeyUp);
    window.addEventListener("blur", this.#onBlur);

    // setAnimationLoop (not requestAnimationFrame) so WebXR can drive it: in
    // AR the browser calls it with an XRFrame, once per camera frame.
    this.renderer.setAnimationLoop((time, frame) => this.#frame(time, frame));
    this.renderer.xr.addEventListener("sessionend", this.#exitXR);
  }

  /** Called every frame with the elapsed seconds (and the XRFrame in AR). */
  onFrame(callback: (dt: number, frame?: XRFrame) => void) {
    this.#onFrame = callback;
  }

  /**
   * Called after the render origin moved. Everything placed relative to the
   * origin (chunk meshes, ghost) must reposition itself.
   */
  onRebase(callback: (origin: VoxelPos) => void) {
    this.#onRebase = callback;
  }

  /** World voxel that scene position (0,0,0) stands for. */
  get origin(): VoxelPos {
    return { ...this.#origin };
  }

  /**
   * Moves the render origin. Camera and controls shift along, so the view
   * doesn't change; onRebase listeners reposition their objects.
   */
  setOrigin(origin: VoxelPos) {
    const delta = new THREE.Vector3(origin.x - this.#origin.x, origin.y - this.#origin.y, origin.z - this.#origin.z);
    if (delta.lengthSq() === 0) return;
    // MapControls keeps its damping state as offsets, so it carries on smoothly.
    this.camera.position.sub(delta);
    this.controls.target.sub(delta);
    this.#origin = { ...origin };
    this.#onRebase?.(this.origin);
  }

  /** True while an AR session is showing. */
  get inXR(): boolean {
    return this.renderer.xr.isPresenting;
  }

  /**
   * How far around the camera target the world is loaded, in voxels. The fog
   * is fitted to it so the edge of the loaded area fades out instead of
   * ending abruptly.
   */
  setViewRange(voxels: number) {
    this.#viewRange = voxels;
  }

  /** Objects that raycasts should hit (in addition to the ground). */
  setPickTargets(objects: THREE.Object3D[]) {
    this.#pickTargets = objects;
  }

  /**
   * The world voxel column the player is at: under the camera target in the
   * normal view, under the phone in AR.
   */
  targetVoxel(): VoxelPos {
    const t = this.inXR ? this.cameraInWorld().position : this.controls.target;
    return {
      x: Math.floor(t.x) + this.#origin.x,
      y: 0,
      z: Math.floor(t.z) + this.#origin.z,
    };
  }

  /**
   * The camera's position and rotation in world-group space (voxel units,
   * relative to the render origin). Outside AR that's simply the camera's own.
   */
  cameraInWorld(): { position: THREE.Vector3; quaternion: THREE.Quaternion } {
    this.camera.updateMatrixWorld();
    this.world.updateMatrixWorld();
    const local = this.world.matrixWorld.clone().invert().multiply(this.camera.matrixWorld);
    const position = new THREE.Vector3();
    const quaternion = new THREE.Quaternion();
    local.decompose(position, quaternion, new THREE.Vector3());
    return { position, quaternion };
  }

  /**
   * Casts a ray through a point on the canvas (client pixel coordinates) and
   * returns the nearest voxel face or ground hit.
   */
  raycast(clientX: number, clientY: number): RayHit | null {
    const rect = this.#canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    return this.#cast(ndc, true);
  }

  /**
   * Casts a ray from the middle of the view (where the AR crosshair is)
   * against the voxels only: in AR the real floor is the ground.
   */
  raycastCenter(): RayHit | null {
    return this.#cast(new THREE.Vector2(0, 0), false);
  }

  /**
   * The ray from the camera through the middle of the view, in scene space.
   * In AR that is XR space (metres), whatever the voxel world is doing.
   */
  centerRay(): { origin: Vec3; direction: Vec3 } {
    this.camera.updateMatrixWorld();
    this.#raycaster.setFromCamera(new THREE.Vector2(0, 0), this.camera);
    const { origin, direction } = this.#raycaster.ray;
    return { origin: { x: origin.x, y: origin.y, z: origin.z }, direction: { x: direction.x, y: direction.y, z: direction.z } };
  }

  /**
   * Scales, turns and moves the world group (see xr/anchor.ts worldTransform).
   * Only used in AR; leaving AR resets it.
   */
  setWorldTransform(t: { position: Vec3; yaw: number; scale: number }) {
    this.world.position.set(t.position.x, t.position.y, t.position.z);
    this.world.rotation.set(0, t.yaw, 0);
    this.world.scale.setScalar(t.scale);
    this.world.visible = true;
  }

  /**
   * Switches to AR: transparent background (the camera image shows through),
   * no fog, ground or grid, controls off, and the camera driven by the phone
   * in the "local-floor" space (metres, y = 0 on the floor). Everything is
   * put back when the session ends (#exitXR).
   */
  async enterXR(session: XRSession) {
    if (this.#saved) throw new Error("Already in AR");
    this.#saved = {
      origin: this.origin,
      cameraPosition: this.camera.position.clone(),
      cameraQuaternion: this.camera.quaternion.clone(),
      target: this.controls.target.clone(),
      background: this.scene.background,
      fog: this.scene.fog,
    };
    this.scene.background = null;
    this.scene.fog = null;
    this.#ground.visible = false;
    this.#grid.visible = false;
    this.world.visible = false; // until setWorldTransform puts it on the real floor
    this.controls.enabled = false;
    this.#keys.clear();

    const xr = this.renderer.xr;
    xr.enabled = true;
    xr.setReferenceSpaceType("local-floor");
    try {
      await xr.setSession(session);
    } catch (err) {
      this.#exitXR();
      throw err;
    }
  }

  dispose() {
    this.renderer.xr.removeEventListener("sessionend", this.#exitXR);
    this.renderer.setAnimationLoop(null);
    this.#resize.disconnect();
    window.removeEventListener("keydown", this.#onKeyDown);
    window.removeEventListener("keyup", this.#onKeyUp);
    window.removeEventListener("blur", this.#onBlur);
    this.controls.dispose();
    this.#ground.geometry.dispose();
    (this.#ground.material as THREE.Material).dispose();
    this.#grid.dispose();
    this.renderer.dispose();
  }

  // --- internals ----------------------------------------------------------------

  #frame(time: number, frame?: XRFrame) {
    // Capped so a long pause (tab in background) doesn't cause a huge jump.
    const dt = Math.min(this.#timer.update(time).getDelta(), 0.1);

    if (frame) {
      // AR: the phone moves the camera. Copy this frame's pose into it now
      // (render() does it too, but only after the game has aimed with it).
      this.renderer.xr.updateCamera(this.camera);
    } else {
      this.#moveWithKeys(dt);
      this.controls.update(dt);
      this.#rebaseIfFar();
      this.#updateFog();

      // Keep ground and grid under the camera target (grid snapped to voxels).
      const t = this.controls.target;
      this.#ground.position.x = t.x;
      this.#ground.position.z = t.z;
      this.#grid.position.set(Math.round(t.x), 0, Math.round(t.z));
    }

    this.#onFrame?.(dt, frame);
    this.renderer.render(this.scene, this.camera);
  }

  /** Nearest voxel face (or, with `ground`, ground plane) hit along a ray through `ndc`. */
  #cast(ndc: THREE.Vector2, ground: boolean): RayHit | null {
    this.world.updateMatrixWorld(); // the AR anchor may have moved it this frame
    this.#raycaster.setFromCamera(ndc, this.camera);
    const ray = this.#raycaster.ray;

    const hit = this.#raycaster.intersectObjects(this.#pickTargets, false)[0];
    if (hit?.face) {
      // Chunk meshes are only moved inside the world group, never turned, so
      // their face normals are already in world-group space.
      const point = this.world.worldToLocal(hit.point.clone());
      return { point, normal: hit.face.normal.clone(), distance: hit.distance };
    }
    if (!ground) return null;
    const point = ray.intersectPlane(this.#groundPlane, new THREE.Vector3());
    if (point && point.distanceTo(this.camera.position) < 200) {
      return { point, normal: new THREE.Vector3(0, 1, 0), distance: point.distanceTo(ray.origin) };
    }
    return null;
  }

  #rebaseIfFar() {
    const shift = rebaseShift(this.controls.target, REBASE_DISTANCE);
    if (!shift) return;
    this.setOrigin({ x: this.#origin.x + shift.x, y: this.#origin.y, z: this.#origin.z + shift.z });
  }

  /** Undoes enterXR. Runs when the session ends, however it ends. */
  #exitXR = () => {
    const saved = this.#saved;
    if (!saved) return;
    this.#saved = null;
    this.renderer.xr.enabled = false;

    this.scene.background = saved.background;
    this.scene.fog = saved.fog;
    this.#ground.visible = true;
    this.#grid.visible = true;
    this.world.position.set(0, 0, 0);
    this.world.rotation.set(0, 0, 0);
    this.world.scale.setScalar(1);
    this.world.visible = true;

    this.setOrigin(saved.origin);
    this.camera.position.copy(saved.cameraPosition);
    this.camera.quaternion.copy(saved.cameraQuaternion);
    this.camera.scale.setScalar(1);
    this.controls.target.copy(saved.target);
    this.controls.enabled = true;
    this.controls.update();
    this.#fit();
  };

  /**
   * Fog ends a bit before the edge of the loaded area. Seen from the camera,
   * that edge is about hypot(camera distance, view range) away.
   */
  #updateFog() {
    const fog = this.scene.fog as THREE.Fog;
    const distance = this.camera.position.distanceTo(this.controls.target);
    fog.far = Math.hypot(distance, this.#viewRange) * 0.95;
    fog.near = fog.far * 0.55;
  }

  /** WASD / arrow keys move horizontally in the direction the camera faces. */
  #moveWithKeys(dt: number) {
    let forward = 0;
    let right = 0;
    if (this.#keys.has("KeyW") || this.#keys.has("ArrowUp")) forward++;
    if (this.#keys.has("KeyS") || this.#keys.has("ArrowDown")) forward--;
    if (this.#keys.has("KeyD") || this.#keys.has("ArrowRight")) right++;
    if (this.#keys.has("KeyA") || this.#keys.has("ArrowLeft")) right--;
    if (!forward && !right) return;

    const dir = new THREE.Vector3();
    this.camera.getWorldDirection(dir);
    dir.y = 0;
    dir.normalize();
    const side = new THREE.Vector3(-dir.z, 0, dir.x);

    // Faster when zoomed out or holding shift.
    const distance = this.camera.position.distanceTo(this.controls.target);
    const speed = Math.max(8, distance) * (this.#keys.has("ShiftLeft") ? 3 : 1);
    const move = dir.multiplyScalar(forward).add(side.multiplyScalar(right)).normalize().multiplyScalar(speed * dt);
    this.camera.position.add(move);
    this.controls.target.add(move);
  }

  #onKeyDown = (e: KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    this.#keys.add(e.code);
  };
  #onKeyUp = (e: KeyboardEvent) => this.#keys.delete(e.code);
  #onBlur = () => this.#keys.clear();

  #fit() {
    if (this.renderer.xr.isPresenting) return; // the XR session sets the size
    const width = this.#canvas.clientWidth;
    const height = this.#canvas.clientHeight;
    if (width === 0 || height === 0) return;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }
}
