'use strict';
// Runs in its own process only. Replaces the frozen production policy in that
// process before loading Ledger, with a synthetic height; no network sockets.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { ethers } = require('ethers');
const policyPath = require.resolve('../../src/treasury-routing');
const routing = require(policyPath);
assert.notEqual(routing.TREASURY_ROUTING.activationHeight, null, 'activation build: production policy is active');
require.cache[policyPath].exports = {
  ...routing,
  TREASURY_ROUTING: Object.freeze({ ...routing.TREASURY_ROUTING, activationHeight: 3 }),
};
const { createNetwork } = require('../../scripts/init-devnet');
const { Chain } = require('../../src/chain');
const { loadConfig } = require('../../src/node');
const { toExecutionGenesis } = require('../../src/genesis');
const { ABCIApplication, cometAddressForKey } = require('../../src/abci/application');

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lidex-treasury-activation-test-'));
  const opened = new Set();
  try {
    const fixture = path.join(root, 'fixture');
    await createNetwork({ outDir: fixture, validators: 4, chainId: 72122, network: 'devnet', seed: 'treasury-routing-local-test-only', quiet: true });
    const genesisPath = path.join(fixture, 'genesis.json');
    const genesis = JSON.parse(fs.readFileSync(genesisPath, 'utf8'));
    // Synthetic accelerated schedule solely to cover boundaries in 4 blocks.
    for (const key of ['developers', 'foundation', 'partnerships']) {
      genesis.protocol.allocations[key].cliff_blocks = key === 'foundation' ? 2 : 3;
      genesis.protocol.allocations[key].vesting_blocks = 10;
    }
    fs.writeFileSync(genesisPath, JSON.stringify(genesis));
    const accounts = JSON.parse(fs.readFileSync(path.join(fixture, 'accounts.json'), 'utf8'));
    const mapping = genesis.validators.map(validator => {
      const account = accounts.validators.find(a => a.operator.toLowerCase() === validator.address.toLowerCase());
      const identity = JSON.parse(fs.readFileSync(path.join(fixture, account.node_key_file), 'utf8'));
      const publicKey = ethers.SigningKey.computePublicKey(identity.consensusPrivateKey, true);
      return { operator: validator.address, consensusAddress: validator.consensus_address, keyType: 'secp256k1', publicKey,
        cometAddress: cometAddressForKey('secp256k1', Buffer.from(publicKey.slice(2), 'hex')) };
    });
    const mappingPath = path.join(root, 'public-mapping.json');
    fs.writeFileSync(mappingPath, JSON.stringify(mapping));
    async function open(i) {
      const nodePath = path.join(root, `node-${i}`);
      const config = loadConfig({ genesis: genesisPath, datadir: path.join(nodePath, 'chain') });
      const chain = await Chain.create({ genesis: toExecutionGenesis(config.genesis), datadir: config.datadir, params: config.params, mode: 'full' });
      opened.add(chain);
      const app = await ABCIApplication.create({ chain, network: 'devnet', validatorMappings: mapping, stateFile: path.join(nodePath, 'blocks.jsonl') });
      return { chain, app };
    }
    function votes(app) {
      return app.activeMappings(app.chain.protocol.staking.activeSet()).map(({mapping: m, power}) => ({
        validator: { address: Buffer.from(m.cometAddress, 'hex'), votingPower: String(power) }, blockIdFlag: 2,
      }));
    }
    const nodes = [await open(1), await open(2), await open(3)];
    for (let height = 1; height <= 4; height++) {
      const allResults = [];
      for (const node of nodes) {
        const voteList = height === 1 ? [] : votes(node.app);
        const time = { seconds: String(1800000000 + height), nanos: 0 };
        const request = { height: String(height), time, txs: [] };
        const priorRoot = Buffer.from(await node.chain.execution.stateManager.getStateRoot()).toString('hex');
        const priorLedger = node.chain.protocol.ledger.serialize();
        assert.equal((await node.app.processProposal({ ...request, proposedLastCommit: { votes: voteList } })).status, 1);
        assert.equal(Buffer.from(await node.chain.execution.stateManager.getStateRoot()).toString('hex'), priorRoot);
        assert.deepEqual(node.chain.protocol.ledger.serialize(), priorLedger);
        const result = await node.app.finalizeBlock({ ...request, decidedLastCommit: { votes: voteList } });
        assert.equal(Buffer.from(await node.chain.execution.stateManager.getStateRoot()).toString('hex'), priorRoot);
        assert.deepEqual(node.chain.protocol.ledger.serialize(), priorLedger);
        allResults.push(Buffer.from(result.appHash).toString('hex'));
        await node.app.commit();
        assert.equal(node.app.height, height);
        assert.equal(String(node.app.appHash).slice(2), allResults[allResults.length - 1]);
      }
      assert.equal(new Set(allResults).size, 1, `nodes disagree at height ${height}`);
      const ledger = nodes[0].chain.protocol.ledger;
      const ex = nodes[0].chain.execution;
      const foundationLegacy = ledger.treasuryRecipientFor('foundation', 2);
      if (height === 2) {
        assert((await ex.balance(foundationLegacy)) > 0n);
        assert.equal(await ex.balance(routing.TREASURY_ROUTING.recipients.foundation), 0n);
      }
      if (height >= 3) {
        for (const key of ['developers', 'foundation', 'partnerships']) assert((await ex.balance(routing.TREASURY_ROUTING.recipients[key])) > 0n, `${key} was not paid`);
      }
      // Reopen one independent application after activation and verify journal replay.
      if (height === 3) {
        // A node still running the disabled policy must not silently accept
        // the different state history. Run in a clean, unpatched process.
        const check = execFileSync(process.execPath, [
          path.join(__dirname, 'treasury-disabled-replay-check.js'), genesisPath,
          mappingPath, path.join(root, 'node-1', 'blocks.jsonl'), root,
        ], { encoding: 'utf8', timeout: 30000 });
        assert.match(check, /Disabled policy rejected the activated journal/);
        const previousHash = nodes[2].app.appHash;
        nodes[2].chain.store.releaseLock();
        opened.delete(nodes[2].chain);
        nodes[2] = await open(3);
        assert.equal(nodes[2].app.height, 3);
        assert.equal(nodes[2].app.appHash, previousHash);
        for (const key of ['developers', 'foundation', 'partnerships']) {
          assert.equal(await nodes[2].chain.execution.balance(routing.TREASURY_ROUTING.recipients[key]), await ex.balance(routing.TREASURY_ROUTING.recipients[key]));
        }
      }
    }
    console.log('Three isolated ABCI applications agreed through synthetic activation; restart replay matched.');
  } finally {
    for (const chain of opened) chain.store?.releaseLock?.();
    fs.rmSync(root, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error.stack); process.exitCode = 1; });
