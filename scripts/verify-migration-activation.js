'use strict';
/**
 * Phase 5 — Post-activation verification for the dead-wallet migration.
 *
 * READ-ONLY. Queries the live chain via JSON-RPC and performs NO transactions
 * or chain changes. Run after the activation block to confirm the sweep
 * succeeded and the safety properties hold.
 *
 * Checks:
 *   - every dead wallet is at 0
 *   - the foundation real wallet received a non-zero swept amount
 *   - fs_supplyAudit passes (conservation: minted - burned == sum of balances)
 *   - migrationExecuted.foundation is true in the supply report
 *
 * Usage:
 *   node scripts/verify-migration-activation.js [rpcUrl]
 * Default rpcUrl: https://rpc.lidex.tech
 */

const RPC_URL = process.argv[2] || 'https://rpc.lidex.tech';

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

async function main() {
  console.log(`RPC: ${RPC_URL}\nVerifying post-activation state (read-only)...\n`);
  const supply = await rpc('fs_supply');
  const height = Number(supply.height);
  const audit = await rpc('fs_supplyAudit');

  console.log(`Height: ${height}`);
  console.log(`Conservation audit: ${audit.ok ? 'OK' : 'FAIL'} ` +
    `(onchain=${coins(audit.onchainTotal)} ledger=${coins(audit.ledgerTotal)})`);

  let pass = audit.ok;
  const deadBalances = {};
  console.log('\n=== Dead wallets (must be 0 after activation) ===');
  console.log('Allocation     Address                              Balance');
  console.log('-'.repeat(78));
  for (const [key, addr] of Object.entries(DEAD_WALLETS)) {
    const bal = await balance(addr);
    deadBalances[key] = bal;
    const ok = bal === 0n;
    if (!ok) pass = false;
    console.log(key.padEnd(14), addr, coins(bal), ok ? 'OK' : 'NOT ZERO');
  }

  const realBalances = {};
  console.log('\n=== Real wallets (foundation must be credited) ===');
  console.log('Allocation     Address                              Balance');
  console.log('-'.repeat(78));
  for (const [key, addr] of Object.entries(REAL_WALLETS)) {
    const bal = await balance(addr);
    realBalances[key] = bal;
    console.log(key.padEnd(14), addr, coins(bal));
  }

  const foundationReal = realBalances.foundation;
  if (foundationReal <= 0n) {
    console.log('\nNOTE: foundation real wallet is 0 — sweep may not have fired.');
    pass = false;
  }

  console.log('\n=== migrationExecuted flag ===');
  const executed = supply.migrationExecuted ?? {};
  console.log(JSON.stringify(executed));
  if (executed.foundation !== true) {
    console.log('NOTE: migrationExecuted.foundation is not true — sweep may not have fired.');
    pass = false;
  }

  console.log('\n=== Verdict ===');
  if (pass) {
    console.log('PASS — dead wallets drained, foundation real wallet credited, conservation holds.');
  } else {
    console.log('FAIL — one or more post-activation checks failed. STOP and investigate.');
  }
  console.log('\n=== JSON summary ===');
  console.log(JSON.stringify({
    height,
    conservationOk: audit.ok,
    deadWallets: Object.fromEntries(Object.entries(deadBalances).map(([k, v]) => [k, v.toString()])),
    realWallets: Object.fromEntries(Object.entries(realBalances).map(([k, v]) => [k, v.toString()])),
    migrationExecuted: executed,
    pass,
  }, null, 2));
}

main().catch((err) => {
  console.error('\nVerification failed:', err.message);
  console.error('Check that the RPC endpoint is reachable from where you ran this script.');
  process.exit(1);
});
