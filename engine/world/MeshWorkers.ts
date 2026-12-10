/**
 * A small pool of mesher Web Workers.
 *
 * `mesh(padded)` returns a Promise with the mesh data. Jobs go to the worker
 * with the fewest jobs in flight. Several workers can mesh chunks in parallel,
 * so results may come back in a different order than they were asked for;
 * ChunkMeshes deals with that.
 *
 * If workers aren't available (or one crashes), meshing falls back to the
 * main thread. Slower, but the game keeps working.
 */
import { meshChunk, type MeshData } from "./mesher";

export interface MeshRequest {
  id: number;
  padded: Uint8Array;
}

export interface MeshResponse {
  id: number;
  mesh: MeshData;
}

export interface Mesher {
  mesh(padded: Uint8Array): Promise<MeshData>;
  /** Jobs handed out but not finished yet. */
  readonly busy: number;
  /** How many jobs it can usefully run at once (more just queue up). */
  readonly capacity: number;
  dispose(): void;
}

/** Meshes on the calling thread. Used in tests and as the fallback. */
export class InlineMesher implements Mesher {
  readonly busy = 0;
  readonly capacity = 4;
  mesh(padded: Uint8Array) {
    return Promise.resolve(meshChunk(padded));
  }
  dispose() {}
}

interface Job {
  padded: Uint8Array;
  resolve: (mesh: MeshData) => void;
  reject: (error: unknown) => void;
}

/** Jobs kept queued per worker, so it never sits idle waiting for the next. */
const JOBS_PER_WORKER = 3;

export class WorkerMesher implements Mesher {
  readonly #workers: { worker: Worker; jobs: Map<number, Job> }[] = [];
  #nextId = 1;
  #broken = false;

  constructor(count: number, create: () => Worker) {
    for (let i = 0; i < count; i++) {
      const worker = create();
      const slot = { worker, jobs: new Map<number, Job>() };
      worker.onmessage = ({ data }: MessageEvent<MeshResponse>) => {
        const job = slot.jobs.get(data.id);
        if (!job) return;
        slot.jobs.delete(data.id);
        job.resolve(data.mesh);
      };
      worker.onerror = (event) => {
        console.error("Mesher worker failed, meshing on the main thread from now on", event.message);
        this.#fallBack();
      };
      this.#workers.push(slot);
    }
  }

  get busy() {
    return this.#workers.reduce((n, w) => n + w.jobs.size, 0);
  }

  get capacity() {
    return this.#workers.length * JOBS_PER_WORKER;
  }

  mesh(padded: Uint8Array): Promise<MeshData> {
    if (this.#broken || this.#workers.length === 0) return Promise.resolve(meshChunk(padded));

    return new Promise((resolve, reject) => {
      const slot = this.#workers.reduce((a, b) => (b.jobs.size < a.jobs.size ? b : a));
      const id = this.#nextId++;
      slot.jobs.set(id, { padded, resolve, reject });
      // padded is copied, not transferred: it's small (~6 KB) and we keep it
      // in case the worker dies and the job has to be redone here.
      const request: MeshRequest = { id, padded };
      slot.worker.postMessage(request);
    });
  }

  dispose() {
    for (const { worker, jobs } of this.#workers) {
      worker.terminate();
      for (const job of jobs.values()) job.reject(new Error("Mesher disposed"));
      jobs.clear();
    }
    this.#workers.length = 0;
  }

  /** Finish outstanding jobs on the main thread and stop using workers. */
  #fallBack() {
    if (this.#broken) return;
    this.#broken = true;
    for (const { worker, jobs } of this.#workers) {
      worker.terminate();
      for (const job of jobs.values()) {
        try {
          job.resolve(meshChunk(job.padded));
        } catch (err) {
          job.reject(err);
        }
      }
      jobs.clear();
    }
  }
}

/** Workers in the browser; inline meshing where there are none (tests, old browsers). */
export function createMesher(): Mesher {
  if (typeof Worker === "undefined") return new InlineMesher();
  // Leave a core for the main thread; more than 4 workers doesn't help here.
  const count = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1));
  try {
    return new WorkerMesher(
      count,
      // Turbopack spots this exact pattern and bundles the worker file. It
      // always starts it as a classic worker, so `{ type: "module" }` would
      // be ignored and is left out.
      () => new Worker(new URL("../../workers/mesher.worker.ts", import.meta.url)),
    );
  } catch (err) {
    console.error("Could not start mesher workers, meshing on the main thread", err);
    return new InlineMesher();
  }
}
