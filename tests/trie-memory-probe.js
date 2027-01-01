'use strict';

// Standalone synthetic investigation; never points at a node's data directory.
// Run: node tests/trie-memory-probe.js
const assert = require('node:assert/strict');
const { MerkleStateManager } = require('@ethereumjs/statemanager');
const { MerklePatriciaTrie } = require('@ethereumjs/mpt');
const { createAddressFromBigInt, createAccount, bytesToHex } = require('@ethereumjs/util');

async function main() {
  const baseline = new MerkleStateManager();
  const experimental = new MerkleStateManager({
    trie: new MerklePatriciaTrie({ useKeyHashing: true, useNodePruning: true }),
  });
  let historicalRoot;
  let initialEntries;
  for (let i = 1; i <= 5000; i += 1) {
    for (const state of [baseline, experimental]) {
      await state.checkpoint();
      const address = createAddressFromBigInt(BigInt(((i - 1) % 16) + 1));
      await state.putAccount(address, createAccount({ balance: BigInt(i) }));
      if (i % 5 === 0) await state.revert();
      else await state.commit();
    }
    const expected = await baseline.getStateRoot();
    const actual = await experimental.getStateRoot();
    assert.equal(bytesToHex(actual), bytesToHex(expected), `state root differs at update ${i}`);
    if (i === 100) {
      historicalRoot = expected;
      initialEntries = baseline._trie._db.db._database.size;
    }
    if ([100, 1000, 5000].includes(i)) {
      console.log(JSON.stringify({
        updates: i,
        baselineEntries: baseline._trie._db.db._database.size,
        experimentalEntries: experimental._trie._db.db._database.size,
        stateRootsMatch: true,
      }));
    }
  }
  assert.ok(baseline._trie._db.db._database.size > initialEntries, 'default trie retains more entries over time');
  await baseline.setStateRoot(historicalRoot);
  await assert.rejects(experimental.setStateRoot(historicalRoot), /State trie does not contain state root/);
  console.log('Synthetic checkpoints and roots matched; pruning removed access to an old state root.');
  console.log('This is not a mainnet replay test or a recommendation to enable pruning.');
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
