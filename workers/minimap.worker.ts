/**
 * Web Worker that draws the map's column pictures, off the main thread.
 *
 * Messages in:  { id, cells, colors }   (see lib/map/RasterWorkers.ts)
 * Messages out: { id, rgba }
 *
 * The RGBA pixels are *transferred* back (moved, not copied).
 */
import { rasterColumn } from "@/lib/map/raster";
import type { RasterRequest, RasterResponse } from "@/lib/map/RasterWorkers";

// A worker's global scope isn't a Window; this is all we need from it.
const worker = self as unknown as {
  onmessage: ((e: MessageEvent<RasterRequest>) => void) | null;
  postMessage(message: RasterResponse, transfer: Transferable[]): void;
};

worker.onmessage = ({ data: { id, cells, colors } }) => {
  const rgba = rasterColumn({ cells, colors });
  worker.postMessage({ id, rgba }, [rgba.buffer]);
};
