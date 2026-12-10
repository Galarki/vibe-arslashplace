/**
 * Other players, drawn where their camera is: a cube "head" in a colour
 * picked from their name, a dark visor on the side they're looking at, a
 * name label, and a thin line down to the ground so you can tell how high
 * they are.
 *
 * Poses arrive about 10 times a second (see POSE_INTERVAL_MS). Jumping to
 * each one would look choppy, so every frame the avatar moves a fraction of
 * the way towards its latest pose ("exponential smoothing"). Big jumps
 * (teleports) snap instead of flying across the map.
 *
 * Positions are kept in world coordinates and turned into scene positions
 * relative to the render origin each frame, like everything else (Engine.ts).
 */
import * as THREE from "three";
import type { VoxelPos } from "@/shared/coords";
import { colorHex, PALETTE_SIZE } from "@/shared/palette";
import type { Pose } from "@/shared/protocol";

/** How quickly avatars catch up with their latest pose (per second). */
const SMOOTHING = 12;
/** Further than this (in voxels) from the target, an avatar snaps there. */
const SNAP_DISTANCE = 64;
const HEAD_SIZE = 0.8;
/**
 * Avatars closer than this to your own camera are hidden. Everyone starts at
 * the same spot, and an avatar on top of your camera would fill the screen.
 */
const HIDE_WITHIN = 4;

/** Makes the name label shown above an avatar; null for none (tests). */
export type LabelFactory = (username: string) => THREE.Object3D | null;

/** A stable palette colour for a username (FNV-1a hash). */
export function avatarColor(username: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < username.length; i++) {
    hash ^= username.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return colorHex((hash >>> 0) % PALETTE_SIZE);
}

/** Fraction of the remaining distance to cover this frame. */
export function smoothingStep(dt: number, rate = SMOOTHING): number {
  return 1 - Math.exp(-rate * dt);
}

interface Avatar {
  root: THREE.Group;
  head: THREE.Group;
  material: THREE.MeshBasicMaterial;
  label: THREE.Object3D | null;
  tether: THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  /** Shown position, world coordinates. */
  current: { x: number; y: number; z: number };
  /** Latest pose from the server. */
  target: { x: number; y: number; z: number };
  targetRotation: THREE.Quaternion;
}

export class PlayerAvatars {
  readonly group = new THREE.Group();
  readonly #avatars = new Map<number, Avatar>();
  readonly #headGeometry = shadedBox(HEAD_SIZE);
  readonly #visorGeometry = new THREE.BoxGeometry(HEAD_SIZE * 0.75, HEAD_SIZE * 0.3, 0.06);
  readonly #visorMaterial = new THREE.MeshBasicMaterial({ color: 0x1b1b1f });
  readonly #tetherMaterial = new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35 });
  #origin: VoxelPos;

  constructor(
    origin: VoxelPos,
    private readonly makeLabel: LabelFactory = canvasLabel,
  ) {
    this.#origin = { ...origin };
  }

  get count() {
    return this.#avatars.size;
  }

  /** Shown world position of a player (for tests). */
  positionOf(id: number) {
    const a = this.#avatars.get(id);
    return a && { ...a.current };
  }

  join(id: number, username: string, pose: Pose) {
    if (this.#avatars.has(id)) this.leave(id); // shouldn't happen, but never duplicate

    const material = new THREE.MeshBasicMaterial({ color: avatarColor(username), vertexColors: true });
    const headMesh = new THREE.Mesh(this.#headGeometry, material);
    const visor = new THREE.Mesh(this.#visorGeometry, this.#visorMaterial);
    // Cameras look down their -Z axis, so that's where the face goes.
    visor.position.set(0, HEAD_SIZE * 0.08, -HEAD_SIZE / 2 - 0.02);
    const head = new THREE.Group();
    head.add(headMesh, visor);

    const tether = new THREE.Line(
      new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0], 3)),
      this.#tetherMaterial,
    );
    tether.frustumCulled = false; // its bounding sphere changes every frame

    const root = new THREE.Group();
    root.add(head, tether);
    const label = this.makeLabel(username);
    if (label) {
      label.position.y = HEAD_SIZE * 0.75;
      root.add(label);
    }

    const { x, y, z } = pose.position;
    const avatar: Avatar = {
      root,
      head,
      material,
      label,
      tether,
      current: { x, y, z },
      target: { x, y, z },
      targetRotation: new THREE.Quaternion(...pose.quaternion),
    };
    head.quaternion.copy(avatar.targetRotation);
    this.#avatars.set(id, avatar);
    this.group.add(root);
    this.#place(avatar);
  }

  /** New pose for a player; ignored for unknown ids. */
  move(id: number, pose: Pose) {
    const avatar = this.#avatars.get(id);
    if (!avatar) return;
    avatar.target = { ...pose.position };
    avatar.targetRotation.set(...pose.quaternion);
  }

  leave(id: number) {
    const avatar = this.#avatars.get(id);
    if (!avatar) return;
    this.group.remove(avatar.root);
    avatar.material.dispose();
    avatar.tether.geometry.dispose();
    disposeLabel(avatar.label);
    this.#avatars.delete(id);
  }

  /** Removes everyone (e.g. when the connection drops). */
  clear() {
    for (const id of [...this.#avatars.keys()]) this.leave(id);
  }

  /** The render origin moved (see Engine.ts). */
  setOrigin(origin: VoxelPos) {
    this.#origin = { ...origin };
    for (const avatar of this.#avatars.values()) this.#place(avatar);
  }

  /**
   * Call once per frame with the elapsed seconds and your own camera's
   * position (scene space).
   */
  update(dt: number, camera?: { x: number; y: number; z: number }) {
    const k = smoothingStep(dt);
    for (const avatar of this.#avatars.values()) {
      const { current: c, target: t } = avatar;
      if (Math.hypot(t.x - c.x, t.y - c.y, t.z - c.z) > SNAP_DISTANCE) {
        avatar.current = { ...t };
        avatar.head.quaternion.copy(avatar.targetRotation);
      } else {
        c.x += (t.x - c.x) * k;
        c.y += (t.y - c.y) * k;
        c.z += (t.z - c.z) * k;
        avatar.head.quaternion.slerp(avatar.targetRotation, k);
      }
      this.#place(avatar);
      const p = avatar.root.position;
      avatar.root.visible = !camera || Math.hypot(p.x - camera.x, p.y - camera.y, p.z - camera.z) > HIDE_WITHIN;
    }
  }

  dispose() {
    this.clear();
    this.#headGeometry.dispose();
    this.#visorGeometry.dispose();
    this.#visorMaterial.dispose();
    this.#tetherMaterial.dispose();
  }

  #place(avatar: Avatar) {
    const { current: c, root, tether } = avatar;
    root.position.set(c.x - this.#origin.x, c.y - this.#origin.y, c.z - this.#origin.z);
    // The tether runs from just under the head down to the ground (y = 0).
    const bottom = -HEAD_SIZE / 2;
    const ground = -root.position.y - this.#origin.y;
    const positions = tether.geometry.getAttribute("position") as THREE.BufferAttribute;
    positions.setY(0, Math.max(bottom, ground)); // zero length when the head touches the ground
    positions.setY(1, ground);
    positions.needsUpdate = true;
  }
}

/** A cube with darker sides and bottom baked in, like the voxels (mesher.ts). */
function shadedBox(size: number) {
  const geometry = new THREE.BoxGeometry(size, size, size);
  // BoxGeometry faces come in the order +x, -x, +y, -y, +z, -z, 4 vertices each.
  const shades = [0.8, 0.8, 1, 0.5, 0.65, 0.65];
  const colors: number[] = [];
  for (const shade of shades) for (let v = 0; v < 4; v++) colors.push(shade, shade, shade);
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  return geometry;
}

/** Screen-space height of a name label, as a fraction of the view height (roughly). */
const LABEL_HEIGHT = 0.032;

/** Name label: text on a dark rounded box, drawn on a canvas, always the same size on screen. */
function canvasLabel(username: string): THREE.Object3D | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  const fontPx = 40;
  const pad = 14;
  const font = `600 ${fontPx}px system-ui, sans-serif`;
  ctx.font = font;
  canvas.width = Math.ceil(ctx.measureText(username).width) + pad * 2;
  canvas.height = fontPx + pad * 1.5;
  ctx.font = font; // resizing the canvas resets the context
  ctx.fillStyle = "rgba(24, 24, 27, 0.75)";
  ctx.beginPath();
  ctx.roundRect(0, 0, canvas.width, canvas.height, 14);
  ctx.fill();
  ctx.fillStyle = "#fafafa";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(username, canvas.width / 2, canvas.height / 2 + 2);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: texture, sizeAttenuation: false, depthTest: false, depthWrite: false }),
  );
  sprite.center.set(0.5, 0); // anchored at its bottom edge, above the head
  sprite.scale.set((LABEL_HEIGHT * canvas.width) / canvas.height, LABEL_HEIGHT, 1);
  sprite.renderOrder = 10; // drawn after the world, so it's never hidden
  return sprite;
}

function disposeLabel(label: THREE.Object3D | null) {
  if (!(label instanceof THREE.Sprite)) return;
  label.material.map?.dispose();
  label.material.dispose();
}
