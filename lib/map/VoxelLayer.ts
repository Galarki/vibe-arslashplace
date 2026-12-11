/**
 * The voxel overlay: an OpenLayers layer that draws every column's 16×16
 * picture (from the rasteriser) at the column's exact spot on the map.
 *
 * It is one ImageCanvas layer rather than ~600 separate image layers.
 * Whenever OpenLayers needs a new picture (the view moved past the last one,
 * or something changed), it calls our canvas function, which draws all
 * column pictures that fall inside the requested area. Each one is scaled up
 * without smoothing, so at high zoom a voxel is a crisp square.
 */
import ImageLayer from "ol/layer/Image";
import ImageCanvasSource from "ol/source/ImageCanvas";
import { parseColumnKey } from "@/shared/chunks";
import { columnExtent, columnPixelRect, type Extent } from "./grid";
import { RASTER_SIZE } from "./raster";

export class VoxelLayer {
  readonly layer: ImageLayer<ImageCanvasSource>;
  readonly #source: ImageCanvasSource;
  /** Column key -> its 16×16 picture. */
  readonly #pictures = new Map<string, HTMLCanvasElement>();
  #redrawQueued = false;

  constructor() {
    this.#source = new ImageCanvasSource({
      canvasFunction: (extent, resolution, pixelRatio, size) =>
        this.#draw(extent as Extent, resolution, pixelRatio, size),
      // Nearest-neighbour when OpenLayers scales our canvas (while zooming).
      interpolate: false,
    });
    this.layer = new ImageLayer({ source: this.#source });
  }

  get count() {
    return this.#pictures.size;
  }

  /** Sets (or replaces) a column's picture from its RGBA pixels. */
  setColumn(key: string, rgba: Uint8ClampedArray) {
    let picture = this.#pictures.get(key);
    if (!picture) {
      picture = document.createElement("canvas");
      picture.width = picture.height = RASTER_SIZE;
      this.#pictures.set(key, picture);
    }
    // ImageData wants a plain ArrayBuffer-backed array; ours always is.
    const pixels = new ImageData(rgba as Uint8ClampedArray<ArrayBuffer>, RASTER_SIZE, RASTER_SIZE);
    picture.getContext("2d")!.putImageData(pixels, 0, 0);
    this.#queueRedraw();
  }

  removeColumn(key: string) {
    if (this.#pictures.delete(key)) this.#queueRedraw();
  }

  /** Many columns can change in one go; redraw once per frame at most. */
  #queueRedraw() {
    if (this.#redrawQueued) return;
    this.#redrawQueued = true;
    requestAnimationFrame(() => {
      this.#redrawQueued = false;
      this.#source.changed(); // makes OpenLayers ask for a new canvas
    });
  }

  #draw(extent: Extent, resolution: number, pixelRatio: number, size: number[]): HTMLCanvasElement {
    // A fresh canvas each time: OpenLayers may still be showing the previous one.
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(size[0]);
    canvas.height = Math.round(size[1]);
    const ctx = canvas.getContext("2d")!;
    ctx.imageSmoothingEnabled = false;

    for (const [key, picture] of this.#pictures) {
      const column = parseColumnKey(key);
      const [minX, minY, maxX, maxY] = columnExtent(column);
      if (maxX < extent[0] || minX > extent[2] || maxY < extent[1] || minY > extent[3]) continue;
      const r = columnPixelRect(column, extent, resolution, pixelRatio);
      ctx.drawImage(picture, r.x, r.y, r.width, r.height);
    }
    return canvas;
  }

  dispose() {
    this.#pictures.clear();
    this.#source.dispose();
    this.layer.dispose();
  }
}
