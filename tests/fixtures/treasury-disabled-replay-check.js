'use strict';
// Child process: an unmodified node running the production policy at a
// DIFFERENT activation height must refuse replay of a journal produced under
// the scenario's synthetic activation. This proves the upgrade is a
// coordinated consensus change (mismatched policies reject each other's
// journals) — it is not a no-op that old binaries silently accept.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { TREASURY_ROUTING } = require('../../src/treasury-routing');
const { loadConfig } = require('../../src/node');
const { toExecutionGenesis } = require('../../src/genesis');
const { Chain } = require('../../src/chain');
const { ABCIApplication } = require('../../src/abci/application');

async function main() {
  const [genesis, mappingFile, journal, workdir] = process.argv.slice(2);
  assert.ok(Number.isInteger(TREASURY_ROUTING.activationHeight) && TREASURY_ROUTING.activationHeight > 0,
    'activation build: production policy has a positive activation height');
  const config = loadConfig({ genesis, datadir: path.join(workdir, 'disabled-chain') });
  const chain = await Chain.create({ genesis: toExecutionGenesis(config.genesis), datadir: config.datadir, params: config.params, mode: 'full' });
  try {
    const validatorMappings = JSON.parse(fs.readFileSync(mappingFile, 'utf8'));
    await assert.rejects(
      ABCIApplication.create({ chain, network: 'devnet', validatorMappings, stateFile: journal }),
      /ABCI (?:journal|replay) app-hash mismatch at height 3/
    );
    console.log('Disabled policy rejected the activated journal at the expected height.');
  } finally {
    chain.store?.releaseLock?.();
  }
}
main().catch(error => { console.error(error.stack); process.exitCode = 1; });
