#!/bin/bash
# Runs the game server and nginx. If either stops, so does the container, so that Docker can start it again.
#   PORT   the port to serve on (default 8080; many hosts set it themselves)
sed "s/__PORT__/${PORT:-8080}/" docker/nginx.conf > /tmp/nginx.conf

PORT=2567 node --import tsx apps/server/src/index.ts &
game=$!
nginx -c /tmp/nginx.conf -g 'daemon off;' &
web=$!

stop() { kill -TERM "$game" "$web" 2>/dev/null; }
trap stop TERM INT
wait -n
code=$?
stop
wait
exit "$code"
