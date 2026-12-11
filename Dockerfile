# syntax=docker/dockerfile:1

# ---- Build stage -----------------------------------------------------------
# Full toolchain: better-sqlite3 ships Linux prebuilt binaries, but if none
# matches (other CPU, libc), npm falls back to compiling it, which needs these.
FROM node:24-bookworm-slim AS build
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app

# Dependencies first, so this layer is cached until the lockfile changes.
COPY package.json package-lock.json ./
RUN npm ci

# Then the sources (see .dockerignore) and the production build into .next.
COPY . .
RUN npm run build

# Drop devDependencies. tsx stays: the custom server (server.ts) is TypeScript
# and is run directly with it, there is no compiled server output.
RUN npm prune --omit=dev

# ---- Runtime stage ---------------------------------------------------------
# A fresh image without compilers, apt caches or devDependencies.
FROM node:24-bookworm-slim AS runtime
WORKDIR /app

# Inside a container the server must listen on all interfaces (the default is
# 127.0.0.1, which Caddy in another container could not reach). TRUST_PROXY and
# the rest come from docker-compose.yml.
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    DATABASE_PATH=/app/data/arslashplace.db

# Only what server.ts and Next need at run time. server/ includes the SQL
# migrations, which run automatically when the server starts.
COPY --from=build --chown=node:node /app/package.json /app/tsconfig.json /app/next.config.ts /app/server.ts ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/.next ./.next
COPY --from=build --chown=node:node /app/public ./public
COPY --from=build --chown=node:node /app/server ./server
COPY --from=build --chown=node:node /app/shared ./shared
COPY --from=build --chown=node:node /app/lib ./lib
COPY --from=build --chown=node:node /app/engine ./engine
COPY --from=build --chown=node:node /app/app ./app

# The SQLite database lives here. Mounted as a volume so it outlives the
# container; created and owned by the non-root user so it is writable.
RUN mkdir -p /app/data && chown node:node /app/data
VOLUME /app/data

# Don't run as root.
USER node
EXPOSE 3000

# Healthy once the HTTP server answers.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
    CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/').then(r=>process.exit(r.status<500?0:1),()=>process.exit(1))"]

# Exec form, no npm or shell in between: tsx runs as the main process and
# forwards SIGTERM, so `docker stop` triggers the server's clean shutdown.
CMD ["node_modules/.bin/tsx", "server.ts"]
