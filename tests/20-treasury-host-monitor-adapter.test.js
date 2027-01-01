'use strict';
const assert = require('node:assert/strict');
const { parseSystemdStatus, createHostMonitorAdapter } = require('./fixtures/treasury-host-monitor-adapter');
const { supervise } = require('./fixtures/treasury-monitor-supervisor');
const { UNITS } = require('../scripts/treasury-test-preflight');
const unit = 'lidex-treasury-test-0123456789abcdef.service';
const raw = `Id=${unit}\nLoadState=loaded\nTransient=yes\nDescription=LIDEX disposable treasury test 0123456789abcdef\nInvocationID=${'a'.repeat(32)}\nActiveState=active\nBindsTo=lidex-treasury-monitor-0123456789abcdef.service\nAfter=lidex-treasury-monitor-0123456789abcdef.service\n`;
async function run(suite) {
  await suite.test('parses complete systemd responses and rejects ambiguity', () => {
    assert.equal(parseSystemdStatus(raw).Id, unit);
    assert.throws(() => parseSystemdStatus(raw.replace('Transient=yes\n', '')));
    assert.throws(() => parseSystemdStatus(raw + 'Id=other.service\n'));
    assert.throws(() => parseSystemdStatus(raw + 'Unexpected=value\n'));
  });
  await suite.test('uses argument arrays and permits stop only for temporary unit names', async () => {
    const calls = [];
    const exec = async (binary, args) => { calls.push({ binary, args }); return { stdout: args[0] === 'show' ? raw : '' }; };
    const a = createHostMonitorAdapter({ rpc: 'https://rpc.lidex.tech', exec, readSample: async () => ({ height: 7 }), clock: () => 42 });
    assert.deepEqual(await a.sample(), { height: 7, nowMs: 42, rpcAvailable: true });
    assert.equal((await a.inspectTarget(unit)).Id, unit);
    await a.stopTarget(unit);
    await a.notifyReady();
    await a.watchdog();
    assert.deepEqual(calls[1], { binary: '/usr/bin/systemctl', args: ['stop', unit] });
    assert.deepEqual(calls[2], { binary: '/usr/bin/systemd-notify', args: ['--ready'] });
    assert.deepEqual(calls[3], { binary: '/usr/bin/systemd-notify', args: ['WATCHDOG=1'] });
    await assert.rejects(a.stopTarget('lidex-validator-mainnet@v1.service'));
    await assert.rejects(a.inspectTarget(`${unit}; reboot`));
    assert.equal(calls.length, 4);
  });
  await suite.test('supervisor and systemd adapter coordinate through mocked commands only', async () => {
    let inspections = 0, samples = 0;
    const calls = [];
    const exec = async (binary, args) => {
      calls.push({ binary, args });
      if (args[0] === 'show') {
        inspections++;
        return { stdout: inspections > 3 ? raw.replace('ActiveState=active', 'ActiveState=inactive') : raw };
      }
      return { stdout: '' };
    };
    const readSample = async () => {
      samples++;
      return { height: 100 + samples, chainId: 72122, availableBytes: 3500 * 1024 ** 2,
        freeDiskBytes: 4 * 1024 ** 3, swapUsedBytes: 32 * 1024 ** 2, cpuCount: 4, load1: 1,
        units: Object.fromEntries(UNITS.map(u => [u, { activeState: 'active', restarts: 0 }])) };
    };
    const heartbeats = [];
    const a = createHostMonitorAdapter({ rpc: 'https://rpc.lidex.tech', exec, readSample, clock: () => samples * 15000,
      wallClock: () => 1000, monitorInvocation: 'b'.repeat(32), heartbeatWriter: async value => heartbeats.push(value) });
    a.sleep = async () => {};
    const result = await supervise(a, { unit, invocation: 'a'.repeat(32), monitorUnit: 'lidex-treasury-monitor-0123456789abcdef.service' });
    assert.equal(result.outcome, 'finished');
    assert.equal(heartbeats[0].phase, 'approved');
    assert.equal(heartbeats[0].testUnit, unit);
    assert(calls.some(c => c.binary === '/usr/bin/systemd-notify' && c.args[0] === '--ready'));
    assert(calls.some(c => c.binary === '/usr/bin/systemd-notify' && c.args[0] === 'WATCHDOG=1'));
    assert(!calls.some(c => c.args[0] === 'stop'));
  });
  await suite.test('rejects invalid RPC URLs and propagates failed monitoring', async () => {
    assert.throws(() => createHostMonitorAdapter({ rpc: 'http://127.0.0.1' }));
    assert.throws(() => createHostMonitorAdapter({ rpc: 'https://user:secret@example.test' }));
    const a = createHostMonitorAdapter({ rpc: 'https://example.test', readSample: async () => { throw new Error('offline'); } });
    await assert.rejects(a.sample(), /offline/);
    await assert.rejects(a.sleep(15001));
  });
}
module.exports = { title: 'Host monitor command adapter', run };
