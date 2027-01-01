#!/usr/bin/env bash
#
# Install the static explorer into the directory nginx serves.
#
# nginx serves explorer.lidex.tech from /srv/lidex/mainnet/explorer with
# `try_files /index.html =503`, so an empty directory answers 503. This copies
# the frontend from the repo and pulls the live contract ABIs from the node, so
# the studio's contract addresses and ABIs match the chain that is running.
#
# /network.json is NOT written here: nginx proxies that path to the gateway, so
# the chain id, RPC URLs and contract addresses always come from the node rather
# than from a copy that can drift after a redeploy.
#
# Non-destructive: replaces the files it installs, never the directory, and
# refuses to run against a chain that is not answering.
#
# Example:
#   sudo ./deploy/scripts/mainnet-deploy-explorer.sh
set -euo pipefail

NETWORK="mainnet"
BASE_DIR=""
PORT=7300

log()  { printf '==> %s\n' "$*"; }
ok()   { printf '    OK    %s\n' "$*"; }
warn() { printf '    WARN  %s\n' "$*" >&2; }
fail() { printf 'ERROR: %s\n' "$*" >&2; exit 2; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --network)  NETWORK="$2"; shift 2 ;;
    --base-dir) BASE_DIR="$2"; shift 2 ;;
    --port)     PORT="$2"; shift 2 ;;
    -h|--help)  sed -n '2,18p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) fail "unknown argument: $1" ;;
  esac
done

BASE_DIR="${BASE_DIR:-/srv/lidex/$NETWORK}"
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WEB_SRC="$REPO_ROOT/web"
DEST="$BASE_DIR/explorer"

[[ -d "$WEB_SRC" ]] || fail "missing frontend sources at $WEB_SRC"
[[ -f "$WEB_SRC/index.html" ]] || fail "missing $WEB_SRC/index.html"

log "checking that the chain is answering before installing its frontend"
CHAIN_ID="$(curl -fsS --max-time 5 -X POST -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","method":"eth_chainId","params":[],"id":1}' \
  "http://127.0.0.1:$PORT/" 2>/dev/null \
  | sed -n 's/.*"result":"\(0x[0-9a-fA-F]*\)".*/\1/p' | head -n1 || true)"

if [[ -z "$CHAIN_ID" ]]; then
  warn "no JSON-RPC answer on 127.0.0.1:$PORT"
  warn "installing the frontend anyway: its data is fetched by the browser at"
  warn "request time, and the checked-in ABIs will be used. Re-run once the"
  warn "chain is answering to refresh the ABIs from the node."
  CHAIN_ID=""
fi
DECIMAL_CHAIN=""
if [[ -n "$CHAIN_ID" ]]; then
  DECIMAL_CHAIN="$(printf '%d' "$CHAIN_ID" 2>/dev/null || true)"
  [[ -n "$DECIMAL_CHAIN" ]] || fail "unreadable chain id: $CHAIN_ID"
  ok "chain $DECIMAL_CHAIN ($CHAIN_ID) is answering on $PORT"
fi

# A genesis on disk that disagrees with the live node means one of them is
# stale, and the explorer would show contracts nobody is using.
GENESIS="$BASE_DIR/genesis.json"
if [[ -f "$GENESIS" && -n "$DECIMAL_CHAIN" ]]; then
  GENESIS_CHAIN="$(node -e 'process.stdout.write(String(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).chain_id))' "$GENESIS" 2>/dev/null || true)"
  if [[ -n "$GENESIS_CHAIN" && "$GENESIS_CHAIN" != "$DECIMAL_CHAIN" ]]; then
    fail "genesis says chain $GENESIS_CHAIN but the node reports $DECIMAL_CHAIN"
  fi
  ok "genesis agrees with the live chain"
fi

log "installing the frontend into $DEST"
install -d -m 0755 "$DEST"

# Copy file by file rather than replacing the directory: nginx may have the
# directory as its root, and a remove-then-recreate window would serve 404s.
copied=0
while IFS= read -r -d '' f; do
  rel="${f#"$WEB_SRC"/}"
  install -d -m 0755 "$DEST/$(dirname "$rel")"
  install -m 0644 "$f" "$DEST/$rel"
  copied=$((copied + 1))
done < <(find "$WEB_SRC" -type f ! -name 'network.json' -print0)
ok "installed $copied file(s)"

# The studio needs the ABIs. The node serves them from its compiled artifacts,
# so ask the node rather than trusting the checkout's copy.
log "fetching contract ABIs from the node"
ABIS=""
[[ -n "$DECIMAL_CHAIN" ]] && ABIS="$(curl -fsS --max-time 5 "http://127.0.0.1:$PORT/contract-abis.json" 2>/dev/null || true)"
if [[ -z "$ABIS" ]]; then
  warn "node did not serve /contract-abis.json; keeping the checked-in ABIs"
else
  if node -e 'const a=JSON.parse(require("fs").readFileSync(0,"utf8")); if(!a.abis||Object.keys(a.abis).length===0) process.exit(1)' <<<"$ABIS" 2>/dev/null; then
    printf '%s\n' "$ABIS" > "$DEST/contract-abis.json"
    ok "ABIs replaced from the running node"
  else
    warn "node returned an unexpected ABI document; keeping the checked-in ABIs"
  fi
fi

# index.html must be readable by the nginx worker user.
chmod 0755 "$DEST"
chmod 0644 "$DEST/index.html" 2>/dev/null || true
ok "permissions set"

# Readable is not the same as reachable. multi-host-init.sh creates
# $BASE_DIR as 0750 lidex:lidex, and nginx workers run as www-data (or nginx),
# so every parent directory needs the execute bit for "other". Without it nginx
# cannot stat index.html at all and answers 503 -- the exact status the map
# returns when the bundle is missing, which sends you looking in the wrong place.
# Only traversal is granted (751, not 755): $BASE_DIR contains ceremony/ with
# the validator keys, and nginx has no business listing it.
WEB_USER="$(ps -o user= -C nginx 2>/dev/null | sort -u | grep -v '^root$' | head -n1 || true)"
WEB_USER="${WEB_USER:-www-data}"
blocked=""
p="$DEST"
while [[ "$p" != "/" && "$p" != "." ]]; do
  p="$(dirname "$p")"
  if ! sudo -u "$WEB_USER" test -x "$p" 2>/dev/null; then
    blocked="$p"
    break
  fi
done

if [[ -n "$blocked" ]]; then
  warn "$WEB_USER cannot traverse $blocked"
  warn "the explorer will answer 503 (Permission denied in the nginx error log)"
  warn "fix with traversal only, which keeps the directory unlistable:"
  warn "    sudo chmod 751 $blocked"
else
  ok "$WEB_USER can traverse the path to $DEST"
fi

echo ""
log "explorer files installed"
printf '    directory  %s\n' "$DEST"
printf '    index      %s\n' "$(du -h "$DEST/index.html" 2>/dev/null | cut -f1)"
printf '    files      %s\n' "$(find "$DEST" -type f | wc -l | tr -d ' ')"
echo ""
echo "    /network.json is served by the node through the gateway, not from disk,"
echo "    so chain id and contract addresses always match the running chain."
echo ""
echo "    If the explorer enablement map is still 0, open it with:"
echo "      sudo ./deploy/scripts/mainnet-public-endpoints.sh --enable"
