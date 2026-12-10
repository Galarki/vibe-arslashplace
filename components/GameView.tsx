"use client";

import { useEffect, useRef, useState } from "react";
import { defaultSocketUrl } from "@/lib/socket";
import { Game } from "@/engine/Game";
import { DEFAULT_SPAWN, parseSpawn } from "@/engine/spawn";
import Hud from "./Hud";

/** Full-screen canvas with the game, plus the HUD on top. */
export default function GameView() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [game, setGame] = useState<Game | null>(null);

  useEffect(() => {
    const spawn = parseSpawn(new URLSearchParams(location.search).get("at")) ?? DEFAULT_SPAWN;
    const instance = new Game(canvasRef.current!, { spawn, socketUrl: defaultSocketUrl() });
    // The Game is created imperatively (it owns WebGL), then handed to the HUD.
    setGame(instance);

    // Leaving the page (e.g. through the Map link) can keep it frozen in the
    // browser's back/forward cache with its WebSocket still open, so everyone
    // would keep seeing us standing there. Stop the game when that happens,
    // and start afresh if the page is brought back.
    let disposed = false;
    const dispose = () => {
      if (!disposed) instance.dispose();
      disposed = true;
    };
    const onPageHide = (e: PageTransitionEvent) => {
      if (e.persisted) dispose();
    };
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted) location.reload();
    };
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
      dispose();
    };
  }, []);

  return (
    <div className="fixed inset-0 overflow-hidden bg-sky-200 select-none">
      {/* touch-none: let the camera controls handle touch gestures, not the browser. */}
      <canvas ref={canvasRef} className="block h-full w-full touch-none" />
      {game && <Hud game={game} />}
    </div>
  );
}
