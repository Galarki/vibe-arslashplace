"use client";

import { useEffect, useRef, useState } from "react";
import { voxelKey } from "@/shared/coords";
import { DEFAULT_COLOR, PALETTE } from "@/shared/palette";
import type { ServerMessage } from "@/shared/protocol";
import { defaultSocketUrl, GameSocket, type SocketStatus } from "@/lib/socket";

interface LogLine {
  id: number;
  text: string;
}

const input = "rounded border border-zinc-400 bg-transparent px-2 py-1 w-20";
const button = "rounded bg-zinc-800 px-3 py-1 text-white hover:bg-zinc-700 disabled:opacity-40";

export default function DebugClient() {
  const socketRef = useRef<GameSocket | null>(null);
  const [status, setStatus] = useState<SocketStatus>("connecting");
  const [username, setUsername] = useState("");
  const [me, setMe] = useState<string | null>(null);
  const [voxels, setVoxels] = useState(new Map<string, { x: number; y: number; z: number; color: number }>());
  const [log, setLog] = useState<LogLine[]>([]);
  const [col, setCol] = useState({ cx: 0, cz: 0 });
  const [pos, setPos] = useState({ x: 0, y: 0, z: 0 });
  const [color, setColor] = useState(DEFAULT_COLOR);

  useEffect(() => {
    const socket = new GameSocket({ url: defaultSocketUrl() });
    socketRef.current = socket;
    let nextId = 0;
    const addLog = (m: ServerMessage) =>
      setLog((l) => [{ id: nextId++, text: JSON.stringify(m) }, ...l].slice(0, 50));

    const offs = [
      socket.onStatus(setStatus),
      socket.on("welcome", (m) => {
        setMe(m.user.username);
        addLog(m.token ? { ...m, token: "<hidden>" } : m);
      }),
      socket.on("error", addLog),
      socket.on("column", (m) => {
        addLog({ ...m, voxels: m.voxels.slice(0, 3) });
        setVoxels((prev) => {
          const next = new Map(prev);
          for (const v of m.voxels) next.set(voxelKey(v), v);
          return next;
        });
      }),
      socket.on("voxel", (m) => {
        addLog(m);
        setVoxels((prev) => {
          const next = new Map(prev);
          if (m.action === "place") next.set(voxelKey(m), { x: m.x, y: m.y, z: m.z, color: m.color });
          else next.delete(voxelKey(m));
          return next;
        });
      }),
    ];
    socket.connect();
    return () => {
      offs.forEach((off) => off());
      socket.close();
    };
  }, []);

  const socket = socketRef.current;
  const ready = status === "ready";

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-6 font-mono text-sm">
      <header className="flex items-center justify-between">
        <h1 className="text-xl font-bold">WebSocket debug</h1>
        <span className="rounded bg-zinc-200 px-2 py-1 text-zinc-900">
          {status}
          {me && ` · ${me}`}
        </span>
      </header>

      {status === "needs_username" && (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            socket?.claim(username);
          }}
        >
          <input
            className={`${input} w-48`}
            placeholder="username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
          <button className={button}>Claim</button>
        </form>
      )}

      <section className="flex flex-wrap items-center gap-2">
        <span>Column</span>
        <input className={input} type="number" value={col.cx} onChange={(e) => setCol({ ...col, cx: +e.target.value })} />
        <input className={input} type="number" value={col.cz} onChange={(e) => setCol({ ...col, cz: +e.target.value })} />
        <button className={button} disabled={!ready} onClick={() => socket?.subscribe([col])}>
          Subscribe
        </button>
        <button className={button} disabled={!ready} onClick={() => socket?.unsubscribe([col])}>
          Unsubscribe
        </button>
      </section>

      <section className="flex flex-wrap items-center gap-2">
        <span>Voxel</span>
        {(["x", "y", "z"] as const).map((axis) => (
          <input
            key={axis}
            className={input}
            type="number"
            aria-label={axis}
            value={pos[axis]}
            onChange={(e) => setPos({ ...pos, [axis]: +e.target.value })}
          />
        ))}
        <select className={input + " w-32"} value={color} onChange={(e) => setColor(+e.target.value)}>
          {PALETTE.map((c, i) => (
            <option key={c.hex} value={i}>
              {c.name}
            </option>
          ))}
        </select>
        <button className={button} disabled={!ready} onClick={() => socket?.place(pos, color)}>
          Place
        </button>
        <button className={button} disabled={!ready} onClick={() => socket?.delete(pos)}>
          Delete
        </button>
      </section>

      <section>
        <h2 className="mb-2 font-bold">Known voxels ({voxels.size})</h2>
        <ul className="flex flex-wrap gap-2">
          {[...voxels.entries()].map(([key, v]) => (
            <li key={key} className="flex items-center gap-1 rounded border border-zinc-400 px-2 py-0.5">
              <span className="inline-block h-3 w-3 rounded-sm" style={{ background: PALETTE[v.color].hex }} />
              {key}
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h2 className="mb-2 font-bold">Messages (newest first)</h2>
        <ol className="flex flex-col gap-1 break-all">
          {log.map((line) => (
            <li key={line.id}>{line.text}</li>
          ))}
        </ol>
      </section>
    </main>
  );
}
