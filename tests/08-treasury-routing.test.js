'use strict';

const assert = require('node:assert/strict');
const { ethers } = require('ethers');
const { Ledger } = require('../src/ledger');
const { Execution } = require('../src/execution');
const { SYSTEM } = require('../src/constants');
const { TREASURY_ROUTING, resolveTreasuryRecipient } = require('../src/treasury-routing');

const LEGACY = '0x00000000000000000000000000000000f5700210';
const experimental = Object.freeze({ ...TREASURY_ROUTING, activationHeight: 500000 });
const unit = 10n ** 18n;
const allocations = {
  community: { label: 'community', shareBps: 3500n, issuance: 'genesis-locked', cliffBlocks: 0, vestingBlocks: 0 },
  validator: { label: 'validator', shareBps: 2500n, issuance: 'protocol-pool', cliffBlocks: 0, vestingBlocks: 0 },
  developers: { label: 'developers', shareBps: 1500n, issuance: 'genesis-locked', cliffBlocks: 1051200, vestingBlocks: 2102400 },
  foundation: { label: 'foundation', shareBps: 1000n, issuance: 'genesis-locked', cliffBlocks: 525600, vestingBlocks: 2102400 },
  partnerships: { label: 'partnerships', shareBps: 1500n, issuance: 'genesis-locked', cliffBlocks: 1051200, vestingBlocks: 3153600 },
};
const params = { chainId: 72122, maxSupply: 100000000n * unit, initialIssuance: 75000000n * unit, blockSubsidy: 0n, allocations };

function makeLedger() {
  const ledger = new Ledger(params);
  ledger.applyGenesis();
  ledger.genesisRelease('developers', '0x1111111111111111111111111111111111111111', 400002n * unit, 'test');
  return ledger;
}

// Test-only hypothetical policy. Production code always uses its immutable,
// disabled policy; do not expose this as a runtime network setting.
function activateForTest(ledger) {
  const legacy = ledger.treasuryRecipientFor.bind(ledger);
  ledger.treasuryRecipientFor = (key, height) =>
    resolveTreasuryRecipient(experimental, params.chainId, height, key, legacy(key, height));
}

async function run(suite) {
  await suite.test('production policy is active at the coordinated height and addresses are valid and distinct', async () => {
    assert.equal(TREASURY_ROUTING.activationHeight, 651765);
    const values = Object.values(TREASURY_ROUTING.recipients);
    assert.equal(new Set(values.map(x => x.toLowerCase())).size, 3);
    for (const address of values) assert.equal(ethers.getAddress(address), address);
    // Before the activation height the policy is inert: legacy recipient retained.
    for (const height of [0, 525600, 651764]) {
      assert.equal(resolveTreasuryRecipient(TREASURY_ROUTING, 72122, height, 'developers', LEGACY), LEGACY);
    }
    // At and after activation the real EVM wallet is used.
    for (const height of [651765, 1051200, Number.MAX_SAFE_INTEGER]) {
      assert.equal(resolveTreasuryRecipient(TREASURY_ROUTING, 72122, height, 'developers', LEGACY), TREASURY_ROUTING.recipients.developers);
    }
  });

  await suite.test('production ledger keeps legacy recipients before activation and routes to real wallets after', async () => {
    const ledger = makeLedger();
    const legacy = {
      developers: '0x00000000000000000000000000000000f5700210',
      foundation: '0x00000000000000000000000000000000f5700310',
      partnerships: '0x00000000000000000000000000000000f5700410',
    };
    // Below activation: vesting credits the legacy (dead) recipients.
    for (const height of [525600, 651764]) {
      const result = ledger.planBlock({ height });
      for (const delta of result.deltas) {
        const key = delta.reason.startsWith('vesting-release:') && delta.reason.slice('vesting-release:'.length);
        if (key && delta.amount > 0n) assert.equal(delta.address, legacy[key]);
      }
    }
    // At/after activation: vesting credits the real EVM wallets.
    for (const height of [651765, 1051200, 2102400, 3153600]) {
      const result = ledger.planBlock({ height });
      for (const delta of result.deltas) {
        const key = delta.reason.startsWith('vesting-release:') && delta.reason.slice('vesting-release:'.length);
        if (key && delta.amount > 0n) assert.equal(delta.address, TREASURY_ROUTING.recipients[key]);
      }
    }
  });

  await suite.test('hypothetical routing respects activation, network and allocation boundaries', async () => {
    assert.equal(resolveTreasuryRecipient(experimental, 72122, 499999, 'developers', LEGACY), LEGACY);
    assert.equal(resolveTreasuryRecipient(experimental, 72122, 500000, 'developers', LEGACY), experimental.recipients.developers);
    assert.equal(resolveTreasuryRecipient(experimental, 1, 500000, 'developers', LEGACY), LEGACY);
    assert.equal(resolveTreasuryRecipient(experimental, 72122, 500000, 'community', LEGACY), LEGACY);
    assert.throws(() => resolveTreasuryRecipient({ ...experimental, activationHeight: -1 }, 72122, 10, 'developers', LEGACY));
  });

  await suite.test('hypothetical releases credit real EVM balances and reproduce roots on replay', async () => {
    async function simulate(useNewPolicy) {
      const ledger = new Ledger(params);
      const execution = await Execution.create(params);
      await execution.applyDeltas(ledger.applyGenesis());
      await execution.applyDeltas(ledger.genesisRelease('developers', '0x1111111111111111111111111111111111111111', 400002n * unit, 'test'));
      if (useNewPolicy) activateForTest(ledger);
      const roots = [];
      for (const height of [499999, 500000, 525600, 1051200]) {
        await execution.applyDeltas(ledger.planBlock({ height }).deltas);
        roots.push(Buffer.from(await execution.stateManager.getStateRoot()).toString('hex'));
      }
      return { ledger, execution, roots };
    }
    const baseline = await simulate(false);
    const first = await simulate(true);
    const replay = await simulate(true);
    assert.deepEqual(first.roots, replay.roots);
    assert.deepEqual(first.roots.slice(0, 2), baseline.roots.slice(0, 2));
    assert.notEqual(first.roots[2], baseline.roots[2]);
    assert.deepEqual(first.ledger.serialize(), baseline.ledger.serialize());
    // Foundation continues vesting between its cliff and the later cliff.
    assert.equal(await first.execution.balance(experimental.recipients.foundation), 5000000n * unit);
    assert.equal(await first.execution.balance(experimental.recipients.developers), 7099998n * unit);
    assert.equal(await first.execution.balance(experimental.recipients.partnerships), 5000000n * unit);
    assert.equal(await first.execution.balance(LEGACY), 0n);
    const expectedVesting = Object.entries(first.ledger.state.locked)
      .filter(([key]) => key !== 'vesting:community')
      .reduce((sum, [, value]) => sum + value, 0n);
    assert.equal(await first.execution.balance(SYSTEM.vestingAddress), expectedVesting);
  });

  await suite.test('hypothetical routing changes only recipients, not vesting or ledger commitments', async () => {
    const old = makeLedger();
    let proposed = makeLedger();
    activateForTest(proposed);
    for (const height of [499999, 500000, 525599, 525600, 525601, 1051199, 1051200, 1051201, 2102400, 3153600, 3153601]) {
      const baseline = old.planBlock({ height });
      const actual = proposed.planBlock({ height });
      assert.deepEqual(actual.events, baseline.events);
      assert.deepEqual(proposed.serialize(), old.serialize());
      assert.deepEqual(proposed.commitment(), old.commitment());
      assert.equal(actual.deltas.length, baseline.deltas.length);
      for (let i = 0; i < actual.deltas.length; i++) {
        const a = actual.deltas[i], b = baseline.deltas[i];
        assert.equal(a.amount, b.amount);
        assert.equal(a.reason, b.reason);
        const key = b.reason.startsWith('vesting-release:') ? b.reason.slice('vesting-release:'.length) : null;
        const expected = key && b.amount > 0n ? resolveTreasuryRecipient(experimental, params.chainId, height, key, b.address) : b.address;
        assert.equal(a.address, expected);
      }
      if (height === 525600) {
        assert(actual.deltas.some(d => d.address === experimental.recipients.foundation && d.amount === 2500000n * unit));
      }
      if (height === 1051200) {
        assert(actual.deltas.some(d => d.address === experimental.recipients.developers && d.amount === 7099998n * unit));
        assert(actual.deltas.some(d => d.address === experimental.recipients.partnerships && d.amount === 5000000n * unit));
      }
      if (height === 525600) {
        proposed = Ledger.fromSerialized(proposed.serialize(), params);
        activateForTest(proposed);
      }
    }
  });
}

module.exports = { title: 'Treasury routing proposal', run };
