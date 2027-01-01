'use strict';
// Read-only heartbeat link for the FUTURE disposable test runner. The file is
// written by a separate root-owned monitor and is not writable by the test UID.
const { readAsset } = require('./treasury-trusted-assets');
const MAX_AGE_MS = 25000;

function createMonitorCheck({ testUnit, invocation, readHeartbeat, clock = () => Date.now() }) {
  const match = /^lidex-treasury-test-([0-9a-f]{16})\.service$/.exec(testUnit ?? '');
  if (!match || !/^[0-9a-f]{32}$/.test(invocation ?? '') || /^0+$/.test(invocation)) throw new Error('invalid disposable test identity');
  const monitorUnit = `lidex-treasury-monitor-${match[1]}.service`;
  if (readHeartbeat === undefined) readHeartbeat = () => JSON.parse(readAsset(testUnit, 'monitor-heartbeat.json'));
  if (typeof readHeartbeat !== 'function') throw new Error('invalid heartbeat reader');
  let monitorInvocation = null, lastSequence = -1, lastClock = null;
  return async function monitorHealthy() {
    const now = clock();
    if (!Number.isSafeInteger(now) || now < 0 || (lastClock !== null && now < lastClock)) throw new Error('invalid monitor clock');
    const heartbeat = await readHeartbeat();
    if (heartbeat?.schema !== 'lidex-disposable-monitor-v1' || heartbeat.phase !== 'approved' ||
        heartbeat.testUnit !== testUnit || heartbeat.testInvocation !== invocation || heartbeat.monitorUnit !== monitorUnit ||
        !/^[0-9a-f]{32}$/.test(heartbeat.monitorInvocation ?? '') || /^0+$/.test(heartbeat.monitorInvocation) ||
        !Number.isSafeInteger(heartbeat.sequence) || heartbeat.sequence < 0 || heartbeat.sequence < lastSequence ||
        !Number.isSafeInteger(heartbeat.timeMs) || heartbeat.timeMs > now || now - heartbeat.timeMs > MAX_AGE_MS) {
      throw new Error('invalid, stale or mismatched monitor heartbeat');
    }
    if (monitorInvocation !== null && heartbeat.monitorInvocation !== monitorInvocation) throw new Error('disposable watchdog monitor restarted');
    monitorInvocation = heartbeat.monitorInvocation;
    lastSequence = heartbeat.sequence;
    lastClock = now;
    return true;
  };
}
module.exports = { createMonitorCheck };
