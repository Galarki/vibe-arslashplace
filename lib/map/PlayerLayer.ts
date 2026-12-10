/**
 * Other players on the map: a dot in their avatar colour with their name
 * next to it, moved whenever a new pose arrives (about 10 times a second).
 *
 * Players are keyed by connection `id` (see player:join in shared/protocol.ts),
 * so the same user in two tabs shows up twice.
 */
import Feature from "ol/Feature";
import Point from "ol/geom/Point";
import VectorLayer from "ol/layer/Vector";
import VectorSource from "ol/source/Vector";
import { Circle, Fill, Stroke, Style, Text } from "ol/style";
import type { Pose } from "@/shared/protocol";
import { markerColor, poseToMercator } from "./players";

function markerStyle(username: string): Style {
  return new Style({
    image: new Circle({
      radius: 7,
      fill: new Fill({ color: markerColor(username) }),
      stroke: new Stroke({ color: "#ffffff", width: 2 }),
    }),
    text: new Text({
      text: username,
      offsetY: -17,
      font: "600 13px system-ui, sans-serif",
      fill: new Fill({ color: "#ffffff" }),
      stroke: new Stroke({ color: "rgba(24, 24, 27, 0.85)", width: 4 }),
    }),
  });
}

export class PlayerLayer {
  readonly layer: VectorLayer<VectorSource<Feature<Point>>>;
  readonly #source = new VectorSource<Feature<Point>>();
  readonly #players = new Map<number, Feature<Point>>();

  constructor() {
    // Markers stay the same size at every zoom; keep them above the voxels.
    this.layer = new VectorLayer({ source: this.#source, zIndex: 10 });
  }

  get count() {
    return this.#players.size;
  }

  join(id: number, username: string, pose: Pose) {
    this.leave(id); // a re-join replaces the old marker
    const feature = new Feature(new Point(poseToMercator(pose)));
    feature.setStyle(markerStyle(username));
    this.#players.set(id, feature);
    this.#source.addFeature(feature);
  }

  move(id: number, pose: Pose) {
    this.#players.get(id)?.getGeometry()?.setCoordinates(poseToMercator(pose));
  }

  leave(id: number) {
    const feature = this.#players.get(id);
    if (!feature) return;
    this.#players.delete(id);
    this.#source.removeFeature(feature);
  }

  clear() {
    this.#players.clear();
    this.#source.clear();
  }

  dispose() {
    this.clear();
    this.layer.dispose();
  }
}
