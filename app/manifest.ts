/**
 * Web app manifest, served by Next at /manifest.webmanifest.
 *
 * Tells the browser how to install the app: its name, icons, colours and
 * that it opens full-screen like an app ("standalone") at the game page.
 * Together with the service worker (public/sw.js) it makes Chrome on Android
 * offer "Install app".
 */
import type { MetadataRoute } from "next";
import { SPLASH_COLOR, THEME_COLOR } from "@/lib/theme";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "ARslashplace",
    short_name: "ARslashplace",
    description: "A shared, real-time voxel canvas on the real world, in 3D and AR.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: SPLASH_COLOR,
    theme_color: THEME_COLOR,
    categories: ["games", "entertainment"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      // Android may crop this one to a circle or squircle (see scripts/generate-icons.mjs).
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
