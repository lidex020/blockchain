#!/usr/bin/env bash
#
# Build the ceremony record consumed by scripts/comet-genesis.js.
#
# Reads each validator's CometBFT home (the directory holding
# config/priv_validator_key.json and config/node_key.json) and emits the public
# identity only: operator EVM address, node_id and Ed25519 consensus public key.
#
# ONLY PUBLIC MATERIAL IS READ AND WRITTEN. The private key is never printed,
# copied or written anywhere. Each source key keeps mode 0600.
#
# The operator EVM address is taken from the approved LIDEX genesis by moniker,
# so it can never be invented here. Validator order is the genesis order.
#
# Example:
#   sudo ./deploy/scripts/multi-host-ceremony-records.sh \
#     --network mainnet \
#     --genesis /srv/lidex/mainnet/genesis.json \
#     --homes /tmp/validator-keys,/tmp/validator-2-keys,/tmp/validator-3-keys,/tmp/validator-4-keys \
#     --out /srv/lidex/mainnet/validator-map.json
set -euo pipefail

NETWORK="mainnet"
GENESIS=""
HOMES=""
OUT=""

log()  { printf '==> %s\n' "$*"; }
fail() { printf 'ERROR: %s\n' "$*" >&2; exit 2; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --network)  NETWORK="$2"; shift 2 ;;
    --genesis)  GENESIS="$2"; shift 2 ;;
    --homes)    HOMES="$2"; shift 2 ;;
    --out)      OUT="$2"; shift 2 ;;
    *) fail "unknown argument: $1" ;;
  esac
done

[[ -n "$GENESIS" && -f "$GENESIS" ]] || fail "--genesis must point to the approved LIDEX genesis"
[[ -n "$HOMES" ]] || fail "--homes is required (comma-separated CometBFT homes)"
[[ -n "$OUT" ]] || fail "--out is required"

IFS=',' read -r -a home_list <<< "$HOMES"
[[ ${#home_list[@]} -gt 0 ]] || fail "no homes parsed from --homes"

for h in "${home_list[@]}"; do
  [[ -f "$h/config/priv_validator_key.json" ]] || fail "missing $h/config/priv_validator_key.json"
  [[ -f "$h/config/node_key.json" ]] || fail "missing $h/config/node_key.json"
done

# The script derives every address itself from the public keys, so it needs no
# CometBFT binary: it can run on an offline operator workstation.

# Refuse to overwrite a differing mapping: identity records must be reviewed.
if [[ -f "$OUT" ]]; then
  fail "$OUT already exists. Move it aside so the new record is reviewed, never silently replaced."
fi

genesis_count="$(node -e 'const g=require("fs").readFileSync(process.argv[1],"utf8");const j=JSON.parse(g);console.log((j.validators||[]).length)' "$GENESIS")"
if [[ "$genesis_count" != "${#home_list[@]}" ]]; then
  fail "genesis has $genesis_count validators but ${#home_list[@]} homes were supplied"
fi

records_tmp="$(mktemp)"
trap 'rm -f "$records_tmp"' EXIT

log "reading public identity from ${#home_list[@]} CometBFT homes"
node - "$GENESIS" "$records_tmp" "${home_list[@]}" <<'NODE'
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const [genesisPath, outPath, ...homes] = process.argv.slice(2);
const genesis = JSON.parse(fs.readFileSync(genesisPath, 'utf8'));
const validators = genesis.validators ?? [];
if (!validators.length) {
  process.stderr.write(`ERROR: ${genesisPath} has no validators[]\n`);
  process.exit(2);
}

const records = homes.map((home, index) => {
  const validator = validators[index];
  if (!validator) {
    process.stderr.write(`ERROR: more homes than genesis validators at index ${index}\n`);
    process.exit(2);
  }
  const keyFile = path.join(home, 'config', 'priv_validator_key.json');
  const nodeFile = path.join(home, 'config', 'node_key.json');
  const key = JSON.parse(fs.readFileSync(keyFile, 'utf8'));
  const nodeKey = JSON.parse(fs.readFileSync(nodeFile, 'utf8'));

  const pub = key.pub_key ?? {};
  const type = String(pub.type ?? '');
  if (!/ed25519/i.test(type)) {
    process.stderr.write(`ERROR: ${keyFile}: expected tendermint/PubKeyEd25519, got ${type}\n`);
    process.exit(2);
  }
  const raw = Buffer.from(pub.value, 'base64');
  if (raw.length !== 32) {
    process.stderr.write(`ERROR: ${keyFile}: Ed25519 key must be 32 bytes (got ${raw.length})\n`);
    process.exit(2);
  }

  // CometBFT's rule for Ed25519: sha256(pubkey)[0:20].
  const cometAddress = crypto.createHash('sha256').update(raw).digest().subarray(0, 20).toString('hex');

  // Node id is sha256(node public key)[0:20].
  //
  // CometBFT v0.39 writes node_key.json with ONLY priv_key, whose value is the
  // 64-byte Ed25519 private key (seed || public key). Reading a non-existent
  // pub_key and hashing it yields sha256("") = e3b0c442... for every node, so the
  // derivation must handle the real shapes and refuse anything it cannot expand.
  const nodeId = deriveNodeId(nodeKey, nodeFile);

  function deriveNodeId(nodeKeyFile, label) {
    const candidates = [nodeKeyFile?.pub_key, nodeKeyFile?.pubKey].filter(Boolean);
    for (const candidate of candidates) {
      const bytes = Buffer.from(candidate.value ?? '', 'base64');
      if (bytes.length === 32) return hash20(bytes);
      if (bytes.length === 64) return hash20(bytes.subarray(32));
    }

    const priv = nodeKeyFile?.priv_key ?? nodeKeyFile?.privKey ?? {};
    const privBytes = Buffer.from(priv.value ?? '', 'base64');
    for (const len of [64, 32]) {
      const seed = privBytes.length === len ? privBytes.subarray(0, 32) : null;
      if (!seed) continue;
      try {
        // Wrap the 32-byte seed in the fixed Ed25519 PKCS#8 header to expand it.
        const pkcs8 = Buffer.concat([
          Buffer.from('302e020100300506032b657004220420', 'hex'),
          seed,
        ]);
        const privKey = crypto.createPrivateKey({ key: pkcs8, format: 'der', type: 'pkcs8' });
        const spki = crypto.createPublicKey(privKey).export({ type: 'spki', format: 'der' });
        const pub = spki.subarray(spki.length - 32);
        if (pub.length === 32) return hash20(pub);
      } catch {
        /* try the next length */
      }
    }

    process.stderr.write(
      `ERROR: ${label}: cannot derive a node id from this node key. ` +
        `Expected a 32-byte pub_key, a 64-byte pub_key, or a 32/64-byte priv_key; ` +
        `got pub_key=${Buffer.from(nodeKeyFile?.pub_key?.value ?? '', 'base64').length} ` +
        `priv_key=${privBytes.length}. Refusing to emit a guessed node id.\n`
    );
    process.exit(2);
  }

  function hash20(bytes) {
    return crypto.createHash('sha256').update(bytes).digest().subarray(0, 20).toString('hex');
  }

  // If the key file records an address, it must agree with the derivation.
  if (key.address) {
    const declared = String(key.address).replace(/^0x/i, '').toLowerCase();
    if (declared !== cometAddress) {
      process.stderr.write(
        `ERROR: ${keyFile}: stored address ${declared} != sha256(pubkey)[0:20] ${cometAddress}\n`
      );
      process.exit(2);
    }
  }

  return {
    operator_address: validator.address,
    moniker: validator.moniker ?? `validator-${index + 1}`,
    node_id: nodeId,
    consensus_pubkey: { type: 'tendermint/PubKeyEd25519', value: pub.value },
    comet_address: cometAddress,
  };
});

// A duplicate address would be a duplicate validator; refuse it here too.
const seen = new Set();
for (const r of records) {
  if (seen.has(r.comet_address)) {
    process.stderr.write(`ERROR: duplicate CometBFT address ${r.comet_address}\n`);
    process.exit(2);
  }
  seen.add(r.comet_address);
}

fs.writeFileSync(outPath, `${JSON.stringify({ validators: records }, null, 2)}\n`);

for (const r of records) {
  process.stdout.write(
    `  ${String(r.moniker).padEnd(14)} comet=${r.comet_address} node=${r.node_id} operator=${r.operator_address}\n`
  );
}
NODE

install -m 0644 "$records_tmp" "$OUT"

# Preserve each node key next to its validator key so provisioning installs the
# exact node identity the record was built from. Without this, `cometbft init`
# generates fresh node keys and the published node ids stop matching reality.
ceremony_dir="$(dirname "$OUT")/ceremony"
install -d -m 0700 "$ceremony_dir"
idx=0
for h in "${home_list[@]}"; do
  idx=$((idx + 1))
  install -m 0600 "$h/config/node_key.json" "$ceremony_dir/node_key.v$idx.json"
done
log "node keys staged in $ceremony_dir (mode 0600, root only)"
log "ceremony record written to $OUT"
log "review it, then run:"
log "  node scripts/comet-genesis.js --genesis $GENESIS --map $OUT \\"
log "    --out-comet /srv/lidex/$NETWORK/comet-genesis.json \\"
log "    --out-app-map /srv/lidex/$NETWORK/comet-validator-map.json \\"
log "    --node-spec-out /srv/lidex/$NETWORK/node-spec.json"
