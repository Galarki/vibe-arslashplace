# ARslashplace — Project Plan

A shared, real-time, **global 3D voxel canvas** (think r/place, but with cubes) tied to real-world coordinates.

- Play in the browser in a 3D world (no AR required).
- See the world top-down on a 2D map (OpenLayers), with voxels overlaid on real geography.
- Step into **AR** on a phone (WebXR) and see/place voxels where they are in the real world.
- Everything is live: placements, deletions and other players are synced over WebSockets.
- Installable as a **PWA**; heavy computation runs in **Web Workers**.

This is a rebuild of the original school project ([Galarki/ARslashplace](https://github.com/Galarki/ARslashplace))
on Next.js, keeping its core ideas (voxel engine/renderer split, ghost-cube placement, player avatars with
name labels, place/delete mode, colour picker, WebXR hit-test) and fixing the parts that would not scale
(one mesh per voxel, in-memory state, broadcast-to-everyone, no persistence).

---

## 1. Tech stack & key decisions

| Area | Choice | Why |
|---|---|---|
| Framework | **Next.js 16 (App Router)**, React 19, TypeScript, Tailwind 4 | Already scaffolded. React handles UI/HUD only; the 3D engine lives outside React. |
| Realtime | **Plain `ws`** on a **custom Next server** (`server.ts`) | You already know `ws`. Socket.IO's main extras (rooms, auto-reconnect, long-polling fallback) are either easy to write ourselves (chunk "rooms" = a `Map<chunkKey, Set<socket>>`, ~30 lines reconnect helper) or unnecessary (every target browser has WebSockets). Fewer layers = easier to understand. |
| Protocol | Shared TypeScript message types + **zod** validation on the server | One source of truth for client and server; never trust client input. |
| Database | **SQLite** (`better-sqlite3`) + **Drizzle ORM** | Single file on the VPS, zero ops, fast for this workload. Drizzle gives typed schema + migrations and can switch to Postgres later without rewriting queries. |
| Identity | **Username + random device token** (no passwords) | First visit claims a username and receives a secret token (stored in `localStorage`, hashed in the DB). Nobody can impersonate your name, and there are no passwords to leak. |
| 3D | **Plain Three.js** in an imperative engine (ported from the original classes) | Chunk meshes built in workers and swapped in imperatively; react-three-fiber would add abstraction without much gain here. |
| 2D map | **OpenLayers** + OSM tiles | Native EPSG:3857 (Web Mercator), which we also use as our world grid (see §2). |
| AR | **WebXR `immersive-ar`** with `hit-test`, `local-floor`, `dom-overlay` | Supported by Chrome on Android (target: Samsung S26 Ultra). |
| Workers | Web Worker for **chunk meshing** (+ minimap tile rasterising); Service Worker for **PWA** | Meshing is the main CPU cost; moving it off the main thread keeps the frame rate smooth. |
| PWA | `app/manifest.ts` + hand-written `public/sw.js` (per Next 16 PWA guide) | Small and understandable. Can move to Serwist later if precaching gets complex. |
| Tests | **Vitest** for pure logic (coordinates, chunking, meshing, protocol) | The math is where bugs hide; it's easy to test without a browser. |
| Hosting | **Your VPS**: Node process (pm2 or Docker) behind **Caddy** (automatic HTTPS) | Vercel cannot hold long-lived WebSocket connections. One process serves both Next and `ws`. WebXR requires HTTPS, which Caddy gives for free. |
| Package manager | npm (lockfile already present) | Easy to switch to pnpm if you prefer. |

### Custom server notes (Next 16 specifics)
- `server.ts` creates one `http.Server`, hands normal requests to `app.getRequestHandler()`, and handles
  `upgrade` events: path `/ws` → our `WebSocketServer({ noServer: true })`, **everything else → Next's
  upgrade handler** (otherwise dev HMR breaks).
- `server.ts` is *not* compiled by Next. Dev runs it with `tsx watch`, production runs the compiled output.
- Custom server is incompatible with `output: 'standalone'`, so the deploy is a normal `next build` + `node`.

---

## 2. World model

### Coordinates
- **Grid = Web Mercator (EPSG:3857)**, 1 voxel = 1 Mercator unit:
  - `voxelX = floor(mercX)`, `voxelZ = floor(-mercY)` (Three.js +Z points south), `voxelY` = height layer.
  - Height range `0 … 255` (configurable).
  - Integers fit in 32 bits (max ≈ ±20,037,508).
- Same grid everywhere, and it lines up directly with OpenLayers.
- Trade-off: a Mercator unit is `cos(latitude)` real metres, so a voxel is about 0.62 m in the Netherlands.
  The browser world doesn't care. In AR we scale cubes by `cos(lat)` so they line up with the ground.
- **Floating origin:** Three.js uses float32 on the GPU, which jitters at ~10⁷ coordinates. The renderer
  keeps a local origin near the camera and positions chunks relative to it, re-basing when the camera moves far.

### Chunks
- Chunk = **16×16×16** voxels, key `cx,cy,cz`.
- **Server:** clients subscribe to the chunk **columns** (all 16 chunks stacked at one `cx,cz`) inside their
  view distance. The world is only 16 chunks tall and mostly empty, so whole columns are simpler than single
  chunks. The server sends the column's non-empty chunks on subscribe and broadcasts changes **only to that
  column's subscribers**.
- **Client:** one mesh per chunk (not one per voxel), built in a Web Worker with face culling (greedy
  meshing later if needed). Results are sent back as transferable `ArrayBuffer`s. Chunks beyond the view
  distance are unloaded.
- Raycasting hits chunk meshes. The voxel is found from hit point ± ½·normal (place = outside, delete = inside).

### Colours
- A fixed **palette** (e.g. 16 colours), stored as a small integer index. This keeps payloads tiny, makes
  validation trivial, and lets materials be shared.

---

## 3. Data model (SQLite / Drizzle)

```
users        id, username (unique, case-insensitive), token_hash, created_at, last_seen_at
voxels       x, y, z (PK), color, user_id → users, placed_at        -- current world state
             index on (cx, cy, cz) generated columns for chunk queries
voxel_events id, action ('place'|'delete'), x, y, z, color, user_id, created_at   -- full history ("who placed what")
```

The cooldown is enforced server-side per user, for placing and deleting. `PLACE_COOLDOWN_MS` defaults to `0` (off) and is set in `.env`.
Other limits (Phase 10): 60-message bursts / 30 per second per connection (persistent flooders are disconnected),
16 open connections and 20 new usernames (then one per 30 s) per address. Behind a reverse proxy set `TRUST_PROXY=1`.

---

## 4. WebSocket protocol (draft)

Client → server: `hello {token?, username?}`, `subscribe {columns[]}`, `unsubscribe {columns[]}`,
`place {x,y,z,color}`, `delete {x,y,z}`, `pose {position, rotation}` (throttled, only when moved).

Server → client: `welcome {user, token?}`, `error {code, message}`, `chunk {key, voxels}`,
`voxel {action, x,y,z,color?, by}`, `cooldown {ms}`, `player:join {id, username, pose}`, `player:pose {id, pose}`,
`player:leave {id}` (only for players whose camera is in a column you're subscribed to; `id` is per connection,
so one user in two tabs is two players).

All messages are JSON to start, validated with zod. Binary chunk snapshots can be added later if bandwidth matters.

---

## 5. Project structure (target)

```
server.ts                 custom Next + ws server
server/                   config, auth/ (tokens), db/ (drizzle schema, client, migrations/),
                          realtime/ (ws transport, GameServer, rooms, presence, limits), stores/
shared/                   code used by both client and server (no DOM, no Node APIs)
  coords.ts chunks.ts palette.ts protocol.ts world.ts
app/                      Next routes: / (play), /map, /offline, layout, manifest.ts
components/               React UI: GameView, Hud, MapView, ServiceWorker
engine/                   Three.js engine (ported/re-architected from original)
  Engine.ts Game.ts Ghost.ts PlayerAvatars.ts picking.ts origin.ts world/ xr/
workers/                  mesher.worker.ts, minimap.worker.ts
lib/                      socket.ts (reconnecting typed WebSocket client), store.ts, pwa.ts, map/
public/sw.js, icons/
scripts/                  generate-icons.mjs
deploy/                   Caddyfile, Caddyfile.pm2
Dockerfile, docker-compose.yml, ecosystem.config.cjs
```

---

## 6. Phases

Each phase lives on its own **feature branch** with small atomic commits. I stop at the end of every phase
so you can review, try it, and merge before the next one starts.

| # | Status | Branch | Goal | Done when |
|---|---|---|---|---|
| 0 | ✅ Done | `docs/project-plan` | This plan, `.gitignore` cleanup | Plan reviewed & merged |
| 1 | ✅ Done | `feature/shared-core` | Coordinates, chunk math, palette, protocol types + Vitest | Tests green; conversions geo ↔ voxel ↔ chunk verified |
| 2 | ✅ Done | `feature/ws-server` | `server.ts` (Next + ws on `/ws`, HMR passthrough), hello/username claim, in-memory world, chunk subscriptions | Two browser tabs exchange voxel events via the server |
| 3 | ✅ Done | `feature/persistence` | Drizzle + SQLite schema, migrations, users/tokens, voxels + event log | World and usernames survive a server restart |
| 4 | ✅ Done | `feature/3d-world` | Three.js scene in a client component, fly/orbit controls, chunk renderer (main thread first), ghost cube, place/delete, palette HUD | Playable single-player-feel world backed by the server |
| 5 | ✅ Done | `feature/chunk-streaming` | Mesher Web Worker, view-distance subscribe/unload, floating origin | Smooth FPS while flying across many chunks |
| 6 | ✅ Done | `feature/presence` | Player avatars + name labels, throttled pose sync, nearby-only | See other players move in real time |
| 7 | ✅ Done | `feature/map` | `/map` (or side panel) with OpenLayers: OSM base, voxel overlay (worker-rasterised tiles), player markers, click-to-teleport, "go to my location" | Map and 3D world show the same place |
| 8 | ✅ Done | `feature/ar` | WebXR AR session: GPS + compass anchoring, hit-test reticle, place/delete in AR, dom-overlay HUD, non-AR fallback | Place a voxel in AR on the S26 and see it appear in the browser |
| 9 | ✅ Done | `feature/pwa` | Manifest, icons, service worker (app-shell cache, offline page), install prompt | Chrome reports no installability errors (Lighthouse dropped its PWA audits in v12); offline page works; installable on Android |
| 10 | ✅ Done | `feature/hardening` | Cooldown, rate limiting, input validation, reconnect + resync, error/offline UI | Abuse cases rejected cleanly |
| 11 | ✅ Built (VPS run pending) | `feature/deploy-docs` | Production build script, pm2/Docker, Caddy config, README (setup + usage) | Running on the VPS over HTTPS. Docker/Caddy/pm2 files and README done; the image's runtime file set was tested locally, the real VPS deploy is the owner's step |

### Testing on the phone during development
WebXR needs a secure context. Easiest: **USB + `chrome://inspect` port forwarding** (`localhost:3000` on
the phone counts as secure). Alternatives: a Cloudflare tunnel, or deploying to the VPS.

---

## 7. Known risks / honest limitations
- **AR alignment is approximate.** Phone GPS is accurate to ~3–10 m and compass heading drifts, so
  geo-anchored voxels will be roughly in place, not centimetre-accurate. Phase 8 starts with "anchor the
  world at my GPS position + heading" and can add a manual nudge/rotate calibration.
- **AR floor detection depends on ARCore.** The floor height is measured from hit-test planes (the lowest
  flat surface seen repeatedly, at least 0.8 m below the phone, so table tops don't count) and aiming uses a
  virtual floor plane at that height. In poor light or on plain floors scanning can take longer; the HUD
  says so, and "Floor" re-scans.
- **Mercator voxel size varies with latitude** (see §2). This is acceptable for a global canvas.
- **SQLite = single server process.** That's fine for this scale. Drizzle keeps the door to Postgres open.

## 8. Nice-to-haves (not scheduled)
Most of the original list moved into the roadmap below (greedy meshing, binary protocol, undo, "who placed
this", timelapse). Still unscheduled: a changelog RSS feed (as in the original), and Postgres + Redis pub/sub
for running several server instances (only worth it with many simultaneous players; SQLite on one server
goes a long way).

---

## 9. Roadmap after the first version

Phases 0–11 built the app. These phases turn it into something strangers can safely use and want to come
back to. Same way of working: one branch per phase, small commits, a stop for review at the end.

**Public launch gate:** phases 12, 14, 15 and 17 must be done before the link is shared widely. Phase 14
especially: today AR players broadcast their exact real-world position to everyone nearby.

| # | Status | Branch | Goal | Done when |
|---|---|---|---|---|
| 12 | | `feature/ci-ops` | **Go live properly.** GitHub Actions (typecheck, lint, tests, Docker build) on every push; deploy to the VPS when `main` changes; VPS hardening (firewall 22/80/443 only, SSH keys only, automatic security updates); nightly off-site SQLite backups (e.g. restic) with a tested restore; uptime check and error reporting (browser + server) | A push to `main` deploys by itself; a backup has been restored on a fresh machine; downtime triggers an alert |
| 13 | | `feature/e2e-tests` | Move the browser test harness used during development (fake WebXR device, presence, map accuracy, abuse cases, PWA checks) into the repo as Playwright tests, run in CI | CI runs them on every pull request |
| 14 | | `feature/location-privacy` | **AR location privacy.** Don't share an AR player's exact real-world position by default: opt-in "show me to others", and when shared, coarse (snapped to a larger cell) and slightly delayed. Desktop/map positions are virtual and unaffected | No exact AR position leaves the device without the player's consent |
| 15 | | `feature/moderation` | Admin role; ban by user and by address; username filter; "undo everything this user did" from `voxel_events`; report button; optional protected real-world zones (e.g. schools) where AR building is off | A griefer can be banned and all their edits rolled back in one action |
| 16 | | `feature/accounts` | Account recovery and multiple devices: passkeys, optional e-mail magic link, "link another device". Device tokens keep working for players who don't bother | Losing a phone no longer means losing the username |
| 17 | | `feature/legal` | Privacy page (what's stored and for how long; no tracking cookies), terms of use (incl. rules for building at real places), contact details; linked from the HUD and README | Pages live and linked; the stored data matches what the privacy page says |
| 18 | | `feature/history` | "Who placed this?" on tap; undo my last edit; timelapse replay of an area from `voxel_events`; pick a sensible default cooldown | Tapping a voxel shows its author; a timelapse of any area plays back |
| 19 | | `feature/discovery` | Activity heatmap on the map; "jump to where people are building"; share links and screenshots; first-time tutorial; Dutch translation | A new player finds live activity within a minute |
| 20 | | `feature/support` | Donations and supporter flair, then cosmetic avatar skins (see §10). Needs phase 16 (purchases must survive a lost phone) | Someone can support the project and sees their flair in-game |
| 21 | | `feature/performance` | Server-side map tiles so voxels show when zoomed out; greedy meshing; binary chunk protocol | The map shows voxels at city zoom; chunk payloads and triangle counts measurably smaller |
| 22 | | `spike/native` | Research spike: a native wrapper (Capacitor) for iPhone AR (Safari has no WebXR) and for ARCore's Geospatial API (centimetre-level alignment using Street View data) | A written recommendation: go native or not, with effort and app-store implications |

Suggested order: 12 → 13 → 14 → 15 → 17 (launch) → 16 → 18 → 19 → 20, with 21 and 22 whenever they fit.

---

## 10. Monetisation (ideas, not scheduled)

The goal is to cover costs and maybe earn something, without breaking what makes a shared canvas fun:
**everyone plays by the same rules.**

### Principles
- **No pay-to-win.** Money never buys a shorter cooldown, extra colours on the shared canvas, bigger edits or
  protection from deletion. The canvas stays equal for everyone; paid things are cosmetic or are separate spaces.
- **No loot boxes** (paid random rewards). Belgium bans them and the Netherlands has fined them; not worth the risk.
- **No ads in the world or in AR.** They earn little and spoil the experience. No crypto/NFTs.
- **Sell on the web, not in app stores.** Apple and Google take 15–30% of digital goods sold inside apps (and
  Apple requires its own payment system there). Relevant if phase 22 leads to a native app.
- **Minors will play** (it started as a school project): purchases need clear prices, no pressure tactics,
  and parental-friendly rules.

### Options, roughly from easiest to biggest
| Option | What | Effort | Potential | Fit |
|---|---|---|---|---|
| **Donations** | Ko-fi / GitHub Sponsors / Open Collective link, plus a public "server costs covered this month" meter (a VPS is about €5–10/month) | Low | Covers hosting | Excellent: transparent, no pressure |
| **Supporter flair** | Donors get a badge or coloured name label and a "supporter" marker on the map | Low (needs phase 16) | Small, but motivates donations | Excellent |
| **Cosmetic skins** | One-time purchases: avatar head shapes, hats, colours, name-label styles, map-marker styles, AR reticle styles. Only how *you* look, never the canvas | Medium | Small to medium | Good |
| **Supporter subscription** | €2–3/month: all cosmetics, flair, early access to events, a private sandbox world to practise builds | Medium | Steady small income | Good, if the free game stays complete |
| **Private worlds** | Separate worlds for groups: classes (geography, art, maths in 3D/AR), team days, festivals, weddings; paid per event or per month, with their own admin and moderation. Needs a world id in the data model and per-world admins | Medium–high | **Largest**: organisations pay for tools, players don't have to | Very good: education is a natural fit for this project's origin |
| **Sponsored events** | Cities, museums, festivals or tourism boards sponsor a season, an AR art trail or a themed palette, clearly labelled as sponsored | High (sales work) | Medium, irregular | Okay, with strict labelling and no ads in the world |
| **Keepsakes** | Timelapse video of your area, poster prints, 3D-print export (STL) of a build via print-on-demand | Medium | Small, but fun and shareable (free marketing) | Good: builds on phase 18 |

### Practicalities
- **Payments:** Mollie (Dutch; iDEAL, Bancontact, cards) or Stripe, using hosted checkout plus webhooks, so no card
  data ever touches our server. Purchases are stored per account (phase 16) and checked server-side.
- **Business side:** registration with the KvK (Chamber of Commerce) once it's more than incidental income, EU VAT
  (the OSS scheme for sales to other EU countries), and refund and withdrawal rules in the terms (phase 17).
- **Suggested path:** donations + supporter flair first (cheap, honest, tests interest), then cosmetics, and
  explore private worlds for schools/events once the game has proven itself in public.
