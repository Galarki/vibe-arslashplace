/**
 * Installing the app (PWA): service worker registration and Chrome's
 * install prompt. Client-side only (colours live in lib/theme.ts).
 *
 * Install prompt: when the app is installable, Chrome fires
 * `beforeinstallprompt`. We keep that event (instead of letting Chrome show
 * its own banner) so the HUD can offer an "Install" button, which calls
 * `install()`. Only Chromium browsers fire it; elsewhere (iOS Safari) the
 * button simply never appears and installing goes through the browser menu.
 */
import { Store } from "./store";

/** Chrome's install prompt event (not in TypeScript's DOM types yet). */
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

/** Whether the HUD should show the Install button. */
export const installState = new Store({ canInstall: false });

let deferredPrompt: BeforeInstallPromptEvent | null = null;

/** Starts listening for the install prompt. Returns a function that stops it. */
export function listenForInstallPrompt(): () => void {
  const onPrompt = (e: Event) => {
    e.preventDefault(); // we show our own button instead of Chrome's banner
    deferredPrompt = e as BeforeInstallPromptEvent;
    installState.set({ canInstall: true });
  };
  const onInstalled = () => {
    deferredPrompt = null;
    installState.set({ canInstall: false });
  };
  window.addEventListener("beforeinstallprompt", onPrompt);
  window.addEventListener("appinstalled", onInstalled);
  return () => {
    window.removeEventListener("beforeinstallprompt", onPrompt);
    window.removeEventListener("appinstalled", onInstalled);
  };
}

/** Shows Chrome's install dialog. A prompt can only be used once. */
export async function install(): Promise<"accepted" | "dismissed" | "unavailable"> {
  const prompt = deferredPrompt;
  if (!prompt) return "unavailable";
  deferredPrompt = null;
  installState.set({ canInstall: false });
  await prompt.prompt();
  return (await prompt.userChoice).outcome;
}

/**
 * Registers the service worker (public/sw.js). Production builds only: in
 * development it would cache files that change on every save.
 *
 * In development it also removes a worker left behind by an earlier
 * production run on the same address (e.g. `npm start`, then `npm run dev`
 * on port 3000): workers stay registered per address, and it would keep
 * serving cached build files that dev mode changes under the same names.
 */
export function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  if (process.env.NODE_ENV !== "production") {
    navigator.serviceWorker.getRegistrations().then((all) => all.forEach((r) => r.unregister()));
    return;
  }
  // updateViaCache "none": always check sw.js itself for updates, never a cached copy.
  navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).catch((err) => {
    console.error("Service worker registration failed", err);
  });
}
