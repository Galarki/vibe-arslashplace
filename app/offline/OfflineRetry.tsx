"use client";

import { useEffect } from "react";

/** Goes back to the game when the connection returns; also a manual "Try again". */
export default function OfflineRetry() {
  useEffect(() => {
    const back = () => location.replace("/");
    window.addEventListener("online", back);
    return () => window.removeEventListener("online", back);
  }, []);

  return (
    <button
      onClick={() => location.replace("/")}
      className="mt-4 rounded-lg bg-emerald-500 px-4 py-2 font-semibold text-zinc-900"
    >
      Try again
    </button>
  );
}
