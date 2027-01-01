'use strict';
// Disposable home preparation only. Caller is responsible for sandbox checks
// and for supplying the verified Comet CLI adapter. No validator is started.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { makeCometTestConfig } = require('./comet-treasury-config');

function assertFixture(root) {
  const resolved = fs.realpathSync(root);
  if (path.dirname(resolved) !== fs.realpathSync(os.tmpdir()) || !/^lidex-comet-fixture-[A-Za-z0-9]+$/.test(path.basename(resolved))) {
    throw new Error('refusing non-disposable fixture directory');
  }
  const genesis = JSON.parse(fs.readFileSync(path.join(resolved, 'app-fixture', 'genesis.json'), 'utf8'));
  if (genesis.network !== 'devnet' || String(genesis.chain_id) !== '721221') throw new Error('refusing non-disposable genesis');
  return resolved;
}

async function prepareCometHomes(root, runComet) {
  root = assertFixture(root);
  if (typeof runComet !== 'function') throw new Error('an explicit Comet CLI adapter is required');
  const spec = JSON.parse(fs.readFileSync(path.join(root, 'node-spec.json'), 'utf8'));
  if (String(spec.chainId) !== '721221' || !Array.isArray(spec.validators) || spec.validators.length !== 3) throw new Error('invalid disposable node spec');
  const homes = [];
  for (let i = 0; i < 3; i++) {
    const home = path.join(root, `comet-home-${i + 1}`);
    if (fs.existsSync(home)) throw new Error('refusing to reuse a Comet home');
    await runComet(['init', '--home', home]);
    const configDir = path.join(home, 'config');
    if (!fs.lstatSync(configDir).isDirectory() || fs.lstatSync(configDir).isSymbolicLink()) throw new Error('invalid initialized config directory');
    const own = spec.validators[i];
    const peers = spec.validators.filter((_v, n) => n !== i).map(v => ({
      nodeId: v.node_id, p2pPort: Number(v.p2p_port),
    }));
    const configPath = path.join(configDir, 'config.toml');
    if (!fs.lstatSync(configPath).isFile() || fs.lstatSync(configPath).isSymbolicLink()) throw new Error('invalid initialized config file');
    const config = makeCometTestConfig(fs.readFileSync(configPath, 'utf8'), {
      p2pPort: Number(own.p2p_port), rpcPort: 28101 + i, abciPort: 28201 + i, peers,
    });
    fs.writeFileSync(configPath, config, { mode: 0o600 });
    const synthetic = path.join(root, `validator-${i + 1}`);
    for (const file of ['priv_validator_key.json', 'node_key.json']) {
      const source = path.join(synthetic, file);
      const dest = path.join(configDir, file);
      if (!fs.lstatSync(source).isFile() || fs.lstatSync(source).isSymbolicLink()) throw new Error('invalid synthetic key file');
      if (fs.existsSync(dest) && (!fs.lstatSync(dest).isFile() || fs.lstatSync(dest).isSymbolicLink())) throw new Error('unsafe generated destination');
      fs.copyFileSync(source, dest);
      fs.chmodSync(dest, 0o600);
    }
    const genesisTarget = path.join(configDir, 'genesis.json');
    if (fs.existsSync(genesisTarget) && (!fs.lstatSync(genesisTarget).isFile() || fs.lstatSync(genesisTarget).isSymbolicLink())) throw new Error('unsafe genesis destination');
    fs.copyFileSync(path.join(root, 'comet-genesis.json'), genesisTarget);
    const nodeId = String(await runComet(['show-node-id', '--home', home])).trim().toLowerCase();
    if (nodeId !== own.node_id.toLowerCase()) throw new Error('Comet node ID disagrees with synthetic node spec');
    homes.push({ home, p2pPort: Number(own.p2p_port), rpcPort: 28101 + i, abciPort: 28201 + i });
  }
  return homes;
}
module.exports = { assertFixture, prepareCometHomes };
