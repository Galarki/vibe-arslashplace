import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_HOST, loadConfig } from "./config";

const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
});

describe("loadConfig", () => {
  it("listens on the IPv4 loopback by default, so adb reverse can reach it", () => {
    delete process.env.HOST;
    expect(DEFAULT_HOST).toBe("127.0.0.1");
    expect(loadConfig().hostname).toBe("127.0.0.1");
  });

  it("uses HOST when it is set", () => {
    process.env.HOST = "0.0.0.0";
    expect(loadConfig().hostname).toBe("0.0.0.0");
  });

  it("treats an empty HOST as unset", () => {
    process.env.HOST = "";
    expect(loadConfig().hostname).toBe(DEFAULT_HOST);
  });
});
