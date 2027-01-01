#!/usr/bin/env node
'use strict';
/**
 * Derive CometBFT genesis + the ABCI validator map from verified inputs.
 *
 * CometBFT and the LIDEX ABCI application need two DIFFERENT files that must
 * agree with each other:
 *
 *   1. CometBFT genesis.json  -- plain-hex addresses, Ed25519 pub keys,
 *                                `power` as a decimal string.
 *   2. LIDEX validator map     -- schema lidex-comet-validator-map-v1, used by
 *                                src/abci/application.js to verify that the
 *                                CometBFT validator set matches LIDEX's.
 *
 * This tool derives both from:
 *   --genesis  the approved LIDEX genesis.json (authoritative operator EVM
 *              addresses, consensus_address, self_stake -> power)
 *   --map      the operator-supplied validator identity record (node ids and
 *              Ed25519 consensus public keys from the key ceremony)
 *
 * It never invents an address, key or voting power. Every CometBFT address is
 * recomputed from the supplied public key with CometBFT's own rule
 * (sha256(pubkey)[0:20]); any record whose stored address disagrees is a hard
 * error. Voting power is derived from the LIDEX genesis stake with the same
 * formula the staking module uses (stake * powerPerCoin / UNIT).
 *
 * Usage:
 *   node scripts/comet-genesis.js \
 *     --genesis /srv/lidex/mainnet/genesis.json \
 *     --map /srv/lidex/mainnet/validator-map.json \
 *     --out-comet /srv/lidex/mainnet/cometbft-genesis.json \
 *     --out-app-map /srv/lidex/mainnet/comet-validator-map.json \
 *     [--genesis-time 2026-01-01T00:00:00Z] [--initial-height 1] [--node-spec-out <file>]
 *
 * Refuses to overwrite existing output files unless they are byte-identical.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const { STAKING, COIN } = require('../src/constants');

const UNIT = COIN.unit;

function arg(name, fallback = null) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

function fail(message) {
  process.stderr.write(`comet-genesis: ${message}\n`);
  process.exit(1);
}

// ---------------------------------------------------------------- normalizing

/** Pull a {bytes, keyType} pair out of the many shapes a ceremony record uses. */
function readPubKey(record, label) {
  const candidates = [
    record.consensus_pubkey,
    record.consensusPubKey,
    record.consensus_pub_key,
    record.pub_key,
    record.pubKey,
    record.publicKey,
  ];
  const raw = candidates.find((v) => v !== undefined && v !== null && v !== '');
  if (raw === undefined) {
    fail(
      `${label}: no consensus public key field found. Looked for consensus_pubkey, ` +
        `consensusPubKey, pub_key, pubKey, publicKey. Present keys: ${Object.keys(record).join(', ')}`
    );
  }

  // {type:"tendermint/PubKeyEd25519", value:"<base64>"}
  if (typeof raw === 'object' && typeof raw.value === 'string') {
    const type = String(raw.type ?? 'tendermint/PubKeyEd25519');
    if (!/ed25519/i.test(type)) fail(`${label}: only Ed25519 consensus keys are supported (got ${type})`);
    const bytes = Buffer.from(raw.value, 'base64');
    if (bytes.length !== 32) fail(`${label}: Ed25519 public key must be 32 bytes (got ${bytes.length})`);
    return { keyType: 'ed25519', bytes, base64: raw.value };
  }
  // plain base64 string
  if (typeof raw === 'string' && raw.length > 0 && !raw.startsWith('0x')) {
    const bytes = Buffer.from(raw, 'base64');
    if (bytes.length !== 32) fail(`${label}: Ed25519 public key must be 32 bytes (got ${bytes.length})`);
    return { keyType: 'ed25519', bytes, base64: raw };
  }
  // 0x-hex, with an explicit key type if given
  if (typeof raw === 'string' && raw.startsWith('0x')) {
    const keyType = String(record.keyType ?? record.key_type ?? '').toLowerCase();
    if (keyType !== 'ed25519') {
      fail(
        `${label}: hex public key requires keyType "ed25519" (got ${keyType || 'none'}). ` +
          'CometBFT validator keys are Ed25519.'
      );
    }
    const bytes = Buffer.from(raw.slice(2), 'hex');
    if (bytes.length !== 32) fail(`${label}: Ed25519 public key must be 32 bytes (got ${bytes.length})`);
    return { keyType: 'ed25519', bytes, base64: bytes.toString('base64') };
  }
  fail(`${label}: unrecognized consensus public key shape`);
}

/** CometBFT's own address rule: sha256(pubkey)[0:20], lowercase hex. */
function cometAddressForKey(keyType, bytes) {
  if (keyType !== 'ed25519') fail(`unsupported key type ${keyType}`);
  return crypto.createHash('sha256').update(bytes).digest().subarray(0, 20).toString('hex');
}

function normAddress(value, label) {
  const s = String(value ?? '').trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(s)) fail(`${label}: invalid EVM address ${JSON.stringify(value)}`);
  return s.toLowerCase();
}

function readOperator(record, label) {
  const raw =
    record.operator_address ?? record.operatorAddress ?? record.operator ?? record.address ?? null;
  if (raw === null) {
    fail(`${label}: no operator address field. Looked for operator_address, operatorAddress, operator, address.`);
  }
  return normAddress(raw, label);
}

// ------------------------------------------------------------------- deriving

function build({ genesisPath, mapPath, genesisTime, initialHeight }) {
  const genesis = JSON.parse(fs.readFileSync(genesisPath, 'utf8'));
  const mapRaw = JSON.parse(fs.readFileSync(mapPath, 'utf8'));

  if (!genesis.chain_id) fail(`${genesisPath}: missing chain_id`);
  const chainId = String(genesis.chain_id);
  if (chainId === '721220') fail('refusing to build a public CometBFT genesis on the devnet chain id 721220');

  const lidValidators = Array.isArray(genesis.validators) ? genesis.validators : [];
  if (!lidValidators.length) fail(`${genesisPath}: no validators[] in the LIDEX genesis`);

  const records = Array.isArray(mapRaw)
    ? mapRaw
    : mapRaw.validators ?? mapRaw.records ?? null;
  if (!Array.isArray(records) || !records.length) {
    fail(`${mapPath}: expected an array of validator records (or {validators:[...]})`);
  }

  // CometBFT sorts validators by address; do the same for a stable file.
  const byOperator = new Map();
  for (const record of records) {
    const label = `record ${records.indexOf(record)}`;
    const operator = readOperator(record, label);
    if (byOperator.has(operator)) fail(`${label}: duplicate operator ${operator}`);
    byOperator.set(operator, record);
  }

  const cometValidators = [];
  const appValidators = [];
  const nodeSpec = [];
  const seenComet = new Set();

  for (const validator of lidValidators) {
    const operator = normAddress(validator.address, 'LIDEX genesis validator.address');
    const label = `validator ${validator.moniker ?? operator}`;
    const record = byOperator.get(operator);
    if (!record) {
      fail(`${label}: no ceremony record for operator ${operator} in ${mapPath}`);
    }

    const pub = readPubKey(record, label);
    const cometAddress = cometAddressForKey(pub.keyType, pub.bytes);
    if (seenComet.has(cometAddress)) fail(`${label}: duplicate CometBFT address ${cometAddress}`);
    seenComet.add(cometAddress);

    // If the ceremony record stores an address, it must match the derivation.
    const declared =
      record.cometAddress ?? record.comet_address ?? record.consensus_comet_address ?? null;
    if (declared !== null) {
      const normalized = String(declared).replace(/^0x/i, '').toLowerCase();
      if (normalized !== cometAddress) {
        // A very common mistake is applying the secp256k1/Bitcoin address rule
        // ripemd160(sha256(pubkey)) to an Ed25519 consensus key. Name it, so the
        // fix is obvious instead of mysterious.
        const bitcoinStyle = crypto
          .createHash('ripemd160')
          .update(crypto.createHash('sha256').update(pub.bytes).digest())
          .digest()
          .toString('hex');
        const hint =
          normalized === bitcoinStyle
            ? ' That value is ripemd160(sha256(pubkey)), the secp256k1/Bitcoin rule; CometBFT uses sha256(pubkey)[0:20] for Ed25519 keys.'
            : '';
        fail(
          `${label}: stored CometBFT address ${normalized} does not match sha256(pubkey)[0:20] ${cometAddress}.` +
            `${hint} The record and the public key disagree; fix the ceremony record rather than overriding this check.`
        );
      }
    }

    // Voting power must use the staking module's own formula.
    const selfStake = BigInt(validator.self_stake ?? 0n);
    if (selfStake <= 0n) fail(`${label}: self_stake must be positive`);
    const power = (selfStake * STAKING.powerPerCoin) / UNIT;
    if (power <= 0n) fail(`${label}: derived voting power is zero`);
    if (power > (1n << 63n) - 1n) fail(`${label}: voting power exceeds int64 range`);

    // The consensus_address in the LIDEX genesis is the operator's EVM identity
    // for this validator. The ABCI app compares it against the map, so it must
    // be carried through unchanged.
    const consensusAddress = normAddress(
      validator.consensus_address ?? validator.consensusAddress ?? validator.address,
      `${label} consensus_address`
    );

    const nodeId = record.node_id ?? record.nodeId ?? record.id ?? null;
    if (!nodeId || !/^[0-9a-f]{40}$/i.test(String(nodeId))) {
      fail(`${label}: missing or invalid node_id (expected 40 hex chars). Got ${JSON.stringify(nodeId)}`);
    }
    const p2pPort = record.p2p_port ?? record.p2pPort ?? null;

    nodeSpec.push({
      moniker: validator.moniker ?? `validator-${nodeSpec.length + 1}`,
      operator,
      node_id: String(nodeId).toLowerCase(),
      consensus_address: cometAddress,
      consensus_pubkey: { type: 'tendermint/PubKeyEd25519', value: pub.base64 },
      power: power.toString(),
      p2p_port: p2pPort === null ? null : Number(p2pPort),
    });

    cometValidators.push({
      address: cometAddress.toUpperCase(),
      pub_key: { type: 'tendermint/PubKeyEd25519', value: pub.base64 },
      power: power.toString(),
      name: validator.moniker ?? `validator-${cometValidators.length + 1}`,
    });

    appValidators.push({
      operator: validator.address,
      consensusAddress: validator.consensus_address ?? validator.consensusAddress ?? validator.address,
      keyType: 'ed25519',
      publicKey: `0x${pub.bytes.toString('hex')}`,
      cometAddress,
    });
  }

  // Every ceremony record must correspond to a LIDEX validator: an unmapped
  // extra key would be a validator nobody is bonded for.
  const covered = new Set(appValidators.map((v) => v.operator.toLowerCase()));
  for (const operator of byOperator.keys()) {
    if (!covered.has(operator)) {
      fail(`${mapPath}: record for ${operator} has no matching validator in the LIDEX genesis`);
    }
  }

  cometValidators.sort((a, b) => (a.address < b.address ? -1 : a.address > b.address ? 1 : 0));

  const cometGenesis = {
    genesis_time: genesisTime ?? genesis.genesis_time ?? new Date().toISOString(),
    chain_id: chainId,
    initial_height: String(initialHeight ?? 1),
    consensus_params: {
      block: { max_bytes: '22020096', max_gas: '-1' },
      evidence: { max_age_num_blocks: '100000', max_age_duration: '172800000000000', max_bytes: '1048576' },
      validator: { pub_key_types: ['ed25519'] },
      version: { app: '0' },
      abci: { vote_extensions_enable_height: '0' },
    },
    validators: cometValidators,
    app_hash: '',
    app_state: {},
  };

  const appMap = { schema: 'lidex-comet-validator-map-v1', chainId, validators: appValidators };

  return { cometGenesis, appMap, nodeSpec: { schema: 'lidex-comet-node-spec-v1', chainId, validators: nodeSpec } };
}

// -------------------------------------------------------------------- writing

function writeExclusive(file, content) {
  const serialized = `${JSON.stringify(content, null, 2)}\n`;
  try {
    fs.writeFileSync(file, serialized, { flag: 'wx', mode: 0o644 });
    return 'written';
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    if (fs.readFileSync(file, 'utf8') === serialized) return 'unchanged';
    fail(`refusing to overwrite ${file}: it exists with different content. Move it aside first.`);
  }
}

function main() {
  const genesisPath = arg('genesis');
  const mapPath = arg('map');
  const outComet = arg('out-comet');
  const outAppMap = arg('out-app-map');
  const nodeSpecOut = arg('node-spec-out');
  if (!genesisPath || !mapPath || !outComet || !outAppMap) {
    fail('--genesis, --map, --out-comet and --out-app-map are required');
  }
  for (const f of [genesisPath, mapPath]) {
    if (!fs.existsSync(f)) fail(`input not found: ${f}`);
  }

  const result = build({
    genesisPath,
    mapPath,
    genesisTime: arg('genesis-time'),
    initialHeight: arg('initial-height'),
  });

  const totalPower = result.cometGenesis.validators.reduce((acc, v) => acc + BigInt(v.power), 0n);

  process.stdout.write(`chain id            ${result.cometGenesis.chain_id}\n`);
  process.stdout.write(`validators          ${result.cometGenesis.validators.length}\n`);
  process.stdout.write(`total voting power  ${totalPower}\n`);
  for (const v of result.nodeSpec.validators) {
    process.stdout.write(
      `  ${v.moniker.padEnd(14)} power=${String(v.power).padEnd(8)} comet=${v.consensus_address} node=${v.node_id}\n`
    );
  }

  process.stdout.write(`comet genesis       ${writeExclusive(path.resolve(outComet), result.cometGenesis)} ${outComet}\n`);
  process.stdout.write(`app validator map   ${writeExclusive(path.resolve(outAppMap), result.appMap)} ${outAppMap}\n`);
  if (nodeSpecOut) {
    process.stdout.write(`node spec           ${writeExclusive(path.resolve(nodeSpecOut), result.nodeSpec)} ${nodeSpecOut}\n`);
  }

  // >2/3 of total power must be able to sign, otherwise the chain stalls.
  if (result.cometGenesis.validators.length === 1) {
    process.stdout.write(
      '\nWARNING: a single validator holds 100% of voting power. That is a single\n' +
        '         point of failure: no fault tolerance and no byzantine threshold.\n'
    );
  }
}

if (require.main === module) {
  // Piping into `head`/`less` closes stdout early; that is not an error.
  process.stdout.on('error', (error) => {
    if (error.code === 'EPIPE') process.exit(0);
    throw error;
  });
  main();
}

module.exports = { build, readPubKey, cometAddressForKey };
