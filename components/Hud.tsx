"use client";

import { useEffect, useState } from "react";
import { PALETTE } from "@/shared/palette";
import { USERNAME_MAX, USERNAME_MIN, USERNAME_PATTERN } from "@/shared/protocol";
import type { Game } from "@/engine/Game";
import { useStore } from "@/lib/store";
import { mapUrl } from "@/lib/map/links";

const panel = "pointer-events-auto rounded-xl bg-zinc-900/75 text-zinc-50 shadow-lg backdrop-blur";

const STATUS_LABEL: Record<string, string> = {
  connecting: "Connecting…",
  authenticating: "Signing in…",
  needs_username: "Pick a username",
  ready: "Online",
  reconnecting: "Reconnecting…",
};

export default function Hud({ game }: { game: Game }) {
  const state = useStore(game.state);
  const { status, username, mode, color, target, error, stats, players } = state;

  // Hide the error toast after a few seconds.
  useEffect(() => {
    if (!error) return;
    const timer = setTimeout(() => game.state.set({ error: null }), 3500);
    return () => clearTimeout(timer);
  }, [error, game]);

  return (
    <div className="pointer-events-none absolute inset-0 flex flex-col justify-between p-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] text-sm">
      {/* Top: status and position */}
      <div className="flex items-start justify-between gap-2">
        <div className={`${panel} px-3 py-2`}>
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
        </div>
        <div className="flex items-start gap-2">
          <div className={`${panel} hidden px-3 py-2 font-mono text-xs text-zinc-300 sm:block`}>
            {stats.fps} fps · {stats.columns} columns · {stats.chunks} chunks
            {stats.pending > 0 && ` · ${stats.pending} queued`}
          </div>
          {/* A plain <a>: a full page load, so the map starts fresh at ?at= (see MapView.tsx). */}
          <a href={mapUrl(target.lonLat)} className={`${panel} px-3 py-2 font-semibold`}>
            Map
          </a>
        </div>
      </div>

      {error && (
        <div className={`${panel} self-center bg-red-600/90 px-4 py-2`} role="alert">
          {error.message}
        </div>
      )}

      {status === "needs_username" && <UsernameDialog onSubmit={(name) => game.claim(name)} />}

      {/* Bottom: mode toggle and palette */}
      <div className="flex flex-col items-center gap-2">
        <div className={`${panel} flex gap-1 p-1`} role="radiogroup" aria-label="Mode">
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
        <div className={`${panel} grid grid-cols-8 gap-1.5 p-2`} role="radiogroup" aria-label="Colour">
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
        <p className="hidden text-xs text-zinc-700 sm:block">
          Click to {mode} · drag to pan · right-drag to rotate · scroll to zoom · WASD to move · X to switch mode
        </p>
      </div>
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
