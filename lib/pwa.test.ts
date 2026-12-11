import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** A fake `beforeinstallprompt` event that records what the page did with it. */
function promptEvent(outcome: "accepted" | "dismissed") {
  const e = new Event("beforeinstallprompt", { cancelable: true }) as Event & {
    prompt: ReturnType<typeof vi.fn>;
    userChoice: Promise<{ outcome: string }>;
  };
  e.prompt = vi.fn(async () => {});
  e.userChoice = Promise.resolve({ outcome });
  return e;
}

// lib/pwa.ts keeps module state (the saved prompt), so load a fresh copy per test.
let pwa: typeof import("./pwa");
let stop: () => void;

beforeEach(async () => {
  vi.stubGlobal("window", new EventTarget());
  vi.resetModules();
  pwa = await import("./pwa");
  stop = pwa.listenForInstallPrompt();
});

afterEach(() => {
  stop();
  vi.unstubAllGlobals();
});

describe("install prompt", () => {
  it("offers Install only once Chrome says the app is installable", () => {
    expect(pwa.installState.get().canInstall).toBe(false);
    const e = promptEvent("accepted");
    window.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true); // Chrome's own banner is suppressed
    expect(pwa.installState.get().canInstall).toBe(true);
  });

  it("shows Chrome's dialog once, reports the choice and hides the button", async () => {
    const e = promptEvent("accepted");
    window.dispatchEvent(e);
    expect(await pwa.install()).toBe("accepted");
    expect(e.prompt).toHaveBeenCalledOnce();
    expect(pwa.installState.get().canInstall).toBe(false);
    expect(await pwa.install()).toBe("unavailable"); // a prompt can't be reused
  });

  it("reports a dismissed dialog too", async () => {
    window.dispatchEvent(promptEvent("dismissed"));
    expect(await pwa.install()).toBe("dismissed");
  });

  it("hides the button when the app gets installed some other way", () => {
    window.dispatchEvent(promptEvent("accepted"));
    window.dispatchEvent(new Event("appinstalled"));
    expect(pwa.installState.get().canInstall).toBe(false);
  });

  it("stops listening when asked", () => {
    stop();
    window.dispatchEvent(promptEvent("accepted"));
    expect(pwa.installState.get().canInstall).toBe(false);
  });
});

describe("registerServiceWorker", () => {
  it("doesn't register outside production builds, and removes a leftover worker", async () => {
    const register = vi.fn(async () => ({}));
    const unregister = vi.fn(async () => true);
    const getRegistrations = vi.fn(async () => [{ unregister }]);
    vi.stubGlobal("navigator", { serviceWorker: { register, getRegistrations } });
    pwa.registerServiceWorker(); // tests run with NODE_ENV=test
    await Promise.resolve();
    await Promise.resolve();
    expect(register).not.toHaveBeenCalled();
    expect(unregister).toHaveBeenCalledOnce();
  });

  it("registers /sw.js for the whole site in production", () => {
    const register = vi.fn(async () => ({}));
    vi.stubGlobal("navigator", { serviceWorker: { register } });
    vi.stubEnv("NODE_ENV", "production");
    pwa.registerServiceWorker();
    expect(register).toHaveBeenCalledWith("/sw.js", { scope: "/", updateViaCache: "none" });
    vi.unstubAllEnvs();
  });
});
