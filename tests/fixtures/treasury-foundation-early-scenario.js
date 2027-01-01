'use strict';
// Runs only in a child process; the checked-in policy remains disabled.
const assert = require('node:assert/strict');
const routingPath = require.resolve('../../src/treasury-routing');
const routing = require(routingPath);
assert.notEqual(routing.TREASURY_ROUTING.activationHeight, null, 'activation build: production policy is active');
require.cache[routingPath].exports = {
  ...routing,
  TREASURY_ROUTING: Object.freeze({ ...routing.TREASURY_ROUTING, activationHeight: 250000 }),
};
const { Ledger } = require('../../src/ledger');
const { Execution } = require('../../src/execution');
const { SYSTEM } = require('../../src/constants');
const unit = 10n ** 18n;
const allocations = {
  community: { label: 'community', shareBps: 3500n, issuance: 'genesis-locked', cliffBlocks: 0, vestingBlocks: 0 },
  validator: { label: 'validator', shareBps: 2500n, issuance: 'protocol-pool', cliffBlocks: 0, vestingBlocks: 0 },
  developers: { label: 'developers', shareBps: 1500n, issuance: 'genesis-locked', cliffBlocks: 1051200, vestingBlocks: 2102400 },
  foundation: { label: 'foundation', shareBps: 1000n, issuance: 'genesis-locked', cliffBlocks: 525600, vestingBlocks: 2102400 },
  partnerships: { label: 'partnerships', shareBps: 1500n, issuance: 'genesis-locked', cliffBlocks: 1051200, vestingBlocks: 3153600 },
};
const params = { chainId: 72122, maxSupply: 100000000n * unit, initialIssuance: 75000000n * unit, blockSubsidy: 0n, allocations };
const recipient = routing.TREASURY_ROUTING.recipients.foundation;
const legacyFoundation = '0x00000000000000000000000000000000f5700310';
const expectedAtCliff = 10000000n * unit * 250000n / 2102400n;

async function main() {
  const candidate = new Ledger(params);
  const baseline = new Ledger({ ...params, chainId: 1 });
  const exec = await Execution.create(params);
  const baseExec = await Execution.create(params);
  await exec.applyDeltas(candidate.applyGenesis());
  await baseExec.applyDeltas(baseline.applyGenesis());
  const validatorRecipient = '0x1111111111111111111111111111111111111111';
  await exec.applyDeltas(candidate.genesisRelease('developers', validatorRecipient, 400002n * unit, 'test'));
  await baseExec.applyDeltas(baseline.genesisRelease('developers', validatorRecipient, 400002n * unit, 'test'));
  for (const height of [249999, 250000, 250001, 525599, 525600, 1051199, 1051200]) {
    const actual = candidate.planBlock({ height });
    const old = baseline.planBlock({ height });
    await exec.applyDeltas(actual.deltas);
    await baseExec.applyDeltas(old.deltas);
    assert.equal(candidate.state.minted, baseline.state.minted);
    assert.equal(candidate.state.burned, baseline.state.burned);
    assert.deepEqual(candidate.state.pools, baseline.state.pools);
    const other = ds => ds.filter(d => d.reason.startsWith('vesting-release:') && !d.reason.endsWith(':foundation'))
      .map(({ amount, reason }) => ({ amount, reason }));
    assert.deepEqual(other(actual.deltas), other(old.deltas));
    if (height === 249999) {
      assert.equal(await exec.balance(recipient), 0n);
      assert.equal(Buffer.from(await exec.stateManager.getStateRoot()).toString('hex'), Buffer.from(await baseExec.stateManager.getStateRoot()).toString('hex'));
    }
    if (height === 250000) {
      const payment = actual.deltas.find(d => d.reason === 'vesting-release:foundation' && d.amount > 0n);
      assert(payment);
      assert.equal(payment.address, recipient);
      assert.equal(payment.amount, expectedAtCliff);
      assert.equal(await exec.balance(recipient), expectedAtCliff);
      assert.equal(await baseExec.balance(legacyFoundation), 0n);
      assert.equal(candidate.state.locked['vesting:foundation'], 10000000n * unit - expectedAtCliff);
      assert.notEqual(Buffer.from(await exec.stateManager.getStateRoot()).toString('hex'), Buffer.from(await baseExec.stateManager.getStateRoot()).toString('hex'));
    }
    if (height === 525600) {
      assert.equal(candidate.state.released.foundation, 2500000n * unit);
      assert.equal(baseline.state.released.foundation, 2500000n * unit);
      assert.equal(candidate.state.locked['vesting:foundation'], baseline.state.locked['vesting:foundation']);
    }
    if (height === 1051200) {
      assert.equal(candidate.state.released.developers, baseline.state.released.developers);
      assert.equal(candidate.state.released.partnerships, baseline.state.released.partnerships);
      assert.equal(await exec.balance(routing.TREASURY_ROUTING.recipients.developers), 7099998n * unit);
      assert.equal(await exec.balance(routing.TREASURY_ROUTING.recipients.partnerships), 5000000n * unit);
      const locked = Object.entries(candidate.state.locked).filter(([key]) => key !== 'vesting:community')
        .reduce((sum, [, value]) => sum + value, 0n);
      assert.equal(await exec.balance(SYSTEM.vestingAddress), locked);
    }
  }
  assert.equal(allocations.foundation.cliffBlocks, 525600, 'genesis allocation was mutated');
  console.log(`Early foundation scenario passed; first release base units=${expectedAtCliff}`);
}
main().catch(error => { console.error(error.stack); process.exitCode = 1; });
