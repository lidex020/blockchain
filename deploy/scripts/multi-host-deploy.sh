#!/usr/bin/env bash
#
# Start N validator instances for one network on one host and verify that
# consensus is actually producing blocks.
#
# Non-destructive: never deletes chain data, keys or genesis.
#
# Example:
#   sudo ./deploy/scripts/multi-host-deploy.sh --network mainnet --validators 4
set -euo pipefail

NETWORK="mainnet"
COUNT=4
BASE_DIR=""

log()  { printf '==> %s\n' "$*"; }
warn() { printf '    WARNING: %s\n' "$*" >&2; }
fail() { printf 'ERROR: %s\n' "$*" >&2; exit 2; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --network)    NETWORK="$2"; shift 2 ;;
    --validators) COUNT="$2"; shift 2 ;;
    --base-dir)   BASE_DIR="$2"; shift 2 ;;
    *) fail "unknown argument: $1" ;;
  esac
done

BASE_DIR="${BASE_DIR:-/srv/lidex/$NETWORK}"
instances_base="$BASE_DIR/instances"

command -v cometbft >/dev/null 2>&1 || fail "cometbft not found on PATH"
[[ -d "$instances_base" ]] || fail "no instances at $instances_base (run multi-host-init.sh first)"

# RPC base is read from an instance env file so it is not duplicated here.
[[ -f "$instances_base/v1/instance.env" ]] || fail "missing $instances_base/v1/instance.env"
# shellcheck disable=SC1090
source "$instances_base/v1/instance.env"
RPC_BASE_PORT=$(( LIDEX_RPC_PORT - 1 ))

log "installing systemd units"
install -m 0644 deploy/systemd/lidex-validator-mainnet@.service /etc/systemd/system/
install -m 0644 deploy/systemd/lidex-abci-mainnet@.service /etc/systemd/system/
systemctl daemon-reload
for ((i = 1; i <= COUNT; i++)); do
  systemctl reset-failed "lidex-validator-mainnet@${NETWORK}-v$i.service" 2>/dev/null || true
  systemctl reset-failed "lidex-abci-mainnet@${NETWORK}-v$i.service" 2>/dev/null || true
done

# Refuse to start while a stray hand-started node holds a port: that failure
# mode looks like "systemd is broken" when it is really a port clash.
for ((i = 1; i <= COUNT; i++)); do
  # shellcheck disable=SC1090
  source "$instances_base/v$i/instance.env"
  for p in "$LIDEX_RPC_PORT" "$LIDEX_P2P_PORT" "$LIDEX_ABCI_PORT"; do
    if ss -ltn 2>/dev/null | awk 'NR>1 {print $4}' | grep -qE "[:.]$p\$"; then
      if ! systemctl is-active --quiet "lidex-validator-mainnet@${NETWORK}-v$i.service" \
         && ! systemctl is-active --quiet "lidex-abci-mainnet@${NETWORK}-v$i.service"; then
        fail "port $p is held by a process that is not a LIDEX unit. Stop it before deploying."
      fi
    fi
  done
done

log "starting $COUNT CometBFT validator instances"
for ((i = 1; i <= COUNT; i++)); do
  systemctl enable --now "lidex-validator-mainnet@${NETWORK}-v$i.service"
done

log "starting $COUNT ABCI applications"
for ((i = 1; i <= COUNT; i++)); do
  systemctl enable --now "lidex-abci-mainnet@${NETWORK}-v$i.service"
done

# Wait for the first instance's RPC to answer.
wait_status() {
  local port=$1 secs=$2 i
  for ((i = 0; i < secs * 4; i++)); do
    if curl -fsS --max-time 3 "http://127.0.0.1:$port/status" >/dev/null 2>&1; then return 0; fi
    sleep 0.25
  done
  return 1
}

log "waiting for CometBFT RPC on 127.0.0.1:$RPC_BASE_PORT"
wait_status "$RPC_BASE_PORT" 30 || {
  for ((i = 1; i <= COUNT; i++)); do
    unit="lidex-validator-mainnet@${NETWORK}-v$i.service"
    systemctl is-active --quiet "$unit" || { echo "--- $unit ---" >&2; journalctl -u "$unit" -n 30 --no-pager >&2 || true; }
  done
  fail "CometBFT RPC never answered"
}

log "waiting for block production (needs >2/3 of voting power signing)"
HEIGHT=0
for ((t = 0; t < 60; t++)); do
  HEIGHT="$(curl -fsS --max-time 3 "http://127.0.0.1:$RPC_BASE_PORT/status" 2>/dev/null \
    | sed -n 's/.*"latest_block_height":"\([0-9]*\)".*/\1/p' | head -n1 || true)"
  HEIGHT="${HEIGHT:-0}"
  (( HEIGHT > 0 )) && break
  sleep 1
done

echo ""
log "instance status"
instances_ok=0
for ((i = 1; i <= COUNT; i++)); do
  # shellcheck disable=SC1090
  source "$instances_base/v$i/instance.env"
  v_state="$(systemctl is-active "lidex-validator-mainnet@${NETWORK}-v$i.service" 2>/dev/null || true)"
  a_state="$(systemctl is-active "lidex-abci-mainnet@${NETWORK}-v$i.service" 2>/dev/null || true)"
  n_peers="$(curl -fsS --max-time 3 "http://127.0.0.1:$LIDEX_RPC_PORT/net_info" 2>/dev/null \
    | grep -o '"n_peers":"[0-9]*"' | head -n1 | grep -o '[0-9]*' || echo '?')"
  printf '  v%-2s comet=%-10s abci=%-10s peers=%-3s p2p=%-6s rpc=%-6s evm=%-6s\n' \
    "$i" "$v_state" "$a_state" "${n_peers:-?}" "$LIDEX_P2P_PORT" "$LIDEX_RPC_PORT" "$LIDEX_EVM_PORT"
  [[ "$v_state" == "active" && "$a_state" == "active" ]] && instances_ok=$((instances_ok + 1))
done

echo ""
printf '  chain id   %s\n' "$(curl -fsS --max-time 3 "http://127.0.0.1:$RPC_BASE_PORT/status" 2>/dev/null | sed -n 's/.*"network":"\([^"]*\)".*/\1/p' | head -n1)"
printf '  height     %s\n' "$HEIGHT"
printf '  validators %s\n' "$(curl -fsS --max-time 3 "http://127.0.0.1:$RPC_BASE_PORT/validators" 2>/dev/null | grep -o '"voting_power":"[0-9]*"' | wc -l | tr -d ' ')"
echo ""

if (( HEIGHT > 0 )); then
  log "CONSENSUS LIVE: blocks are being produced."
else
  warn "height is still 0 -- consensus has NOT started."
  echo "    With N validators of equal power, >2/3 must be online and signing." >&2
  echo "    Check each instance: journalctl -u lidex-validator-mainnet@${NETWORK}-v1.service" >&2
  exit 2
fi

if (( instances_ok < COUNT )); then
  warn "$instances_ok of $COUNT instances fully active; the chain runs on the rest but the set is degraded."
fi

echo "    A single-host validator set is a rehearsal topology, not production."
echo "    Public endpoints are NOT exposed: nginx enablement maps are still 0 (503)."
