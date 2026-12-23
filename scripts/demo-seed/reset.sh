#!/bin/sh
# Deletes everything in the demo (hub and Spoolman) and fills it with fictional
# data again. Only touches the volumes of compose.demo.yaml. Takes a few minutes.
#
#   scripts/demo-seed/reset.sh --yes
#
# Every account gets the password in DEMO_PASSWORD, or a random 6-digit PIN
# shown at the end.
set -eu
[ "${1:-}" = "--yes" ] || { echo "This deletes all demo data, including the demo Spoolman. Run it again with --yes."; exit 1; }
here=$(cd "$(dirname "$0")" && pwd)
cd "$here/../.."
demo() { docker compose -f compose.demo.yaml "$@"; }
seeder="printer-hub-demo-seed"
password=${DEMO_PASSWORD:-$(od -An -N4 -tu4 /dev/urandom | awk 'NR == 1 { printf "%06d", $1 % 1000000 }')}
trap 'docker rm -f "$seeder" >/dev/null 2>&1 || true' EXIT

demo build printer-hub-demo
docker rm -f "$seeder" >/dev/null 2>&1 || true
demo down -v
demo up -d spoolman
demo run -d --name "$seeder" --no-deps -v "$here:/seed:ro" printer-hub-demo \
  node --require /seed/preload.js server.js --config config.demo.json >/dev/null

code=""
for _ in $(seq 60); do
  code=$(docker logs "$seeder" 2>&1 | grep -oE '[0-9A-F]{5}-[0-9A-F]{5}' | head -n 1 || true)
  [ -n "$code" ] && docker exec "$seeder" wget -qO- http://spoolman:8000/api/v1/health >/dev/null 2>&1 && break
  sleep 1
done
[ -n "$code" ] || { echo "The hub didn't start:"; docker logs --tail 20 "$seeder"; exit 1; }
docker exec -e SEED_PASSWORD="$password" -e SETUP_CODE="$code" "$seeder" node /seed/seed.js || { docker logs --tail 20 "$seeder"; exit 1; }

docker stop "$seeder" >/dev/null
demo up -d
echo
echo "Demo ready. Accounts: admin, ana.souza, bruno.lima, carla.mendes, diego.rocha, elisa.prado"
echo "Password for all of them: $password"
