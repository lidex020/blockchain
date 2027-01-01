'use strict';
const assert = require('node:assert/strict');
const { UNITS } = require('../scripts/treasury-test-preflight');
const { validateTarget, safeStop, supervise, superviseBootstrap } = require('./fixtures/treasury-monitor-supervisor');
const target = { unit: 'lidex-treasury-test-0123456789abcdef.service', invocation: 'a'.repeat(32) };
const monitorUnit = 'lidex-treasury-monitor-0123456789abcdef.service';
const targetStatus = () => ({ Id: target.unit, LoadState: 'loaded', Transient: 'yes', Description: 'LIDEX disposable treasury test 0123456789abcdef', InvocationID: target.invocation, ActiveState: 'active', BindsTo: monitorUnit, After: `system.slice ${monitorUnit}` });
const mib = 1024 * 1024;
function sample(i) {
  return { nowMs: i * 15000, height: 100 + i, chainId: 72122, rpcAvailable: true,
    availableBytes: 3500 * mib, freeDiskBytes: 4 * 1024 * mib, swapUsedBytes: 32 * mib,
    cpuCount: 4, load1: 1, units: Object.fromEntries(UNITS.map(u => [u, { activeState: 'active', restarts: 0 }])) };
}
function adapter() {
  let count = 0, inspections = 0;
  const result = { stopped: [], ready: 0, pulses: 0, heartbeats: [],
    async sample() { return sample(count++); },
    async inspectTarget() { inspections++; return { ...targetStatus(), ActiveState: inspections > 3 ? 'inactive' : 'active' }; },
    async stopTarget(unit) { result.stopped.push(unit); },
    async notifyReady() { result.ready++; },
    async watchdog() { result.pulses++; },
    async heartbeat(targetValue) { result.heartbeats.push(targetValue); },
    async sleep() {},
  };
  return result;
}
async function run(suite) {
  await suite.test('validates exact temporary unit identity before any stop', async () => {
    assert.equal(validateTarget(target, targetStatus()), 'active');
    for (const bad of [
      { ...target, unit: 'lidex-validator-mainnet@v1.service' },
      { ...target, invocation: 'b'.repeat(32) },
    ]) assert.throws(() => validateTarget(bad, targetStatus()));
    for (const change of [
      s => { s.Transient = 'no'; }, s => { s.Description = 'unrelated'; },
      s => { s.InvocationID = 'b'.repeat(32); }, s => { s.Id = 'other.service'; },
    ]) {
      const status = targetStatus(); change(status);
      const a = { inspectTarget: async () => status, stopTarget: async () => { throw new Error('must not stop'); } };
      await assert.rejects(safeStop(a, target), /identity mismatch/);
    }
    const a = adapter();
    assert.equal(await safeStop(a, target), true);
    assert.deepEqual(a.stopped, [target.unit]);
  });
  await suite.test('requires three healthy baseline samples before readiness', async () => {
    const a = adapter();
    const result = await supervise(a, target);
    assert.equal(result.outcome, 'finished');
    assert.equal(a.ready, 1);
    assert(a.pulses > 0);
    assert.deepEqual(a.stopped, []);
  });
  await suite.test('stops only the exact temporary target if host health or sampling fails', async () => {
    for (const mode of ['memory', 'sampling']) {
      const a = adapter();
      a.inspectTarget = async () => targetStatus();
      let n = 0;
      a.sample = async () => {
        n++;
        if (mode === 'sampling' && n === 4) throw new Error('sample failed');
        const s = sample(n);
        if (mode === 'memory' && n === 4) s.availableBytes = 2000 * mib;
        return s;
      };
      await assert.rejects(supervise(a, target));
      assert.deepEqual(a.stopped, [target.unit]);
    }
  });
  await suite.test('monitor can become ready before the temporary test starts', async () => {
    const a = adapter();
    let checks = 0;
    a.inspectTarget = async () => {
      checks++;
      if (checks === 1) return { Id: target.unit, LoadState: 'not-found' };
      return { ...targetStatus(), LoadState: 'loaded', ActiveState: checks > 2 ? 'inactive' : 'active' };
    };
    const result = await superviseBootstrap(a, target.unit);
    assert.equal(result.outcome, 'finished');
    assert.equal(a.ready, 1);
    assert(a.pulses >= 2);
    assert.equal(a.heartbeats.length, 1);
    assert.equal(a.heartbeats[0].invocation, target.invocation);
    assert.equal(a.heartbeats[0].monitorUnit, monitorUnit);
    assert.deepEqual(a.stopped, []);
  });
  await suite.test('bootstrap fails closed if no test appears or host baseline is unsafe', async () => {
    const absent = adapter();
    absent.inspectTarget = async () => ({ Id: target.unit, LoadState: 'not-found' });
    await assert.rejects(superviseBootstrap(absent, target.unit), /did not start/);
    assert.deepEqual(absent.stopped, []);
    const bad = adapter();
    bad.sample = async () => ({ ...sample(1), availableBytes: 1024 });
    await assert.rejects(superviseBootstrap(bad, target.unit), /preflight failed/);
    assert.equal(bad.ready, 0);
    assert.deepEqual(bad.stopped, []);
    await assert.rejects(superviseBootstrap(adapter(), 'lidex-validator-mainnet@v1.service'));
  });
  await suite.test('bootstrap refuses a test without the expected watchdog dependency', async () => {
    const a = adapter();
    a.inspectTarget = async () => ({ ...targetStatus(), BindsTo: '', After: '' });
    await assert.rejects(superviseBootstrap(a, target.unit));
    assert.deepEqual(a.stopped, []);
    assert.deepEqual(a.heartbeats, []);
  });
  await suite.test('does not stop a target if its identity changes', async () => {
    const a = adapter();
    let checks = 0;
    a.inspectTarget = async () => {
      checks++;
      const s = targetStatus();
      if (checks > 1) s.InvocationID = 'b'.repeat(32);
      return s;
    };
    await assert.rejects(supervise(a, target));
    assert.deepEqual(a.stopped, []);
  });
}
module.exports = { title: 'Independent disposable-test monitor coordination', run };
