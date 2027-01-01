#!/usr/bin/env bash
#
# Enable or disable the public Mainnet HTTP surface.
#
# Mainnet ships with every nginx enablement map at 0, so rpc/ws/api/explorer
# return 503. This flips those maps and manages the gateway that nginx proxies
# to. It is reversible: --disable restores the 503 posture without touching
# chain data, validator config or keys.
#
# Order matters. Enabling: gateway first, then the maps, so nginx never points
# at a dead backend. Disabling: maps first, then the gateway, so a client never
# gets a 502 mid-shutdown.
#
# What this does NOT do: DNS records and TLS certificates. Both must exist
# before the endpoints answer on 443. See deploy/dns-tls.md.
#
# Example:
#   sudo ./deploy/scripts/mainnet-public-endpoints.sh --enable
#   sudo ./deploy/scripts/mainnet-public-endpoints.sh --status
#   sudo ./deploy/scripts/mainnet-public-endpoints.sh --disable
set -euo pipefail

NETWORK="mainnet"
BASE_DIR=""
MODE=""
OUT_CONF=""
GATEWAY_UNIT="lidex-gateway-mainnet.service"
GATEWAY_PORT=8081
BACKEND_PORT=7300

log()  { printf '==> %s\n' "$*"; }
ok()   { printf '    OK    %s\n' "$*"; }
warn() { printf '    WARN  %s\n' "$*" >&2; }
fail() { printf 'ERROR: %s\n' "$*" >&2; exit 2; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --network)    NETWORK="$2"; shift 2 ;;
    --base-dir)   BASE_DIR="$2"; shift 2 ;;
    --out-conf)   OUT_CONF="$2"; shift 2 ;;
    --enable)     MODE="enable"; shift ;;
    --disable)    MODE="disable"; shift ;;
    --status)     MODE="status"; shift ;;
    -h|--help)    sed -n '2,26p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) fail "unknown argument: $1" ;;
  esac
done

[[ -n "$MODE" ]] || fail "one of --enable, --disable or --status is required"
[[ "$NETWORK" == "mainnet" ]] || fail "this script manages public Mainnet only (got: $NETWORK)"
BASE_DIR="${BASE_DIR:-/srv/lidex/$NETWORK}"

# nginx is not installed in every environment this runs in (CI, staging
# rehearsal on a bare host); allow redirecting the rendered config for tests.
NGINX_CONF="${OUT_CONF:-/etc/nginx/conf.d/lidex-mainnet.conf}"
SRC_CONF="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)/deploy/nginx/lidex-mainnet.conf"
[[ -f "$SRC_CONF" ]] || fail "missing source config: $SRC_CONF"

# Which hostnames the maps control, per map variable.
map_hosts() {
  case "$1" in
    rpc)      printf 'rpc.lidex.tech api.lidex.tech' ;;
    ws)       printf 'ws.lidex.tech' ;;
    explorer) printf 'lidex.tech explorer.lidex.tech' ;;
  esac
}

# ------------------------------------------------------------------- rewrite
# set_map_value <file> <mapvar> <value>
# Rewrites only the host lines belonging to the named map block, leaving every
# other map and the surrounding config untouched.
set_map_value() {
  python3 - "$1" "$2" "$3" <<'PY'
import re, sys
path, mapvar, value = sys.argv[1], sys.argv[2], sys.argv[3]
text = open(path).read()
# The block runs from `map $host $<mapvar> {` to the closing brace.
pattern = re.compile(
    r'(map\s+\$host\s+\$' + re.escape(mapvar) + r'\s*\{)(.*?)(\n\})',
    re.S,
)
match = pattern.search(text)
if not match:
    sys.exit(f"no map block for ${mapvar} in {path}")
body = match.group(2)
new_body = re.sub(r'(?m)^(\s*[A-Za-z0-9.*-]+\s+)0;$', r'\g<1>' + value + ';', body)
new_body = re.sub(r'(?m)^(\s*[A-Za-z0-9.*-]+\s+)1;$', r'\g<1>' + value + ';', new_body)
text = text[:match.start(2)] + new_body + text[match.end(2):]
open(path, 'w').write(text)
PY
}

render() {
  local value=$1 dest=$2
  cp "$SRC_CONF" "$dest"
  set_map_value "$dest" lidex_mainnet_rpc_enabled "$value"
  set_map_value "$dest" lidex_mainnet_ws_enabled "$value"
  set_map_value "$dest" lidex_mainnet_explorer_enabled "$value"
}

# -------------------------------------------------------------------- checks
# systemctl is-active exits non-zero when a unit is not active, so `|| echo
# unknown` would print both the real state and "unknown".
unit_state() {
  local s
  s="$(systemctl is-active "$1" 2>/dev/null || true)"
  printf '%s' "${s:-unknown}"
}

gateway_healthy() {
  curl -fsS --max-time 3 "http://127.0.0.1:$GATEWAY_PORT/health" >/dev/null 2>&1
}
backend_listening() {
  ss -ltn 2>/dev/null | awk 'NR>1 {print $4}' | grep -qE "[:.]$BACKEND_PORT\$"
}

# -------------------------------------------------------------------- status
if [[ "$MODE" == "status" ]]; then
  echo "=== LIDEX public Mainnet surface ==="
  echo ""
  if [[ -f "$NGINX_CONF" ]]; then
    echo "installed config: $NGINX_CONF"
    for m in lidex_mainnet_rpc_enabled lidex_mainnet_ws_enabled lidex_mainnet_explorer_enabled; do
      vals="$(awk -v v="\\\$$m" '$0 ~ "map \\$host "v" \\{" {f=1;next} f&&/^}/ {f=0} f&&/[0-9];$/ {printf "%s ", $NF}' "$NGINX_CONF" 2>/dev/null || true)"
      printf '  %-34s %s\n' "$m" "${vals:-unknown}"
    done
  else
    echo "installed config: NOT PRESENT ($NGINX_CONF)"
  fi
  echo ""
  printf '  gateway unit   %s\n' "$(unit_state "$GATEWAY_UNIT")"
  printf '  gateway /health %s\n' "$(gateway_healthy && echo answering || echo 'no answer')"
  printf '  backend :%s   %s\n' "$BACKEND_PORT" "$(backend_listening && echo listening || echo 'not listening')"
  echo ""
  if command -v nginx >/dev/null 2>&1; then
    printf '  nginx          %s\n' "$(unit_state nginx)"
  else
    printf '  nginx          not installed\n'
  fi
  exit 0
fi

# -------------------------------------------------------------------- disable
if [[ "$MODE" == "disable" ]]; then
  log "restoring the closed posture (all maps 0)"
  if [[ -f "$NGINX_CONF" ]]; then
    render 0 "$NGINX_CONF.tmp-$$"
    mv "$NGINX_CONF.tmp-$$" "$NGINX_CONF"
    if command -v nginx >/dev/null 2>&1; then
      nginx -t 2>&1 | tail -n 3
      systemctl reload nginx
      ok "nginx reloaded; public endpoints now return 503"
    else
      warn "nginx not installed; config rewritten only"
    fi
  else
    warn "no installed config at $NGINX_CONF"
  fi
  # Maps are closed first, so nothing is mid-request when the gateway stops.
  if systemctl is-active --quiet "$GATEWAY_UNIT" 2>/dev/null; then
    systemctl stop "$GATEWAY_UNIT"
    ok "gateway stopped"
  fi
  exit 0
fi

# --------------------------------------------------------------------- enable
log "preflight for public Mainnet endpoints"

[[ -f "$BASE_DIR/genesis.json" ]] || fail "no genesis at $BASE_DIR/genesis.json"
CHAIN_ID="$(node -e 'process.stdout.write(String(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).chain_id))' "$BASE_DIR/genesis.json" 2>/dev/null || true)"
[[ "$CHAIN_ID" == "72122" ]] || fail "expected chain 72122, genesis says '${CHAIN_ID:-unreadable}'"
ok "genesis is chain 72122"

HEIGHT="$(curl -fsS --max-time 3 "http://127.0.0.1:26700/status" 2>/dev/null \
  | sed -n 's/.*"latest_block_height":"\([0-9]*\)".*/\1/p' | head -n1 || true)"
if [[ -z "${HEIGHT:-}" || "$HEIGHT" == "0" ]]; then
  fail "chain is not producing blocks (height ${HEIGHT:-unreachable}); exposing a dead chain helps nobody"
fi
ok "chain is live at height $HEIGHT"

# Exposing the API of a chain that cannot survive losing this host is a
# judgement call the operator has to make knowingly, not a silent default.
if ! compgen -G "/root/lidex-mainnet-keys-*.tar.enc" >/dev/null 2>&1 \
   && ! compgen -G "$HOME/lidex-mainnet-keys-*.tar.enc" >/dev/null 2>&1; then
  warn "no key backup archive found on this host; consider mainnet-backup-keys.sh first"
fi

backend_listening || fail "no EVM RPC listening on 127.0.0.1:$BACKEND_PORT (v1 ABCI app down?)"
ok "EVM backend answering on $BACKEND_PORT"

# The gateway must reach a real JSON-RPC endpoint before nginx is allowed to
# send traffic at it.
BACKEND_PROBE="$(curl -fsS --max-time 5 -X POST -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","method":"eth_chainId","params":[],"id":1}' \
  "http://127.0.0.1:$BACKEND_PORT/" 2>/dev/null || true)"

# Compare the chain id NUMERICALLY. eth_chainId returns hex, and hardcoding a
# hex literal is how this check was wrong once already: a stale fixture value
# (999001 = 0xf3e59) rejected a correct backend. Parse whatever hex comes back
# and compare it to the chain id taken from the genesis.
backend_chain="$(node -e '
  let raw = "";
  try { raw = JSON.parse(process.argv[1] ?? "").result ?? ""; } catch { process.exit(1); }
  if (!/^0x[0-9a-fA-F]+$/.test(raw)) process.exit(1);
  process.stdout.write(String(parseInt(raw, 16)));
' "$BACKEND_PROBE" 2>/dev/null || true)"

if [[ -z "$backend_chain" ]]; then
  fail "backend did not answer eth_chainId with a hex chain id: ${BACKEND_PROBE:-no response}"
fi
if [[ "$backend_chain" != "$CHAIN_ID" ]]; then
  fail "backend reports chain $backend_chain, genesis says $CHAIN_ID; refusing to expose the wrong chain"
fi
ok "backend reports chain $CHAIN_ID ($(printf '0x%x' "$CHAIN_ID"))"

# The gateway unit depends on the v1 ABCI instance. A missing unit makes
# systemd refuse to start the gateway with an unhelpful "Unit not found", so
# check it here where the message can say what to do.
ABCI_UNIT="lidex-abci-mainnet@v1.service"
if ! systemctl cat "$ABCI_UNIT" >/dev/null 2>&1; then
  fail "$ABCI_UNIT not installed; provision the validator set first (multi-host-init.sh)"
fi
if [[ "$(unit_state "$ABCI_UNIT")" != "active" ]]; then
  fail "$ABCI_UNIT is $(unit_state "$ABCI_UNIT"); start the chain before exposing its API"
fi
ok "backend unit $ABCI_UNIT is active"

log "starting the gateway"
install -m 0644 "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/systemd/$GATEWAY_UNIT" /etc/systemd/system/
systemctl daemon-reload
systemctl reset-failed "$GATEWAY_UNIT" 2>/dev/null || true
systemctl enable --now "$GATEWAY_UNIT"

for _ in $(seq 1 40); do
  gateway_healthy && break
  sleep 0.25
done
if ! gateway_healthy; then
  journalctl -u "$GATEWAY_UNIT" -n 30 --no-pager >&2 || true
  fail "gateway did not answer on /health; not enabling the maps"
fi
ok "gateway healthy on 127.0.0.1:$GATEWAY_PORT"

# Prove the gateway's own policy before putting it behind TLS.
for blocked in /p2p/peers /metrics; do
  code="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$GATEWAY_PORT$blocked" || true)"
  [[ "$code" == "403" ]] || fail "gateway allowed $blocked (HTTP $code); refusing to expose it"
done
ok "gateway blocks /p2p and /metrics"

log "enabling the public maps"
if [[ ! -d "$(dirname "$NGINX_CONF")" ]]; then
  fail "no nginx config directory: $(dirname "$NGINX_CONF")"
fi
render 1 "$NGINX_CONF.tmp-$$"
mv "$NGINX_CONF.tmp-$$" "$NGINX_CONF"

if ! command -v nginx >/dev/null 2>&1; then
  warn "nginx not installed; config written but not loaded"
  exit 0
fi

if ! nginx -t 2>&1 | tail -n 5; then
  # Never leave a broken config where a reload would take the site down.
  render 0 "$NGINX_CONF.tmp-$$"
  mv "$NGINX_CONF.tmp-$$" "$NGINX_CONF"
  fail "nginx rejected the enabled config; reverted to the closed posture"
fi
systemctl reload nginx
ok "nginx reloaded"

echo ""
log "public surface enabled"
echo "    rpc.lidex.tech       POST /"
echo "    api.lidex.tech       POST /  GET /network.json  GET /health"
echo "    ws.lidex.tech        /ws"
echo "    explorer.lidex.tech  static app"
echo ""
echo "    Verify from OUTSIDE this host, since loopback cannot prove 443 works:"
echo "      curl -s -X POST https://rpc.lidex.tech/ -H 'content-type: application/json' \\"
echo "        -d '{\"jsonrpc\":\"2.0\",\"method\":\"eth_chainId\",\"id\":1}'"
echo "    Expect {\"result\":\"$(printf '0x%x' "$CHAIN_ID")\"} ($CHAIN_ID)."
echo ""
echo "    DNS and TLS are prerequisites this script does not manage: deploy/dns-tls.md"
echo "    Undo at any time with: $0 --disable"
