'use strict';
const assert = require('node:assert/strict');
const { validateTestEnvironment, parseArgs, assertTrustedBinary, waitForMonitor } = require('./fixtures/treasury-test-runner-cli');
const unit = 'lidex-treasury-test-0123456789abcdef.service';
const env = { INVOCATION_ID: 'a'.repeat(32), LIDEX_HOST_NETNS_FILE: '/run/lidex-treasury-assets-0123456789abcdef/host-netns' };
const cg = `0::/system.slice/${unit}\n`;
function fakeStat(mode = 0o755, uid = 0) {
  return file => ({ mode, uid, isFile: () => file === '/run/assets/cometbft', isDirectory: () => file !== '/run/assets/cometbft' });
}
async function run(suite) {
  await suite.test('runner requires matching disposable service, invocation, and non-root user', () => {
    assert.equal(validateTestEnvironment(unit, cg, env, 1000), env.INVOCATION_ID);
    assert.throws(() => validateTestEnvironment(unit, cg, env, 0));
    assert.throws(() => validateTestEnvironment(unit, cg, {}, 1000));
    assert.throws(() => validateTestEnvironment(unit, cg, { ...env, LIDEX_HOST_NETNS_FILE: '/tmp/host-netns' }, 1000));
    assert.throws(() => validateTestEnvironment(unit, '0::/system.slice/live.service', env, 1000));
    assert.throws(() => validateTestEnvironment('lidex-validator-mainnet@v1.service', cg, env, 1000));
  });
  await suite.test('runner accepts only explicit local binary and SHA-256 arguments', () => {
    assert.deepEqual(parseArgs(['--test-unit', unit, '--comet-binary', '/run/assets/cometbft', '--sha256', 'a'.repeat(64)]),
      { unit, binary: '/run/assets/cometbft', sha256: 'a'.repeat(64) });
    assert.throws(() => parseArgs([]));
    assert.throws(() => parseArgs(['--test-unit', unit, '--comet-binary', 'cometbft', '--sha256', 'a'.repeat(64)]));
    assert.throws(() => parseArgs(['--test-unit', unit, '--comet-binary', '/run/assets/cometbft', '--sha256', 'z'.repeat(64)]));
  });
  await suite.test('runner waits only for an absent heartbeat and rejects invalid ones', async () => {
    let attempts = 0;
    await waitForMonitor(async () => {
      if (attempts++ < 2) { const error = new Error('not ready'); error.code = 'ENOENT'; throw error; }
      return true;
    }, async () => {});
    assert.equal(attempts, 3);
    await assert.rejects(waitForMonitor(async () => { throw new Error('mismatched heartbeat'); }, async () => {}), /mismatched/);
    await assert.rejects(waitForMonitor(async () => { const error = new Error('not ready'); error.code = 'ENOENT'; throw error; }, async () => {}), /did not appear/);
  });
  await suite.test('runner refuses writable or non-root-owned test binaries and ancestors', () => {
    assert.doesNotThrow(() => assertTrustedBinary('/run/assets/cometbft', fakeStat()));
    assert.throws(() => assertTrustedBinary('/run/assets/cometbft', fakeStat(0o777)));
    assert.throws(() => assertTrustedBinary('/run/assets/cometbft', fakeStat(0o755, 1000)));
    assert.throws(() => assertTrustedBinary('/run/assets/cometbft', file => ({
      mode: file === '/run' ? 0o777 : 0o755, uid: 0,
      isFile: () => file === '/run/assets/cometbft', isDirectory: () => file !== '/run/assets/cometbft',
    })));
  });
}
module.exports = { title: 'Disposable validator test entry point', run };
