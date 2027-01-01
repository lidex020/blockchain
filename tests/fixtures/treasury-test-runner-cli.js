'use strict';
// Experimental disposable-test entry point. Not approved or verified for VPS
// use. Never point at live genesis, keys, data, networking, or a live service.
const fs = require('node:fs');
const path = require('node:path');
const { requireSandbox } = require('./treasury-sandbox-guard');
const { createMonitorCheck } = require('./treasury-sandbox-monitor-link');
const { createFixture } = require('./comet-treasury-fixture');
const { createCometRuntime } = require('./treasury-comet-runtime');
const { exerciseScenario } = require('./treasury-comet-scenario');

function validateTestEnvironment(unit, cgroupText, env, uid) {
  const match = /^lidex-treasury-test-([0-9a-f]{16})\.service$/.exec(unit ?? '');
  if (!match) throw new Error('invalid disposable test unit');
  if (env.LIDEX_HOST_NETNS_FILE !== `/run/lidex-treasury-assets-${match[1]}/host-netns`) throw new Error('matching trusted host namespace file is required');
  const line = cgroupText.split('\n').find(item => item.startsWith('0::'));
  if (!line || path.posix.basename(line.slice(3)) !== unit) throw new Error('test must run in its matching transient service');
  if (!/^[0-9a-f]{32}$/.test(env.INVOCATION_ID ?? '') || /^0+$/.test(env.INVOCATION_ID)) throw new Error('test service invocation ID is required');
  if (!Number.isInteger(uid) || uid <= 0) throw new Error('disposable validator test must not run as root');
  return env.INVOCATION_ID;
}
function parseArgs(args) {
  if (args.length !== 6 || args[0] !== '--test-unit' || args[2] !== '--comet-binary' || args[4] !== '--sha256') {
    throw new Error('usage: treasury-test-runner-cli.js --test-unit <disposable-unit> --comet-binary <path> --sha256 <sha256>');
  }
  if (!path.isAbsolute(args[3]) || !/^[0-9a-f]{64}$/.test(args[5])) throw new Error('absolute binary path and lowercase SHA-256 are required');
  return { unit: args[1], binary: args[3], sha256: args[5] };
}
function assertTrustedBinary(binary, inspect = fs.statSync) {
  const stat = inspect(binary);
  if (!stat.isFile() || stat.uid !== 0 || (stat.mode & 0o022) !== 0 || (stat.mode & 0o111) === 0) {
    throw new Error('test binary must be an executable, non-group-writable root-owned regular file');
  }
  let parent = path.dirname(binary);
  while (true) {
    const directory = inspect(parent);
    if (!directory.isDirectory() || directory.uid !== 0 || (directory.mode & 0o022) !== 0) {
      throw new Error('test binary parent directories must be root-owned and non-writable by other users');
    }
    if (parent === '/') break;
    parent = path.dirname(parent);
  }
}
async function waitForMonitor(check, sleep = ms => new Promise(resolve => setTimeout(resolve, ms))) {
  for (let i = 0; i < 120; i++) {
    try { await check(); return; }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      await sleep(250);
    }
  }
  throw new Error('disposable monitor heartbeat did not appear');
}
async function main(args = process.argv.slice(2)) {
  const options = parseArgs(args);
  const invocation = validateTestEnvironment(options.unit, fs.readFileSync('/proc/self/cgroup', 'utf8'), process.env, process.getuid());
  requireSandbox();
  const binary = fs.realpathSync(options.binary);
  assertTrustedBinary(binary);
  const monitorHealthy = createMonitorCheck({ testUnit: options.unit, invocation });
  await waitForMonitor(monitorHealthy);
  const fixture = await createFixture();
  console.log(`Disposable test directory: ${fixture.root}`);
  let runtime;
  try {
    runtime = await createCometRuntime({ root: fixture.root, cometPath: binary, expectedSha256: options.sha256, monitorHealthy });
    const result = await exerciseScenario(runtime, '0x00000000000000000000000000000000f5700310');
    console.log(JSON.stringify(result));
  } finally {
    if (runtime) fs.writeFileSync(path.join(fixture.root, 'test-output.json'), JSON.stringify(runtime.logs(), null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  }
}
if (require.main === module) main().catch(error => { console.error(`Disposable validator test failed: ${error.message}`); process.exitCode = 1; });
module.exports = { validateTestEnvironment, parseArgs, assertTrustedBinary, waitForMonitor };
