#!/bin/bash
# Runs the game server and the web server. If either stops, so does the container, so that Docker can start it again.
#   PORT          the port to serve on (default 8080; many hosts set it themselves)
#   SITE_ADDRESS  a domain, to serve it on 80 and 443 with a certificate of its own
export SITE_ADDRESS="${SITE_ADDRESS:-:${PORT:-8080}}"

PORT=2567 node --import tsx apps/server/src/index.ts &
game=$!
caddy run --config docker/Caddyfile --adapter caddyfile &
web=$!

stop() { kill -TERM "$game" "$web" 2>/dev/null; }
trap stop TERM INT
wait -n
code=$?
stop
wait
exit "$code"
