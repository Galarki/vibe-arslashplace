# ARslashplace

A shared, real-time voxel canvas tied to real-world coordinates, in the spirit of r/place but with cubes. Everyone edits the same world, and every placement shows up live for everyone else.

You can play it three ways:

- in 3D in the browser (`/`),
- on a 2D map with the voxels overlaid on real geography (`/map`),
- in AR on an Android phone with Chrome (WebXR), where the voxels sit at their real-world location.

It is installable as a PWA.

## Features

- Place and delete coloured cubes (16-colour palette) on a world grid based on Web Mercator (EPSG:3857).
- Live sync over WebSockets: edits, and other players' avatars with name labels.
- Chunked world (16x16x16 voxels), meshed in a Web Worker; only nearby chunks are streamed.
- OpenLayers map with a voxel overlay, player markers, click to jump into the 3D view, and "My location".
- AR with GPS and compass anchoring, floor detection, and manual alignment.
- Username plus a random device token instead of passwords.
- Persistent world and full edit history in SQLite.
- Server-side limits: edit cooldown, message rate limits, connection limits.
- PWA: app manifest, service worker, offline page.

## Requirements

- Node.js 24
- npm

## Quick start (development)

```bash
npm install
npm run dev
```

Then open http://localhost:3000. The SQLite database is created in `./data/` on first start and migrated automatically.

Windows notes:

- In PowerShell, use `npm.cmd` instead of `npm` (the default execution policy blocks `npm.ps1`).
- If `npm install` fails while building `better-sqlite3` (no Visual Studio installed), run `npm install --ignore-scripts`. The package ships a prebuilt Windows binary, so nothing needs compiling.

### Testing on an Android phone over USB

AR (WebXR) and geolocation need a secure context. `http://localhost` counts as one, so forward the phone's port 3000 to your PC:

1. Enable USB debugging on the phone and connect it. Tap "Allow" on the phone when it asks.
2. Run `adb reverse tcp:3000 tcp:3000`. With Android Studio, adb is in `%LOCALAPPDATA%\Android\Sdk\platform-tools`.
3. Open `http://localhost:3000` in Chrome on the phone.

If `adb devices` shows `unauthorized`, tap Allow on the phone again. This is also why the server listens on `127.0.0.1` by default: `adb reverse` connects over IPv4, and `localhost` may resolve to IPv6 only.

## Scripts

| Script | What it does |
|---|---|
| `npm run dev` | Starts `server.ts` with `tsx watch` (Next dev mode with HMR, plus the WebSocket). |
| `npm run build` | `next build`: the production build. |
| `npm start` | Runs `server.ts` in production mode. Run `npm run build` first. |
| `npm test` | Runs the Vitest tests once. |
| `npm run test:watch` | Vitest in watch mode. |
| `npm run typecheck` | `tsc --noEmit`. Run `npm run build` once first so Next's generated types exist. |
| `npm run lint` | ESLint. |
| `npm run db:generate` | Generates a new Drizzle migration after a schema change. |
| `npm run db:studio` | Opens Drizzle Studio to browse the database. |
| `npm run docker:up` | `docker compose up -d --build`. |
| `npm run docker:logs` | Follows the Docker Compose logs. |

## Configuration

Environment variables, read from the process environment or from `.env` / `.env.local` (Next loads these). Copy `.env.example` to start. All are optional except `DOMAIN` for Docker Compose.

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `3000` | Port the server listens on. |
| `HOST` | `127.0.0.1` | Interface to listen on. Use `0.0.0.0` to reach it from other devices (the Docker image sets this). |
| `DATABASE_PATH` | `./data/arslashplace.db` | SQLite file, created and migrated on start. `:memory:` saves nothing. |
| `PLACE_COOLDOWN_MS` | `0` (off) | Minimum time between two edits (place or delete) per user, in milliseconds. Shared by all of a user's tabs and devices. |
| `MAX_COLUMNS_PER_CLIENT` | `1024` | Maximum chunk columns one client may be subscribed to at once. |
| `MAX_CONNECTIONS_PER_IP` | `16` | Maximum open WebSocket connections per client address. |
| `TRUST_PROXY` | `0` | Set to `1` behind a reverse proxy you control (Caddy) so the per-address limits use the visitor's real address from `X-Forwarded-For`. Leave at `0` when the server faces the internet directly. |
| `DOMAIN` | empty | Public domain for Caddy (compose and `deploy/Caddyfile`). Not read by the app. |

## How to play

The first time, pick a username. It is tied to a secret token stored in your browser, so nobody else can use your name, and there is no password.

Desktop (3D view):

- Click: place a cube (or delete one in delete mode).
- Drag: pan. Right-drag: rotate. Scroll: zoom.
- WASD or arrow keys: move; hold Shift to go faster.
- X: switch between place and delete mode. The palette and the mode buttons are at the bottom.

Phone (3D view): one finger drags to pan, two fingers pinch to zoom and rotate, tap to place or delete. Pick the mode and colour with the buttons at the bottom.

Map (`/map`): browse the real map; zoom in to see voxels. Click a spot and press "Play here" to jump there in 3D, or use "My location".

AR (Android Chrome, over HTTPS):

1. Tap "Enter AR" and allow location access when asked. If the permission prompt interrupts, tap "Enter AR" again.
2. Scan the floor with the camera until the HUD says it is found.
3. Tap to place a cube where the crosshair points.
4. The compass is only roughly right. Turn the world with the ⟲ / ⟳ buttons (5 degrees per tap) and use "Recenter" to realign. "Floor" re-scans the floor height.

AR alignment is approximate: phone GPS is accurate to a few metres.

## Production deployment

The app is one long-running Node process that serves Next.js and the WebSocket on the same port, with a local SQLite file. That is why it cannot run on Vercel or similar serverless platforms: they cannot hold long-lived WebSocket connections or keep a writable local database.

AR, geolocation and the service worker require HTTPS. Caddy obtains and renews certificates automatically, so you only need a domain pointing at the server.

### Option A: Docker Compose with Caddy (recommended)

1. Create a DNS A (and AAAA) record for your domain pointing at the VPS, and open ports 80 and 443 (443 on UDP too, for HTTP/3).
2. On the VPS, clone the repository and configure it:
   ```bash
   git clone https://github.com/Galarki/vibe-arslashplace.git arslashplace && cd arslashplace
   cp .env.example .env
   ```
   Edit `.env`: set `DOMAIN=place.example.com`, and optionally `PLACE_COOLDOWN_MS` and the other limits.
3. Start it:
   ```bash
   docker compose up -d --build
   ```
4. Watch the logs with `docker compose logs -f` (or `npm run docker:logs`).

The `app` container publishes no port; only the `caddy` container reaches it, over the compose network, with `TRUST_PROXY=1`.

Update:

```bash
git pull && docker compose up -d --build
```

Database: it lives in the named volume `app-data`, mounted at `/app/data`, and survives rebuilds. Back it up with SQLite's online backup, which is safe while the server runs:

```bash
docker compose exec app node -e "require('better-sqlite3')('/app/data/arslashplace.db').backup('/app/data/backup.db').then(()=>console.log('ok'))"
docker compose cp app:/app/data/backup.db ./backup.db
docker compose exec app rm /app/data/backup.db
```

To restore, stop the stack, put the file in the volume as `arslashplace.db` (and remove any `-wal` and `-shm` files next to it), and start again.

### Option B: pm2 and Caddy on the host

1. Install Node 24, pm2 (`npm i -g pm2`) and Caddy on the VPS.
2. In the project directory:
   ```bash
   npm ci
   npm run build
   cp .env.example .env     # optional: set limits such as PLACE_COOLDOWN_MS
   pm2 start ecosystem.config.cjs
   pm2 save
   pm2 startup              # run the command it prints, so pm2 starts on boot
   ```
   `ecosystem.config.cjs` runs `server.ts` with tsx on `127.0.0.1:3000` with `TRUST_PROXY=1`. Next loads `.env` itself.
3. Use `deploy/Caddyfile.pm2` as `/etc/caddy/Caddyfile`, replace `{$DOMAIN}` with your domain (or set `DOMAIN` in Caddy's environment), and run `sudo systemctl reload caddy`.
4. Update with `git pull && npm ci && npm run build && pm2 restart arslashplace`. The database is the file at `DATABASE_PATH` (default `./data/arslashplace.db`); copy it with `sqlite3 data/arslashplace.db ".backup backup.db"`.

The Caddyfiles add HSTS and a few basic security headers. They deliberately set no Content-Security-Policy or Permissions-Policy, which could block the camera, WebXR, geolocation or the OpenStreetMap tiles.

## Limits and abuse protection

All enforced on the server:

- Edit cooldown: `PLACE_COOLDOWN_MS` per user, across all their tabs and devices. Off by default.
- Messages per connection: bursts of up to 60, then 30 per second on average. Excess messages are dropped, and a connection that keeps flooding (150 drops within 10 seconds) is disconnected.
- Connections: at most 16 open WebSockets per address (`MAX_CONNECTIONS_PER_IP`).
- New usernames: 20 per address, then one more every 30 seconds.
- Message size: at most 16 KB per message.
- Subscriptions: at most 1024 chunk columns per client.
- All messages are validated with zod.

The per-address limits need the real client address. Behind Caddy set `TRUST_PROXY=1` (the compose and pm2 files do); with the server exposed directly keep it `0`, otherwise clients could fake their address with a header.

## Project structure

```
server.ts          Custom server: Next.js and the WebSocket (/ws) on one port
server/
  config.ts        Environment variables
  db/              Drizzle schema, SQLite client, SQL migrations
  auth/            Device tokens
  realtime/        WebSocket transport, game logic, rooms, presence, rate limits
  stores/          User and world storage (SQLite and in-memory)
shared/            Code used by client and server: coordinates, chunks, palette, protocol
engine/            Three.js engine: rendering, controls, ghost cube, avatars
  world/           Client-side world, meshing, worker pool
  xr/              WebXR AR session, anchoring, floor detection
lib/               Client helpers: reconnecting socket, store, PWA, map code (lib/map)
components/        React UI: HUD, game view, map view, service worker registration
app/               Next.js routes: / (play), /map, /offline, manifest, icons
workers/           Web Workers: chunk mesher, map tile rasteriser
public/            sw.js (service worker) and icons
scripts/           generate-icons.mjs
deploy/            Caddyfile (Docker) and Caddyfile.pm2 (host)
Dockerfile, docker-compose.yml, ecosystem.config.cjs   Deployment
```

## Tests

```bash
npm test             # Vitest
npm run typecheck    # TypeScript
npm run lint         # ESLint
```

## Further reading

`PLAN.md` describes the design decisions, the world and data model, the WebSocket protocol, and the development phases.
