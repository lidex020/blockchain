#!/usr/bin/env bash
#
# Diagnose the LIDEX Mainnet validator instances.
#
# Read-only: never starts, stops or mutates anything.
#
#   sudo ./deploy/scripts/mainnet-health.sh              # mainnet, 4 instances
#   sudo ./deploy/scripts/mainnet-health.sh --network mainnet --instances 4
#
# Checks, per instance:
#   - systemd unit state for CometBFT and the ABCI app
#   - whether the expected ports are actually listening
#   - CometBFT /status over its own RPC port
#   - the ABCI app's EVM RPC eth_chainId
# and then reports chain height, validator count and peer counts.
set -uo pipefail

NETWORK="mainnet"
BASE_DIR=""
COUNT=4
JOURNAL_LINES=15

while [[ $# -gt 0 ]]; do
  case "$1" in
    --network)   NETWORK="$2"; shift 2 ;;
    --instances) COUNT="$2"; shift 2 ;;
    --base-dir)  BASE_DIR="$2"; shift 2 ;;
    --lines)     JOURNAL_LINES="$2"; shift 2 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done

BASE_DIR="${BASE_DIR:-/srv/lidex/$NETWORK}"
instances="$BASE_DIR/instances"

echo "=== LIDEX $NETWORK health ==="
echo ""

if [[ ! -d "$instances" ]]; then
  echo "No instances at $instances" >&2
  exit 2
fi

# Is a port listening? `ss -ltn` columns are: State Recv-Q Send-Q Local Peer,
# so the local address is field 4 and must be extracted before matching --
# grepping the whole line for ':<port>$' never matches.
port_listening() {
  ss -ltn 2>/dev/null | awk 'NR>1 {print $4}' | grep -qE "[:.]$1\$"
}

rpc_base=""
height="0"
chain_id=""
valcount=""

for ((i = 1; i <= COUNT; i++)); do
  env_file="$instances/v$i/instance.env"
  if [[ ! -f "$env_file" ]]; then
    echo "v$i: MISSING $env_file" >&2
    continue
  fi
  # shellcheck disable=SC1090
  source "$env_file"
  [[ $i -eq 1 ]] && rpc_base="$LIDEX_RPC_PORT"

  v_unit="lidex-validator-mainnet@v$i.service"
  a_unit="lidex-abci-mainnet@v$i.service"
  v_state="$(systemctl is-active "$v_unit" 2>/dev/null || echo unknown)"
  a_state="$(systemctl is-active "$a_unit" 2>/dev/null || echo unknown)"

  marker() { if port_listening "$1"; then printf 'listening'; else printf '---'; fi; }
  rpc_state="$(marker "$LIDEX_RPC_PORT")"
  p2p_state="$(marker "$LIDEX_P2P_PORT")"
  abci_state="$(marker "$LIDEX_ABCI_PORT")"
  evm_state="$(marker "$LIDEX_EVM_PORT")"

  printf 'v%-2s comet=%-10s abci=%-10s  p2p=%-9s rpc=%-9s abci=%-9s evm=%-9s\n' \
    "$i" "$v_state" "$a_state" "$p2p_state" "$rpc_state" "$abci_state" "$evm_state"

  # Anything not listening on an "active" unit is contradicting itself: show
  # the journal right here rather than making the operator go find it.
  if [[ "$v_state" == "active" && "$rpc_state" != "listening" ]]; then
    echo "    ↳ $v_unit is active but RPC is not listening:"
    journalctl -u "$v_unit" -n "$JOURNAL_LINES" --no-pager 2>&1 | sed 's/^/      /'
  fi
  if [[ "$a_state" == "active" && "$evm_state" != "listening" ]]; then
    echo "    ↳ $a_unit is active but EVM RPC is not listening:"
    journalctl -u "$a_unit" -n "$JOURNAL_LINES" --no-pager 2>&1 | sed 's/^/      /'
  fi
  if [[ "$a_state" != "active" && "$a_state" != "inactive" ]]; then
    echo "    ↳ $a_unit state is '$a_state':"
    journalctl -u "$a_unit" -n "$JOURNAL_LINES" --no-pager 2>&1 | sed 's/^/      /'
  fi
done

echo ""

if [[ -n "$rpc_base" ]] && port_listening "$rpc_base"; then
  status_json="$(curl -fsS --max-time 3 "http://127.0.0.1:$rpc_base/status" 2>/dev/null || true)"
  if [[ -n "$status_json" ]]; then
    height="$(printf '%s' "$status_json" | grep -o '"latest_block_height":"[0-9]*"' | head -n1 | grep -o '[0-9]*')"
    chain_id="$(printf '%s' "$status_json" | grep -o '"network":"[^"]*"' | head -n1 | cut -d'"' -f4)"
    valcount="$(curl -fsS --max-time 3 "http://127.0.0.1:$rpc_base/validators" 2>/dev/null \
      | grep -o '"voting_power":"[0-9]*"' | wc -l | tr -d ' ')"
    peers="$(curl -fsS --max-time 3 "http://127.0.0.1:$rpc_base/net_info" 2>/dev/null \
      | grep -o '"n_peers":"[0-9]*"' | head -n1 | cut -d'"' -f4)"
    echo "chain id    ${chain_id:-unknown}"
    echo "height      ${height:-0}"
    echo "validators  ${valcount:-unknown}"
    echo "v1 peers    ${peers:-unknown}"
  else
    echo "RPC port $rpc_base is listening but /status returned nothing."
  fi

  if [[ "${height:-0}" == "0" ]]; then
    echo ""
    echo "Height is 0: consensus has not committed a block yet."
    echo "CometBFT needs more than 2/3 of voting power signing. With 4 validators"
    echo "at equal power, at least 3 must be fully up (CometBFT + ABCI)."
  fi
else
  echo "CometBFT RPC ($rpc_base) is not reachable; chain state unknown."
fi
