'use strict';
const assert = require('node:assert/strict');
const { assetDirectory, assetPath, verifyRootOwned } = require('./fixtures/treasury-trusted-assets');
const unit = 'lidex-treasury-test-0123456789abcdef.service';
const file = '/run/lidex-treasury-assets-0123456789abcdef/monitor-heartbeat.json';
function io(options = {}) {
  return {
    realpathSync: item => options.symlink ? '/elsewhere' : item,
    lstatSync: item => ({
      uid: item === options.badOwner ? 1000 : 0,
      mode: item === options.writable ? 0o777 : 0o755,
      isFile: () => item === file && !options.wrongType,
      isDirectory: () => item !== file,
    }),
  };
}
async function run(suite) {
  await suite.test('permits only two control files under an exact disposable unit directory', () => {
    assert.equal(assetDirectory(unit), '/run/lidex-treasury-assets-0123456789abcdef');
    assert.equal(assetPath(unit, 'monitor-heartbeat.json'), file);
    assert.throws(() => assetDirectory('lidex-validator-mainnet@v1.service'));
    assert.throws(() => assetPath(unit, '../other'));
    assert.throws(() => assetPath(unit, 'unknown'));
  });
  await suite.test('rejects symlinks, writable ancestors and non-root control files', () => {
    assert.doesNotThrow(() => verifyRootOwned(file, false, io()));
    assert.throws(() => verifyRootOwned(file, false, io({ symlink: true })));
    assert.throws(() => verifyRootOwned(file, false, io({ writable: '/run' })));
    assert.throws(() => verifyRootOwned(file, false, io({ badOwner: file })));
    assert.throws(() => verifyRootOwned(file, false, io({ wrongType: true })));
  });
}
module.exports = { title: 'Trusted disposable-test control assets', run };
