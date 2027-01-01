'use strict';
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const path = require('node:path');

async function run(suite) {
  await suite.test('isolated ABCI applications agree and replay across a synthetic activation', async () => {
    const script = path.join(__dirname, 'fixtures', 'treasury-activation-scenario.js');
    const { stdout } = await promisify(execFile)(process.execPath, [script], { timeout: 120000, maxBuffer: 1024 * 1024 });
    assert.match(stdout, /Three isolated ABCI applications agreed/);
  });
}
module.exports = { title: 'Synthetic treasury activation integration', run };
