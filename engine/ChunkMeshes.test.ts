import { describe, expect, it } from "vitest";
import { chunkKey, voxelToChunk } from "@/shared/chunks";
import { ChunkMeshes } from "./ChunkMeshes";
import { ClientWorld } from "./world/ClientWorld";
import { meshChunk, type MeshData } from "./world/mesher";
import type { Mesher } from "./world/MeshWorkers";

/** A mesher whose jobs only finish when the test says so, in any order. */
class ManualMesher implements Mesher {
  readonly capacity: number;
  jobs: { padded: Uint8Array; resolve: (m: MeshData) => void; reject: (e: unknown) => void }[] = [];
  constructor(capacity = 100) {
    this.capacity = capacity;
  }
  get busy() {
    return this.jobs.length;
  }
  mesh(padded: Uint8Array) {
    return new Promise<MeshData>((resolve, reject) => this.jobs.push({ padded, resolve, reject }));
  }
  /** Finishes job i (default: all, in order) and lets the promise callbacks run. */
  async finish(i?: number) {
    const picked = i === undefined ? this.jobs.splice(0) : this.jobs.splice(i, 1);
    for (const j of picked) j.resolve(meshChunk(j.padded));
    await Promise.resolve();
    await Promise.resolve();
  }
  dispose() {}
}

const ORIGIN = { x: 1000, y: 0, z: -2000 };
const at = (dx: number, y: number, dz: number) => ({ x: ORIGIN.x + dx, y, z: ORIGIN.z + dz });
const keyOf = (p: { x: number; y: number; z: number }) => chunkKey(voxelToChunk(p));

function setup(capacity?: number) {
  const world = new ClientWorld();
  const mesher = new ManualMesher(capacity);
  const meshes = new ChunkMeshes(world, mesher, ORIGIN);
  return { world, mesher, meshes };
}

describe("ChunkMeshes", () => {
  it("meshes a dirty chunk via the mesher and places it relative to the origin", async () => {
    const { world, mesher, meshes } = setup();
    world.set({ ...at(3, 2, 5), color: 1 });
    meshes.update();
    expect(mesher.jobs).toHaveLength(1);
    expect(meshes.count).toBe(0);
    expect(meshes.backlog).toBe(1);

    await mesher.finish();
    meshes.update();
    expect(meshes.count).toBe(1);
    expect(meshes.backlog).toBe(0);
    const mesh = meshes.meshes[0];
    // Chunk containing x=1003 starts at 1008-16=992 -> 992-1000 = -8.
    const chunkStart = Math.floor(ORIGIN.x / 16) * 16;
    expect(mesh.position.x).toBe(chunkStart - ORIGIN.x);
    expect(mesh.position.z).toBe(Math.floor((ORIGIN.z + 5) / 16) * 16 - ORIGIN.z);
  });

  it("skips empty chunk slots without using the mesher", () => {
    const { world, mesher, meshes } = setup();
    world.loadColumn(10, 10, []); // marks 5·16 empty slots dirty
    meshes.update();
    expect(mesher.jobs).toHaveLength(0);
    expect(meshes.backlog).toBe(0);
  });

  it("never runs more jobs than the mesher's capacity", async () => {
    const { world, mesher, meshes } = setup(2);
    for (let i = 0; i < 5; i++) world.set({ ...at(i * 16, 0, 0), color: 0 }); // 5 different chunks
    meshes.update();
    expect(mesher.jobs).toHaveLength(2);
    expect(meshes.backlog).toBe(5);
    await mesher.finish();
    meshes.update();
    expect(mesher.jobs).toHaveLength(2);
    expect(meshes.count).toBe(2);
  });

  it("keeps one job per chunk; a change during meshing is meshed again afterwards", async () => {
    const { world, mesher, meshes } = setup();
    world.set({ ...at(1, 0, 1), color: 0 });
    meshes.update();
    world.set({ ...at(2, 0, 1), color: 0 }); // same chunk, while the first job runs
    meshes.update();
    expect(mesher.jobs).toHaveLength(1);

    await mesher.finish();
    meshes.update(); // applies the first result, starts the second job
    expect(meshes.count).toBe(1);
    expect(mesher.jobs).toHaveLength(1);
    await mesher.finish();
    meshes.update();
    // Two touching voxels on the ground: 10 faces - 2 bottoms = 8 -> 48 indices.
    expect(meshes.meshes[0].geometry.index!.count).toBe(8 * 6);
  });

  it("applies out-of-order results for different chunks", async () => {
    const { world, mesher, meshes } = setup();
    world.set({ ...at(0, 0, 0), color: 0 });
    world.set({ ...at(64, 0, 0), color: 0 });
    meshes.update();
    expect(mesher.jobs).toHaveLength(2);
    await mesher.finish(1);
    meshes.update();
    expect(meshes.count).toBe(1);
    await mesher.finish(0);
    meshes.update();
    expect(meshes.count).toBe(2);
  });

  it("drops a result for a chunk that was removed while it was being meshed", async () => {
    const { world, mesher, meshes } = setup();
    const p = at(4, 4, 4);
    world.set({ ...p, color: 0 });
    meshes.update();
    world.remove(p); // chunk now empty
    meshes.update();
    expect(meshes.backlog).toBe(0);
    await mesher.finish();
    meshes.update();
    expect(meshes.count).toBe(0);
  });

  it("removes the mesh right away when its chunk is unloaded", async () => {
    const { world, mesher, meshes } = setup();
    const p = at(0, 0, 0);
    world.set({ ...p, color: 0 });
    meshes.update();
    await mesher.finish();
    meshes.update();
    expect(meshes.count).toBe(1);
    const { cx, cz } = voxelToChunk(p);
    world.unloadColumn(cx, cz);
    meshes.update();
    expect(meshes.count).toBe(0);
    expect(mesher.jobs).toHaveLength(0);
  });

  it("moves every mesh when the origin changes", async () => {
    const { world, mesher, meshes } = setup();
    world.set({ ...at(0, 0, 0), color: 0 });
    meshes.update();
    await mesher.finish();
    meshes.update();
    const before = meshes.meshes[0].position.clone();
    meshes.setOrigin({ x: ORIGIN.x + 600, y: 0, z: ORIGIN.z - 300 });
    const after = meshes.meshes[0].position;
    expect(after.x).toBe(before.x - 600);
    expect(after.z).toBe(before.z + 300);
    // The matrix (what's actually rendered) follows too.
    expect(meshes.meshes[0].matrix.elements[12]).toBe(after.x);
  });

  it("re-meshes the neighbour when a voxel on a chunk edge changes", async () => {
    const { world, mesher, meshes } = setup();
    // Two voxels on either side of a chunk border along x.
    const border = Math.ceil(ORIGIN.x / 16) * 16; // first x of a chunk
    const left = { x: border - 1, y: 0, z: ORIGIN.z };
    const right = { x: border, y: 0, z: ORIGIN.z };
    world.set({ ...left, color: 0 });
    meshes.update();
    await mesher.finish();
    meshes.update();
    world.set({ ...right, color: 0 });
    meshes.update();
    expect(mesher.jobs).toHaveLength(2); // the new chunk and the left one (lost a face)
    await mesher.finish();
    meshes.update();
    expect(meshes.count).toBe(2);
    for (const m of meshes.meshes) expect(m.geometry.index!.count).toBe(4 * 6); // 6 - bottom - shared
    expect(new Set([keyOf(left), keyOf(right)]).size).toBe(2);
  });

  it("ignores results that arrive after dispose", async () => {
    const { world, mesher, meshes } = setup();
    world.set({ ...at(0, 0, 0), color: 0 });
    meshes.update();
    meshes.dispose();
    await mesher.finish();
    meshes.update();
    expect(meshes.count).toBe(0);
  });
});
