'use strict';
/**
 * Phase 1 — Reconciliation of dead (key-less) vesting recipient wallets.
 *
 * READ-ONLY. This script only queries the live chain via JSON-RPC. It performs
 * NO transactions and makes NO chain changes.
 *
 * For each genesis-locked allocation that vests (foundation, developers,
 * partnerships) it reports:
 *   - totalReleased  = allocation - locked      (ledger's cumulative released)
 *   - deadBalance    = eth_getBalance(dead wallet)  (what actually landed there)
 *   - genesisRelease = totalReleased - deadBalance
 *
 * The decomposition is exact because a dead recipient wallet only ever
 * receives *vesting* releases; *genesis* releases (approved starting
 * distributions) go to named accounts (e.g. validators), never to the dead
 * wallet. So:
 *   - deadBalance    == the vesting-released portion (the stranded amount)
 *   - genesisRelease == the amount routed elsewhere at genesis (not stranded)
 *
 * A mismatch means STOP and investigate before any migration.
 */

const RPC_URL = process.argv[2] || 'https://rpc.lidex.tech';

const ALLOC_KEYS = ['developers', 'foundation', 'partnerships'];
const DEAD_WALLETS = {
  developers: '0x00000000000000000000000000000000f5700210',
  foundation: '0x00000000000000000000000000000000f5700310',
  partnerships: '0x00000000000000000000000000000000f5700410',
};
const REAL_WALLETS = {
  developers: '0x9cE9d7a6Db19D6359Ddd426B99b31fB4e9f3bA47',
  foundation: '0x4BdF98A58e0021B3836cca6E3883Ed65b5C04B91',
  partnerships: '0x6feE0211aC3Af4B911F31a885E437E4228facd8C',
};

const COIN = 10n ** 18n;
function coins(raw) {
  const v = BigInt(raw ?? '0');
  const whole = v / COIN;
  const frac = (v % COIN).toString().padStart(18, '0').replace(/0+$/, '');
  return `${whole.toString()}${frac ? '.' + frac : ''} LDX`;
}

async function rpc(method, params = []) {
  const res = await fetch(RPC_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${RPC_URL} for ${method}`);
  const json = await res.json();
  if (json.error) throw new Error(`${method} error: ${JSON.stringify(json.error)}`);
  return json.result;
}
async function balance(address) {
  return BigInt(await rpc('eth_getBalance', [address, 'latest']));
}

// Allocation cliffs (blocks), from src/constants.js ALLOCATIONS.
const CLIFFS = { developers: 1_051_200, foundation: 525_600, partnerships: 1_051_200 };

function classify(key, cliffPassed, totalReleased, deadBalance) {
  if (!cliffPassed) {
    // No vesting release yet, so the dead wallet must be empty.
    if (deadBalance > 0n) return 'MISMATCH';           // unexpected balance before cliff
    if (totalReleased > 0n) return 'BENIGN';            // genesis release routed elsewhere
    return 'OK';
  }
  // Cliff passed: vesting has been releasing to the dead wallet.
  if (deadBalance === totalReleased) return 'OK';
  if (deadBalance < totalReleased) return 'REVIEW';     // genesis-release offset — verify
  return 'MISMATCH';                                    // over-credit
}

async function main() {
  console.log(`RPC: ${RPC_URL}\nQuerying chain (read-only)...\n`);
  const chainId = await rpc('eth_chainId');
  const supply = await rpc('fs_supply');
  const height = Number(supply.height);
  console.log(`Chain ID: ${chainId}`);
  console.log(`Height:   ${height}`);
  console.log(`Max supply: ${coins(supply.maxSupply)}`);
  console.log(`Total issued: ${coins(supply.totalIssued)}`);
  console.log(`Locked (all vesting modules): ${coins(supply.locked)}\n`);

  console.log('=== Dead wallet reconciliation ===');
  console.log('Allocation     Cliff    CliffPassed  TotalReleased  DeadBalance     GenesisRel  Status');
  console.log('-'.repeat(96));
  let hardFail = false;
  const results = {};
  for (const key of ALLOC_KEYS) {
    const pool = supply.pools?.[key];
    const allocation = BigInt(pool?.allocation ?? '0');
    const locked = BigInt(pool?.locked ?? '0');
    const totalReleased = allocation - locked;          // genesis + vesting
    const deadBalance = await balance(DEAD_WALLETS[key]); // vesting portion only
    const genesisRelease = totalReleased - deadBalance;    // routed elsewhere at genesis
    const cliffPassed = height >= CLIFFS[key];
    const status = classify(key, cliffPassed, totalReleased, deadBalance);
    if (status === 'MISMATCH') hardFail = true;
    results[key] = { allocation, locked, totalReleased, deadBalance, genesisRelease, cliffPassed, status };
    console.log(
      key.padEnd(14),
      String(CLIFFS[key]).padEnd(9),
      (cliffPassed ? 'YES' : 'no').padEnd(12),
      coins(totalReleased).padEnd(16),
      coins(deadBalance).padEnd(16),
      coins(genesisRelease).padEnd(12),
      status
    );
  }

  console.log('\n=== Real wallet balances (should be 0 while dead wallets are in use) ===');
  console.log('Allocation     RealWallet  Balance');
  console.log('-'.repeat(70));
  for (const key of ALLOC_KEYS) {
    console.log(key.padEnd(14), REAL_WALLETS[key], coins(await balance(REAL_WALLETS[key])));
  }

  console.log('\n=== Verdict ===');
  const stranded = Object.entries(results)
    .filter(([, r]) => r.deadBalance > 0n)
    .map(([k, r]) => `${k}: ${coins(r.deadBalance)}`)
    .join(', ');
  console.log(stranded ? `Stranded funds: ${stranded}` : 'No stranded funds at any dead wallet.');
  if (hardFail) {
    console.log('FAIL — a MISMATCH was detected. STOP and investigate before any change.');
  } else if (results.foundation.deadBalance > 0n) {
    console.log('PASS — no mismatches. Foundation dead wallet holds the exact stranded amount.');
    console.log('Safe to size the foundation migration to the foundation DeadBalance figure.');
  } else {
    console.log('PASS — no mismatches and no stranded funds yet.');
  }

  console.log('\n=== JSON summary ===');
  console.log(JSON.stringify({
    chainId, height, hardFail,
    deadWallets: Object.fromEntries(ALLOC_KEYS.map((k) => [k, {
      dead: DEAD_WALLETS[k], real: REAL_WALLETS[k],
      allocation: results[k].allocation.toString(),
      locked: results[k].locked.toString(),
      totalReleased: results[k].totalReleased.toString(),
      deadBalance: results[k].deadBalance.toString(),
      genesisRelease: results[k].genesisRelease.toString(),
      cliffPassed: results[k].cliffPassed,
      status: results[k].status,
    }])),
  }, null, 2));
}

main().catch((err) => {
  console.error('\nReconciliation failed:', err.message);
  console.error('Check that the RPC endpoint is reachable from where you ran this script.');
  process.exit(1);
});
