#!/usr/bin/env node
'use strict';
/**
 * Rebuild a LIDEX Mainnet genesis with the APPROVED tokenomics, preserving
 * every existing identity.
 *
 * Why this exists
 * ---------------
 * A genesis produced outside this repository can carry allocation shares that
 * do not fit the approved issuance budget, and the protocol validator then
 * refuses to boot it:
 *
 *   genesis is invalid:
 *     - allocation developers is genesis-locked but larger than the initial issuance budget
 *
 * scripts/init-mainnet.js cannot fix that: it mints fresh random keys, which
 * would replace the approved validator operator addresses. This tool changes
 * ONLY the tokenomics parameters and keeps everything identity-bearing intact.
 *
 * Preserved verbatim:
 *   - chain_id, name, network, genesis_time
 *   - validators[]  (operator address, consensus_address, moniker, self_stake, commission_bps)
 *   - alloc[]       (every balance and its pool source)
 *   - reviewers[], system_contracts, genesis_txs, contract_artifacts
 *   - all other protocol parameters (gas, staking, community, rewards, consensus)
 *
 * Replaced from src/constants.js (the approved model):
 *   - protocol.max_supply
 *   - protocol.initial_issuance
 *   - protocol.allocations
 *
 * The result is validated with the same validator the node runs before it is
 * written. Nothing is overwritten: output goes to a new path.
 *
 * Usage:
 *   node scripts/mainnet-fix-tokenomics.js \
 *     --genesis /srv/lidex/mainnet/genesis.json \
 *     --out /srv/lidex/mainnet/genesis.approved.json
 */

const fs = require('node:fs');
const path = require('node:path');

const { COIN, CHAIN, STAKING } = require('../src/constants');
const { loadGenesis, validateGenesis, normalize, serializedAllocations, genesisHash } = require('../src/genesis');

function arg(name, fallback = null) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : fallback;
}

function ldx(v) {
  return (BigInt(v) / 10n ** 18n).toString();
}

function main() {
  const genesisPath = arg('genesis');
  const outPath = arg('out');
  if (!genesisPath || !outPath) {
    throw new Error('--genesis <existing genesis.json> and --out <new path> are required');
  }
  if (path.resolve(genesisPath) === path.resolve(outPath)) {
    throw new Error('refusing to overwrite the existing genesis; use a new --out path');
  }
  if (fs.existsSync(outPath)) {
    throw new Error(`refusing to replace existing ${outPath}; move it aside first`);
  }

  const raw = JSON.parse(fs.readFileSync(genesisPath, 'utf8'));

  if (String(raw.chain_id) !== String(CHAIN.chainId)) {
    throw new Error(
      `genesis chain_id ${raw.chain_id} is not the approved Mainnet id ${CHAIN.chainId}; refusing to rebuild`
    );
  }
  if (raw.network !== 'mainnet') {
    throw new Error(`genesis network is ${raw.network}, expected mainnet`);
  }
  if (!Array.isArray(raw.validators) || !raw.validators.length) {
    throw new Error('existing genesis has no validators[]; nothing to preserve');
  }

  // ---------------------------------------------------------------- report
  const oldMaxSupply = raw.protocol?.max_supply;
  const oldIssuance = raw.protocol?.initial_issuance;
  console.log('BEFORE');
  console.log(`  max_supply        ${oldMaxSupply ? ldx(oldMaxSupply) + ' LDX' : 'missing'}`);
  console.log(`  initial_issuance  ${oldIssuance ? ldx(oldIssuance) + ' LDX' : 'missing'}`);
  for (const [k, v] of Object.entries(raw.protocol?.allocations ?? {})) {
    const amt = oldMaxSupply ? (BigInt(oldMaxSupply) * BigInt(v.share_bps)) / 10000n : 0n;
    console.log(`  ${k.padEnd(16)} ${String(v.share_bps).padStart(5)}bps  ${ldx(amt).padStart(12)} LDX  ${v.issuance}`);
  }

  // ------------------------------------------------------- approved values
  const approved = {
    max_supply: COIN.maxSupply.toString(),
    initial_issuance: COIN.initialIssuance.toString(),
    allocations: serializedAllocations(),
  };

  console.log('');
  console.log('REPLACING WITH THE APPROVED MODEL');
  console.log(`  max_supply        ${ldx(approved.max_supply)} LDX`);
  console.log(`  initial_issuance  ${ldx(approved.initial_issuance)} LDX`);
  let locked = 0n;
  for (const [k, v] of Object.entries(approved.allocations)) {
    const amt = (COIN.maxSupply * BigInt(v.share_bps)) / 10000n;
    if (v.issuance === 'genesis-locked') locked += amt;
    console.log(`  ${k.padEnd(16)} ${String(v.share_bps).padStart(5)}bps  ${ldx(amt).padStart(12)} LDX  ${v.issuance}`);
  }
  console.log(`  genesis-locked total ${ldx(locked)} LDX  (budget ${ldx(COIN.initialIssuance)} LDX)`);

  // --------------------------------------------------------- build output
  const next = {
    ...raw,
    protocol: {
      ...raw.protocol,
      max_supply: approved.max_supply,
      initial_issuance: approved.initial_issuance,
      allocations: approved.allocations,
    },
  };

  // Every alloc must still trace to a pool that exists in the approved model,
  // otherwise the node rejects the file for a different reason.
  const problems = [];
  const allocs = next.alloc ?? [];
  let releaseTotal = 0n;
  for (const a of allocs) {
    const bal = BigInt(a.balance ?? 0);
    releaseTotal += bal;
    if (a.source?.pool && !approved.allocations[a.source.pool]) {
      problems.push(`alloc ${a.address} sources from pool "${a.source.pool}" which is not in the approved model`);
    }
  }
  if (releaseTotal > locked) {
    problems.push(
      `genesis releases total ${ldx(releaseTotal)} LDX but only ${ldx(locked)} LDX is genesis-locked`
    );
  }

  // Every validator needs its self-bond present in alloc.
  for (const v of next.validators) {
    const alloc = allocs.find((a) => String(a.address).toLowerCase() === String(v.address).toLowerCase());
    if (!alloc) {
      problems.push(`validator ${v.address} has no genesis alloc entry to cover its self-bond`);
    } else if (BigInt(alloc.balance) < BigInt(v.self_stake ?? 0)) {
      problems.push(
        `validator ${v.address} alloc ${ldx(alloc.balance)} LDX is below its self-bond ${ldx(v.self_stake)} LDX`
      );
    }
    if (BigInt(v.self_stake ?? 0) < STAKING.minSelfStake) {
      problems.push(`validator ${v.address} self-bond is below the ${ldx(STAKING.minSelfStake)} LDX minimum`);
    }
  }

  if (problems.length) {
    console.error('');
    console.error('CANNOT REBUILD — these need resolving first:');
    for (const p of problems) console.error(`  - ${p}`);
    process.exit(1);
  }

  // -------------------------------------------------- validate, then write
  // validateGenesis throws on the first failing document, so catch it and
  // print the messages verbatim rather than guessing at a return shape.
  try {
    validateGenesis(normalize(next));
  } catch (error) {
    console.error('');
    console.error('CANNOT REBUILD — the result still fails the protocol validator:');
    for (const line of String(error.message).split('\n')) console.error(`  ${line}`);
    process.exit(1);
  }

  // Belt and braces: load it through the exact path the node uses.
  let loaded;
  const tmp = `${outPath}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o644 });
  try {
    loaded = loadGenesis(tmp);
  } catch (error) {
    fs.unlinkSync(tmp);
    console.error('');
    console.error(`CANNOT REBUILD — loadGenesis rejected the result: ${error.message}`);
    process.exit(1);
  }
  fs.renameSync(tmp, outPath);

  console.log('');
  console.log('PRESERVED');
  for (const v of loaded.validators) {
    console.log(`  ${String(v.moniker).padEnd(14)} operator ${v.address}  consensus ${v.consensus_address}  self-bond ${ldx(v.self_stake)} LDX`);
  }
  console.log(`  alloc entries     ${allocs.length}`);
  console.log(`  genesis releases  ${ldx(releaseTotal)} LDX`);
  console.log('');
  console.log(`WROTE ${outPath}`);
  console.log(`genesis hash  ${genesisHash(loaded)}`);
  console.log('');
  console.log('Next: rebuild the CometBFT genesis and app map from this file, then preflight.');
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(`mainnet-fix-tokenomics failed: ${error.message}`);
    process.exit(1);
  }
}

module.exports = { main };
