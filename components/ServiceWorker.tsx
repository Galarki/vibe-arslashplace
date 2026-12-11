"use client";

import { useEffect } from "react";
import { listenForInstallPrompt, registerServiceWorker } from "@/lib/pwa";

/**
 * Mounted once in the root layout: registers the service worker and starts
 * listening for Chrome's install prompt as early as possible (it can fire
 * before the HUD exists). Renders nothing.
 */
export default function ServiceWorker() {
  useEffect(() => {
    registerServiceWorker();
    return listenForInstallPrompt();
  }, []);
  return null;
}
