'use strict';
const assert = require('node:assert/strict');
const { validateMonitorEnvironment, parseArgs } = require('./fixtures/treasury-host-monitor-cli');
const unit = 'lidex-treasury-test-0123456789abcdef.service';
const cg = '0::/system.slice/lidex-treasury-monitor-0123456789abcdef.service\n';
const env = { NOTIFY_SOCKET: '/run/systemd/notify', WATCHDOG_USEC: '30000000', WATCHDOG_PID: '42', INVOCATION_ID: 'c'.repeat(32) };
async function run(suite) {
  await suite.test('monitor requires matching service and an active watchdog', () => {
    assert.equal(validateMonitorEnvironment(unit, cg, env, 42, 0), 'lidex-treasury-monitor-0123456789abcdef.service');
    assert.throws(() => validateMonitorEnvironment('lidex-validator-mainnet@v1.service', cg, env, 42, 0));
    assert.throws(() => validateMonitorEnvironment(unit, '0::/system.slice/other.service', env, 42, 0));
    assert.throws(() => validateMonitorEnvironment(unit, cg, { ...env, NOTIFY_SOCKET: '' }, 42, 0));
    assert.throws(() => validateMonitorEnvironment(unit, cg, { ...env, WATCHDOG_USEC: '30000001' }, 42, 0));
    assert.throws(() => validateMonitorEnvironment(unit, cg, { ...env, WATCHDOG_USEC: '0' }, 42, 0));
    assert.throws(() => validateMonitorEnvironment(unit, cg, { ...env, WATCHDOG_PID: '43' }, 42, 0));
    assert.throws(() => validateMonitorEnvironment(unit, cg, env, 42, 1000));
    assert.throws(() => validateMonitorEnvironment(unit, cg, { ...env, INVOCATION_ID: '' }, 42, 0));
  });
  await suite.test('monitor accepts only explicitly supplied disposable unit and RPC arguments', () => {
    assert.deepEqual(parseArgs(['--test-unit', unit, '--rpc', 'https://rpc.lidex.tech']), { unit, rpc: 'https://rpc.lidex.tech' });
    assert.throws(() => parseArgs([]));
    assert.throws(() => parseArgs(['--test-unit', unit, '--rpc', 'https://rpc.lidex.tech', '--extra']));
  });
}
module.exports = { title: 'Disposable watchdog monitor entry point', run };
