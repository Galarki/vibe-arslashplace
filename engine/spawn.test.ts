import { describe, expect, it } from "vitest";
import { parseSpawn } from "./spawn";

describe("parseSpawn", () => {
  it("parses lat,lon", () => {
    expect(parseSpawn("52.3731,4.8936")).toEqual({ lat: 52.3731, lon: 4.8936 });
    expect(parseSpawn(" -33.86 , 151.21 ")).toEqual({ lat: -33.86, lon: 151.21 });
  });

  it("rejects missing, malformed and out-of-range values", () => {
    expect(parseSpawn(null)).toBeNull();
    expect(parseSpawn("")).toBeNull();
    expect(parseSpawn("52.3")).toBeNull();
    expect(parseSpawn("a,b")).toBeNull();
    expect(parseSpawn("89,0")).toBeNull(); // beyond the Mercator cut-off
    expect(parseSpawn("0,181")).toBeNull();
  });
});
