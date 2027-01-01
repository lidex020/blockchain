'use strict';
// Runs only in a child process; the checked-in migration policy is disabled.
// Activates BOTH the dead-wallet migration and TREASURY_ROUTING at one synthetic
// height (bundled, as the design requires) on a fast-vesting devnet, and
// verifies the sweep fires exactly once, leaves the dead wallet at 0, credits
// the real wallet, sets the exactly-once guard, and preserves it through
// serialization.
const assert = require('node:assert/strict');

const migrationPath = require.resolve('../../src/treasury-migration');
const migration = require(migrationPath);
assert.notEqual(migration.TREASURY_MIGRATION.activationHeight, null, 'activation build: production policy is active');
require.cache[migrationPath].exports = {
  ...migration,
  TREASURY_MIGRATION: Object.freeze({ ...migration.TREASURY_MIGRATION, activationHeight: 5 }),
};

const routingPath = require.resolve('../../src/treasury-routing');
const routing = require(routingPath);
assert.notEqual(routing.TREASURY_ROUTING.activationHeight, null, 'activation build: production policy is active');
require.cache[routingPath].exports = {
  ...routing,
  TREASURY_ROUTING: Object.freeze({ ...routing.TREASURY_ROUTING, activationHeight: 5 }),
};

const { Ledger } = require('../../src/ledger');
const { Execution } = require('../../src/execution');
const { TREASURY_MIGRATION } = require('../../src/treasury-migration');

const unit = 10n ** 18n;
const ACTIVATION = 5;
const allocations = {
  community: { label: 'community', shareBps: 3500n, issuance: 'genesis-locked', cliffBlocks: 0, vestingBlocks: 0 },
  validator: { label: 'validator', shareBps: 2500n, issuance: 'protocol-pool', cliffBlocks: 0, vestingBlocks: 0 },
  developers: { label: 'developers', shareBps: 1500n, issuance: 'genesis-locked', cliffBlocks: 1051200, vestingBlocks: 2102400 },
  foundation: { label: 'foundation', shareBps: 1000n, issuance: 'genesis-locked', cliffBlocks: 3, vestingBlocks: 10 },
  partnerships: { label: 'partnerships', shareBps: 1500n, issuance: 'genesis-locked', cliffBlocks: 1051200, vestingBlocks: 3153600 },
};
const params = { chainId: 72122, maxSupply: 100000000n * unit, initialIssuance: 75000000n * unit, blockSubsidy: 0n, allocations };

const foundationDead = TREASURY_MIGRATION.sweeps.foundation.dead;
const foundationReal = TREASURY_MIGRATION.sweeps.foundation.real;

async function main() {
  const ledger = new Ledger(params);
  const exec = await Execution.create(params);
  await exec.applyDeltas(ledger.applyGenesis());

  const deadAt = {};
  const realAt = {};
  const guardAt = {};
  let migrationEvents = 0;

  for (let height = 1; height <= ACTIVATION + 2; height++) {
    // Mimic the protocol: at the activation block, read the dead wallet's
    // balance from EVM state and pass it to planBlock.
    const deadBalances = {};
    if (height === ACTIVATION) {
      deadBalances.foundation = await exec.balance(foundationDead);
    }
    const plan = ledger.planBlock({ height, deadBalances });
    await exec.applyDeltas(plan.deltas);
    deadAt[height] = await exec.balance(foundationDead);
    realAt[height] = await exec.balance(foundationReal);
    guardAt[height] = ledger.state.migrationExecuted.foundation;
    migrationEvents += plan.events.filter((e) => e.type === 'dead-wallet-migration').length;
  }

  // Pre-activation: no vesting release before cliff (3); dead wallet empty.
  assert.equal(deadAt[1], 0n);
  assert.equal(deadAt[2], 0n);
  // Cliff passed at 3: vesting releases to the dead wallet (routing inactive).
  assert.equal(deadAt[3], 3000000n * unit);
  assert.equal(deadAt[4], 4000000n * unit);
  assert.equal(guardAt[4], undefined, 'guard set before activation');

  // Activation block (5): migration sweeps the pre-existing dead balance (4M)
  // to the real wallet; routing is active so this block's vesting release (1M)
  // also goes to the real wallet. Dead wallet ends at 0.
  assert.equal(migrationEvents, 1, 'sweep fired exactly once');
  assert.equal(deadAt[5], 0n, 'dead wallet drained at activation');
  assert.equal(realAt[5], 5000000n * unit, 'real wallet got sweep + this block release');
  assert.equal(ledger.state.migrationExecuted.foundation, true, 'guard set at activation');

  // Post-activation: no second sweep; routing keeps new releases on the real
  // wallet; dead wallet stays at 0.
  assert.equal(deadAt[6], 0n, 'dead wallet stays empty after activation');
  assert.equal(realAt[6], 6000000n * unit, 'real wallet keeps receiving releases');
  assert.equal(migrationEvents, 1, 'no second sweep after activation');

  // The sweep is a pure transfer: conservation holds (minted - burned == sum).
  const { total } = await exec.sumAllBalances();
  assert.equal(total, ledger.state.minted - ledger.state.burned, 'conservation after migration');

  // Serialize/deserialize preserves the exactly-once guard.
  const serialized = ledger.serialize();
  assert.equal(serialized.migrationExecuted.foundation, true);
  const restored = Ledger.fromSerialized(serialized, params);
  assert.equal(restored.state.migrationExecuted.foundation, true, 'guard survives serialization');
  // A restored ledger must refuse to sweep again (guard + not active height).
  const reSweep = restored.planBlock({ height: ACTIVATION, deadBalances: { foundation: 4000000n * unit } });
  assert.equal(reSweep.events.filter((e) => e.type === 'dead-wallet-migration').length, 0, 'guard prevents replay sweep');

  console.log('Dead-wallet migration scenario passed; foundation swept once, dead wallet at 0, real wallet credited.');
}

main().catch((error) => { console.error(error.stack); process.exitCode = 1; });
