'use strict';
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const path = require('node:path');
const { TREASURY_MIGRATION, migrationActiveAt, planSweep } = require('../src/treasury-migration');

async function run(suite) {
  await suite.test('dead-wallet migration is inactive by default and gated to one block', () => {
    assert.equal(TREASURY_MIGRATION.activationHeight, null);
    // Inactive: never active, never sweeps.
    assert.equal(migrationActiveAt(TREASURY_MIGRATION, 72122, 1000), false);
    assert.equal(planSweep(TREASURY_MIGRATION, 72122, 1000, 'foundation', 1000n, false), null);
    // Active policy is true at exactly the activation block only.
    const active = Object.freeze({ ...TREASURY_MIGRATION, activationHeight: 5 });
    assert.equal(migrationActiveAt(active, 72122, 5), true);
    assert.equal(migrationActiveAt(active, 72122, 4), false);
    assert.equal(migrationActiveAt(active, 72122, 6), false);
    assert.equal(migrationActiveAt(active, 99999, 5), false); // wrong chain
    // Exactly-once guard: already executed -> no sweep.
    assert.equal(planSweep(active, 72122, 5, 'foundation', 1000n, true), null);
    // Nothing to sweep -> no deltas.
    assert.equal(planSweep(active, 72122, 5, 'foundation', 0n, false), null);
    // Correct deltas when active and funds present.
    const sweep = planSweep(active, 72122, 5, 'foundation', 1000n, false);
    assert.equal(sweep.length, 2);
    assert.equal(sweep[0].address, TREASURY_MIGRATION.sweeps.foundation.dead);
    assert.equal(sweep[0].amount, -1000n);
    assert.equal(sweep[1].address, TREASURY_MIGRATION.sweeps.foundation.real);
    assert.equal(sweep[1].amount, 1000n);
  });

  await suite.test('scenario: sweep fires exactly once, drains the dead wallet, credits the real wallet', async () => {
    const script = path.join(__dirname, 'fixtures', 'treasury-migration-scenario.js');
    const { stdout } = await promisify(execFile)(process.execPath, [script], { timeout: 120000, maxBuffer: 1024 * 1024 });
    assert.match(stdout, /Dead-wallet migration scenario passed/);
  });
}

module.exports = { title: 'Dead-wallet migration', run };
