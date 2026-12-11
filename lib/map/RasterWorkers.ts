/**
 * Runs the column rasteriser (raster.ts) in a Web Worker, so a burst of
 * column snapshots (when the map first loads ~600 columns) doesn't stall
 * panning.
 *
 * One worker is enough: a 16×16 picture takes microseconds, the point is just
 * to keep the work off the main thread. A single worker also answers in the
 * order it was asked, which keeps things simple.
 *
 * If workers aren't available (or the worker crashes), it falls back to the
 * main thread, like engine/world/MeshWorkers.ts.
 */
import { rasterColumn, type ColumnVoxels } from "./raster";

export interface RasterRequest extends ColumnVoxels {
  id: number;
}

export interface RasterResponse {
  id: number;
  rgba: Uint8ClampedArray;
}

export interface Rasteriser {
  /** Resolves with the column's 16×16 RGBA pixels. */
  raster(voxels: ColumnVoxels): Promise<Uint8ClampedArray>;
  dispose(): void;
}

/** Rasterises on the calling thread. Used in tests and as the fallback. */
export class InlineRasteriser implements Rasteriser {
  raster(voxels: ColumnVoxels) {
    return Promise.resolve(rasterColumn(voxels));
  }
  dispose() {}
}

interface Job {
  voxels: ColumnVoxels;
  resolve: (rgba: Uint8ClampedArray) => void;
  reject: (error: unknown) => void;
}

export class WorkerRasteriser implements Rasteriser {
  #worker: Worker | null;
  #jobs = new Map<number, Job>();
  #nextId = 1;

  constructor(worker: Worker) {
    this.#worker = worker;
    worker.onmessage = ({ data }: MessageEvent<RasterResponse>) => {
      const job = this.#jobs.get(data.id);
      if (!job) return;
      this.#jobs.delete(data.id);
      job.resolve(data.rgba);
    };
    worker.onerror = (event) => {
      console.error("Minimap worker failed, rasterising on the main thread from now on", event.message);
      this.#fallBack();
    };
  }

  /** Jobs sent to the worker that haven't come back yet. */
  get busy() {
    return this.#jobs.size;
  }

  raster(voxels: ColumnVoxels): Promise<Uint8ClampedArray> {
    const worker = this.#worker;
    if (!worker) return Promise.resolve(rasterColumn(voxels));

    return new Promise((resolve, reject) => {
      const id = this.#nextId++;
      this.#jobs.set(id, { voxels, resolve, reject });
      // Copied, not transferred: the arrays are small, and we keep them in
      // case the worker dies and the job has to be redone here.
      const request: RasterRequest = { id, ...voxels };
      worker.postMessage(request);
    });
  }

  dispose() {
    this.#worker?.terminate();
    this.#worker = null;
    for (const job of this.#jobs.values()) job.reject(new Error("Rasteriser disposed"));
    this.#jobs.clear();
  }

  /** Finish outstanding jobs on the main thread and stop using the worker. */
  #fallBack() {
    this.#worker?.terminate();
    this.#worker = null;
    for (const job of this.#jobs.values()) {
      try {
        job.resolve(rasterColumn(job.voxels));
      } catch (err) {
        job.reject(err);
      }
    }
    this.#jobs.clear();
  }
}

/** A worker in the browser; inline rasterising where there is none (tests, old browsers). */
export function createRasteriser(): Rasteriser {
  if (typeof Worker === "undefined") return new InlineRasteriser();
  try {
    // Turbopack spots this exact pattern and bundles the worker file. It
    // always starts it as a classic worker, so `{ type: "module" }` is left out.
    return new WorkerRasteriser(new Worker(new URL("../../workers/minimap.worker.ts", import.meta.url)));
  } catch (err) {
    console.error("Could not start the minimap worker, rasterising on the main thread", err);
    return new InlineRasteriser();
  }
}
