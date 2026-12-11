/**
 * One WebXR "immersive-ar" session on a phone: starting and ending it, finding
 * the real floor, the reticle on it, taps, and anchoring the voxel world with
 * GPS + compass (the maths is in anchor.ts).
 *
 * The floor, step by step:
 *  1. The hit test (planes only: feature points are what go wrong in low
 *     light) is cast along the viewer's forward ray. It returns *every*
 *     surface the ray crosses: a table, the floor under it, a wall...
 *  2. Every result's height and normal go to a FloorEstimator (floor.ts),
 *     which ignores walls and slopes and settles on the lowest surface seen
 *     often enough. That is the floor.
 *  3. Only once it is confirmed can the player aim at the floor. The aim is
 *     then simply the centre ray meeting the plane at that height (aim.ts);
 *     the raw hit points are never used for placing, so tables and walls
 *     never get voxels.
 *  4. The anchor's floorY follows the estimate, so voxel layer 0 sits on it.
 *
 * Tracking: when the pose is only "emulated" (the phone lost its position,
 * e.g. in the dark), nothing can be placed until it recovers.
 *
 * Anchoring, step by step:
 *  1. Watch GPS until a fix is accurate enough (or we've waited long enough).
 *  2. Meanwhile, every frame, compare the compass heading of the camera with
 *     its heading in XR space. Their difference is the yaw that turns voxel
 *     north onto real north. The compass jitters, so ~half a second of these
 *     differences is averaged.
 *  3. Build the Anchor and hand it to the game (onAnchor), which re-bases the
 *     render origin and places the world group.
 * "Recenter" runs this again; the rotate buttons nudge the yaw by hand,
 * because compass and GPS are only roughly right (PLAN.md §7).
 *
 * Taps on the screen arrive as XR "select" events. Taps on the HUD buttons
 * (marked with data-ar-ui) are kept from also placing a voxel by cancelling
 * the "beforexrselect" event the overlay receives first.
 */
import * as THREE from "three";
import type { Engine } from "../Engine";
import {
  cameraHeading,
  circularMeanDegrees,
  createAnchor,
  rotateAnchor,
  xrHeading,
  yawFromHeadings,
  type Anchor,
} from "./anchor";
import { aimAtFloor, type FloorHit } from "./aim";
import { FloorEstimator, upAxis } from "./floor";
import {
  betterFix,
  fixReady,
  watchGps,
  watchOrientation,
  type GpsFix,
  type GpsWatch,
  type OrientationSample,
} from "./sensors";

/** What one frame of AR tells the game. */
export interface ARFrameInfo {
  /** The centre ray's point on the floor plane, or null (floor unknown, looking up, too far, no tracking). */
  floor: FloorHit | null;
  /** The phone has lost its position: ignore the aim until it recovers. */
  trackingLost: boolean;
}

/** What the HUD shows about the session. */
export interface ARStatus {
  /** A hint or problem for the player, or null when all is well. */
  message: string | null;
  /** Accuracy of the latest GPS fix in metres, null before the first one. */
  accuracy: number | null;
  /** Compass heading the camera faces (degrees clockwise from north), null when unknown. */
  heading: number | null;
  anchored: boolean;
}

export interface ARHandlers {
  /** A new or changed anchor: place the world with it. */
  onAnchor(anchor: Anchor): void;
  /** The player tapped the screen (not a HUD button). */
  onSelect(): void;
  onStatus(status: ARStatus): void;
  /** The session is over (Exit button, back gesture, or an error). */
  onEnd(): void;
}

/** Elements matching this inside the overlay are UI: tapping them must not place voxels. */
export const AR_UI_SELECTOR = "[data-ar-ui]";

/**
 * Once the anchor sits on a confirmed floor, it only follows the estimate when
 * that moves by more than this (metres), so the world doesn't jitter. The
 * first confirmed height is always taken, however close it is to the guess.
 */
const FLOOR_UPDATE_M = 0.02;

/** Hint while the floor height isn't known: it is measured from what the camera sees. */
const SCANNING_HINT = "Scanning the floor: point at it and move slowly";
const TRACKING_LOST_HINT = "Tracking lost: move slowly, more light helps";

/** Compass/XR heading differences averaged for the yaw (~0.5 s at 60 fps). */
const HEADING_SAMPLES = 30;
/** A compass reading older than this isn't paired with the current camera pose. */
const COMPASS_FRESH_MS = 300;
/** Once GPS is ready, how long to wait for compass readings before giving up on them. */
const COMPASS_WAIT_MS = 4000;

export class ARSession {
  /** Whether this browser and device can run AR (false on desktops). */
  static async isSupported(): Promise<boolean> {
    try {
      return (await navigator.xr?.isSessionSupported("immersive-ar")) ?? false;
    } catch {
      return false;
    }
  }

  /**
   * Starts AR. Must be called straight from a tap/click handler: browsers
   * only open an AR session in response to a user gesture, so requestSession
   * runs before anything is awaited. `overlay` is the HUD element shown on
   * top of the camera image (WebXR "DOM overlay").
   */
  static async start(engine: Engine, overlay: HTMLElement, handlers: ARHandlers): Promise<ARSession> {
    if (!navigator.xr) throw new Error("This browser doesn't support WebXR");
    const session = await navigator.xr.requestSession("immersive-ar", {
      requiredFeatures: ["hit-test", "local-floor"],
      optionalFeatures: ["dom-overlay"],
      domOverlay: { root: overlay },
    });
    try {
      await engine.enterXR(session);
      // Hit tests along the viewer's forward ray = through the screen centre.
      const viewer = await session.requestReferenceSpace("viewer");
      const hitTest = await requestPlaneHitTest(session, viewer);
      return new ARSession(engine, session, hitTest, overlay, handlers);
    } catch (err) {
      await session.end().catch(() => {}); // also makes the engine leave AR
      throw err;
    }
  }

  #anchor: Anchor | null = null;
  readonly #floor = new FloorEstimator();
  /** Whether the anchor's floorY came from a confirmed estimate (false: still local-floor's guess). */
  #floorApplied = false;
  #trackingLost = false;
  readonly #reticle: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  readonly #gps: GpsWatch;
  readonly #stopCompass: () => void;

  // Sensor state.
  #latestFix: GpsFix | null = null;
  #compass: OrientationSample | null = null;
  #gpsProblem: string | null = null;

  // Anchoring in progress (null when anchored and not recentering).
  #anchoring: { since: number; fix: GpsFix | null; fixReadyAt: number | null; yaws: number[] } | null = null;
  #note: string | null = null;
  #status: ARStatus = { message: null, accuracy: null, heading: null, anchored: false };

  private constructor(
    private readonly engine: Engine,
    private readonly session: XRSession,
    private readonly hitTest: XRHitTestSource,
    private readonly overlay: HTMLElement,
    private readonly handlers: ARHandlers,
  ) {
    this.#reticle = new THREE.Mesh(
      new THREE.RingGeometry(0.05, 0.065, 32).rotateX(-Math.PI / 2), // flat on the surface
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85 }),
    );
    this.#reticle.matrixAutoUpdate = false; // set straight from the hit pose
    this.#reticle.visible = false;
    engine.scene.add(this.#reticle);

    session.addEventListener("select", this.#onSelect);
    session.addEventListener("end", this.#onEnd);
    overlay.addEventListener("beforexrselect", this.#onBeforeSelect);

    this.#gps = watchGps(
      (fix) => {
        this.#latestFix = fix;
        this.#gpsProblem = null;
        if (this.#anchoring) this.#anchoring.fix = betterFix(this.#anchoring.fix, fix);
      },
      (error) => {
        this.#gpsProblem = error.denied ? "GPS permission denied" : `Waiting for GPS (${error.message})`;
      },
    );
    this.#stopCompass = watchOrientation((sample) => (this.#compass = sample));
    this.recenter();
  }

  get anchor(): Anchor | null {
    return this.#anchor;
  }

  /**
   * Call once per XR frame, after the engine has updated the camera. Runs the
   * floor measurement and anchoring, and returns where the screen centre
   * meets the floor.
   */
  update(frame: XRFrame): ARFrameInfo {
    const now = performance.now();
    this.#measureFloor(frame);
    if (this.#anchoring) this.#anchorStep(now);
    this.#syncFloor();
    const floor = this.#floorUnderCrosshair();
    this.#showReticle(floor);
    this.#publish(now);
    return { floor, trackingLost: this.#trackingLost };
  }

  /** "Re-scan floor": forget the measured height and measure again (e.g. it was wrong). */
  rescanFloor() {
    this.#floor.reset();
    this.#floorApplied = false;
  }

  /** Turns the world by `degrees` (positive = counter-clockwise) around the player. */
  rotate(degrees: number) {
    if (!this.#anchor) return;
    const p = this.engine.camera.position; // XR metres
    this.#anchor = rotateAnchor(this.#anchor, degrees, { x: p.x, z: p.z });
    this.#note = null; // e.g. "No compass reading": the player is lining it up now
    this.handlers.onAnchor(this.#anchor);
  }

  /**
   * Anchors again from the latest GPS position and a new compass heading
   * (also used for the first anchor). The old anchor stays in use until the
   * new one is ready.
   *
   * GPS starts from the latest fix: the watch reports whenever the position
   * changes, so while the phone stands still that fix is still current. If
   * it isn't accurate, better fixes are awaited as usual (see fixReady).
   */
  recenter() {
    this.#anchoring = { since: performance.now(), fix: this.#latestFix, fixReadyAt: null, yaws: [] };
    this.#note = null;
    this.#gps.refresh();
  }

  end() {
    this.session.end().catch(() => {}); // already ending
  }

  // --- internals ----------------------------------------------------------------

  /**
   * Feeds every hit-test result to the floor estimator. Not just the first:
   * with a table above the floor, the ray crosses both and the estimator
   * needs to see the lower one too. Pose orientation says which way the
   * surface faces, so walls drop out there (the hit pose's +Y is its normal).
   */
  #measureFloor(frame: XRFrame) {
    const space = this.engine.renderer.xr.getReferenceSpace();
    if (!space) return;
    // "Emulated" means the phone guesses its position (tracking lost): poses are unreliable then.
    const viewer = frame.getViewerPose(space);
    this.#trackingLost = viewer?.emulatedPosition === true;
    if (this.#trackingLost || !viewer) return;
    // The camera height lets the estimator ignore surfaces just below the phone (table tops).
    const cameraY = viewer.transform.position.y;
    for (const result of frame.getHitTestResults(this.hitTest)) {
      const pose = result.getPose(space);
      if (pose) this.#floor.add(pose.transform.position.y, upAxis(pose.transform.orientation), cameraY);
    }
  }

  /**
   * Keeps the anchor's floor height (voxel layer 0) on the estimate: always
   * the first confirmed height, after that only noticeable changes.
   */
  #syncFloor() {
    const height = this.#floor.height;
    if (!this.#anchor || height === null) return;
    if (this.#floorApplied && Math.abs(height - this.#anchor.floorY) <= FLOOR_UPDATE_M) return;
    this.#anchor = { ...this.#anchor, floorY: height };
    this.#floorApplied = true;
    this.handlers.onAnchor(this.#anchor);
  }

  /** Where the centre ray meets the floor plane. Needs a confirmed floor and working tracking. */
  #floorUnderCrosshair(): FloorHit | null {
    if (!this.#anchor || this.#floor.height === null || this.#trackingLost) return null;
    return aimAtFloor(this.#anchor, this.engine.centerRay());
  }

  /** The ring lies flat on the floor where the crosshair meets it. */
  #showReticle(floor: FloorHit | null) {
    this.#reticle.visible = floor !== null;
    if (floor) this.#reticle.matrix.makeTranslation(floor.point.x, floor.point.y + 0.002, floor.point.z);
  }

  /** The camera's heading in XR space, and its compass heading if a fresh reading exists. */
  #headings(now: number): { xr: number | null; compass: number | null } {
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(this.engine.camera.quaternion);
    const c = this.#compass;
    const fresh = c && now - c.at < COMPASS_FRESH_MS;
    return { xr: xrHeading(forward), compass: fresh ? cameraHeading(c.alpha, c.beta, c.gamma) : null };
  }

  #anchorStep(now: number) {
    const a = this.#anchoring!;
    const { xr, compass } = this.#headings(now);
    if (xr !== null && compass !== null) {
      a.yaws.push(yawFromHeadings(compass, xr));
      if (a.yaws.length > HEADING_SAMPLES) a.yaws.shift();
    }

    if (!fixReady(a.fix, now - a.since)) return;
    a.fixReadyAt ??= now;
    let yaw: number;
    if (a.yaws.length >= HEADING_SAMPLES) {
      yaw = circularMeanDegrees(a.yaws);
    } else if (now - a.fixReadyAt < COMPASS_WAIT_MS) {
      return; // keep collecting compass readings
    } else if (a.yaws.length > 0) {
      yaw = circularMeanDegrees(a.yaws);
    } else {
      // No usable compass at all: anchor anyway, assuming the camera faces
      // north, and let the player line it up with the rotate buttons.
      yaw = xr === null ? 0 : -xr;
      this.#note = "No compass reading: line the world up with the rotate buttons";
    }

    this.#anchor = createAnchor(a.fix!.lonLat, yaw, this.#floor.height ?? 0);
    this.#floorApplied = this.#floor.height !== null;
    this.#anchoring = null;
    this.handlers.onAnchor(this.#anchor);
  }

  /** Works out the status line and readouts; tells the HUD only when they change. */
  #publish(now: number) {
    let message: string | null = null;
    const a = this.#anchoring;
    if (this.#gpsProblem && (a || !this.#anchor)) {
      message = this.#gpsProblem;
    } else if (a && !fixReady(a.fix, now - a.since)) {
      message = "Finding your GPS position…";
    } else if (a) {
      message = this.#headings(now).xr === null ? "Point the phone ahead to read the compass" : "Reading the compass…";
    } else if (this.#trackingLost) {
      message = TRACKING_LOST_HINT;
    } else if (this.#floor.height === null) {
      message = SCANNING_HINT;
    } else if (this.#note) {
      message = this.#note;
    }

    const { compass } = this.#headings(now);
    const next: ARStatus = {
      message,
      accuracy: this.#latestFix ? Math.round(this.#latestFix.accuracy) : null,
      heading: compass === null ? null : Math.round(compass) % 360,
      anchored: this.#anchor !== null,
    };
    const prev = this.#status;
    if (
      next.message !== prev.message ||
      next.accuracy !== prev.accuracy ||
      next.heading !== prev.heading ||
      next.anchored !== prev.anchored
    ) {
      this.#status = next;
      this.handlers.onStatus(next);
    }
  }

  #onSelect = () => {
    if (this.#anchor && !this.#trackingLost) this.handlers.onSelect();
  };

  #onBeforeSelect = (e: Event) => {
    if (e.target instanceof Element && e.target.closest(AR_UI_SELECTOR)) e.preventDefault();
  };

  #onEnd = () => {
    this.session.removeEventListener("select", this.#onSelect);
    this.session.removeEventListener("end", this.#onEnd);
    this.overlay.removeEventListener("beforexrselect", this.#onBeforeSelect);
    this.#gps.stop();
    this.#stopCompass();
    try {
      this.hitTest.cancel();
    } catch {
      // The browser may already have cancelled it along with the session.
    }
    this.engine.scene.remove(this.#reticle);
    this.#reticle.geometry.dispose();
    this.#reticle.material.dispose();
    this.handlers.onEnd();
  };
}

/**
 * A hit-test source along the viewer's forward ray (through the screen
 * centre), for planes only: feature points ("point") are what go wrong in
 * low light. If the browser refuses that option, use the defaults and say so.
 */
async function requestPlaneHitTest(session: XRSession, space: XRReferenceSpace): Promise<XRHitTestSource> {
  if (!session.requestHitTestSource) throw new Error("This device can't detect surfaces");
  let source: XRHitTestSource | undefined;
  try {
    source = await session.requestHitTestSource({ space, entityTypes: ["plane"] });
  } catch (err) {
    console.warn("Plane-only hit testing isn't available, using the default hit test", err);
  }
  source ??= await session.requestHitTestSource({ space });
  if (!source) throw new Error("This device can't detect surfaces");
  return source;
}
