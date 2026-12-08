#!/usr/bin/env node
'use strict';

/**
 * Read-only vesting and allocation report for LIDEX mainnet.
 *
 * Answers one question: how much LDX sits in each protocol module, and how long
 * until the locked allocations become releasable. It uses only public JSON-RPC
 * over HTTPS, never a private key, and never touches a validator host.
 *
 *   node scripts/vesting-report.js
 *   node scripts/vesting-report.js --rpc https://rpc.lidex.tech
 *
 * Why fs_rewards and not a balance scan: developer, foundation and partnership
 * allocations are minted into the vesting module at genesis and released only by
 * protocol rules, so the module balance is the authoritative figure. Reading
 * individual "allocation wallets" would be reading addresses that hold nothing.
 */

const RPC = (() => {
  const i = process.argv.indexOf('--rpc');
  return i > -1 ? process.argv[i + 1] : 'https://rpc.lidex.tech';
})();

// Mirrors src/constants.js ALLOCATIONS. Kept here as a literal because this
// script must run without the app's dependencies; tests/ checks the two agree.
const ALLOCATIONS = [
  { key: 'community', label: 'Community participation', shareBps: 3500n, issuance: 'genesis-locked', cliffBlocks: 0, vestingBlocks: 0 },
  { key: 'validator', label: 'Validator security and rewards', shareBps: 2500n, issuance: 'protocol-pool', cliffBlocks: 0, vestingBlocks: 0 },
  { key: 'developers', label: 'Developers and ecosystem', shareBps: 1500n, issuance: 'genesis-locked', cliffBlocks: 1_051_200, vestingBlocks: 2_102_400 },
  { key: 'foundation', label: 'Foundation and network operations', shareBps: 1000n, issuance: 'genesis-locked', cliffBlocks: 525_600, vestingBlocks: 2_102_400 },
  { key: 'partnerships', label: 'Partnerships and ecosystem reserve', shareBps: 1500n, issuance: 'genesis-locked', cliffBlocks: 1_051_200, vestingBlocks: 3_153_600 },
];

const UNIT = 10n ** 18n;
const MAX_SUPPLY = 100_000_000n * UNIT;
const BLOCK_SECONDS = 1.5;

let id = 0;
async function call(method, params = []) {
  id += 1;
  const res = await fetch(RPC, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
  });
  if (!res.ok) throw new Error(`${method}: HTTP ${res.status}`);
  const body = await res.json();
  if (body.error) throw new Error(`${method}: ${body.error.message}`);
  return body.result;
}

function ldx(wei) {
  const v = BigInt(wei);
  const whole = v / UNIT;
  const frac = (v % UNIT).toString().padStart(18, '0').slice(0, 4).replace(/0+$/, '');
  return `${whole.toLocaleString('en-US')}${frac ? `.${frac}` : ''}`;
}

function blocksToDuration(blocks) {
  if (blocks <= 0n) return 'passed';
  const seconds = Number(blocks) * BLOCK_SECONDS;
  const days = seconds / 86400;
  if (days < 1) return `${(seconds / 3600).toFixed(1)} hours`;
  if (days < 60) return `${days.toFixed(1)} days`;
  return `${(days / 30.44).toFixed(1)} months`;
}

async function main() {
  console.log(`LIDEX vesting report`);
  console.log(`rpc: ${RPC}`);
  console.log('');

  const [chainId, blockNumber] = await Promise.all([
    call('eth_chainId'),
    call('eth_blockNumber'),
  ]);
  const height = BigInt(blockNumber);
  console.log(`chain id:  ${parseInt(chainId, 16)} (${chainId})`);
  console.log(`height:    ${height.toLocaleString('en-US')}`);
  console.log('');

  // fs_rewards is the app's own module-balance report.
  let rewards;
  try {
    rewards = await call('fs_rewards');
  } catch (e) {
    console.error(`fs_rewards unavailable: ${e.message}`);
    console.error('This endpoint may be restricted on the public RPC.');
    process.exitCode = 1;
    return;
  }

  const moduleBalance = {
    vesting: rewards.vesting,
    communityPool: rewards.communityPool,
    validatorPool: rewards.validatorPool,
    feeCollector: rewards.feeCollector,
  };

  console.log('protocol modules (no private key exists for any of these)');
  console.log('─'.repeat(72));
  for (const [name, wei] of Object.entries(moduleBalance)) {
    console.log(`  ${name.padEnd(16)} ${ldx(wei).padStart(18)} LDX`);
  }
  console.log('');

  console.log('allocation schedule');
  console.log('─'.repeat(72));
  console.log(`  ${'allocation'.padEnd(22)} ${'share'.padStart(8)} ${'amount'.padStart(16)}  releasable`);
  for (const a of ALLOCATIONS) {
    const amount = (MAX_SUPPLY * a.shareBps) / 10000n;
    let releasable;
    if (a.issuance === 'protocol-pool') {
      releasable = 'paid per round';
    } else if (a.cliffBlocks === 0 && a.vestingBlocks === 0) {
      releasable = 'at genesis';
    } else {
      const cliffEnd = BigInt(a.cliffBlocks);
      const end = BigInt(a.cliffBlocks + a.vestingBlocks);
      if (height < cliffEnd) {
        releasable = `cliff in ${blocksToDuration(cliffEnd - height)}`;
      } else if (height < end) {
        const done = Number(height - cliffEnd) / Number(end - cliffEnd);
        releasable = `vesting ${(done * 100).toFixed(1)}%`;
      } else {
        releasable = 'fully vested';
      }
    }
    console.log(
      `  ${a.label.slice(0, 22).padEnd(22)} ${(Number(a.shareBps) / 100).toFixed(0).padStart(7)}% ${ldx(amount).padStart(16)}  ${releasable}`,
    );
  }
  console.log('');

  // How much of the vesting module is the developer share, and what part of it
  // has vested? The module holds dev + foundation + partnerships together.
  const lockedShares = ALLOCATIONS.filter((a) => a.issuance === 'genesis-locked' && a.cliffBlocks > 0);
  const lockedTotal = lockedShares.reduce((s, a) => s + (MAX_SUPPLY * a.shareBps) / 10000n, 0n);
  const held = BigInt(moduleBalance.vesting);
  console.log('vesting module reconciliation');
  console.log('─'.repeat(72));
  console.log(`  scheduled locked total   ${ldx(lockedTotal).padStart(18)} LDX`);
  console.log(`  actually held by module  ${ldx(held).padStart(18)} LDX`);
  const diff = held - lockedTotal;
  console.log(`  difference               ${ldx(diff).padStart(18)} LDX`);
  if (diff === 0n) {
    console.log('  → matches the schedule exactly; nothing has been released yet.');
  } else if (diff < 0n) {
    console.log('  → less than scheduled: some allocation has already been released.');
  } else {
    console.log('  → more than scheduled: check for grants paid into the module.');
  }
  console.log('');

  console.log('supply');
  console.log('─'.repeat(72));
  try {
    const supply = await call('fs_supply');
    for (const [k, v] of Object.entries(supply)) {
      if (typeof v === 'string' && /^\d+$/.test(v) && v.length > 8) {
        console.log(`  ${k.padEnd(24)} ${ldx(v).padStart(18)} LDX`);
      } else if (typeof v !== 'object') {
        console.log(`  ${k.padEnd(24)} ${String(v)}`);
      }
    }
  } catch (e) {
    console.log(`  unavailable: ${e.message}`);
  }

  console.log('');
  console.log('note: these modules are protocol-controlled. Coins leave them only through');
  console.log('      vesting rules executed by every validator, which is why no key exists.');
}

main().catch((e) => {
  console.error(`FAILED: ${e.message}`);
  process.exitCode = 1;
});
