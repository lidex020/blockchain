'use strict';
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const path = require('node:path');
const { TREASURY_ROUTING, resolveFoundationVesting } = require('../src/treasury-routing');

async function run(suite) {
  await suite.test('active policy and other allocations retain their original cliffs', () => {
    const foundation = { cliffBlocks: 525600, vestingBlocks: 2102400 };
    assert.equal(TREASURY_ROUTING.activationHeight, 651765);
    assert.equal(TREASURY_ROUTING.foundationCliffBlocks, 250000);
    assert.strictEqual(resolveFoundationVesting(TREASURY_ROUTING, 72122, 250000, 'foundation', foundation), foundation);
    const policy = { ...TREASURY_ROUTING, activationHeight: 250000 };
    assert.strictEqual(resolveFoundationVesting(policy, 72122, 249999, 'foundation', foundation), foundation);
    assert.strictEqual(resolveFoundationVesting(policy, 1, 250000, 'foundation', foundation), foundation);
    assert.strictEqual(resolveFoundationVesting(policy, 72122, 250000, 'developers', foundation), foundation);
    assert.deepEqual(resolveFoundationVesting(policy, 72122, 250000, 'foundation', foundation), { cliffBlocks: 250000, vestingBlocks: 2102400 });
    assert.equal(foundation.cliffBlocks, 525600);
    const earlier = { cliffBlocks: 100, vestingBlocks: 2102400 };
    assert.strictEqual(resolveFoundationVesting(policy, 72122, 250000, 'foundation', earlier), earlier);
    assert.throws(() => resolveFoundationVesting({ ...policy, foundationCliffBlocks: -1 }, 72122, 250000, 'foundation', foundation));
  });
  await suite.test('hypothetical upgrade releases the calculated foundation amount without new issuance', async () => {
    const script = path.join(__dirname, 'fixtures', 'treasury-foundation-early-scenario.js');
    const { stdout } = await promisify(execFile)(process.execPath, [script], { timeout: 120000, maxBuffer: 1024 * 1024 });
    assert.match(stdout, /first release base units=1189117199391171993911719/);
  });
}
module.exports = { title: 'Proposed early foundation cliff', run };
