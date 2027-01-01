'use strict';
const assert = require('node:assert/strict');
const { exerciseScenario } = require('./fixtures/treasury-comet-scenario');
const LEGACY = '0x00000000000000000000000000000000f5700310';
function makeAdapter() {
  const events = [];
  const a = { events, restarted: false, clean: false,
    async startApp(i) { events.push(`app+${i}`); },
    async startValidator(i) { events.push(`validator+${i}`); if (events.filter(x => x === 'validator+2').length === 2) a.restarted = true; },
    async status() { return { height: a.restarted ? 8 : 6 }; },
    async block() { return { blockHash: 'a'.repeat(64), appHash: 'b'.repeat(64) }; },
    async balance() { return 1n; },
    async stopValidator(i) { events.push(`validator-${i}`); },
    async stopApp(i) { events.push(`app-${i}`); },
    async sleep() {}, async monitorHealthy() { return true; },
    async cleanup() { events.push('cleanup'); a.clean = true; },
  };
  return a;
}
async function run(suite) {
  await suite.test('orchestrates mocked validators, compares history and restarts one', async () => {
    const a = makeAdapter();
    const result = await exerciseScenario(a, LEGACY);
    assert.equal(result.result, 'passed');
    assert.deepEqual(result.comparedHeights, [2, 3, 4, 5, 6, 8]);
    assert.deepEqual(a.events.slice(-5), ['validator-2', 'app-2', 'app+2', 'validator+2', 'cleanup']);
    assert(a.clean);
  });
  await suite.test('fails closed on divergent hashes, unavailable monitor or missing funds', async () => {
    for (const kind of ['hash', 'monitor', 'balance']) {
      const a = makeAdapter();
      if (kind === 'hash') a.block = async i => ({ blockHash: (i === 2 ? 'c' : 'a').repeat(64), appHash: 'b'.repeat(64) });
      if (kind === 'monitor') a.monitorHealthy = async () => false;
      if (kind === 'balance') a.balance = async () => 0n;
      await assert.rejects(exerciseScenario(a, LEGACY));
      assert(a.clean, `cleanup skipped for ${kind}`);
    }
  });
  await suite.test('retries temporary RPC unavailability without inventing a height', async () => {
    const a = makeAdapter();
    let calls = 0;
    const original = a.status;
    a.status = async i => { if (calls++ < 3) throw new Error('RPC not ready'); return original(i); };
    const result = await exerciseScenario(a, LEGACY);
    assert.equal(result.result, 'passed');
    assert(calls > 3);
  });
  await suite.test('fails closed when a validator does not advance', async () => {
    const a = makeAdapter();
    a.status = async i => ({ height: i === 2 ? 5 : 6 });
    await assert.rejects(exerciseScenario(a, LEGACY), /did not reach height 6/);
    assert(a.clean);
  });
}
module.exports = { title: 'Disposable CometBFT scenario coordination', run };
