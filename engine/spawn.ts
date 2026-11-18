/**
 * Where the camera starts. Defaults to Dam Square, Amsterdam; can be
 * overridden with `?at=<lat>,<lon>` in the URL (handy for sharing a spot).
 */
import type { LonLat } from "@/shared/coords";
import { MAX_LATITUDE } from "@/shared/world";

export const DEFAULT_SPAWN: LonLat = { lat: 52.3731, lon: 4.8936 };

/** Parses "52.37,4.89" (lat,lon, like map apps). Returns null if invalid. */
export function parseSpawn(value: string | null): LonLat | null {
  if (!value) return null;
  const parts = value.split(",").map((s) => Number(s.trim()));
  if (parts.length !== 2 || parts.some((n) => !Number.isFinite(n))) return null;
  const [lat, lon] = parts;
  if (Math.abs(lat) > MAX_LATITUDE || Math.abs(lon) > 180) return null;
  return { lat, lon };
}
