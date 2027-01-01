'use strict';
// Creates only disposable synthetic inputs in a freshly created temp directory.
// This does not start CometBFT, access production data, or modify activation.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { createNetwork } = require('../../scripts/init-devnet');
const { build } = require('../../scripts/comet-genesis');

function temporaryEd25519() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const priv = privateKey.export({ format: 'der', type: 'pkcs8' });
  const pub = publicKey.export({ format: 'der', type: 'spki' });
  const privPrefix = Buffer.from('302e020100300506032b657004220420', 'hex');
  const pubPrefix = Buffer.from('302a300506032b6570032100', 'hex');
  if (priv.length !== privPrefix.length + 32 || !priv.subarray(0, privPrefix.length).equals(privPrefix) ||
      pub.length !== pubPrefix.length + 32 || !pub.subarray(0, pubPrefix.length).equals(pubPrefix)) {
    throw new Error('unsupported Ed25519 key encoding');
  }
  const publicBytes = pub.subarray(pubPrefix.length);
  const secretBytes = Buffer.concat([priv.subarray(privPrefix.length), publicBytes]);
  const address = crypto.createHash('sha256').update(publicBytes).digest().subarray(0, 20).toString('hex');
  return { address, publicBytes, secretBytes };
}

function writeJson(file, data, mode = 0o600) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n', { flag: 'wx', mode });
}

async function createFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lidex-comet-fixture-'));
  try {
    const appDir = path.join(root, 'app-fixture');
    await createNetwork({ outDir: appDir, validators: 3, chainId: 721221, network: 'devnet',
      seed: 'disposable-treasury-fixture-only', quiet: true });
    const genesisPath = path.join(appDir, 'genesis.json');
    const genesis = JSON.parse(fs.readFileSync(genesisPath, 'utf8'));
    for (const key of ['developers', 'foundation', 'partnerships']) {
      genesis.protocol.allocations[key].cliff_blocks = key === 'foundation' ? 2 : 3;
      genesis.protocol.allocations[key].vesting_blocks = 10;
    }
    fs.writeFileSync(genesisPath, JSON.stringify(genesis, null, 2) + '\n', { mode: 0o600 });
    const records = [];
    for (const [index, validator] of genesis.validators.entries()) {
      const validatorKey = temporaryEd25519();
      const nodeKey = temporaryEd25519();
      const dir = path.join(root, `validator-${index + 1}`);
      fs.mkdirSync(dir, { mode: 0o700 });
      writeJson(path.join(dir, 'priv_validator_key.json'), {
        address: validatorKey.address.toUpperCase(),
        pub_key: { type: 'tendermint/PubKeyEd25519', value: validatorKey.publicBytes.toString('base64') },
        priv_key: { type: 'tendermint/PrivKeyEd25519', value: validatorKey.secretBytes.toString('base64') },
      });
      writeJson(path.join(dir, 'node_key.json'), {
        priv_key: { type: 'tendermint/PrivKeyEd25519', value: nodeKey.secretBytes.toString('base64') },
      });
      records.push({ operator_address: validator.address, node_id: nodeKey.address,
        comet_address: validatorKey.address, consensus_pubkey: { type: 'tendermint/PubKeyEd25519', value: validatorKey.publicBytes.toString('base64') },
        p2p_port: 28001 + index });
    }
    const recordsPath = path.join(root, 'public-records.json');
    writeJson(recordsPath, { validators: records });
    const derived = build({ genesisPath, mapPath: recordsPath, genesisTime: genesis.genesis_time, initialHeight: 1 });
    writeJson(path.join(root, 'comet-genesis.json'), derived.cometGenesis);
    writeJson(path.join(root, 'comet-validator-map.json'), derived.appMap);
    writeJson(path.join(root, 'node-spec.json'), derived.nodeSpec);
    return { root, genesisPath };
  } catch (error) {
    fs.rmSync(root, { recursive: true, force: true });
    throw error;
  }
}
module.exports = { createFixture, temporaryEd25519 };
