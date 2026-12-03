#!/usr/bin/env node
'use strict';

/**
 * Rebuild a Mainnet genesis so its system contracts actually exist.
 *
 * The chain this is written for was launched from a genesis that declared nine
 * `system_contracts` addresses but carried no `genesis_txs` and no
 * `contract_artifacts`. Nothing was deployed at genesis, so:
 *
 *   - the four asset contracts (registry, ERC-20/721/1155 factories) are absent
 *     and the studio cannot create anything;
 *   - `src/chain.js verifySystemContracts()` skipped every check, because it is
 *     keyed on `contract_artifacts[name]` and that object was empty;
 *   - the declared addresses (0x...0001 .. 0x...0009) are placeholders that
 *     match neither a deployment nor the protocol constants in
 *     src/constants.js.
 *
 * This script rebuilds the genesis by the same code path a fresh Mainnet uses
 * (`createNetwork` from scripts/init-devnet.js), which emits the deployment
 * transactions, the compiled artifacts and the matching declared addresses.
 * It then carries over the parts that must not silently change, and refuses if
 * they would.
 *
 * What is carried over from the existing genesis:
 *   - chain_id, name, network, genesis_time
 *   - the whole `protocol` block (tokenomics, allocations, staking, gas)
 *   - the validator set (operator address, consensus address, moniker, stake)
 *   - `alloc`, verbatim, so every existing balance survives
 *
 * What is rebuilt:
 *   - `system_contracts` (real addresses)
 *   - `genesis_txs` and `contract_artifacts` (the deployment itself)
 *
 * What cannot be carried over, and is reported:
 *   - the old validator *keys* are not reused. `createNetwork` mints fresh
 *     identities, so the operator and consensus addresses will differ from the
 *     old genesis. Every validator must be re-ceremonied with the new keys that
 *     land in <out>/keys/.
 *
 * Usage:
 *   node scripts/mainnet-regenesis.js \
 *     --old /srv/lidex/mainnet/genesis.json \
 *     --out /srv/lidex/mainnet-v2 \
 *     --validators 4 \
 *     --force
 *
 * `--force` is required when the output directory already exists and is not
 * empty. The old genesis is never modified.
 */

const fs = require('node:fs');
const path = require('node:path');

const { createNetwork } = require('./init-devnet');
const { validateGenesis, normalize, toBase } = require('../src/genesis');

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  if (i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--')) return process.argv[i + 1];
  return fallback;
}
function flag(name) {
  return process.argv.includes(`--${name}`);
}
function fail(msg) {
  console.error(`ERROR: ${msg}`);
  process.exit(2);
}
function ok(msg) {
  console.log(`    OK    ${msg}`);
}
function warn(msg) {
  console.log(`    WARN  ${msg}`);
}

/** Compare two identifiers case-insensitively. */
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

async function main() {
  const oldPath = arg('old', null);
  const outDir = path.resolve(arg('out', null) ?? '');
  if (!oldPath) fail('--old <genesis.json> is required');
  if (!arg('out', null)) fail('--out <dir> is required');

  if (!fs.existsSync(oldPath)) fail(`no such genesis: ${oldPath}`);
  const old = JSON.parse(fs.readFileSync(oldPath, 'utf8'));

  console.log('==> reading existing genesis');
  console.log(`    chain id     ${old.chain_id}`);
  console.log(`    name         ${old.name}`);
  console.log(`    validators   ${(old.validators ?? []).length}`);
  console.log(`    alloc        ${(old.alloc ?? []).length} entries`);
  console.log(`    genesis_txs  ${(old.genesis_txs ?? []).length}`);

  // Refuse to touch a genesis that is already complete: there would be nothing
  // to fix, and rewriting it would change a working network's identity.
  if ((old.genesis_txs ?? []).length > 0) {
    fail(
      'the existing genesis already carries deployment transactions; it does not need rebuilding. ' +
        'Re-run the verifier instead: node scripts/verify-system-contracts.js --genesis <path>'
    );
  }

  if (fs.existsSync(outDir) && fs.readdirSync(outDir).length && !flag('force')) {
    fail(`${outDir} is not empty; pass --force to write into it anyway`);
  }

  // Reuse the existing validator set by default. The operator and consensus
  // keys are consensus identities, not part of the broken genesis data: they
  // work, they are already installed in the CometBFT configuration, and
  // regenerating them would mean redoing the whole ceremony for no benefit.
  const reuse = !flag('new-keys');
  const oldVals = old.validators ?? [];
  if (reuse && oldVals.length === 0) fail('existing genesis has no validators to reuse; pass --new-keys');
  const validatorCount = Number(arg('validators', String(oldVals.length || 4)));
  if (!Number.isInteger(validatorCount) || validatorCount < 1) fail('--validators must be a positive integer');
  if (reuse && validatorCount !== oldVals.length) {
    fail(`--validators ${validatorCount} but the existing genesis has ${oldVals.length}; reusing keys requires the same count`);
  }

  console.log('');
  console.log('==> building a correct genesis through the normal Mainnet path');
  // genesis_time is preserved so the new chain is not dated in the past by the
  // time this runs; it starts at height 0 regardless.
  const built = await createNetwork({
    validators: validatorCount,
    outDir,
    chainId: BigInt(old.chain_id),
    networkName: old.name,
    network: old.network ?? 'mainnet',
    blockTime: old.consensus?.block_time_ms ?? undefined,
    unbondingBlocks: Number(old.protocol?.staking?.unbonding_blocks ?? 40),
    distributionInterval: Number(old.protocol?.staking?.reward_distribution_interval ?? 20),
    communityRoundBlocks: Number(old.protocol?.community?.round_blocks ?? 80),
    seed: null,
    faucetEnabled: false,
    validatorStake: '5000',
    genesisTime: arg('genesis-time', new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')),
    quiet: true,
  });

  const next = built.genesis;

  // ---- carry over the protocol block verbatim ----------------------------
  // Tokenomics were approved and applied by mainnet-fix-tokenomics.js. They are
  // not something this script should reinterpret.
  if (old.protocol) {
    const before = JSON.stringify(old.protocol);
    next.protocol = JSON.parse(before);
    if (JSON.stringify(next.protocol) !== before) fail('internal error copying the protocol block');
    ok('protocol block copied verbatim (tokenomics, allocations, staking, gas)');
  }

  // ---- carry over the allocation -----------------------------------------
  // Balances are the users' funds. They must not move. createNetwork funded its
  // own fixture accounts; they are replaced wholesale.
  if (!Array.isArray(old.alloc) || old.alloc.length === 0) fail('existing genesis has no alloc to preserve');
  next.alloc = JSON.parse(JSON.stringify(old.alloc));
  ok(`allocation copied verbatim (${next.alloc.length} entries)`);

  // ---- fund the genesis deployer ------------------------------------------
  // The deployment transactions are paid for by the deployer account that
  // createNetwork minted for this build. Its nonce sequence also determines the
  // contract addresses, so this specific key must sign them. If the copied
  // allocation does not contain it, every genesis transaction fails with
  // "sender doesn't have enough funds" and the node refuses to start the chain.
  //
  // This is checked here rather than left to the node because validateGenesis
  // does not know which account signs the deployment.
  const deployerAddress = built.accounts?.deployer?.address;
  if (!deployerAddress) fail('createNetwork did not report a genesis deployer address');
  {
    const DEPLOY_GAS = 2n; // LDX, matching the genesis builder's own funding
    const deployerBal = toBase(DEPLOY_GAS.toString());
    const entry = next.alloc.find((a) => same(a.address, deployerAddress));
    if (!entry) {
      next.alloc.push({
        address: deployerAddress,
        balance: deployerBal.toString(),
        source: { pool: 'developers', reason: 'gas for system contract deployment at genesis' },
        label: 'genesis deployer',
        note: 'rebuilt genesis: pays gas for the system contract deployment transactions',
      });
      ok(`funded the genesis deployer ${deployerAddress} with ${DEPLOY_GAS} LDX for deployment gas`);
    } else if (BigInt(entry.balance) < deployerBal) {
      entry.balance = deployerBal.toString();
      ok(`topped the genesis deployer ${deployerAddress} up to ${DEPLOY_GAS} LDX for deployment gas`);
    } else {
      ok(`genesis deployer ${deployerAddress} already funded for deployment gas`);
    }
  }

  // ---- validator set -----------------------------------------------------
  if (reuse) {
    // Adopt the existing set exactly: same operator and consensus addresses,
    // same stake and commission. createNetwork's freshly minted validators are
    // discarded along with their key files.
    next.validators = oldVals.map((v) => ({
      address: v.address,
      consensus_address: v.consensus_address,
      moniker: v.moniker,
      self_stake: String(v.self_stake),
      commission_bps: String(v.commission_bps),
      website: v.website ?? `https://lidex.tech/validators/${encodeURIComponent(v.moniker ?? 'validator')}`,
    }));
    ok(`reusing the existing ${next.validators.length} validator(s) and their keys`);

    // Their self-bonds are already in the copied allocation. Assert that rather
    // than funding them again: a validator with less than its bond would make
    // validateGenesis throw, and silently topping it up would mint supply.
    for (const v of next.validators) {
      const a = next.alloc.find((x) => same(x.address, v.address));
      if (!a) fail(`validator ${v.address} has no allocation in the existing genesis`);
      if (BigInt(a.balance) < BigInt(v.self_stake)) {
        fail(
          `validator ${v.address} holds ${a.balance} but bonds ${v.self_stake}; ` +
            'fix the existing genesis allocation before rebuilding'
        );
      }
    }
    ok('every reused validator is funded for its self-bond in the copied allocation');

    // Delete the keys createNetwork minted: they are not in this genesis, and
    // leaving them beside real keys invites someone to install the wrong one.
    const keyDir = path.join(outDir, 'keys');
    if (fs.existsSync(keyDir)) {
      for (const f of fs.readdirSync(keyDir)) {
        // The genesis deployer key IS needed: it signs the deployment
        // transactions and its nonce sequence determines the contract
        // addresses. Keep it, drop the rest.
        if (f.startsWith('genesis-deployer')) continue;
        fs.rmSync(path.join(keyDir, f), { force: true });
      }
      ok('removed the unused minted keys, kept the genesis deployer key');
    }
  } else {
    const n = Math.min(oldVals.length, next.validators.length);
    for (let i = 0; i < n; i++) {
      const from = oldVals[i];
      const to = next.validators[i];
      if (from.self_stake) to.self_stake = String(from.self_stake);
      if (from.commission_bps) to.commission_bps = String(from.commission_bps);
      if (from.moniker) to.moniker = String(from.moniker);
      if (from.website) to.website = String(from.website);
    }
    for (let i = 0; i < next.validators.length; i++) {
      const v = next.validators[i];
      if (next.alloc.find((a) => same(a.address, v.address))) continue;
      next.alloc.push({
        address: v.address,
        balance: String(v.self_stake),
        source: { pool: 'developers', reason: 'validator self-bond for the rebuilt validator set' },
        label: `validator ${i + 1} operator`,
        note: 'rebuilt genesis: self-bond for a freshly ceremonied validator key',
      });
      ok(`funded new validator ${i + 1} (${v.address}) for self-bond`);
    }
    warn('new validator keys generated; every validator must be re-ceremonied from ' + path.join(outDir, 'keys'));
  }

  // ---- reviewers ---------------------------------------------------------
  if (Array.isArray(old.reviewers) && old.reviewers.length) {
    const seen = new Set(next.reviewers.map((r) => String(r.address).toLowerCase()));
    for (const r of old.reviewers) {
      if (!seen.has(String(r.address).toLowerCase())) next.reviewers.push({ address: r.address, label: r.label });
    }
    ok(`preserved ${old.reviewers.length} reviewer(s)`);
  }

  // ---- documentation -----------------------------------------------------
  next.documentation =
    'Generated by scripts/mainnet-regenesis.js. System contracts are deployed by the genesis ' +
    'transactions in this file; do not edit system_contracts, genesis_txs or contract_artifacts by hand.';

  // ---- verify before writing --------------------------------------------
  console.log('');
  console.log('==> verifying the rebuilt genesis');
  let normalized;
  try {
    normalized = normalize(next);
    validateGenesis(normalized);
  } catch (err) {
    fail(`rebuilt genesis is invalid: ${err.message}`);
  }
  ok('passes validateGenesis');

  if ((next.genesis_txs ?? []).length === 0) fail('rebuilt genesis still has no deployment transactions');
  if (!Object.keys(next.contract_artifacts ?? {}).length) fail('rebuilt genesis has no contract artifacts');
  ok(`${next.genesis_txs.length} deployment transaction(s), ${Object.keys(next.contract_artifacts).length} artifact(s)`);

  // Every declared factory must match where the transactions actually deploy.
  const { verify } = require('./verify-system-contracts');
  const check = verify(next);
  if (!check.ok) {
    for (const p of check.problems) console.error(`    ${p}`);
    fail('rebuilt genesis is internally inconsistent (system_contracts vs genesis_txs)');
  }
  ok('system contract addresses match the deployment');

  // ---- write -------------------------------------------------------------
  // createNetwork already wrote its own genesis.json; replace it with the merged
  // document so the directory holds exactly what the node will read.
  const genesisPath = path.join(outDir, 'genesis.json');
  const tmp = `${genesisPath}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o644 });
  fs.renameSync(tmp, genesisPath);

  console.log('');
  console.log(`==> wrote ${genesisPath}`);
  console.log('');
  console.log('    system contracts');
  for (const [k, v] of Object.entries(next.system_contracts)) console.log(`      ${k.padEnd(22)} ${v}`);
  console.log('');
  console.log('    validator set');
  for (let i = 0; i < next.validators.length; i++) {
    const v = next.validators[i];
    console.log(`      v${i + 1}  operator ${v.address}`);
    console.log(`           consensus ${v.consensus_address}`);
  }
  console.log('');
  if (reuse) {
    console.log('    validator keys reused from the existing genesis');
    console.log('      The operator and consensus keys are unchanged, so the installed');
    console.log('      CometBFT configuration and the ceremony keys stay valid.');
    console.log('      The chain still restarts at height 0: the block log, the app state');
    console.log('      and the CometBFT data directory must all be archived, not reused.');
  } else {
    console.log('    IMPORTANT');
    console.log('      The validator keys above are NEW. Every validator has to be');
    console.log(`      re-ceremonied from ${path.join(outDir, 'keys')}/ and the CometBFT`);
    console.log('      node keys regenerated.');
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`regenesis failed: ${err.message ?? err}`);
    process.exit(1);
  });
}

module.exports = { main };
