import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SPLASH_COLOR, THEME_COLOR } from "@/lib/theme";
import manifest from "./manifest";

/** Width and height of a PNG, from its header (IHDR chunk). */
function pngSize(path: string) {
  const data = readFileSync(path);
  expect(data.subarray(1, 4).toString("ascii")).toBe("PNG");
  return `${data.readUInt32BE(16)}x${data.readUInt32BE(20)}`;
}

describe("web app manifest", () => {
  const m = manifest();

  it("describes a standalone app starting at the game", () => {
    expect(m.name).toBe("ARslashplace");
    expect(m.short_name!.length).toBeLessThanOrEqual(12); // fits under a home screen icon
    expect(m.display).toBe("standalone");
    expect(m.start_url).toBe("/");
    expect(m.scope).toBe("/");
    expect(m.theme_color).toBe(THEME_COLOR);
    expect(m.background_color).toBe(SPLASH_COLOR);
  });

  it("lists icons that exist, at the sizes it claims", () => {
    for (const icon of m.icons!) {
      expect(icon.type).toBe("image/png");
      expect(pngSize(`public${icon.src}`)).toBe(icon.sizes);
    }
  });

  it("has the icons Chrome needs to install: 192 and 512 px, plus a maskable one", () => {
    const any = m.icons!.filter((i) => i.purpose === "any").map((i) => i.sizes);
    expect(any).toEqual(expect.arrayContaining(["192x192", "512x512"]));
    expect(m.icons!.some((i) => i.purpose === "maskable" && i.sizes === "512x512")).toBe(true);
  });
});
