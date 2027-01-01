'use strict';
/**
 * Consensus change proposal: ONE-TIME sweep of stranded released vesting
 * balances from the dead (key-less) recipient addresses to the verified real
 * treasury wallets.
 *
 * ---- STATUS: DELIBERATELY INACTIVE. DO NOT ACTIVATE ----
 *
 * `activationHeight` is null. This policy is compiled into the software but
 * does NOTHING until a coordinated, pre-announced network upgrade sets an
 * activation height AND every validator deploys the matching build.
 *
 * Activating this alone, uncoordinated, or retrospectively can SPLIT OR HALT
 * consensus: a node still running the old code rejects the activated journal
 * (see tests/fixtures/treasury-disabled-replay-check.js). This is the same
 * class of change as TREASURY_ROUTING and must go through the same process:
 * independent code/security review, verified wallet control, a written
 * validator rollout/rollback plan, and explicit approval of the exact
 * addresses, activation height and build.
 *
 * Design (see docs/FOUNDATION-MIGRATION-DESIGN.md for the full rationale):
 *   - At exactly `activationHeight`, for each allocation with a stranded
 *     balance, move the dead wallet's ENTIRE current balance to the real
 *     wallet.
 *   - It is a pure transfer (no mint/burn), so supply conservation holds.
 *   - It is guarded to run EXACTLY ONCE per key: a `migrationExecuted[key]`
 *     flag in the serialized ledger state, set when the sweep is planned.
 *   - The swept amount is the dead wallet's actual balance at the activation
 *     block, read from EVM state. Because every validator computes the same
 *     state at the same height, this is deterministic across the network.
 */

const TREASURY_MIGRATION = Object.freeze({
  chainId: 72122,
  activationHeight: null, // set ONLY via a coordinated upgrade
  // Dead (key-less) recipient -> verified real treasury wallet.
  // Addresses MUST be independently verified before deployment.
  sweeps: Object.freeze({
    foundation: {
      dead: '0x00000000000000000000000000000000f5700310',
      real: '0x4BdF98A58e0021B3836cca6E3883Ed65b5C04B91',
    },
    developers: {
      dead: '0x00000000000000000000000000000000f5700210',
      real: '0x9cE9d7a6Db19D6359Ddd426B99b31fB4e9f3bA47',
    },
    partnerships: {
      dead: '0x00000000000000000000000000000000f5700410',
      real: '0x6feE0211aC3Af4B911F31a885E437E4228facd8C',
    },
  }),
});

/** True only at the single activation block. */
function migrationActiveAt(policy, chainId, height) {
  if (policy.activationHeight === null || String(chainId) !== String(policy.chainId)) return false;
  if (!Number.isSafeInteger(policy.activationHeight) || policy.activationHeight <= 0 ||
    !Number.isSafeInteger(height) || height < 0) {
    throw new Error('invalid migration activation or block height');
  }
  return height === policy.activationHeight; // exactly one block
}

/**
 * Plan a one-time sweep for `key` at the activation block.
 *
 * @param {object} policy       TREASURY_MIGRATION
 * @param {number} chainId
 * @param {number} height       current block height
 * @param {string} key          allocation key (foundation/developers/partnerships)
 * @param {bigint} deadBalance  the dead wallet's current balance (read from EVM state)
 * @param {boolean} executed    whether this key was already swept (ledger guard)
 * @returns {Array<{address:string,amount:bigint,reason:string}>|null}
 *           balance deltas, or null if not active / already done / nothing to sweep.
 */
function planSweep(policy, chainId, height, key, deadBalance, executed) {
  if (!migrationActiveAt(policy, chainId, height)) return null;
  if (executed) return null; // exactly-once guard
  const sweep = policy.sweeps[key];
  if (!sweep) return null;
  const bal = BigInt(deadBalance ?? 0n);
  if (bal <= 0n) return null; // nothing stranded
  return [
    { address: sweep.dead, amount: -bal, reason: `dead-wallet-migration:${key}` },
    { address: sweep.real, amount: bal, reason: `dead-wallet-migration:${key}` },
  ];
}

module.exports = { TREASURY_MIGRATION, migrationActiveAt, planSweep };
