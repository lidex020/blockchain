#!/usr/bin/env bash
#
# LIDEX public Mainnet deployment script.
#
# ACTIVATES Mainnet services. Requires explicit operator authorization.
# Run only after mainnet-init.sh and after all genesis artifacts are in place.
#
# This script verifies the running state instead of assuming it. It waits for
# the actual listening sockets and checks CometBFT /status before reporting
# success. Any failure dumps the unit journal for that service.
#
# Example:
#   sudo ./deploy/scripts/mainnet-deploy.sh
#
# Public API endpoints are NOT exposed by this script. Nginx enablement maps
# stay at 0 (503) until you explicitly flip them and reload nginx.
set -euo pipefail

BASEDIR="/srv/lidex/mainnet"
COMET_HOME="$BASEDIR/cometbft"
ABCI_DATADIR="$BASEDIR/abci"
GENESIS="$BASEDIR/genesis.json"
VALIDATOR_MAP="$BASEDIR/validator-map.json"

COMET_UNIT="lidex-cometbft-mainnet.service"
ABCI_UNIT="lidex-abci-mainnet.service"
GATEWAY_UNIT="lidex-gateway-mainnet.service"

COMET_P2P_PORT=26656
COMET_RPC_PORT=26657
ABCI_PORT=26658
EVM_RPC_PORT=7301
GATEWAY_PORT=8081

log() { printf '==> %s\n' "$*"; }
warn() { printf '    WARNING: %s\n' "$*" >&2; }
fail() { printf 'ERROR: %s\n' "$*" >&2; exit 2; }

# This script deploys the SINGLE-HOST topology: one CometBFT on
# $BASEDIR/cometbft driving one ABCI app on $BASEDIR/abci, ports 26656-26658.
#
# A host provisioned with multi-host-init.sh instead has per-validator
# instances under $BASEDIR/instances/v1..vN, each with its own ports, and is
# deployed by multi-host-deploy.sh. Running THIS script on such a host starts a
# second CometBFT using the same consensus key as one of the instances, pointed
# at an ABCI socket that does not exist. That is a double-sign risk on a chain
# that slashes for it, and it is exactly how this network once sat frozen with
# no P2P port open. Refuse instead of trying.
if [[ -d "$BASEDIR/instances/v1" ]]; then
  fail "this host is a multi-host topology ($BASEDIR/instances/v1 exists). Use deploy/scripts/multi-host-deploy.sh, not this single-host deploy: running this would start a duplicate consensus key and an orphan ABCI socket."
fi

# Is a TCP port in the LISTEN state?
port_listening() {
  ss -ltn 2>/dev/null | awk 'NR>1 {print $4}' | grep -qE "[:.]$1\$"
}

# wait_port <port> <seconds> -- poll until the port listens, then 0.
wait_port() {
  local port=$1 secs=$2 i
  local attempts=$(( secs * 4 ))
  for ((i = 0; i < attempts; i++)); do
    if port_listening "$port"; then return 0; fi
    sleep 0.25
  done
  return 1
}

# wait_active <unit> <seconds> -- poll until systemd reports the unit active.
wait_active() {
  local unit=$1 secs=$2 i
  local attempts=$(( secs * 2 ))
  for ((i = 0; i < attempts; i++)); do
    if systemctl is-active --quiet "$unit"; then return 0; fi
    sleep 0.5
  done
  return 1
}

dump_unit() {
  local unit=$1
  printf '\n--- %s ---\n' "$unit" >&2
  systemctl status "$unit" --no-pager -l 2>&1 | tail -n 15 >&2 || true
  printf -- '--- journal (last 40 lines) ---\n' >&2
  journalctl -u "$unit" -n 40 --no-pager 2>&1 >&2 || true
  printf '\n' >&2
}

die_unit() {
  local unit=$1 reason=$2
  printf 'ERROR: %s (%s)\n' "$reason" "$unit" >&2
  dump_unit "$unit"
  exit 2
}

echo "==> LIDEX public Mainnet deployment"
echo "    WARNING: This activates Mainnet services. Ensure you are authorized."

# ---------------------------------------------------------------- prerequisites
for f in "$GENESIS" "$VALIDATOR_MAP"; do
  [[ -f "$f" ]] || fail "Missing required file: $f (run mainnet-init.sh first)."
done

for bin in cometbft node nginx; do
  command -v "$bin" >/dev/null 2>&1 || warn "'$bin' not found on PATH."
done

command -v cometbft >/dev/null 2>&1 || fail "'cometbft' binary not found on PATH."
command -v node >/dev/null 2>&1 || fail "'node' not found on PATH."

[[ -x /usr/local/bin/cometbft ]] || fail "/usr/local/bin/cometbft is missing or not executable (the unit ExecStart is a literal path)."
[[ -f "$COMET_HOME/config/genesis.json" ]] || fail "CometBFT genesis missing: $COMET_HOME/config/genesis.json"
[[ -f "$COMET_HOME/config/priv_validator_key.json" ]] || fail "Validator key missing: $COMET_HOME/config/priv_validator_key.json"

# Refuse to run if a stray manual process already owns our ports: that is the
# exact failure that made systemd appear broken while a hand-started node held
# 26656/26657.
for p in "$COMET_P2P_PORT" "$COMET_RPC_PORT" "$ABCI_PORT"; do
  if port_listening "$p" && ! systemctl is-active --quiet "$COMET_UNIT" \
     && ! systemctl is-active --quiet "$ABCI_UNIT"; then
    fail "Port $p is already in use by a process that is not a LIDEX unit. Stop it first: sudo pkill -f 'cometbft node --home $COMET_HOME'"
  fi
done

# ------------------------------------------------------------------- unit files
log "Installing systemd units..."
install -m 0644 deploy/systemd/lidex-cometbft-mainnet.service /etc/systemd/system/
install -m 0644 deploy/systemd/lidex-abci-mainnet.service /etc/systemd/system/
install -m 0644 deploy/systemd/lidex-gateway-mainnet.service /etc/systemd/system/

if [[ -f deploy/nginx/lidex-mainnet.conf ]] && command -v nginx >/dev/null 2>&1; then
  install -m 0644 deploy/nginx/lidex-mainnet.conf /etc/nginx/conf.d/lidex-mainnet.conf
  log "Nginx config installed (enablement maps default to 0 / 503)."
fi

systemctl daemon-reload

# A unit that failed 200+ times is rate limited by systemd; clear that state.
systemctl reset-failed "$COMET_UNIT" "$ABCI_UNIT" "$GATEWAY_UNIT" 2>/dev/null || true

# ------------------------------------------------------------------ start order
# CometBFT first: it dials the ABCI socket and retries until the app is up, so
# starting it first is safe. The ABCI app then binds 26658 and consensus begins.
log "Starting CometBFT consensus node (Mainnet)..."

systemctl enable --now "$COMET_UNIT"
wait_active "$COMET_UNIT" 15 || die_unit "$COMET_UNIT" "CometBFT did not become active"

if ! wait_port "$COMET_RPC_PORT" 20; then
  die_unit "$COMET_UNIT" "CometBFT RPC port $COMET_RPC_PORT never started listening"
fi
log "    CometBFT active; RPC listening on 127.0.0.1:$COMET_RPC_PORT (loopback only)."

log "Starting LIDEX ABCI++ application (Mainnet)..."
systemctl enable --now "$ABCI_UNIT"
wait_active "$ABCI_UNIT" 15 || die_unit "$ABCI_UNIT" "ABCI app did not become active"

if ! wait_port "$ABCI_PORT" 30; then
  die_unit "$ABCI_UNIT" "ABCI socket port $ABCI_PORT never started listening"
fi
log "    ABCI app active; socket listening on 127.0.0.1:$ABCI_PORT."

if ! wait_port "$EVM_RPC_PORT" 30; then
  die_unit "$ABCI_UNIT" "EVM RPC port $EVM_RPC_PORT never started listening"
fi
log "    EVM JSON-RPC/WS/explorer listening on 127.0.0.1:$EVM_RPC_PORT."

log "Starting public API gateway (Mainnet)..."
systemctl enable --now "$GATEWAY_UNIT"
wait_active "$GATEWAY_UNIT" 15 || die_unit "$GATEWAY_UNIT" "Gateway did not become active"

if ! wait_port "$GATEWAY_PORT" 20; then
  die_unit "$GATEWAY_UNIT" "Gateway port $GATEWAY_PORT never started listening"
fi
log "    Gateway active on 127.0.0.1:$GATEWAY_PORT."

# --------------------------------------------------------------- live verification
log "Verifying CometBFT responds..."
if ! curl -fsS --max-time 5 "http://127.0.0.1:$COMET_RPC_PORT/status" >/dev/null 2>&1; then
  die_unit "$COMET_UNIT" "CometBFT /status did not respond"
fi
log "    /status OK."

log "Verifying gateway health endpoint..."
if ! curl -fsS --max-time 5 "http://127.0.0.1:$GATEWAY_PORT/health" >/dev/null 2>&1; then
  die_unit "$GATEWAY_UNIT" "Gateway /health did not respond"
fi
log "    /health OK."

log "Reading chain state..."
CHAIN_ID="$(curl -fsS --max-time 5 "http://127.0.0.1:$COMET_RPC_PORT/status" \
  | sed -n 's/.*"network":"\([^"]*\)".*/\1/p' | head -n1)"
HEIGHT="$(curl -fsS --max-time 5 "http://127.0.0.1:$COMET_RPC_PORT/status" \
  | sed -n 's/.*"latest_block_height":"\([^"]*\)".*/\1/p' | head -n1)"
VALCOUNT="$(curl -fsS --max-time 5 "http://127.0.0.1:$COMET_RPC_PORT/validators" \
  | grep -o '"voting_power":"[^"]*"' | wc -l | tr -d ' ')"

echo ""
log "Service state"
printf '    chain-id        : %s\n' "${CHAIN_ID:-unknown}"
printf '    block height    : %s\n' "${HEIGHT:-unknown}"
printf '    validators seen : %s\n' "${VALCOUNT:-unknown}"

echo ""
log "Mainnet services are RUNNING and verified on this host."
echo "    Public endpoints remain disabled (503): nginx enablement maps are 0."
echo "    Do NOT flip enablement maps until DNS, TLS and the validator set are ready."

# Voting power is 100000 per validator across 4 validators (400000 total).
# CometBFT needs >2/3 committed voting power, i.e. at least 3 validators online.
if [[ "${HEIGHT:-0}" == "0" ]]; then
  echo ""
  echo "    NOTE: height is still 0. With 4 validators at 100000 power each,"
  echo "    consensus needs at least 3 of them signing (>2/3 of 400000 power)."
  echo "    A single local validator cannot produce blocks. See deploy/README.md."
fi
