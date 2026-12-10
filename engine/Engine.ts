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
 */
import * as THREE from "three";
import { MapControls } from "three/addons/controls/MapControls.js";
import type { VoxelPos } from "@/shared/coords";
import { rebaseShift } from "./origin";
import type { Vec3 } from "./picking";

export interface RayHit {
  /** Hit point in scene space. */
  point: Vec3;
  /** Face normal (axis-aligned). */
  normal: Vec3;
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

  readonly #canvas: HTMLCanvasElement;
  readonly #raycaster = new THREE.Raycaster();
  readonly #groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  readonly #ground: THREE.Mesh;
  readonly #grid: THREE.GridHelper;
  readonly #resize: ResizeObserver;
  readonly #keys = new Set<string>();
  readonly #timer = new THREE.Timer();
  #pickTargets: THREE.Object3D[] = [];
  #onFrame: ((dt: number) => void) | null = null;
  #onRebase: ((origin: VoxelPos) => void) | null = null;
  #origin: VoxelPos;
  #viewRange = 80;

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
    this.scene.add(this.#grid);

    this.#resize = new ResizeObserver(() => this.#fit());
    this.#resize.observe(canvas);
    this.#fit();

    window.addEventListener("keydown", this.#onKeyDown);
    window.addEventListener("keyup", this.#onKeyUp);
    window.addEventListener("blur", this.#onBlur);

    // setAnimationLoop (not requestAnimationFrame) so WebXR can drive it later.
    this.renderer.setAnimationLoop((time) => this.#frame(time));
  }

  /** Called every frame with the elapsed seconds. */
  onFrame(callback: (dt: number) => void) {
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

  /** The world voxel column under the camera target. */
  targetVoxel(): VoxelPos {
    const t = this.controls.target;
    return {
      x: Math.floor(t.x) + this.#origin.x,
      y: 0,
      z: Math.floor(t.z) + this.#origin.z,
    };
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
    this.#raycaster.setFromCamera(ndc, this.camera);

    const hit = this.#raycaster.intersectObjects(this.#pickTargets, false)[0];
    if (hit?.face) {
      return { point: hit.point, normal: hit.face.normal.clone() }; // chunk meshes aren't rotated
    }
    const ground = this.#raycaster.ray.intersectPlane(this.#groundPlane, new THREE.Vector3());
    if (ground && ground.distanceTo(this.camera.position) < 200) {
      return { point: ground, normal: new THREE.Vector3(0, 1, 0) };
    }
    return null;
  }

  dispose() {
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

  #frame(time: number) {
    // Capped so a long pause (tab in background) doesn't cause a huge jump.
    const dt = Math.min(this.#timer.update(time).getDelta(), 0.1);
    this.#moveWithKeys(dt);
    this.controls.update(dt);
    this.#rebaseIfFar();
    this.#updateFog();

    // Keep ground and grid under the camera target (grid snapped to voxels).
    const t = this.controls.target;
    this.#ground.position.x = t.x;
    this.#ground.position.z = t.z;
    this.#grid.position.set(Math.round(t.x), 0, Math.round(t.z));

    this.#onFrame?.(dt);
    this.renderer.render(this.scene, this.camera);
  }

  #rebaseIfFar() {
    const shift = rebaseShift(this.controls.target, REBASE_DISTANCE);
    if (!shift) return;
    const delta = new THREE.Vector3(shift.x, 0, shift.z);
    // Camera and target move together, so the view is unchanged. MapControls
    // keeps its damping state as offsets, so it carries on smoothly.
    this.camera.position.sub(delta);
    this.controls.target.sub(delta);
    this.#origin = { x: this.#origin.x + shift.x, y: this.#origin.y, z: this.#origin.z + shift.z };
    this.#onRebase?.(this.origin);
  }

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
    const width = this.#canvas.clientWidth;
    const height = this.#canvas.clientHeight;
    if (width === 0 || height === 0) return;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }
}
