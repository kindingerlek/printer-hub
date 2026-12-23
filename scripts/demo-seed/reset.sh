#!/bin/sh
# Deletes everything in one demo (its hub and its Spoolman) and tells the same
# story in it again: the same people, password, events and values every time.
# Only touches the containers and volumes of the project named. Takes a few
# minutes, and needs Docker and `npm ci`. No browser is used.
#
#   scripts/demo-seed/reset.sh --yes --project NAME
#
# NAME is the Compose project, as `docker compose ls` shows it, so another demo
# is never deleted by mistake. A new name makes a new demo: pick its ports with
# HUB_DEMO_PORT and SPOOLMAN_DEMO_PORT.
set -eu
yes="" project=""
while [ $# -gt 0 ]; do
  case "$1" in
    --yes) yes=1 ;;
    --project) project="${2:-}"; [ $# -gt 1 ] && shift ;;
    *) echo "Unknown option: $1"; exit 1 ;;
  esac
  shift
done
[ -n "$project" ] || { echo "Say which demo to reset: --project NAME (see docker compose ls)."; exit 1; }
[ -n "$yes" ] || { echo "This deletes all data of the demo \"$project\", including its Spoolman. Run it again with --yes."; exit 1; }
here=$(cd "$(dirname "$0")" && pwd)
cd "$here/../.."
[ -x node_modules/.bin/playwright ] || { echo "Playwright is missing. Run npm ci first."; exit 1; }
demo() { docker compose -p "$project" -f compose.demo.yaml "$@"; }
seeder="$project-seeder"
work=$(mktemp -d)
trap 'docker rm -f "$seeder" >/dev/null 2>&1 || true; rm -rf "$work"' EXIT
port() { docker port "$1" "$2" | head -n 1 | sed 's/.*://'; }

demo build printer-hub-demo
docker rm -f "$seeder" >/dev/null 2>&1 || true
demo down -v
demo up -d spoolman
# TRUST_PROXY lets the story give each person an address of their own.
demo run -d --name "$seeder" --no-deps -e TZ=UTC -e TRUST_PROXY=true -p 127.0.0.1::3000 -p 127.0.0.1::3999 printer-hub-demo \
  node --require /app/scripts/demo-seed/preload.js server.js --config config.demo.json >/dev/null

code=""
for _ in $(seq 60); do
  code=$(docker logs "$seeder" 2>&1 | grep -oE '[0-9A-F]{5}-[0-9A-F]{5}' | head -n 1 || true)
  [ -n "$code" ] && docker exec "$seeder" wget -qO- http://spoolman:8000/api/v1/health >/dev/null 2>&1 && break
  sleep 1
done
[ -n "$code" ] || { echo "The hub didn't start:"; docker logs --tail 20 "$seeder"; exit 1; }
spoolman=$(demo ps -q spoolman)
HUB_URL="http://127.0.0.1:$(port "$seeder" 3000)" CONTROL_URL="http://127.0.0.1:$(port "$seeder" 3999)" \
  SPOOLMAN_SEED_URL="http://127.0.0.1:$(port "$spoolman" 8000)" SETUP_CODE="$code" \
  SPOOLMAN_DATES="$work/dates.json" SNAPSHOT_FILE="${SNAPSHOT_FILE:-$work/snapshot.json}" \
  node_modules/.bin/playwright test --config scripts/demo-seed/playwright.config.js \
  || { docker logs --tail 20 "$seeder"; exit 1; }

# Spoolman's API can't set when something was registered, so its database is told.
docker exec -i "$spoolman" python3 -c '
import datetime, json, sqlite3, sys
dates = json.load(sys.stdin)
text = lambda ms: datetime.datetime.fromtimestamp(ms / 1000, datetime.timezone.utc).strftime("%Y-%m-%d %H:%M:%S")
db = sqlite3.connect("/home/app/.local/share/spoolman/spoolman.db", timeout=10)
with db:
    for table in ("vendor", "filament"):
        db.execute(f"UPDATE {table} SET registered = ?", (text(dates["catalog"]),))
    db.executemany("UPDATE spool SET registered = ? WHERE id = ?", [(text(ms), spool) for spool, ms in dates["spools"]])
' < "$work/dates.json"

docker stop "$seeder" >/dev/null
demo up -d
echo
echo "Demo ready at http://127.0.0.1:$(port "$(demo ps -q printer-hub-demo)" 3000)"
echo "Accounts: admin, alice.carter, ben.walker, chloe.morgan, daniel.reed, emma.stone"
echo "Password for all of them: 123456"
echo "What happened in it: docs/demo-story.md"
