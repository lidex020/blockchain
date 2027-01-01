'use strict';
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { hashFile, createCometRuntime, disposableEnvironment } = require('./fixtures/treasury-comet-runtime');
async function run(suite) {
  await suite.test('child environment retains only the disposable temporary parent', () => {
    const env = disposableEnvironment('/run/lidex-treasury-data-0123456789abcdef/lidex-comet-fixture-abcdef');
    assert.equal(env.TMPDIR, '/run/lidex-treasury-data-0123456789abcdef');
    assert.equal(env.HOME, '/run/lidex-treasury-data-0123456789abcdef/lidex-comet-fixture-abcdef');
    assert.deepEqual(Object.keys(env).sort(), ['HOME', 'LANG', 'NODE_ENV', 'PATH', 'TMPDIR']);
  });
  await suite.test('streams executable checksums accurately', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'treasury-hash-test-'));
    try {
      const file = path.join(root, 'sample');
      const data = Buffer.alloc(1024 * 1024 + 1, 17);
      fs.writeFileSync(file, data);
      assert.equal(await hashFile(file), crypto.createHash('sha256').update(data).digest('hex'));
      await assert.rejects(hashFile(path.join(root, 'missing')));
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
  await suite.test('refuses non-disposable or unisolated runtime before launch', async () => {
    let monitorCalled = false;
    await assert.rejects(createCometRuntime({ root: '/', cometPath: '/does-not-exist', expectedSha256: '0'.repeat(64), monitorHealthy: async () => { monitorCalled = true; return true; } }));
    assert.equal(monitorCalled, false);
  });
}
module.exports = { title: 'Disposable CometBFT runtime preparation', run };
