/**
 * Web Worker that turns padded chunks into mesh data, off the main thread.
 *
 * Messages in:  { id, padded }        (see engine/world/MeshWorkers.ts)
 * Messages out: { id, mesh }
 *
 * The mesh's typed arrays are *transferred* back (moved, not copied), so
 * handing them to the main thread costs nothing.
 */
import { meshChunk } from "@/engine/world/mesher";
import type { MeshRequest, MeshResponse } from "@/engine/world/MeshWorkers";

// A worker's global scope isn't a Window; this is all we need from it.
const worker = self as unknown as {
  onmessage: ((e: MessageEvent<MeshRequest>) => void) | null;
  postMessage(message: MeshResponse, transfer: Transferable[]): void;
};

worker.onmessage = ({ data: { id, padded } }) => {
  const mesh = meshChunk(padded);
  worker.postMessage({ id, mesh }, [
    mesh.positions.buffer,
    mesh.normals.buffer,
    mesh.colors.buffer,
    mesh.indices.buffer,
  ]);
};
