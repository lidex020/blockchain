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
# Host layout:
#   Each instance owns its CometBFT home, node key, consensus key, ABCI datadir
#   and ports, so an instance can be moved to its own dedicated host later by
#   copying its directory and updating persistent_peers. See
#   deploy/single-host-validators.md.
#
# Nothing is overwritten: an existing instance directory is reported and skipped
# unless --force is explicitly given.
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
VALIDATOR_MAP_FILE="$BASE_DIR/comet-validator-map.json"
NODE_SPEC_FILE="$BASE_DIR/node-spec.json"
NODE_ID_DRIFT=0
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

# ------------------------------------------------------------- public origins
# Empty for networks with no public endpoints: src/node.js treats an empty value
# as "not configured" and falls back to deriving the URL from the request.
case "$NETWORK" in
  mainnet)
    PUBLIC_RPC_URL="${PUBLIC_RPC_URL:-https://rpc.lidex.tech}"
    PUBLIC_WS_URL="${PUBLIC_WS_URL:-wss://ws.lidex.tech/ws}"
    PUBLIC_EXPLORER_URL="${PUBLIC_EXPLORER_URL:-https://explorer.lidex.tech}"
    ;;
  testnet)
    PUBLIC_RPC_URL="${PUBLIC_RPC_URL:-https://testnet-rpc.lidex.tech}"
    PUBLIC_WS_URL="${PUBLIC_WS_URL:-wss://testnet-rpc.lidex.tech/ws}"
    PUBLIC_EXPLORER_URL="${PUBLIC_EXPLORER_URL:-https://testnet.lidex.tech}"
    ;;
  *)
    PUBLIC_RPC_URL=""
    PUBLIC_WS_URL=""
    PUBLIC_EXPLORER_URL=""
    ;;
esac

# --------------------------------------------------------------------- peers
# Read the node id straight from node_key.json.
#
# `cometbft show-node-id` is NOT usable here: it creates config.toml when the
# home has none, which would clobber the CometBFT default file we copy in. And
# it depends on services being in a particular state. The node id is simply
# sha256(ed25519 public key)[0:20], which is what CometBFT computes.
node_id_for() {
  node -e '
    const crypto = require("crypto");
    const fs = require("fs");
    const key = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
    const b = Buffer.from(key.priv_key.value, "base64");
    const seed = b.subarray(0, 32);
    const pkcs8 = Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), seed]);
    const priv = crypto.createPrivateKey({ key: pkcs8, format: "der", type: "pkcs8" });
    const spki = crypto.createPublicKey(priv).export({ type: "spki", format: "der" });
    process.stdout.write(crypto.createHash("sha256").update(spki.subarray(-32)).digest().subarray(0, 20).toString("hex"));
  ' "$1/config/node_key.json" 2>/dev/null || true
}

# Build the persistent_peers string from the node ids recorded at provisioning.
peer_string() {
  local self=$1 out=""
  for ((i = 1; i <= COUNT; i++)); do
    [[ "$i" == "$self" ]] && continue
    local dir="$instances_base/v$i/cometbft"
    [[ -f "$dir/config/node_key.json" ]] || continue
    local node_id
    node_id="$(node_id_for "$dir")"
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
    warn "v$idx: no $ceremony_key; keeping the locally generated validator key. Install the ceremony key before this validator joins the approved set."
  fi

  # The node key is the instance's P2P identity. It must be the key that the
  # published validator map and node spec were built from, otherwise the signed
  # identity record disagrees with the running node. `cometbft init` generates a
  # fresh one, so install the ceremony key over it.
  ceremony_node_key="$BASE_DIR/ceremony/node_key.v$idx.json"
  if [[ -f "$ceremony_node_key" ]]; then
    install -o lidex -g lidex -m 0600 "$ceremony_node_key" "$comet_home/config/node_key.json"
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
  # Recompute peers for every instance now that all node keys exist.
  peers="$(peer_string "$idx")"

  # Only set the keys this deployment owns; leave the rest at CometBFT defaults.
  python3 - "$cfg" "$p2p_port" "$rpc_port" "$abci_port" "$peers" "$NETWORK" <<'PY'
import sys, re
path, p2p, rpc, abci, peers, network = sys.argv[1:7]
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
    pattern = re.compile(rf"(?m)^[ \t]*{re.escape(key)}[ \t]*=.*$")
    if pattern.search(block):
        block = pattern.sub(f"{key} = {value}", block, count=1)
    else:
        block = block.rstrip("\n") + f"\n{key} = {value}\n"
    return text[:body] + block + text[end:]

text = set_key(text, "rpc", "laddr", f'"tcp://127.0.0.1:{rpc}"')
def set_top_key(text, key, value):
    """Replace a top-level key (before any [section]), inserting if absent."""
    first_section = text.find("\n[")
    head = text if first_section < 0 else text[:first_section]
    tail = "" if first_section < 0 else text[first_section:]
    pattern = re.compile(rf"(?m)^[ \t]*{re.escape(key)}[ \t]*=.*$")
    if pattern.search(head):
        head = pattern.sub(f"{key} = {value}", head, count=1)
    else:
        head = head.rstrip("\n") + f"\n{key} = {value}\n"
    return head + tail

# proxy_app is a TOP-LEVEL key in config.toml, not a section entry. Each
# instance must dial its own ABCI socket; the default is the shared 26658.
text = set_top_key(text, "proxy_app", f'"tcp://127.0.0.1:{abci}"')
text = set_key(text, "p2p", "laddr", f'"tcp://127.0.0.1:{p2p}"')
text = set_key(text, "p2p", "persistent_peers", f'"{peers}"')
# addr_book_strict refuses routable-looking entries for private/loopback IPs.
# Peers here are on 127.0.0.1 by design (P2P binds loopback, so the boundary is
# the host itself), so this must be false or no peer can ever be dialled.
text = set_key(text, "p2p", "addr_book_strict", "false")
# Every validator on this host reaches the others from 127.0.0.1. CometBFT's
# duplicate-connection filter keys on the PEER IP, not the node id, and
# allow_duplicate_ip defaults to false -- so the first inbound from 127.0.0.1
# wins and every other peer from that address is dropped as "duplicate CONN".
# The symptom is exactly one peer per node, which stalls consensus below the
# 2/3 threshold. Each instance still has its own port and its own node key.
text = set_key(text, "p2p", "allow_duplicate_ip", "true")
# Do not gossip private loopback addresses to the network.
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

  # ---- identity check ----------------------------------------------------
  # The consensus address and node id on disk must be the ones recorded in the
  # approved validator map. A silent mismatch here would leave a validator that
  # looks healthy but is not the identity the network was configured with.
  expected_comet=""
  expected_node=""
  if [[ -f "$VALIDATOR_MAP_FILE" ]]; then
    expected_comet="$(node -e '
      const m=require(process.argv[1]);
      const i=Number(process.argv[2]);
      const v=(m.validators||[])[i-1];
      if(!v) process.exit(3);
      const c=require("crypto");
      const b=Buffer.from(v.publicKey.replace(/^0x/,""),"hex");
      process.stdout.write(c.createHash("sha256").update(b).digest().subarray(0,20).toString("hex"));
    ' "$VALIDATOR_MAP_FILE" "$idx" 2>/dev/null || true)"
    expected_node="$(node -e '
      const m=require(process.argv[1]);
      const i=Number(process.argv[2]);
      const s=m.validators||[];
      const v=s[i-1];
      if(!v||!v.node_id) process.exit(3);
      process.stdout.write(v.node_id);
    ' "$NODE_SPEC_FILE" "$idx" 2>/dev/null || true)"
  fi

  actual_comet="$(node -e '
    const k=require(process.argv[1]);
    const c=require("crypto");
    const b=Buffer.from(k.pub_key.value,"base64");
    process.stdout.write(c.createHash("sha256").update(b).digest().subarray(0,20).toString("hex"));
  ' "$comet_home/config/priv_validator_key.json")"

  if [[ -n "$expected_comet" && "$expected_comet" != "$actual_comet" ]]; then
    fail "v$idx: consensus key mismatch. On disk ${actual_comet}, approved map ${expected_comet}. Refusing to provision a validator that is not the approved identity."
  fi
  if [[ -n "$expected_node" && "$expected_node" != "$node_id" ]]; then
    warn "v$idx: node id ${node_id} differs from the recorded ${expected_node}."
    warn "     Install $ceremony_node_key and re-run, or regenerate the map and node spec from this node key."
    NODE_ID_DRIFT=1
  fi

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
LIDEX_GENESIS=${BASE_DIR}/genesis.json
LIDEX_VALIDATOR_MAP=${BASE_DIR}/comet-validator-map.json
LIDEX_COMET_RPC_URL=http://127.0.0.1:${rpc_port}
LIDEX_ABCI_LISTEN=tcp://127.0.0.1:${abci_port}
LIDEX_RPC_HOST=127.0.0.1
LIDEX_P2P_PORT=${p2p_port}
LIDEX_RPC_PORT=${rpc_port}
LIDEX_ABCI_PORT=${abci_port}
LIDEX_EVM_PORT=${evm_port}
# Public origins advertised in /network.json. src/node.js validates these
# against the network's domain and refuses a mismatched host, so they are only
# written for the network they belong to. A browser loading the explorer over
# https must be told https RPC URLs, or it will refuse them as mixed content.
LIDEX_PUBLIC_RPC_URL=${PUBLIC_RPC_URL}
LIDEX_PUBLIC_WS_URL=${PUBLIC_WS_URL}
LIDEX_EXPLORER_URL=${PUBLIC_EXPLORER_URL}
EOF
  chown lidex:lidex "$env_file"
  chmod 0644 "$env_file"

  printf 'v%-2s p2p=%-6s rpc=%-6s abci=%-6s evm=%-6s node=%s\n' \
    "$idx" "$p2p_port" "$rpc_port" "$abci_port" "$evm_port" "$node_id"
done

if [[ "$NODE_ID_DRIFT" == "1" ]]; then
  warn "One or more node ids differ from the recorded node spec (see above)."
  warn "Install the ceremony node keys from $BASE_DIR/ceremony and re-run, or regenerate the map."
  exit 3
fi

log "Ports are loopback-only. Consensus transport stays private."
log "Next: sudo ./deploy/scripts/multi-host-deploy.sh --network $NETWORK --validators $COUNT --base-dir $BASE_DIR"
