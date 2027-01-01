'use strict';

// Consensus change proposal, ACTIVATION BUILD. Activates at a pre-announced,
// coordinated network height; does NOTHING before it. Never change the
// activation height without an independently reviewed, coordinated validator
// rollout (see docs/TREASURY-MIGRATION-ACTIVATION-RUNBOOK.md).
// This policy is compiled into the software, not supplied by operator config.
const TREASURY_ROUTING = Object.freeze({
  chainId: 72122,
  // ACTIVATION BUILD — same coordinated rollout height as the migration, so
  // the activation block's vesting release is redirected to the real wallet
  // and no residue strands after the sweep.
  activationHeight: 651765,
  // Foundation-only cliff override; applies once routing is active (post-activation).
  foundationCliffBlocks: 250000,
  recipients: Object.freeze({
    developers: '0x9cE9d7a6Db19D6359Ddd426B99b31fB4e9f3bA47',
    foundation: '0x4BdF98A58e0021B3836cca6E3883Ed65b5C04B91',
    partnerships: '0x6feE0211aC3Af4B911F31a885E437E4228facd8C',
  }),
});

// Exported separately so tests can exercise hypothetical activation without
// making the actual consensus policy mutable or accepting runtime settings.
function policyIsActive(policy, chainId, height) {
  if (policy.activationHeight === null || String(chainId) !== String(policy.chainId)) return false;
  if (!Number.isSafeInteger(policy.activationHeight) || policy.activationHeight <= 0 ||
      !Number.isSafeInteger(height) || height < 0) {
    throw new Error('invalid treasury routing activation or block height');
  }
  return height >= policy.activationHeight;
}

function resolveTreasuryRecipient(policy, chainId, height, key, legacyAddress) {
  if (!policyIsActive(policy, chainId, height) || !Object.hasOwn(policy.recipients, key)) return legacyAddress;
  return policy.recipients[key];
}

// Only the foundation cliff changes; the allocation and vesting formula remain
// the genesis values. Never postpone a cliff that is already earlier.
function resolveFoundationVesting(policy, chainId, height, key, config) {
  if (key !== 'foundation' || !policyIsActive(policy, chainId, height)) return config;
  if (!Number.isSafeInteger(policy.foundationCliffBlocks) || policy.foundationCliffBlocks <= 0) {
    throw new Error('invalid proposed foundation cliff');
  }
  if (config.cliffBlocks == null) return config;
  if (!Number.isSafeInteger(config.cliffBlocks) || config.cliffBlocks < 0) throw new Error('invalid foundation cliff');
  if (config.cliffBlocks <= policy.foundationCliffBlocks) return config;
  return { ...config, cliffBlocks: policy.foundationCliffBlocks };
}

module.exports = { TREASURY_ROUTING, resolveTreasuryRecipient, resolveFoundationVesting };
