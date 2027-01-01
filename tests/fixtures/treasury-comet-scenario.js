'use strict';
// Coordination logic for a FUTURE isolated CometBFT test. This module has no
// CLI and starts nothing by itself. A real adapter and external monitor must
// be separately implemented, reviewed, and verified before use on any host.
const { TREASURY_ROUTING } = require('../../src/treasury-routing');
const EXPECTED = ['startApp', 'startValidator', 'status', 'block', 'balance', 'stopValidator', 'stopApp', 'sleep', 'monitorHealthy', 'cleanup'];
const HASH = /^[0-9a-f]{64}$/i;

async function exerciseScenario(adapter, legacyFoundation) {
  for (const key of EXPECTED) if (typeof adapter?.[key] !== 'function') throw new Error(`missing test adapter: ${key}`);
  if (!/^0x[0-9a-f]{40}$/i.test(legacyFoundation)) throw new Error('invalid synthetic legacy recipient');
  async function checkMonitor() {
    if (await adapter.monitorHealthy() !== true) throw new Error('external monitor unavailable or stopped');
  }
  async function waitAll(target) {
    // Bounded polling is supplied by the test adapter; this does not replace
    // the external systemd runtime limit or host monitor.
    let lastError = null;
    for (let attempt = 0; attempt < 90; attempt++) {
      await checkMonitor();
      const results = await Promise.allSettled([0, 1, 2].map(i => adapter.status(i)));
      const failed = results.find(result => result.status === 'rejected');
      if (failed) {
        lastError = String(failed.reason?.message ?? failed.reason);
        await adapter.sleep(1000);
        continue;
      }
      const statuses = results.map(result => result.value);
      if (statuses.some(s => !Number.isSafeInteger(s?.height) || s.height < 0)) throw new Error('invalid validator height');
      if (statuses.every(s => s.height >= target)) return statuses;
      await adapter.sleep(1000);
    }
    throw new Error(`validators did not reach height ${target}${lastError ? `; last status error: ${lastError}` : ''}`);
  }
  async function compareBlock(height) {
    await checkMonitor();
    const blocks = await Promise.all([0, 1, 2].map(i => adapter.block(i, height)));
    if (blocks.some(b => !HASH.test(b?.blockHash ?? '') || !HASH.test(b?.appHash ?? ''))) throw new Error('invalid block or app hash');
    if (new Set(blocks.map(b => b.blockHash.toLowerCase())).size !== 1 || new Set(blocks.map(b => b.appHash.toLowerCase())).size !== 1) {
      throw new Error(`validators disagree at height ${height}`);
    }
  }
  try {
    await checkMonitor();
    for (let i = 0; i < 3; i++) { await checkMonitor(); await adapter.startApp(i); }
    for (let i = 0; i < 3; i++) { await checkMonitor(); await adapter.startValidator(i); }
    const beforeRestart = await waitAll(6);
    for (const height of [2, 3, 4, 5, 6]) await compareBlock(height);
    // Positive balances establish routing occurred; block hashes, not separate
    // latest-state balance reads, establish agreement at a common height.
    for (const address of [legacyFoundation, ...Object.values(TREASURY_ROUTING.recipients)]) {
      const amount = await adapter.balance(0, address);
      if (typeof amount !== 'bigint' || amount <= 0n) throw new Error('missing expected synthetic recipient balance');
    }
    await checkMonitor();
    await adapter.stopValidator(2);
    await adapter.stopApp(2);
    await checkMonitor();
    await adapter.startApp(2);
    await adapter.startValidator(2);
    const target = Math.max(...beforeRestart.map(s => s.height)) + 2;
    await waitAll(target);
    await compareBlock(target);
    return { result: 'passed', comparedHeights: [2, 3, 4, 5, 6, target], restartedValidator: 3 };
  } finally {
    await adapter.cleanup();
  }
}
module.exports = { exerciseScenario };
