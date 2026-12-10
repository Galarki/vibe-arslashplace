"use client";

/**
 * The /map page: a full-screen OpenLayers map (created by MapController) with
 * a small HUD on top, styled like the game's HUD.
 *
 * Links to the game are plain <a> tags on purpose: the game and the map are
 * two heavy imperative apps (WebGL / OpenLayers), and a full page load makes
 * each start fresh from its `?at=` instead of being kept hidden by Next's
 * client-side navigation.
 */
import "ol/ol.css";
import { useEffect, useRef, useState } from "react";
import { defaultSocketUrl } from "@/lib/socket";
import { useStore } from "@/lib/store";
import { MapController } from "@/lib/map/MapController";
import { formatAt, playUrl } from "@/lib/map/links";
import { DEFAULT_SPAWN, parseSpawn } from "@/engine/spawn";

const panel = "pointer-events-auto rounded-xl bg-zinc-900/75 text-zinc-50 shadow-lg backdrop-blur";
// Its own background: adding bg-red to `panel` would clash with its bg-zinc.
const alertPanel = "pointer-events-auto rounded-xl bg-red-600/90 text-zinc-50 shadow-lg backdrop-blur";
const button = "rounded-lg px-3 py-1.5 font-semibold";

const STATUS_LABEL: Record<string, string> = {
  connecting: "Connecting…",
  authenticating: "Signing in…",
  needs_username: "No username yet",
  ready: "Online",
  reconnecting: "Reconnecting…",
};

export default function MapView() {
  const mapRef = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<MapController | null>(null);

  useEffect(() => {
    const center = parseSpawn(new URLSearchParams(location.search).get("at")) ?? DEFAULT_SPAWN;
    const instance = new MapController(mapRef.current!, { center, socketUrl: defaultSocketUrl() });
    // Created imperatively (OpenLayers needs the DOM), then handed to the HUD.
    setMap(instance);
    return () => instance.dispose();
  }, []);

  return (
    <div className="fixed inset-0 overflow-hidden bg-zinc-200">
      <div ref={mapRef} className="absolute inset-0" />
      {map && <MapHud map={map} />}
    </div>
  );
}

function MapHud({ map }: { map: MapController }) {
  const { status, username, voxelsShown, players, center, picked, locating, locationError } = useStore(map.state);

  // Hide the location error after a few seconds.
  useEffect(() => {
    if (!locationError) return;
    const timer = setTimeout(() => map.clearLocationError(), 4000);
    return () => clearTimeout(timer);
  }, [locationError, map]);

  return (
    // The HUD sits above the map but lets clicks through, except on its panels.
    // OpenLayers' zoom buttons are top-left, so our panels go top-right.
    <div className="pointer-events-none absolute inset-0 flex flex-col justify-between p-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))] text-sm">
      <div className="flex flex-col items-end gap-2">
        <div className={`${panel} px-3 py-2`}>
          <div className="flex items-center gap-2 font-semibold">
            <span
              className={`h-2 w-2 rounded-full ${status === "ready" ? "bg-emerald-400" : "animate-pulse bg-amber-400"}`}
            />
            {status === "ready" ? (username ?? "Online") : STATUS_LABEL[status]}
            <a href={playUrl(center)} className="ml-2 rounded-md bg-white/10 px-2 py-0.5 hover:bg-white/20">
              Play
            </a>
          </div>
          <div className="mt-0.5 font-mono text-xs text-zinc-300">{formatAt(center).replace(",", ", ")}</div>
          {players > 0 && (
            <div className="mt-0.5 text-xs text-zinc-300">
              {players} {players === 1 ? "player" : "players"} in view
            </div>
          )}
          {status === "needs_username" && (
            <p className="mt-1 max-w-56 text-xs text-zinc-300">
              <a href={playUrl(center)} className="font-semibold text-emerald-300 underline">
                Pick a username in the game first
              </a>{" "}
              to see voxels and players here.
            </p>
          )}
        </div>
        <button onClick={() => map.locate()} disabled={locating} className={`${panel} ${button} disabled:opacity-60`}>
          {locating ? "Locating…" : "My location"}
        </button>
      </div>

      <div className="flex flex-col items-center gap-2">
        {locationError && (
          <div className={`${alertPanel} px-4 py-2`} role="alert">
            {locationError}
          </div>
        )}
        {!voxelsShown && <div className={`${panel} px-4 py-2`}>Zoom in to see voxels</div>}
        {picked && (
          <div className={`${panel} flex items-center gap-3 py-2 pr-2 pl-4`}>
            <span className="font-mono text-xs">{formatAt(picked).replace(",", ", ")}</span>
            <a href={playUrl(picked)} className={`${button} bg-emerald-500 text-zinc-900`}>
              Play here
            </a>
            <button onClick={() => map.clearPicked()} aria-label="Close" className={`${button} hover:bg-white/10`}>
              ✕
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
