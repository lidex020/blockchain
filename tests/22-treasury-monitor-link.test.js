'use strict';
const assert = require('node:assert/strict');
const { createMonitorCheck } = require('./fixtures/treasury-sandbox-monitor-link');
const { createHostMonitorAdapter } = require('./fixtures/treasury-host-monitor-adapter');
const token = '0123456789abcdef', invocation = 'a'.repeat(32);
const testUnit = `lidex-treasury-test-${token}.service`;
const monitorUnit = `lidex-treasury-monitor-${token}.service`;
function heartbeat() { return { schema: 'lidex-disposable-monitor-v1', phase: 'approved', testUnit, testInvocation: invocation,
  monitorUnit, monitorInvocation: 'b'.repeat(32), sequence: 0, timeMs: 1000 }; }
async function run(suite) {
  await suite.test('accepts only a current heartbeat for the exact test invocation', async () => {
    let now = 1000; const record = heartbeat();
    const check = createMonitorCheck({ testUnit, invocation, clock: () => now, readHeartbeat: async () => record });
    assert.equal(await check(), true);
    now += 1000; record.timeMs = now; record.sequence++;
    assert.equal(await check(), true);
  });
  await suite.test('host writer and isolated reader agree on heartbeat identity', async () => {
    let record;
    const writer = createHostMonitorAdapter({ rpc: 'https://rpc.lidex.tech', monitorInvocation: 'b'.repeat(32),
      wallClock: () => 1000, heartbeatWriter: async value => { record = value; } });
    const check = createMonitorCheck({ testUnit, invocation, clock: () => 1000, readHeartbeat: async () => record });
    await writer.heartbeat({ unit: testUnit, invocation, monitorUnit });
    assert.equal(await check(), true);
    assert.equal(record.sequence, 0);
    await writer.heartbeat({ unit: testUnit, invocation, monitorUnit });
    assert.equal(record.sequence, 1);
    assert.equal(await check(), true);
  });
  await suite.test('fails closed on stale, mismatched, replayed or restarted monitor', async () => {
    for (const kind of ['phase', 'invocation', 'stale', 'future', 'identity']) {
      const record = heartbeat();
      if (kind === 'phase') record.phase = 'waiting';
      if (kind === 'invocation') record.testInvocation = 'c'.repeat(32);
      if (kind === 'stale') record.timeMs = 0;
      if (kind === 'future') record.timeMs = 30001;
      if (kind === 'identity') record.monitorUnit = 'other.service';
      const now = kind === 'stale' ? 30000 : 1000;
      await assert.rejects(createMonitorCheck({ testUnit, invocation, clock: () => now, readHeartbeat: async () => record })());
    }
    let record = heartbeat(), now = 1000;
    const check = createMonitorCheck({ testUnit, invocation, clock: () => now, readHeartbeat: async () => record });
    assert.equal(await check(), true);
    record = { ...record, sequence: 1, timeMs: 2000 }; now = 2000;
    assert.equal(await check(), true);
    record = { ...record, sequence: 0 };
    await assert.rejects(check(), /heartbeat/);
    record = { ...heartbeat(), monitorInvocation: 'c'.repeat(32), sequence: 2, timeMs: 2000 };
    await assert.rejects(check(), /restarted/);
  });
  await suite.test('refuses a live unit name or malformed invocation', () => {
    assert.throws(() => createMonitorCheck({ testUnit: 'lidex-validator-mainnet@v1.service', invocation }));
    assert.throws(() => createMonitorCheck({ testUnit, invocation: 'invalid' }));
  });
}
module.exports = { title: 'Disposable test to monitor safety link', run };
