#!/usr/bin/env bash
#
# Preflight: validate the Mainnet artifacts BEFORE starting any service.
#
# Read-only. Nothing is started, stopped or written.
#
# Catches the failures that otherwise only appear as a crash-loop after deploy:
#   - genesis rejected by the protocol validator (issuance/allocations/supply)
#   - CometBFT genesis still in LIDEX format (0x addresses, secp256k1 keys)
#   - validator map disagreeing with the CometBFT genesis
#   - consensus keys missing or not matching the map
#
#   sudo ./deploy/scripts/mainnet-preflight.sh
set -uo pipefail

NETWORK="mainnet"
BASE_DIR=""
COUNT=4

while [[ $# -gt 0 ]]; do
  case "$1" in
    --network)   NETWORK="$2"; shift 2 ;;
    --base-dir)  BASE_DIR="$2"; shift 2 ;;
    --instances) COUNT="$2"; shift 2 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
BASE_DIR="${BASE_DIR:-/srv/lidex/$NETWORK}"
GENESIS="$BASE_DIR/genesis.json"
COMET_GENESIS="$BASE_DIR/comet-genesis.json"
APP_MAP="$BASE_DIR/comet-validator-map.json"

pass=0
fail=0
ok()   { printf '  PASS  %s\n' "$*"; pass=$((pass+1)); }
bad()  { printf '  FAIL  %s\n' "$*"; fail=$((fail+1)); }

echo "=== LIDEX $NETWORK preflight ==="
echo ""

# ---- 1. Protocol-level genesis validation ------------------------------
echo "genesis: $GENESIS"
if [[ ! -f "$GENESIS" ]]; then
  bad "genesis file missing"
elif LIDEX_PROJECT_ROOT="$PROJECT_ROOT" node -e '
  const { loadGenesis } = require(process.env.LIDEX_PROJECT_ROOT + "/src/genesis");
  const ldx = (v) => (BigInt(v) / 10n ** 18n).toString();
  try {
    const g = loadGenesis(process.argv[1]);
    console.log("  PASS  protocol validator accepted the genesis");
    console.log("        chain_id " + g.chain_id + "  network " + g.network + "  validators " + g.validators.length);
    console.log("        max_supply " + ldx(g.protocol.max_supply) + " LDX   initial_issuance " + ldx(g.protocol.initial_issuance) + " LDX");
  } catch (e) {
    console.log("  FAIL  protocol validator REJECTED the genesis:");
    for (const line of String(e.message).split("\n")) console.log("        " + line);
    process.exit(1);
  }
' "$GENESIS"; then
  pass=$((pass+1))
else
  fail=$((fail+1))
fi

# ---- 2. CometBFT genesis format ----------------------------------------
echo ""
echo "comet genesis: $COMET_GENESIS"
if [[ ! -f "$COMET_GENESIS" ]]; then
  bad "missing; run scripts/comet-genesis.js"
elif node -e '
  const fs = require("fs");
  const g = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
  const problems = [];
  if (!g.chain_id) problems.push("no chain_id");
  if (!Array.isArray(g.validators) || !g.validators.length) problems.push("no validators");
  // CometBFT requires plain hex and Ed25519. A 0x prefix or secp256k1 key is
  // what produces the fatal "encoding/hex: invalid byte" error at startup.
  if (/"0x/.test(JSON.stringify(g))) problems.push("contains 0x-prefixed values (LIDEX format, not CometBFT)");
  for (const v of g.validators || []) {
    if (!/^[0-9A-Fa-f]{40}$/.test(v.address)) problems.push("bad address " + v.address);
    if (!v.pub_key || !/ed25519/i.test(v.pub_key.type)) problems.push("validator " + v.name + " is not Ed25519");
    const b = Buffer.from((v.pub_key || {}).value || "", "base64");
    if (b.length !== 32) problems.push("validator " + v.name + " pubkey is " + b.length + " bytes, expected 32");
    if (!/^[0-9]+$/.test(String(v.power))) problems.push("validator " + v.name + " power is not an integer string");
  }
  if (problems.length) {
    console.log("  FAIL  not a valid CometBFT genesis:");
    for (const p of problems) console.log("        " + p);
    process.exit(1);
  }
  const total = g.validators.reduce((a, v) => a + BigInt(v.power), 0n);
  console.log("  PASS  CometBFT-compatible: " + g.validators.length + " validators, total power " + total);
' "$COMET_GENESIS"; then
  pass=$((pass+1))
else
  fail=$((fail+1))
fi

# ---- 3. Validator map agrees with the CometBFT genesis -----------------
echo ""
echo "app validator map: $APP_MAP"
if [[ ! -f "$APP_MAP" ]]; then
  bad "missing; run scripts/comet-genesis.js"
elif node -e '
  const fs = require("fs");
  const crypto = require("crypto");
  const m = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
  const cg = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
  const problems = [];
  if (m.schema !== "lidex-comet-validator-map-v1") problems.push("schema is " + m.schema);
  const genesisAddrs = new Set((cg.validators || []).map((v) => String(v.address).toLowerCase()));
  for (const v of m.validators || []) {
    const key = Buffer.from(String(v.publicKey).replace(/^0x/, ""), "hex");
    const derived = crypto.createHash("sha256").update(key).digest().subarray(0, 20).toString("hex");
    if (derived !== String(v.cometAddress).toLowerCase()) {
      problems.push(v.operator + ": cometAddress does not match sha256(publicKey)[0:20]");
    }
    if (!genesisAddrs.has(derived)) problems.push(v.operator + ": not present in the CometBFT genesis");
  }
  if ((m.validators || []).length !== (cg.validators || []).length) {
    problems.push("validator count differs from the CometBFT genesis");
  }
  if (problems.length) {
    console.log("  FAIL  map does not match the CometBFT genesis:");
    for (const p of problems) console.log("        " + p);
    process.exit(1);
  }
  console.log("  PASS  map matches the CometBFT genesis for all " + m.validators.length + " validators");
' "$APP_MAP" "$COMET_GENESIS"; then
  pass=$((pass+1))
else
  fail=$((fail+1))
fi

# ---- 4. Consensus keys per instance ------------------------------------
echo ""
echo "instance consensus keys"
for ((i = 1; i <= COUNT; i++)); do
  keyfile="$BASE_DIR/instances/v$i/cometbft/config/priv_validator_key.json"
  if [[ ! -f "$keyfile" ]]; then
    bad "v$i: no priv_validator_key.json (run multi-host-init.sh)"
    continue
  fi
  addr="$(node -e 'const c=require("crypto");const k=require(process.argv[1]);process.stdout.write(c.createHash("sha256").update(Buffer.from(k.pub_key.value,"base64")).digest().subarray(0,20).toString("hex"))' "$keyfile" 2>/dev/null || true)"
  if grep -qi "$addr" "$COMET_GENESIS" 2>/dev/null; then
    ok "v$i consensus key $addr is in the CometBFT genesis"
  else
    bad "v$i consensus key ${addr:-unreadable} is NOT in the CometBFT genesis"
  fi
done

# ---- 5. Peer wiring ----------------------------------------------------
echo ""
echo "peer wiring"
for ((i = 1; i <= COUNT; i++)); do
  cfg="$BASE_DIR/instances/v$i/cometbft/config/config.toml"
  [[ -f "$cfg" ]] || { bad "v$i: no config.toml"; continue; }

  peers_line="$(grep -E '^[[:space:]]*persistent_peers[[:space:]]*=' "$cfg" | head -n1)"
  peer_count="$(printf '%s' "$peers_line" | grep -o '@' | wc -l | tr -d ' ')"
  own_id="$(node -e '
    const crypto = require("crypto"), fs = require("fs");
    const b = Buffer.from(JSON.parse(fs.readFileSync(process.argv[1], "utf8")).priv_key.value, "base64");
    const pkcs8 = Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), b.subarray(0, 32)]);
    const spki = crypto.createPublicKey(crypto.createPrivateKey({ key: pkcs8, format: "der", type: "pkcs8" }))
      .export({ type: "spki", format: "der" });
    process.stdout.write(crypto.createHash("sha256").update(spki.subarray(-32)).digest().subarray(0, 20).toString("hex"));
  ' "$BASE_DIR/instances/v$i/cometbft/config/node_key.json" 2>/dev/null || true)"

  expected=$((COUNT - 1))
  if [[ "$peer_count" != "$expected" ]]; then
    bad "v$i lists $peer_count peers, expected $expected"
  elif grep -q "$own_id" <<<"$peers_line"; then
    bad "v$i lists its own node id in persistent_peers"
  elif ! grep -qE '^[[:space:]]*addr_book_strict[[:space:]]*=[[:space:]]*false' "$cfg"; then
    # addr_book_strict refuses private/loopback peer addresses, which is exactly
    # what a single-host peer set looks like.
    bad "v$i has addr_book_strict enabled; loopback peers will never connect"
  elif ! grep -qE '^[[:space:]]*allow_duplicate_ip[[:space:]]*=[[:space:]]*true' "$cfg"; then
    # With every peer on 127.0.0.1 CometBFT's dedup filter (keyed on peer IP)
    # drops all but the first connection, leaving one peer per node.
    bad "v$i has allow_duplicate_ip disabled; only one loopback peer can connect"
  else
    ok "v$i has $peer_count peers, no self-reference, loopback P2P options set"
  fi
done

echo ""
echo "=== $pass passed, $fail failed ==="
if (( fail > 0 )); then
  echo ""
  echo "Do not deploy until these are resolved."
  echo "A genesis that fails the protocol validator crash-loops the ABCI app;"
  echo "broken peer wiring leaves the chain stuck at height 0 with no blocks."
  exit 2
fi
echo "Ready to deploy."
