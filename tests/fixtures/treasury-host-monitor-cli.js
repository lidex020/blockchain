'use strict';
// Experimental monitor entry point for a FUTURE disposable test. No service
// file is installed here; real watchdog and dependency settings require review.
const fs = require('node:fs');
const path = require('node:path');
const { createHostMonitorAdapter } = require('./treasury-host-monitor-adapter');
const { superviseBootstrap } = require('./treasury-monitor-supervisor');
const { writeHeartbeat } = require('./treasury-trusted-assets');

function validateMonitorEnvironment(unit, cgroupText, env, pid, uid) {
  const match = /^lidex-treasury-test-([0-9a-f]{16})\.service$/.exec(unit ?? '');
  if (!match) throw new Error('invalid disposable test unit');
  const expected = `lidex-treasury-monitor-${match[1]}.service`;
  const line = cgroupText.split('\n').find(item => item.startsWith('0::'));
  if (!line || path.posix.basename(line.slice(3)) !== expected) throw new Error('monitor must run in its matching transient service');
  if (!env.NOTIFY_SOCKET || !/^\d+$/.test(env.WATCHDOG_USEC ?? '')) throw new Error('systemd watchdog is required');
  const watchdog = BigInt(env.WATCHDOG_USEC);
  if (watchdog <= 0n || watchdog > 30000000n) throw new Error('watchdog interval exceeds 30 seconds');
  if (env.WATCHDOG_PID && env.WATCHDOG_PID !== String(pid)) throw new Error('watchdog PID does not match monitor process');
  if (uid !== 0 || !/^[0-9a-f]{32}$/.test(env.INVOCATION_ID ?? '') || /^0+$/.test(env.INVOCATION_ID)) {
    throw new Error('root-owned monitor service and invocation ID are required');
  }
  return expected;
}
function parseArgs(args) {
  if (args.length !== 4 || args[0] !== '--test-unit' || args[2] !== '--rpc') {
    throw new Error('usage: treasury-host-monitor-cli.js --test-unit <disposable-unit> --rpc <https-rpc>');
  }
  return { unit: args[1], rpc: args[3] };
}
async function main(args = process.argv.slice(2)) {
  const { unit, rpc } = parseArgs(args);
  validateMonitorEnvironment(unit, fs.readFileSync('/proc/self/cgroup', 'utf8'), process.env, process.pid, process.getuid());
  const adapter = createHostMonitorAdapter({ rpc, monitorInvocation: process.env.INVOCATION_ID,
    heartbeatWriter: value => writeHeartbeat(unit, value) });
  const outcome = await superviseBootstrap(adapter, unit);
  console.log(`Disposable test monitor: ${outcome.outcome}`);
}
if (require.main === module) main().catch(error => { console.error(`Disposable test monitor failed: ${error.message}`); process.exitCode = 1; });
module.exports = { validateMonitorEnvironment, parseArgs };
