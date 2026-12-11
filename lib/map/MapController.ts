/**
 * Ties the map page together: the OpenLayers map, the GameSocket, the map's
 * voxel store (MapWorld), the minimap worker and the layers on top of the
 * street map. It is to the map what engine/Game.ts is to the 3D view.
 *
 * - Subscribes to the chunk columns in view, but only when zoomed in enough
 *   (at most MAX_MAP_COLUMNS). Zoomed out further, it drops them all and the
 *   page shows "zoom in to see voxels".
 * - Column snapshots and voxel events update MapWorld; every changed column
 *   is rasterised (in the worker) and its picture handed to the VoxelLayer.
 * - Other players come and go via player:join/pose/leave.
 * - It never sends a pose, so someone looking at the map never shows up as a
 *   player for others.
 *
 * Because the map's projection (EPSG:3857) *is* our world grid, no
 * conversions are needed: a voxel at (x, z) covers the map square
 * x…x+1, -(z+1)…-z.
 *
 * React reads `state` (a Store) and calls the public methods.
 */
import Feature from "ol/Feature";
import OlMap from "ol/Map";
import View from "ol/View";
import Point from "ol/geom/Point";
import TileLayer from "ol/layer/Tile";
import VectorLayer from "ol/layer/Vector";
import { unByKey } from "ol/Observable";
import OSM from "ol/source/OSM";
import VectorSource from "ol/source/Vector";
import { Circle, Fill, Stroke, Style } from "ol/style";
import { columnKey, voxelToColumn } from "@/shared/chunks";
import { lonLatToMercator, mercatorToLonLat, type LonLat } from "@/shared/coords";
import { GameSocket, type SocketStatus } from "@/lib/socket";
import { Store } from "@/lib/store";
import { columnsInExtent, type Extent } from "./grid";
import { MapWorld } from "./MapWorld";
import { PlayerLayer } from "./PlayerLayer";
import { createRasteriser, type Rasteriser } from "./RasterWorkers";
import { ViewColumns } from "./ViewColumns";
import { VoxelLayer } from "./VoxelLayer";

/**
 * Most columns the map subscribes to at once. The server allows 1024 per
 * client (MAX_COLUMNS_PER_CLIENT); this leaves room and keeps the first load
 * quick. On a phone it means voxels show from about zoom 18.
 */
export const MAX_MAP_COLUMNS = 600;
/** Extra columns loaded around the visible area, so small pans are instant. */
const MARGIN_COLUMNS = 1;
/** Zoom the map opens at: a voxel is a few pixels wide. */
const START_ZOOM = 19;
/** OSM tiles stop at 19; past that OpenLayers scales them up, voxels get big. */
const MAX_ZOOM = 23;

export interface MapState {
  status: SocketStatus;
  username: string | null;
  /** False while zoomed out too far to load voxels. */
  voxelsShown: boolean;
  /** Columns currently subscribed to. */
  columns: number;
  /** Other players in view. */
  players: number;
  /** Centre of the view (for the "back to the game" link). */
  center: LonLat;
  /** Where the user clicked, offered as a "play here" spot. */
  picked: LonLat | null;
  locating: boolean;
  locationError: string | null;
}

export interface MapOptions {
  center: LonLat;
  socketUrl: string;
}

const PICKED_STYLE = new Style({
  image: new Circle({
    radius: 7,
    fill: new Fill({ color: "#fafafa" }),
    stroke: new Stroke({ color: "#18181b", width: 3 }),
  }),
});

const ME_STYLE = new Style({
  image: new Circle({
    radius: 8,
    fill: new Fill({ color: "#1e88e5" }),
    stroke: new Stroke({ color: "#ffffff", width: 3 }),
  }),
});

const LOCATION_ERRORS: Record<number, string> = {
  1: "Location permission was denied.",
  2: "Your location is not available right now.",
  3: "Finding your location took too long.",
};

export class MapController {
  readonly state: Store<MapState>;

  readonly #map: OlMap;
  readonly #socket: GameSocket;
  readonly #world = new MapWorld();
  readonly #rasteriser: Rasteriser;
  readonly #columns = new ViewColumns();
  readonly #voxels = new VoxelLayer();
  readonly #players = new PlayerLayer();
  /** The clicked spot and "my location" markers. */
  readonly #picked = new Feature<Point>();
  readonly #me = new Feature<Point>();
  /** Latest raster job per column, so a slow old result can't overwrite a newer one. */
  readonly #versions = new Map<string, number>();
  readonly #cleanup: (() => void)[] = [];
  #disposed = false;

  constructor(target: HTMLElement, { center, socketUrl }: MapOptions) {
    this.state = new Store<MapState>({
      status: "connecting",
      username: null,
      voxelsShown: true,
      columns: 0,
      players: 0,
      center,
      picked: null,
      locating: false,
      locationError: null,
    });

    this.#picked.setStyle(PICKED_STYLE);
    this.#me.setStyle(ME_STYLE);
    const markers = new VectorLayer({ source: new VectorSource({ features: [this.#picked, this.#me] }), zIndex: 20 });

    const { x, y } = lonLatToMercator(center);
    this.#map = new OlMap({
      target,
      layers: [new TileLayer({ source: new OSM() }), this.#voxels.layer, this.#players.layer, markers],
      view: new View({
        center: [x, y],
        zoom: START_ZOOM,
        maxZoom: MAX_ZOOM,
        // The voxel grid is north-up; rotating the map would only confuse.
        enableRotation: false,
      }),
    });

    const keys = [
      this.#map.on("moveend", () => this.#viewChanged()),
      this.#map.on("singleclick", (e) => this.#pick(e.coordinate)),
    ];
    this.#cleanup.push(() => unByKey(keys));

    this.#rasteriser = createRasteriser();
    this.#socket = new GameSocket({ url: socketUrl });
    this.#listen();
    this.#socket.connect();
  }

  // --- Public API (used by MapView) -----------------------------------------------

  /** Centres the map on the device's GPS position and marks it. */
  locate() {
    if (!("geolocation" in navigator)) {
      this.state.set({ locationError: "This browser can't share its location." });
      return;
    }
    if (!window.isSecureContext) {
      this.state.set({ locationError: "Location only works over https (or on localhost)." });
      return;
    }
    this.state.set({ locating: true, locationError: null });
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        if (this.#disposed) return;
        const { x, y } = lonLatToMercator({ lon: coords.longitude, lat: coords.latitude });
        this.#me.setGeometry(new Point([x, y]));
        const view = this.#map.getView();
        view.animate({ center: [x, y], zoom: Math.max(view.getZoom() ?? START_ZOOM, START_ZOOM), duration: 600 });
        this.state.set({ locating: false });
      },
      (error) => {
        if (this.#disposed) return;
        this.state.set({ locating: false, locationError: LOCATION_ERRORS[error.code] ?? error.message });
      },
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 10_000 },
    );
  }

  clearPicked() {
    this.#picked.setGeometry(undefined);
    this.state.set({ picked: null });
  }

  clearLocationError() {
    this.state.set({ locationError: null });
  }

  dispose() {
    this.#disposed = true;
    this.#cleanup.forEach((fn) => fn());
    this.#socket.close();
    this.#rasteriser.dispose();
    this.#map.setTarget(undefined);
    this.#voxels.dispose();
    this.#players.dispose();
    this.#map.dispose();
  }

  // --- Network --------------------------------------------------------------------

  #listen() {
    const s = this.#socket;
    this.#cleanup.push(
      s.onStatus((status) => {
        // A new connection starts with nobody in view.
        this.#players.clear();
        this.state.set({ status, players: 0 });
      }),
      s.on("welcome", (m) => this.state.set({ username: m.user.username })),
      s.on("player:join", (m) => {
        this.#players.join(m.id, m.username, m.pose);
        this.state.set({ players: this.#players.count });
      }),
      s.on("player:pose", (m) => this.#players.move(m.id, m.pose)),
      s.on("player:leave", (m) => {
        this.#players.leave(m.id);
        this.state.set({ players: this.#players.count });
      }),
      // Columns we've dropped can still arrive (sent before the server saw our
      // unsubscribe, or an echo of a voxel event), so check before storing.
      s.on("column", (m) => {
        if (this.#columns.has(m)) this.#redraw(this.#world.loadColumn(m.cx, m.cz, m.voxels));
      }),
      s.on("voxel", (m) => {
        if (!this.#columns.has(voxelToColumn(m))) return;
        const key = m.action === "place" ? this.#world.set(m) : this.#world.remove(m);
        if (key) this.#redraw(key);
      }),
    );
  }

  // --- Voxel overlay ----------------------------------------------------------------

  /** Called after every pan/zoom: subscribe to what's in view, drop the rest. */
  #viewChanged() {
    const size = this.#map.getSize();
    if (!size) return;
    const view = this.#map.getView();
    const extent = view.calculateExtent(size) as Extent;
    const wanted = columnsInExtent(extent, MAX_MAP_COLUMNS, MARGIN_COLUMNS);
    const { add, remove } = this.#columns.update(wanted);

    for (const c of remove) {
      const key = columnKey(c);
      this.#world.unloadColumn(key);
      this.#versions.delete(key);
      this.#voxels.removeColumn(key);
    }
    this.#socket.unsubscribe(remove);
    this.#socket.subscribe(add);

    const [cx, cy] = view.getCenter() ?? [0, 0];
    this.state.set({
      voxelsShown: wanted !== null,
      columns: this.#columns.size,
      center: mercatorToLonLat({ x: cx, y: cy }),
    });
  }

  /** Re-rasterises a column and shows the new picture when it's ready. */
  #redraw(key: string) {
    const version = (this.#versions.get(key) ?? 0) + 1;
    this.#versions.set(key, version);
    this.#rasteriser
      .raster(this.#world.voxels(key))
      .then((rgba) => {
        // Dropped meanwhile, or a newer picture is on its way.
        if (this.#versions.get(key) !== version || !this.#world.has(key)) return;
        this.#voxels.setColumn(key, rgba);
      })
      .catch(() => {}); // only rejects when disposed
  }

  // --- Clicking -------------------------------------------------------------------

  #pick([x, y]: number[]) {
    this.#picked.setGeometry(new Point([x, y]));
    this.state.set({ picked: mercatorToLonLat({ x, y }) });
  }
}
