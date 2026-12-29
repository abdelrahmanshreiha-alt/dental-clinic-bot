#!/usr/bin/env bash
# Regression suite with a fake Gemini: bash tests/fake-gemini/run.sh   (Git Bash, about a minute)
# Uses its own n8n, Postgres and network (cltest-*) and removes them at the end. Never touches the real n8n or database.
set -uo pipefail; SECONDS=0
export MSYS_NO_PATHCONV=1
win() { if command -v cygpath >/dev/null; then cygpath -m "$1"; else echo "$1"; fi; }
HERE=$(cd "$(dirname "$0")" && pwd); ROOT=$(win "$HERE/../..")
if docker ps -a --format '{{.Names}}' | grep -q '^cltest-' || docker network inspect cltest >/dev/null 2>&1; then
  echo "cltest-* containers or network already exist: another run is active, or one was interrupted. Check and remove them first."; exit 2; fi
TMPD=$(mktemp -d); T=$(win "$TMPD")
cleanup() { docker rm -f -v cltest-n8n cltest-runner cltest-pg >/dev/null 2>&1; docker network rm cltest >/dev/null 2>&1; rm -rf "$TMPD"; }
trap cleanup EXIT
# Same n8n version as the real container, if there is one.
IMG=${N8N_IMAGE:-$(docker inspect n8n --format '{{.Image}}' 2>/dev/null || echo docker.n8n.io/n8nio/n8n:latest)}
PW=$(node -e 'console.log(require("crypto").randomBytes(12).toString("hex"))')
WEB=$(node "$(win "$HERE/prepare.js")" "$T" "$PW") || exit 2
docker network create cltest >/dev/null || exit 2
docker run -d --name cltest-pg --network cltest -e POSTGRES_USER=t -e POSTGRES_DB=t -e POSTGRES_PASSWORD="$PW" \
  -v "$ROOT/db/schema.sql:/docker-entrypoint-initdb.d/01.sql:ro" -v "$ROOT/db/functions.sql:/docker-entrypoint-initdb.d/02.sql:ro" \
  -v "$ROOT/db/clinic_n8n.sql:/docker-entrypoint-initdb.d/03.sql:ro" postgres:17-alpine >/dev/null || exit 2
docker run -d --name cltest-runner --network cltest --entrypoint sleep -v "$T:/t:ro" -v "$ROOT/tests:/tests:ro" "$IMG" 3600 >/dev/null || exit 2
docker run -d --name cltest-n8n --network cltest -e N8N_DIAGNOSTICS_ENABLED=false -v "$T:/t:ro" "$IMG" >/dev/null || exit 2
# A new n8n must have started once before credentials can be imported (its roles do not exist until then).
for _ in $(seq 1 60); do docker logs cltest-n8n 2>&1 | grep -q "Editor is now accessible" && break; sleep 1; done
echo "n8n started (${SECONDS}s)"
docker exec cltest-n8n sh -ec 'n8n import:credentials --input=/t/creds.json & c=$!; n8n import:workflow --separate --input=/t/wf; wait $c; p=; for i in clinicError00001 clinicSend000001 clinicMain000001; do n8n publish:workflow --id=$i & p="$p $!"; done; for x in $p; do wait $x; done' >"$TMPD/setup.log" 2>&1 \
  || { echo "could not set up the test n8n:"; tail -20 "$TMPD/setup.log"; exit 2; }
ready=no; docker exec cltest-runner node /tests/fake-gemini/ready.js "$WEB" && ready=yes
echo "workflows ready (${SECONDS}s)"
[ $ready = yes ] || { docker logs cltest-n8n 2>&1 | tail -30; exit 2; }
docker exec cltest-runner sh -c 'PG_MODULE=$(ls -d /usr/local/lib/node_modules/n8n/node_modules/.pnpm/pg@*/node_modules/pg | head -1) node /tests/fake-gemini/suite.js "$1"' sh "$WEB"
