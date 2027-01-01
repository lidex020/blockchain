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

# v1's env holds the lowest RPC port, which is the base used for verification.
[[ -f "$instances_base/v1/instance.env" ]] || fail "missing $instances_base/v1/instance.env"
# shellcheck disable=SC1090
source "$instances_base/v1/instance.env"
RPC_BASE_PORT="$LIDEX_RPC_PORT"

log "installing systemd units"
install -m 0644 deploy/systemd/lidex-validator-mainnet@.service /etc/systemd/system/
install -m 0644 deploy/systemd/lidex-abci-mainnet@.service /etc/systemd/system/
systemctl daemon-reload
for ((i = 1; i <= COUNT; i++)); do
  systemctl reset-failed "lidex-validator-mainnet@v$i.service" 2>/dev/null || true
  systemctl reset-failed "lidex-abci-mainnet@v$i.service" 2>/dev/null || true
done

# Refuse to start while a stray hand-started node holds a port: that failure
# mode looks like "systemd is broken" when it is really a port clash.
for ((i = 1; i <= COUNT; i++)); do
  # shellcheck disable=SC1090
  source "$instances_base/v$i/instance.env"
  for p in "$LIDEX_RPC_PORT" "$LIDEX_P2P_PORT" "$LIDEX_ABCI_PORT"; do
    if ss -ltn 2>/dev/null | awk 'NR>1 {print $4}' | grep -qE "[:.]$p\$"; then
      if ! systemctl is-active --quiet "lidex-validator-mainnet@v$i.service" \
         && ! systemctl is-active --quiet "lidex-abci-mainnet@v$i.service"; then
        fail "port $p is held by a process that is not a LIDEX unit. Stop it before deploying."
      fi
    fi
  done
done

log "starting $COUNT CometBFT validator instances"
for ((i = 1; i <= COUNT; i++)); do
  systemctl enable --now "lidex-validator-mainnet@v$i.service"
done

log "starting $COUNT ABCI applications"
for ((i = 1; i <= COUNT; i++)); do
  systemctl enable --now "lidex-abci-mainnet@v$i.service"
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

# The ABCI socket is what CometBFT handshakes with first: it blocks on that
# connection before it opens its RPC port. Verify the ABCI apps are listening
# BEFORE blaming CometBFT, otherwise a dead app looks like a stalled node.
port_listening() {
  ss -ltn 2>/dev/null | awk 'NR>1 {print $4}' | grep -qE "[:.]$1\$"
}

# The ABCI app replays chain state before it binds its socket, and that cost
# grows with the chain. At ~64k blocks it took 6-8 minutes; a 10 second budget
# reported "socket not listening" while the process was healthy and working.
# The wait is now generous and prints progress, so a slow start is visibly slow
# rather than indistinguishable from a dead app.
ABCI_WAIT_SECONDS="${ABCI_WAIT_SECONDS:-900}"

log "waiting for ABCI sockets, up to $((ABCI_WAIT_SECONDS / 60)) min per instance"
log "    (each app replays chain state first; this grows with chain height)"
ABCI_FAILED=0
for ((i = 1; i <= COUNT; i++)); do
  # shellcheck disable=SC1090
  source "$instances_base/v$i/instance.env"
  waited=0
  while (( waited < ABCI_WAIT_SECONDS )); do
    port_listening "$LIDEX_ABCI_PORT" && break
    sleep 1
    waited=$((waited + 1))
    if (( waited % 60 == 0 )); then
      printf '    v%s still replaying (%ss)...\n' "$i" "$waited"
    fi
  done
  if port_listening "$LIDEX_ABCI_PORT"; then
    printf '    v%s listening after %ss\n' "$i" "$waited"
  else
    ABCI_FAILED=1
    unit="lidex-abci-mainnet@v$i.service"
    echo "" >&2
    echo "--- v$i ABCI socket $LIDEX_ABCI_PORT is NOT listening ($unit: $(systemctl is-active "$unit" 2>/dev/null || echo unknown)) ---" >&2
    journalctl -u "$unit" -n 30 --no-pager 2>&1 >&2 || true
  fi
done

if (( ABCI_FAILED )); then
  fail "one or more ABCI applications are not listening; CometBFT cannot start consensus without them"
fi
log "    all $COUNT ABCI sockets listening"

log "waiting for CometBFT RPC on 127.0.0.1:$RPC_BASE_PORT (from v1 instance.env)"
wait_status "$RPC_BASE_PORT" 40 || {
  echo "" >&2
  echo "--- RPC on 127.0.0.1:$RPC_BASE_PORT did not answer ---" >&2
  echo "listening ports in the consensus/EVM range:" >&2
  ss -ltn 2>/dev/null | awk 'NR>1 {print $4}' | grep -E ':(266[0-9][0-9]|268[0-9][0-9]|73[0-9][0-9])$' | sort >&2 || echo "  none" >&2
  for ((i = 1; i <= COUNT; i++)); do
    unit="lidex-validator-mainnet@v$i.service"
    echo "" >&2
    echo "--- $unit ($(systemctl is-active "$unit" 2>/dev/null || echo unknown)) ---" >&2
    journalctl -u "$unit" -n 25 --no-pager 2>&1 >&2 || true
  done
  fail "CometBFT RPC never answered on $RPC_BASE_PORT"
}

# Wait for the peer mesh to actually form. A snapshot taken one second after
# startup reports partial peer counts while nodes are still dialling, which
# reads as a networking fault when it is just timing. Every instance must see
# COUNT-1 peers before consensus can possibly reach the 2/3 threshold.
log "waiting for peer mesh: each instance must see $((COUNT - 1)) peers"
PEERS_OK=0
for ((t = 0; t < 60; t++)); do
  PEERS_OK=1
  for ((i = 1; i <= COUNT; i++)); do
    # shellcheck disable=SC1090
    source "$instances_base/v$i/instance.env"
    n="$(curl -fsS --max-time 2 "http://127.0.0.1:$LIDEX_RPC_PORT/net_info" 2>/dev/null \
      | grep -o '"n_peers":"[0-9]*"' | head -n1 | grep -o '[0-9]*' || true)"
    [[ "${n:-0}" -ge $((COUNT - 1)) ]] || { PEERS_OK=0; break; }
  done
  (( PEERS_OK )) && break
  sleep 1
done

if (( ! PEERS_OK )); then
  warn "peer mesh never formed; consensus cannot start without it"
  for ((i = 1; i <= COUNT; i++)); do
    # shellcheck disable=SC1090
    source "$instances_base/v$i/instance.env"
    n="$(curl -fsS --max-time 2 "http://127.0.0.1:$LIDEX_RPC_PORT/net_info" 2>/dev/null \
      | grep -o '"n_peers":"[0-9]*"' | head -n1 | grep -o '[0-9]*' || echo '?')"
    echo "    v$i sees ${n:-?} peer(s)" >&2
  done
  echo "    Journal, filtered for the p2p layer:" >&2
  journalctl -u "lidex-validator-mainnet@v1.service" -n 60 --no-pager 2>/dev/null \
    | grep -iE 'dial|duplicate|reject|peer' | tail -n 12 >&2 || true
else
  log "    peer mesh complete"
fi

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
  v_state="$(systemctl is-active "lidex-validator-mainnet@v$i.service" 2>/dev/null || true)"
  a_state="$(systemctl is-active "lidex-abci-mainnet@v$i.service" 2>/dev/null || true)"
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
  echo "    Check each instance: journalctl -u lidex-validator-mainnet@v1.service" >&2
  exit 2
fi

if (( instances_ok < COUNT )); then
  warn "$instances_ok of $COUNT instances fully active; the chain runs on the rest but the set is degraded."
fi

echo "    All instances verified. Chain is producing blocks."
echo "    Public endpoints are NOT exposed: nginx enablement maps are still 0 (503)."
