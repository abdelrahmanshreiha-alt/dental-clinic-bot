#!/usr/bin/env bash
# Live tests against the real n8n, database and Gemini: bash tests/live.sh   (Git Bash, about 11 minutes; ask the owner first)
# The chat is public while this runs. It is unpublished at the end, on any failure, on Ctrl+C, and, if this script itself is
# killed, by a timer inside the n8n container after 15 minutes. Deletes nothing: lists the test rows for review.
set -uo pipefail
export MSYS_NO_PATHCONV=1; cd "$(dirname "$0")/.."
ID=clinicMain000001; URL=http://localhost:5678/webhook/$(node -p 'JSON.parse(require("fs").readFileSync("workflows/clinic-main.json")).nodes[0].webhookId')/chat
# loadPreviousSession with a session ID: checks the chat without storing anything.
status() { curl -s -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -d '{"action":"loadPreviousSession","sessionId":"test-probe"}' "$URL"; }
wait_for() { for _ in $(seq 60); do [ "$(status)" = "$1" ] && return 0; sleep 1; done; return 1; }
off() {
  trap - EXIT; trap '' INT TERM HUP
  kill $(jobs -p) 2>/dev/null
  for _ in 1 2 3; do docker exec n8n n8n unpublish:workflow --id=$ID >/dev/null; wait_for 404 && { echo "chat is OFF (404) at $(date +%T)"
    docker exec n8n sh -c 'kill $(cat /tmp/clinic-off.pid) 2>/dev/null; rm -f /tmp/clinic-off.pid'; return; }; done
  echo "WARNING: THE CHAT IS STILL ON. Unpublish clinic-main in n8n now."; exit 3; }
trap off EXIT; trap 'exit 130' INT TERM HUP
docker exec -d n8n sh -c 'echo $$ > /tmp/clinic-off.pid; sleep 900; n8n unpublish:workflow --id=clinicMain000001' || exit 2
docker exec n8n sh -c 'sleep 1; kill -0 $(cat /tmp/clinic-off.pid)' || { echo "safety timer not running: not publishing"; exit 2; }
docker exec n8n n8n publish:workflow --id=$ID >/dev/null && wait_for 200 || { echo "chat did not come up"; exit 2; }
echo "chat is ON at $(date +%T)"
# In the background, so that a signal is handled at once and not only after the tests.
node tests/live.js & wait $!; a=$?
E=$(mktemp); node tests/live-expiry.js >"$E" & wait $!; cat "$E"; grep -q '^PASS' "$E"; b=$?; rm -f "$E"
off
echo "rows made by the tests:"
docker exec -i dental-booking-db sh -c 'psql -X -qAt -U $POSTGRES_USER -d $POSTGRES_DB' <<'SQL'
select 'appointments|'||id||'|'||patient_ref||'|'||doctor||'|'||lower(during)||'|'||status from appointments where patient_ref like 'chat:test-%' order by id;
select 'pending_actions|'||user_ref||'|'||action||'|'||stage from pending_actions where user_ref like 'test-%' order by user_ref;
select 'processed_messages|'||message_id from processed_messages where message_id like 'test-%' order by processed_at;
SQL
echo "live.js: $a, live-expiry.js: $b (0 = passed)"; [ $a = 0 ] && [ $b = 0 ]
