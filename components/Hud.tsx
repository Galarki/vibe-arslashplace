"use client";

import { useEffect, useRef, useState } from "react";
import { PALETTE } from "@/shared/palette";
import { USERNAME_MAX, USERNAME_MIN, USERNAME_PATTERN } from "@/shared/protocol";
import type { ARState, Game } from "@/engine/Game";
import { useStore } from "@/lib/store";
import { mapUrl } from "@/lib/map/links";
import { install, installState } from "@/lib/pwa";

const surface = "rounded-xl bg-zinc-900/75 text-zinc-50 shadow-lg backdrop-blur";
const panel = `pointer-events-auto ${surface}`;
const button = "rounded-lg px-3 py-1.5 font-medium hover:bg-white/10 active:bg-white/20";
/**
 * In AR, taps on elements with this attribute are HUD taps, not "place a
 * voxel here" taps (see AR_UI_SELECTOR in engine/xr/ARSession.ts).
 */
const arUi = { "data-ar-ui": true };

const STATUS_LABEL: Record<string, string> = {
  connecting: "Connecting…",
  authenticating: "Signing in…",
  needs_username: "Pick a username",
  ready: "Online",
  reconnecting: "Reconnecting…",
};

export default function Hud({ game }: { game: Game }) {
  const state = useStore(game.state);
  const { canInstall } = useStore(installState);
  const { status, username, mode, color, target, error, stats, players, ar, online, cooldownEndsAt } = state;
  const cooldownLeft = useTimeLeft(cooldownEndsAt);
  // In AR this element is shown on top of the camera image (WebXR DOM overlay).
  const rootRef = useRef<HTMLDivElement>(null);

  // Hide the error toast after a few seconds.
  useEffect(() => {
    if (!error) return;
    const timer = setTimeout(() => game.state.set({ error: null }), 3500);
    return () => clearTimeout(timer);
  }, [error, game]);

  return (
    <div
      ref={rootRef}
      className="pointer-events-none absolute inset-0 flex flex-col justify-between p-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] text-sm"
    >
      {/* Top: status and position */}
      <div className="flex items-start justify-between gap-2">
        <div className={`${panel} px-3 py-2`} {...arUi}>
          <div className="flex items-center gap-2 font-semibold">
            <span
              className={`h-2 w-2 rounded-full ${status === "ready" ? "bg-emerald-400" : "animate-pulse bg-amber-400"}`}
            />
            {status === "ready" && username ? username : STATUS_LABEL[status]}
          </div>
          <div className="mt-0.5 font-mono text-xs text-zinc-300">
            {target.lonLat.lat.toFixed(5)}, {target.lonLat.lon.toFixed(5)}
          </div>
          {players > 0 && (
            <div className="mt-0.5 text-xs text-zinc-300">
              {players} {players === 1 ? "player" : "players"} nearby
            </div>
          )}
          {ar.active && <ArReadout ar={ar} />}
        </div>
        <div className="flex flex-col items-end gap-2">
          {!ar.active && (
            <div className="flex items-start gap-2">
              <div className={`${panel} hidden px-3 py-2 font-mono text-xs text-zinc-300 sm:block`}>
                {stats.fps} fps · {stats.columns} columns · {stats.chunks} chunks
                {stats.pending > 0 && ` · ${stats.pending} queued`}
              </div>
              {/* A plain <a>: a full page load, so the map starts fresh at ?at= (see MapView.tsx). */}
              <a href={mapUrl(target.lonLat)} className={`${panel} px-3 py-2 font-semibold`}>
                Map
              </a>
              {canInstall && (
                // Only shown when Chrome says the app can be installed (see lib/pwa.ts).
                <button onClick={() => void install()} className={`${panel} px-3 py-2 font-semibold`}>
                  Install
                </button>
              )}
            </div>
          )}
          {ar.supported && !ar.active && (
            <button
              onClick={() => game.enterAR(rootRef.current!)}
              className={`${panel} px-4 py-2 font-semibold hover:bg-zinc-800/80`}
            >
              Enter AR
            </button>
          )}
          {ar.active && (
            <button onClick={() => game.exitAR()} className={`${panel} px-4 py-2 font-semibold`} {...arUi}>
              Exit AR
            </button>
          )}
          {!ar.active && ar.message && <div className={`${panel} max-w-56 px-3 py-2 text-xs`}>{ar.message}</div>}
        </div>
      </div>

      <ConnectionBanner status={status} online={online} />

      {error && (
        // Not `panel`: its dark background would compete with the red one.
        <div className="pointer-events-auto self-center rounded-xl bg-red-600/90 px-4 py-2 text-zinc-50 shadow-lg" role="alert" {...arUi}>
          {error.message}
        </div>
      )}

      {ar.active && <ArCrosshair message={ar.message} />}

      {status === "needs_username" && <UsernameDialog onSubmit={(name) => game.claim(name)} />}

      {/* Bottom: (AR calibration and floor re-scan,) mode toggle and palette */}
      <div className="flex flex-col items-center gap-2">
        {ar.active && (
          <div className={`${panel} flex gap-1 p-1`} {...arUi}>
            {/* The compass is only roughly right: let the player turn the world into line. */}
            <button onClick={() => game.rotateAR(5)} className={button} aria-label="Turn world left 5 degrees">
              ⟲ 5°
            </button>
            <button onClick={() => game.recenterAR()} className={button}>
              Recenter
            </button>
            <button onClick={() => game.rotateAR(-5)} className={button} aria-label="Turn world right 5 degrees">
              5° ⟳
            </button>
            {/* The floor height is measured; if it looks wrong, measure it again. */}
            <button onClick={() => game.rescanFloorAR()} className={button} aria-label="Re-scan floor">
              Floor
            </button>
          </div>
        )}
        {cooldownLeft > 0 && (
          <div className={`${surface} px-3 py-1 font-mono text-xs`} role="status">
            Next edit in {(cooldownLeft / 1000).toFixed(1)} s
          </div>
        )}
        <div className={`${panel} flex gap-1 p-1`} role="radiogroup" aria-label="Mode" {...arUi}>
          {(["place", "delete"] as const).map((m) => (
            <button
              key={m}
              role="radio"
              aria-checked={mode === m}
              onClick={() => game.setMode(m)}
              className={`rounded-lg px-4 py-1.5 font-medium capitalize ${
                mode === m ? (m === "delete" ? "bg-red-500" : "bg-zinc-50 text-zinc-900") : "hover:bg-white/10"
              }`}
            >
              {m}
            </button>
          ))}
        </div>
        <div className={`${panel} grid grid-cols-8 gap-1.5 p-2`} role="radiogroup" aria-label="Colour" {...arUi}>
          {PALETTE.map((c, i) => (
            <button
              key={c.hex}
              role="radio"
              aria-checked={color === i}
              aria-label={c.name}
              title={c.name}
              onClick={() => game.setColor(i)}
              className={`h-8 w-8 rounded-md border border-black/20 transition-transform sm:h-7 sm:w-7 ${
                color === i && mode === "place" ? "scale-110 ring-2 ring-white" : ""
              }`}
              style={{ background: c.hex }}
            />
          ))}
        </div>
        {!ar.active && (
          <p className="hidden text-xs text-zinc-700 sm:block">
            Click to {mode} · drag to pan · right-drag to rotate · scroll to zoom · WASD to move · X to switch mode
          </p>
        )}
      </div>
    </div>
  );
}

/** GPS accuracy and compass heading, so the player can judge the alignment. */
function ArReadout({ ar }: { ar: ARState }) {
  return (
    <div className="mt-0.5 font-mono text-xs text-zinc-300">
      GPS {ar.accuracy === null ? "…" : `±${ar.accuracy} m`} · {ar.heading === null ? "no compass" : `${ar.heading}°`}
    </div>
  );
}

/** AR aims with the middle of the screen; a tap places or deletes there. */
function ArCrosshair({ message }: { message: string | null }) {
  return (
    <div className="absolute top-1/2 left-1/2 flex -translate-x-1/2 -translate-y-3 flex-col items-center gap-3">
      <div className="h-6 w-6 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.4)]" />
      {message && <div className={`${surface} max-w-64 px-3 py-1.5 text-center`}>{message}</div>}
    </div>
  );
}

function UsernameDialog({ onSubmit }: { onSubmit: (name: string) => void }) {
  const [name, setName] = useState("");
  const valid = name.length >= USERNAME_MIN && name.length <= USERNAME_MAX && USERNAME_PATTERN.test(name);

  return (
    <div className="pointer-events-auto absolute inset-0 flex items-center justify-center bg-black/30 p-4">
      <form
        className={`${panel} flex w-full max-w-xs flex-col gap-3 p-5`}
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) onSubmit(name);
        }}
      >
        <h2 className="text-lg font-semibold">Welcome to ARslashplace</h2>
        <p className="text-zinc-300">Pick a username. It&apos;s saved on this device, no password needed.</p>
        <input
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="username"
          maxLength={USERNAME_MAX}
          className="rounded-lg bg-zinc-800 px-3 py-2 outline-none ring-zinc-400 focus:ring-2"
        />
        <p className="text-xs text-zinc-400">
          {USERNAME_MIN}–{USERNAME_MAX} characters: letters, digits, _ and -
        </p>
        <button
          disabled={!valid}
          className="rounded-lg bg-emerald-500 px-3 py-2 font-semibold text-zinc-900 disabled:opacity-40"
        >
          Start building
        </button>
      </form>
    </div>
  );
}

/** Milliseconds until `endsAt` (Date.now() clock), updated 10 times a second while counting. */
function useTimeLeft(endsAt: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (endsAt === null || endsAt <= Date.now()) return;
    const timer = setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= endsAt) clearInterval(timer);
    }, 100);
    return () => clearInterval(timer);
  }, [endsAt]);
  return endsAt === null ? 0 : Math.max(0, endsAt - now);
}

/**
 * Says so when the game can't reach the server: right away when the device
 * is offline, otherwise after a short delay (a quick reconnect shouldn't
 * flash a banner). Edits aren't possible meanwhile; the socket keeps retrying.
 */
function ConnectionBanner({ status, online }: { status: string; online: boolean }) {
  const down = status === "connecting" || status === "authenticating" || status === "reconnecting";
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!down) return;
    const timer = setTimeout(() => setLate(true), 1500);
    return () => {
      clearTimeout(timer);
      setLate(false);
    };
  }, [down]);

  if (!online) {
    return <Banner>You&apos;re offline. The game reconnects when you&apos;re back online.</Banner>;
  }
  if (down && late) {
    return <Banner>{status === "reconnecting" ? "Connection lost. Reconnecting…" : "Connecting to the server…"}</Banner>;
  }
  return null;
}

function Banner({ children }: { children: React.ReactNode }) {
  return (
    // Not `surface`: its dark background would compete with the amber one.
    <div className="self-center rounded-xl bg-amber-400/95 px-4 py-2 text-center font-medium text-zinc-900 shadow-lg" role="status">
      {children}
    </div>
  );
}
