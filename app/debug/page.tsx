import { notFound } from "next/navigation";
import DebugClient from "./DebugClient";

export const metadata = { title: "ARslashplace · debug" };

/** Development-only page to poke the WebSocket server by hand. */
export default function DebugPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <DebugClient />;
}
