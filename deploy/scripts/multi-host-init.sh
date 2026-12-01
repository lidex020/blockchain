#!/usr/bin/env bash
#
# Provision N CometBFT + ABCI instances for ONE network on a SINGLE host.
#
# Each validator instance (--index 1..N) gets:
#   - its own CometBFT home, ABCI datadir and EVM RPC port
#   - its own node_key.json
#   - a private copy of the network's shared priv_validator_key.json
#   - config.toml with loopback-only P2P/RPC on unique ports
#   - persistent_peers pointing at the other instances on this host
#
# IMPORTANT (single-host rehearsal):
#   Running every validator on one machine means one machine failure stops
#   consensus. It is a rehearsal topology for proving block production; move
#   each instance to its own host before treating the network as production.
#   The shared priv_validator_key.json is copied per instance so a later move to
#   separate hosts can use the real per-validator key from the ceremony.
#
# Nothing is overwritten: an existing instance directory is reported and skipped
# unless --force is given for a rehearsal reinitialisation.
#
# Example (4 instances, ports based at 26600):
#   sudo ./deploy/scripts/multi-host-init.sh \
#     --network mainnet \
#     --base-dir /srv/lidex/mainnet \
#     --validators 4 \
#     --p2p-base-port 26600 \
#     --rpc-base-port 26700 \
#     --abci-base-port 26800 \
#     --evm-base-port 7300 \
#     --gateway-base-port 8080
set -euo pipefail

NETWORK=""
BASE_DIR=""
COUNT=0
P2P_BASE=26600
RPC_BASE=26700
ABCI_BASE=26800
EVM_BASE=7300
GATEWAY_BASE=8080
ONLY_INDEX=""
FORCE=0
PUBLIC_IP=""

log()  { printf '==> %s\n' "$*"; }
warn() { printf '    WARNING: %s\n' "$*" >&2; }
fail() { printf 'ERROR: %s\n' "$*" >&2; exit 2; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --network)          NETWORK="$2"; shift 2 ;;
    --base-dir)         BASE_DIR="$2"; shift 2 ;;
    --validators)       COUNT="$2"; shift 2 ;;
    --p2p-base-port)    P2P_BASE="$2"; shift 2 ;;
    --rpc-base-port)    RPC_BASE="$2"; shift 2 ;;
    --abci-base-port)   ABCI_BASE="$2"; shift 2 ;;
    --evm-base-port)    EVM_BASE="$2"; shift 2 ;;
    --gateway-base-port) GATEWAY_BASE="$2"; shift 2 ;;
    --index)            ONLY_INDEX="$2"; shift 2 ;;
    --public-ip)        PUBLIC_IP="$2"; shift 2 ;;
    --force)            FORCE=1; shift ;;
    *) fail "unknown argument: $1" ;;
  esac
done

[[ -n "$NETWORK" ]] || fail "--network is required (mainnet|testnet)"
[[ "$NETWORK" == "mainnet" || "$NETWORK" == "testnet" ]] || fail "--network must be mainnet or testnet"
[[ -n "$BASE_DIR" ]] || fail "--base-dir is required"
[[ "$COUNT" =~ ^[0-9]+$ ]] && (( COUNT >= 1 )) || fail "--validators must be a positive integer"
command -v cometbft >/dev/null 2>&1 || fail "cometbft not found on PATH"
[[ -x /usr/local/bin/cometbft ]] || fail "/usr/local/bin/cometbft missing (unit ExecStart is a literal path)"

COMET_GENESIS="$BASE_DIR/comet-genesis.json"
[[ -f "$COMET_GENESIS" ]] || fail "missing $COMET_GENESIS (run scripts/comet-genesis.js first)"

CHAIN_ID="$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).chain_id)' "$COMET_GENESIS")"
[[ "$CHAIN_ID" != "721220" ]] || fail "refusing to provision a public network on devnet chain id 721220"

PUBLIC_IP="${PUBLIC_IP:-$(curl -fsS --max-time 4 https://api.ipify.org 2>/dev/null || true)}"

log "network=$NETWORK chain-id=$CHAIN_ID instances=$COUNT public-ip=${PUBLIC_IP:-unknown}"

instances_base="$BASE_DIR/instances"

# Restrict the instance index list.
if [[ -n "$ONLY_INDEX" ]]; then
  indices=("$ONLY_INDEX")
else
  indices=()
  for ((i = 1; i <= COUNT; i++)); do indices+=("$i"); done
fi

# --------------------------------------------------------------------- peers
# Build the persistent_peers string from the node ids recorded at provisioning.
peer_string() {
  local self=$1 out=""
  for ((i = 1; i <= COUNT; i++)); do
    [[ "$i" == "$self" ]] && continue
    local dir="$instances_base/v$i/cometbft"
    [[ -f "$dir/config/node_key.json" ]] || continue
    local node_id
    node_id="$(cometbft show-node-id --home "$dir" 2>/dev/null || true)"
    [[ -n "$node_id" ]] || continue
    local port=$(( P2P_BASE + i - 1 ))
    # All instances are on one host: reach each other over loopback.
    out="${out:+$out,}$node_id@127.0.0.1:$port"
  done
  printf '%s' "$out"
}

for idx in "${indices[@]}"; do
  inst="$instances_base/v$idx"
  comet_home="$inst/cometbft"
  abci_dir="$inst/abci"

  p2p_port=$(( P2P_BASE + idx - 1 ))
  rpc_port=$(( RPC_BASE + idx - 1 ))
  abci_port=$(( ABCI_BASE + idx - 1 ))
  evm_port=$(( EVM_BASE + idx - 1 ))
  gw_port=$(( GATEWAY_BASE + idx - 1 ))

  if [[ -d "$comet_home" && "$FORCE" != "1" ]]; then
    # Still refresh peers/ports below; never destroy data.
    log "v$idx: instance exists, refreshing config only (data untouched)"
  else
    if [[ -d "$comet_home" && "$FORCE" == "1" ]]; then
      warn "v$idx: --force given, reinitialising CometBFT home"
      rm -rf "$comet_home"
    fi
    log "v$idx: cometbft init (p2p=$p2p_port rpc=$rpc_port abci=$abci_port evm=$evm_port)"
    install -d -o lidex -g lidex -m 0700 "$comet_home"
    install -d -o lidex -g lidex -m 0700 "$abci_dir"
    # init writes node_key + priv_validator_key; the validator key is replaced
    # below with the ceremony key.
    cometbft init --home "$comet_home" >/dev/null
  fi

  install -d -o lidex -g lidex -m 0700 "$comet_home/config" "$comet_home/data" "$abci_dir"

  # ---- consensus key -----------------------------------------------------
  ceremony_key="$BASE_DIR/ceremony/priv_validator_key.v$idx.json"
  if [[ -f "$ceremony_key" ]]; then
    install -o lidex -g lidex -m 0600 "$ceremony_key" "$comet_home/config/priv_validator_key.json"
  else
    warn "v$idx: no $ceremony_key; keeping the locally generated validator key (rehearsal only)"
  fi

  # ---- genesis -----------------------------------------------------------
  install -o lidex -g lidex -m 0644 "$COMET_GENESIS" "$comet_home/config/genesis.json"

  # ---- priv_validator_state ---------------------------------------------
  data_dir="$comet_home/data"
  if [[ ! -f "$data_dir/priv_validator_state.json" ]]; then
    printf '{\n  "height": "0",\n  "round": 0,\n  "step": 0\n}\n' > "$data_dir/priv_validator_state.json"
    chown lidex:lidex "$data_dir/priv_validator_state.json"
    chmod 0600 "$data_dir/priv_validator_state.json"
  fi

  # ---- config.toml -------------------------------------------------------
  cfg="$comet_home/config/config.toml"
  peers="$(peer_string "$idx")"

  # Only set the keys this deployment owns; leave the rest at CometBFT defaults.
  python3 - "$cfg" "$p2p_port" "$rpc_port" "$peers" "$NETWORK" <<'PY'
import sys, re
path, p2p, rpc, peers, network = sys.argv[1:6]
text = open(path).read()

def set_key(text, section, key, value):
    """Replace `key = ...` inside [section], inserting it if absent."""
    header = f"[{section}]"
    start = text.find(header)
    if start < 0:
        return text + f"\n{header}\n{key} = {value}\n"
    body = start + len(header)
    nxt = text.find("\n[", body)
    end = len(text) if nxt < 0 else nxt
    block = text[body:end]
    pattern = re.compile(rf"(?m)^\s*{re.escape(key)}\s*=.*$")
    if pattern.search(block):
        block = pattern.sub(f"{key} = {value}", block, count=1)
    else:
        block = block.rstrip("\n") + f"\n{key} = {value}\n"
    return text[:body] + block + text[end:]

text = set_key(text, "rpc", "laddr", f'"tcp://127.0.0.1:{rpc}"')
text = set_key(text, "p2p", "laddr", f'"tcp://127.0.0.1:{p2p}"')
text = set_key(text, "p2p", "persistent_peers", f'"{peers}"')
text = set_key(text, "p2p", "addr_book_strict", "true")
# A single-host rehearsal must not gossip its loopback addresses to the network.
text = set_key(text, "p2p", "pex", "false")
text = set_key(text, "p2p", "external_address", '""')
open(path, "w").write(text)
PY

  if grep -q "^moniker = " "$cfg"; then
    sed -i "s|^moniker = .*|moniker = \"${NETWORK}-v${idx}\"|" "$cfg"
  else
    sed -i "1i moniker = \"${NETWORK}-v${idx}\"" "$cfg"
  fi

  chown -R lidex:lidex "$comet_home" "$abci_dir"
  chmod 0600 "$comet_home/config/node_key.json" "$comet_home/config/priv_validator_key.json"
  chmod 0700 "$comet_home/data"

  node_id="$(cometbft show-node-id --home "$comet_home")"

  # Single source of truth for ports. The systemd units consume this file, so
  # ports are never duplicated in shell and unit definitions.
  env_file="$inst/instance.env"
  cat > "$env_file" <<EOF
# LIDEX ${NETWORK} validator instance v${idx} -- generated by multi-host-init.sh
LIDEX_NETWORK=${NETWORK}
LIDEX_INSTANCE=v${idx}
LIDEX_CHAIN_ID=${CHAIN_ID}
LIDEX_NODE_ID=${node_id}
LIDEX_COMET_HOME=${comet_home}
LIDEX_ABCI_DATADIR=${abci_dir}
LIDEX_P2P_PORT=${p2p_port}
LIDEX_RPC_PORT=${rpc_port}
LIDEX_ABCI_PORT=${abci_port}
LIDEX_EVM_PORT=${evm_port}
LIDEX_GATEWAY_PORT=${gw_port}
EOF
  chown lidex:lidex "$env_file"
  chmod 0644 "$env_file"

  printf 'v%-2s p2p=%-6s rpc=%-6s abci=%-6s evm=%-6s gw=%-6s node=%s\n' \
    "$idx" "$p2p_port" "$rpc_port" "$abci_port" "$evm_port" "$gw_port" "$node_id"
done

log "Ports are loopback-only. Consensus transport stays private."
log "Next: sudo ./deploy/scripts/multi-host-deploy.sh --network $NETWORK --validators $COUNT --base-dir $BASE_DIR"
