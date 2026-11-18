/**
 * The fixed colour palette. Voxels store a palette *index* (0–15), not a
 * colour string: payloads stay tiny, validation is trivial, and the renderer
 * can share one material per colour.
 *
 * Order matters: indices are persisted in the database. Only append, never
 * reorder or remove.
 */
export const PALETTE = [
  { name: "White", hex: "#ffffff" },
  { name: "Light grey", hex: "#b4b4b4" },
  { name: "Dark grey", hex: "#555555" },
  { name: "Black", hex: "#1a1a1a" },
  { name: "Red", hex: "#e53935" },
  { name: "Orange", hex: "#fb8c00" },
  { name: "Yellow", hex: "#fdd835" },
  { name: "Lime", hex: "#7cb342" },
  { name: "Green", hex: "#2e7d32" },
  { name: "Cyan", hex: "#00acc1" },
  { name: "Blue", hex: "#1e88e5" },
  { name: "Navy", hex: "#283593" },
  { name: "Purple", hex: "#8e24aa" },
  { name: "Pink", hex: "#ec407a" },
  { name: "Brown", hex: "#6d4c41" },
  { name: "Beige", hex: "#d7b98e" },
] as const;

export type ColorIndex = number;

export const PALETTE_SIZE = PALETTE.length;

/** Colour selected when the app starts (red, matching the original project). */
export const DEFAULT_COLOR: ColorIndex = 4;

export function isValidColor(value: unknown): value is ColorIndex {
  return Number.isInteger(value) && (value as number) >= 0 && (value as number) < PALETTE_SIZE;
}

export function colorHex(index: ColorIndex): string {
  if (!isValidColor(index)) throw new RangeError(`Invalid colour index: ${index}`);
  return PALETTE[index].hex;
}
