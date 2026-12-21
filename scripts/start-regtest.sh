#!/usr/bin/env bash
# Start the regtest stack for the demo and write e2e-fixtures.json:
# bitcoind, electrs, an RGB proxy (protocol 1.0), local-node-bridge and,
# with VSS=1, a VSS server.
#
#   RGBLN_REPO=/path/to/rgb-lightning-node ./scripts/start-regtest.sh
#   VSS=1 RGBLN_REPO=... ./scripts/start-regtest.sh   # L7–L9 need VSS
#   INDEXER_PORT=50011 ...                             # electrs is published elsewhere
#
# RGBLN_REPO is used only for its docker compose files. Containers that already
# run are kept, and nothing here deletes data: `./regtest.sh start` in that
# repository does, so it is never called.
set -euo pipefail

DEMO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROXY_PORT="${PROXY_PORT:-3003}"
PROXY_IMAGE="${PROXY_IMAGE:-ghcr.io/rgb-tools/rgb-proxy-server:0.4.0}"
PROXY_NAME="rn-demo-rgb-proxy"
# Not 5000: macOS AirPlay Receiver uses it.
BRIDGE_PORT="${BRIDGE_PORT:-5050}"
# Not 8081: Metro uses it.
VSS_PORT="${VSS_PORT:-8181}"
# The host port of electrs in the compose file of RGBLN_REPO.
INDEXER_PORT="${INDEXER_PORT:-50001}"
FIXTURES="${RGB_E2E_FIXTURES:-$DEMO_DIR/e2e-fixtures.json}"

log() { echo "[regtest] $*"; }
die() { echo "[regtest] ERROR: $*" >&2; exit 1; }

[ -n "${RGBLN_REPO:-}" ] || die "set RGBLN_REPO to an rgb-lightning-node checkout"
[ -f "$RGBLN_REPO/compose.yaml" ] || die "no compose.yaml in $RGBLN_REPO"
for tool in docker node curl nc; do
  command -v "$tool" >/dev/null || die "$tool is not installed"
done
RGBLN_REPO="$(cd "$RGBLN_REPO" && pwd)"
docker info >/dev/null 2>&1 || die "cannot query Docker. Is it running?"
export VSS_PORT

compose() { docker compose --project-directory "$RGBLN_REPO" -f "$RGBLN_REPO/compose.yaml" "$@"; }
btc() { compose exec -T -u blits bitcoind bitcoin-cli -regtest "$@"; }
port_open() { nc -z 127.0.0.1 "$1" >/dev/null 2>&1; }
http_up() { curl -s -o /dev/null --max-time 5 "$1"; }
bridge_up() {
  curl -sf --max-time 10 "http://127.0.0.1:$BRIDGE_PORT/execute" -d '{"args":"getblockcount"}' >/dev/null
}
wait_for() { # <seconds> <label> <command...>
  local deadline=$((SECONDS + $1)) label=$2
  shift 2
  until "$@" >/dev/null 2>&1; do
    [ $SECONDS -lt $deadline ] || die "$label is not ready"
    sleep 1
  done
}

log "bitcoind"
mkdir -p "$RGBLN_REPO/datacore" "$RGBLN_REPO/dataindex"
# --no-recreate keeps existing containers as they are.
compose up -d --no-recreate bitcoind
wait_for 100 "bitcoind" btc getblockchaininfo
if ! btc -rpcwallet=miner getwalletinfo >/dev/null 2>&1; then
  btc loadwallet miner >/dev/null 2>&1 || btc createwallet miner >/dev/null
fi
if [ "$(btc getblockcount)" -lt 103 ]; then
  btc -rpcwallet=miner -generate 103 >/dev/null
fi

log "electrs"
compose up -d --no-recreate electrs
wait_for 100 "electrs (:$INDEXER_PORT)" port_open "$INDEXER_PORT"

# The compose file still has proxy 0.3.0, which rgb-lib cannot use.
if port_open "$PROXY_PORT"; then
  log "RGB proxy: using the one on :$PROXY_PORT"
elif docker container inspect "$PROXY_NAME" >/dev/null 2>&1; then
  log "RGB proxy: starting $PROXY_NAME"
  docker start "$PROXY_NAME" >/dev/null
else
  log "RGB proxy: creating $PROXY_NAME on :$PROXY_PORT"
  docker run -d --name "$PROXY_NAME" --platform linux/amd64 \
    -p "127.0.0.1:$PROXY_PORT:3000" "$PROXY_IMAGE" >/dev/null
fi
proxy_version() {
  curl -sf --max-time 5 "http://127.0.0.1:$PROXY_PORT/json-rpc" \
    -H 'Content-Type: application/json' \
    -d '{"jsonrpc":"2.0","id":1,"method":"server.info"}' | grep -q '"protocol_version":"1\.0"'
}
wait_for 60 "RGB proxy with protocol 1.0 on :$PROXY_PORT" proxy_version

VSS_URL=""
if [ "${VSS:-}" = "1" ]; then
  VSS_URL="http://127.0.0.1:$VSS_PORT/vss"
  if port_open "$VSS_PORT"; then
    log "VSS: using the server on :$VSS_PORT"
  else
    log "VSS: starting it on :$VSS_PORT"
    compose -f "$DEMO_DIR/scripts/compose.vss-rn.yaml" --profile vss up -d --no-recreate vss-server
  fi
  # There is no health route: any HTTP response means that it listens.
  wait_for 120 "VSS server (:$VSS_PORT)" http_up "$VSS_URL/getObject"
fi

if bridge_up; then
  log "bridge: using the one on :$BRIDGE_PORT"
else
  if port_open "$BRIDGE_PORT"; then
    die ":$BRIDGE_PORT is in use, but not by a working bridge. Set BRIDGE_PORT."
  fi
  log "bridge: starting it on :$BRIDGE_PORT (logs/bridge.log)"
  mkdir -p "$DEMO_DIR/logs"
  BRIDGE_PORT="$BRIDGE_PORT" RGBLN_REPO="$RGBLN_REPO" \
    nohup node "$DEMO_DIR/scripts/local-node-bridge.js" \
    >"$DEMO_DIR/logs/bridge.log" 2>&1 </dev/null &
  bridge_pid=$!
  wait_for 20 "bridge (see logs/bridge.log)" bridge_up
  log "bridge: to stop it, run kill $bridge_pid"
fi

BRIDGE_URL="http://127.0.0.1:$BRIDGE_PORT" \
PROXY_ENDPOINT="rpc://127.0.0.1:$PROXY_PORT/json-rpc" \
INDEXER_URL="127.0.0.1:$INDEXER_PORT" \
VSS_URL="$VSS_URL" node -e '
  const { BRIDGE_URL, INDEXER_URL, PROXY_ENDPOINT, VSS_URL } = process.env;
  const fixtures = {
    generatedAt: new Date().toISOString(), platform: "rn",
    BRIDGE_URL, INDEXER_URL, PROXY_ENDPOINT,
    ...(VSS_URL ? { VSS_URL } : {}),
  };
  require("fs").writeFileSync(process.argv[1], JSON.stringify(fixtures, null, 2) + "\n");
' "$FIXTURES"
log "ready. Fixtures: $FIXTURES"
