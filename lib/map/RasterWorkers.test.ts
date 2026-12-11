import { afterEach, describe, expect, it, vi } from "vitest";
import { columnCell, rasterColumn, type ColumnVoxels } from "./raster";
import { InlineRasteriser, WorkerRasteriser, type RasterRequest } from "./RasterWorkers";

/** Stand-in for a Worker: records messages, the test decides when to reply. */
class FakeWorker {
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  received: RasterRequest[] = [];
  terminated = false;
  postMessage(msg: RasterRequest) {
    this.received.push(msg);
  }
  terminate() {
    this.terminated = true;
  }
  reply() {
    const req = this.received.shift()!;
    this.onmessage?.({ data: { id: req.id, rgba: rasterColumn(req) } } as MessageEvent);
  }
  crash() {
    this.onerror?.({ message: "boom" } as ErrorEvent);
  }
}

function voxels(color: number): ColumnVoxels {
  return { cells: Uint16Array.of(columnCell(0, 0, 0)), colors: Uint8Array.of(color) };
}

function setup() {
  const worker = new FakeWorker();
  return { worker, rasteriser: new WorkerRasteriser(worker as unknown as Worker) };
}

afterEach(() => vi.restoreAllMocks());

describe("WorkerRasteriser", () => {
  it("sends jobs to the worker and resolves each with its own result", async () => {
    const { worker, rasteriser } = setup();
    const a = rasteriser.raster(voxels(0));
    const b = rasteriser.raster(voxels(3));
    expect(worker.received).toHaveLength(2);
    expect(rasteriser.busy).toBe(2);
    worker.reply();
    worker.reply();
    expect(await a).toEqual(rasterColumn(voxels(0)));
    expect(await b).toEqual(rasterColumn(voxels(3)));
    expect(rasteriser.busy).toBe(0);
  });

  it("finishes open jobs on the main thread when the worker crashes, and stays there", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { worker, rasteriser } = setup();
    const a = rasteriser.raster(voxels(5));
    worker.crash();
    expect(worker.terminated).toBe(true);
    expect(await a).toEqual(rasterColumn(voxels(5)));
    expect(await rasteriser.raster(voxels(6))).toEqual(rasterColumn(voxels(6)));
    expect(worker.received).toHaveLength(1); // nothing new sent to the dead worker
  });

  it("rejects open jobs when disposed", async () => {
    const { worker, rasteriser } = setup();
    const a = rasteriser.raster(voxels(1));
    rasteriser.dispose();
    expect(worker.terminated).toBe(true);
    await expect(a).rejects.toThrow("disposed");
  });
});

describe("InlineRasteriser", () => {
  it("rasterises straight away", async () => {
    expect(await new InlineRasteriser().raster(voxels(2))).toEqual(rasterColumn(voxels(2)));
  });
});
