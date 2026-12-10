/**
 * Thin wrappers around the phone sensors AR anchoring needs: GPS (the
 * Geolocation API) and the compass (`deviceorientationabsolute` events, which
 * Android Chrome fires with alpha measured from magnetic north).
 *
 * Each `watch*` function starts listening and returns a function that stops.
 * The small pure helpers at the bottom decide when a GPS fix is good enough.
 */
import type { LonLat } from "@/shared/coords";

export interface GpsFix {
  lonLat: LonLat;
  /** Radius of the 68% confidence circle, in metres (smaller is better). */
  accuracy: number;
  /** performance.now() when it arrived. */
  at: number;
}

/** One device orientation reading, in degrees (see cameraHeading in anchor.ts). */
export interface OrientationSample {
  alpha: number;
  beta: number;
  gamma: number;
  /** performance.now() when it arrived. */
  at: number;
}

export interface GpsError {
  /** The user (or a browser setting) blocked location access. */
  denied: boolean;
  message: string;
}

export type LocationPermission = PermissionState | "unknown";

/** A fix this accurate is used right away. */
export const GOOD_ACCURACY_M = 10;
/** After waiting this long, the best fix so far is used, whatever its accuracy. */
export const MAX_FIX_WAIT_MS = 8000;

export interface GpsWatch {
  stop(): void;
  /**
   * Asks for a fresh position right away (when re-anchoring). The answer, if
   * any, arrives through `onFix` like the others; watchPosition by itself may
   * stay quiet while the phone stands still.
   */
  refresh(): void;
}

/** Keeps calling `onFix` with new GPS positions until stopped. */
export function watchGps(onFix: (fix: GpsFix) => void, onError: (error: GpsError) => void): GpsWatch {
  if (!("geolocation" in navigator)) {
    onError({ denied: false, message: "This browser has no GPS access" });
    return { stop() {}, refresh() {} };
  }
  const success = (p: GeolocationPosition) =>
    onFix({
      lonLat: { lon: p.coords.longitude, lat: p.coords.latitude },
      accuracy: p.coords.accuracy,
      at: performance.now(),
    });
  const failure = (e: GeolocationPositionError) => onError({ denied: e.code === e.PERMISSION_DENIED, message: e.message });
  const options = { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 };
  const id = navigator.geolocation.watchPosition(success, failure, options);
  return {
    stop: () => navigator.geolocation.clearWatch(id),
    refresh: () => navigator.geolocation.getCurrentPosition(success, failure, options),
  };
}

/**
 * Keeps calling `onSample` with absolute (north-referenced) orientation
 * readings. Chrome fires `deviceorientationabsolute`; other browsers may fire
 * plain `deviceorientation` with `absolute: true`. Relative readings (whose
 * alpha starts at an arbitrary direction) are ignored: they can't find north.
 */
export function watchOrientation(onSample: (sample: OrientationSample) => void): () => void {
  const type = "ondeviceorientationabsolute" in window ? "deviceorientationabsolute" : "deviceorientation";
  const listener = (e: DeviceOrientationEvent) => {
    if (e.alpha === null || e.beta === null || e.gamma === null) return;
    if (type === "deviceorientation" && !e.absolute) return;
    onSample({ alpha: e.alpha, beta: e.beta, gamma: e.gamma, at: performance.now() });
  };
  window.addEventListener(type, listener);
  return () => window.removeEventListener(type, listener);
}

/**
 * Reports the location permission state now and whenever it changes.
 * "unknown" when the browser can't tell (no Permissions API).
 */
export function watchLocationPermission(onChange: (state: LocationPermission) => void): () => void {
  let status: PermissionStatus | null = null;
  let stopped = false;
  const update = () => status && onChange(status.state);
  if (!navigator.permissions?.query) {
    onChange("unknown");
    return () => {};
  }
  navigator.permissions.query({ name: "geolocation" }).then(
    (s) => {
      if (stopped) return;
      status = s;
      s.addEventListener("change", update);
      update();
    },
    () => onChange("unknown"),
  );
  return () => {
    stopped = true;
    status?.removeEventListener("change", update);
  };
}

/** Asks for one position, which makes the browser show its permission prompt if needed. */
export function requestLocation(): Promise<void> {
  return new Promise((resolve, reject) =>
    navigator.geolocation.getCurrentPosition(() => resolve(), reject, { enableHighAccuracy: true, timeout: 20000 }),
  );
}

/** The more accurate of two fixes (the newer one on a tie). */
export function betterFix(best: GpsFix | null, next: GpsFix): GpsFix {
  return best && best.accuracy < next.accuracy ? best : next;
}

/** Whether to stop waiting and anchor with `best`, after waiting `waitedMs`. */
export function fixReady(best: GpsFix | null, waitedMs: number): best is GpsFix {
  if (!best) return false;
  return best.accuracy <= GOOD_ACCURACY_M || waitedMs >= MAX_FIX_WAIT_MS;
}
