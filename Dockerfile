# One Tap in one container on one port: Caddy serves the page and passes /gs on to the game server beside it.
#   docker build -t onetap . && docker run -p 8080:8080 onetap      (more in README.md, "Hosting with Docker")
# The page (the same for every processor, so it's built on the builder's own)
FROM --platform=$BUILDPLATFORM node:24-bookworm-slim AS client
# (npm fetches uWebSockets.js, which Colyseus asks for, with git)
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/client/package.json apps/client/
COPY apps/server/package.json apps/server/
COPY packages/shared/package.json packages/shared/
RUN npm ci --no-audit --no-fund
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/client apps/client
# The game server is on the page's own address, whatever port that is
ENV VITE_SERVER_URL=/gs
RUN npm run build && find apps/client/dist -name '*.map' -delete

# The game server's packages, without what is only for building
FROM node:24-bookworm-slim AS server
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/client/package.json apps/client/
COPY apps/server/package.json apps/server/
COPY packages/shared/package.json packages/shared/
RUN npm ci --omit=dev --workspace=@blockops/server --workspace=@blockops/shared --no-audit --no-fund \
  # 125 MB, and the game uses the other WebSocket server
  && rm -rf node_modules/uWebSockets.js

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production XDG_DATA_HOME=/data XDG_CONFIG_HOME=/data/config
COPY --from=caddy:2 /usr/bin/caddy /usr/local/bin/caddy
COPY --from=server /app ./
COPY tsconfig.base.json LICENSE CREDITS.md ./
COPY packages/shared packages/shared
COPY apps/server apps/server
COPY --from=client /app/apps/client/dist public
COPY docker/Caddyfile docker/start.sh docker/
RUN mkdir -p /data/config && chown -R node:node /data
USER node
# Certificates, when SITE_ADDRESS is a domain
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s \
  CMD ["node", "-e", "fetch('http://127.0.0.1:2567/__healthcheck').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["bash", "docker/start.sh"]
