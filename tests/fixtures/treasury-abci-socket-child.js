'use strict';
// Disposable-fixture-only test process. It cannot activate routing on mainnet.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = fs.realpathSync(process.argv[2] || '');
const index = process.argv[3];
const port = process.argv[4] === undefined ? 0 : Number(process.argv[4]);
if (!Number.isInteger(port) || (port !== 0 && (port < 1024 || port > 65535))) throw new Error('invalid disposable ABCI test port');
if (path.dirname(root) !== fs.realpathSync(os.tmpdir()) || !/^lidex-comet-fixture-[A-Za-z0-9]+$/.test(path.basename(root)) || !/^[1-3]$/.test(index ?? '')) {
  throw new Error('requires an explicitly generated disposable fixture and index 1-3');
}
const genesisPath = path.join(root, 'app-fixture', 'genesis.json');
const genesis = JSON.parse(fs.readFileSync(genesisPath, 'utf8'));
if (genesis.network !== 'devnet' || String(genesis.chain_id) !== '721221') throw new Error('refusing a non-disposable genesis');
const routingPath = require.resolve('../../src/treasury-routing');
const routing = require(routingPath);
if (!Number.isInteger(routing.TREASURY_ROUTING.activationHeight) || routing.TREASURY_ROUTING.activationHeight <= 0)
  throw new Error('activation build: production policy must have a positive activation height');
require.cache[routingPath].exports = { ...routing, TREASURY_ROUTING: Object.freeze({ ...routing.TREASURY_ROUTING, chainId: 721221, activationHeight: 3 }) };
const { createCometApplication } = require('../../src/abci/serve');
const { ABCISocketServer } = require('../../src/abci/socket-server');

async function main() {
  const { app, chain } = await createCometApplication({
    genesis: genesisPath, datadir: path.join(root, `abci-data-${index}`),
    'validator-map': path.join(root, 'comet-validator-map.json'),
  });
  const server = new ABCISocketServer({ application: app, listen: `tcp://127.0.0.1:${port}` });
  try {
    const address = await server.start();
    console.log(`TEST_READY ${address.port}`);
    await new Promise(resolve => { process.once('SIGTERM', resolve); process.once('SIGINT', resolve); });
  } finally {
    await server.close();
    chain.store?.releaseLock?.();
  }
}
main().catch(error => { console.error(error.stack); process.exitCode = 1; });
