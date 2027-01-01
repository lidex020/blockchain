#!/usr/bin/env node
'use strict';

/**
 * Verify that a genesis document's `system_contracts` actually point at deployed
 * contracts.
 *
 * The system asset contracts (asset registry, ERC-20/721/1155 factories) are
 * deployed by the genesis transactions, so their addresses are not free
 * choices: they are CREATE addresses derived from the deployer account and its
 * nonce sequence. A genesis that declares a different address than the one the
 * deployment actually produces is self-inconsistent -- the network comes up
 * fine, the contracts exist, and nothing can reach them.
 *
 * The protocol module and pools are different: they are native escrow accounts
 * handled by src/protocol.js, not EVM contracts, and their addresses are fixed
 * constants in src/constants.js. Nothing is deployed there and `eth_getCode`
 * correctly returns empty. They must still match the constants, because that is
 * where the protocol layer looks for system calls; a transaction sent to any
 * other address is silently ignored by the protocol and the value is stranded.
 *
 * Usage:
 *   node scripts/verify-system-contracts.js --genesis <path>
 *   node scripts/verify-system-contracts.js --genesis <path> --json
 */

const fs = require('node:fs');
const path = require('node:path');

const { ethers } = require('ethers');
const { SYSTEM } = require('../src/constants');

/** The five pool/module addresses, which are constants rather than deployments. */
const NATIVE = {
  protocol_module: SYSTEM.moduleAddress,
  community_pool: SYSTEM.communityPoolAddress,
  validator_reward_pool: SYSTEM.validatorPoolAddress,
  vesting: SYSTEM.vestingAddress,
  fee_collector: SYSTEM.feeCollectorAddress,
};

/** The four contracts the genesis transactions deploy, in deployment order. */
const FACTORIES = ['asset_registry', 'erc20_factory', 'erc721_factory', 'erc1155_factory'];

function parseArgs(argv) {
  const out = { genesis: null, json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--genesis') out.genesis = argv[++i];
    else if (a === '--json') out.json = true;
    else if (a === '-h' || a === '--help') {
      console.log('usage: verify-system-contracts.js --genesis <path> [--json]');
      process.exit(0);
    } else {
      console.error(`unknown argument: ${a}`);
      process.exit(2);
    }
  }
  if (!out.genesis) {
    console.error('usage: verify-system-contracts.js --genesis <path> [--json]');
    process.exit(2);
  }
  return out;
}

/**
 * Recover the addresses the genesis transactions deploy to, by replaying the
 * CREATE derivation: each deployment from a sender starts at nonce 0 and
 * increments. Contracts created with `to: null` land at CREATE(sender, nonce).
 */
function deployedAddresses(genesisTxs) {
  const created = [];
  for (const raw of genesisTxs) {
    const tx = ethers.Transaction.from(raw);
    const from = tx.from;
    if (!from) continue;
    const address = tx.to ? tx.to : ethers.getCreateAddress({ from, nonce: tx.nonce });
    created.push({ from, nonce: tx.nonce, isCreate: !tx.to, address });
  }
  return created;
}

function verify(genesis) {
  const declared = genesis.system_contracts ?? {};
  const problems = [];
  const rows = [];

  const txs = genesis.genesis_txs ?? [];
  const created = deployedAddresses(txs);
  const creates = created.filter((c) => c.isCreate).map((c) => c.address);
  const artifacts = Object.keys(genesis.contract_artifacts ?? {});

  if (txs.length === 0) {
    problems.push(
      'genesis has no genesis_txs, so the system asset contracts are not deployed by it. ' +
        'Nothing exists at any declared factory address and asset creation cannot work.'
    );
  } else if (creates.length === 0) {
    problems.push('genesis_txs contain no contract-creation transactions (every tx has a recipient).');
  } else if (artifacts.length === 0) {
    problems.push('genesis_txs deploy contracts but no contract_artifacts are present to verify the code against.');
  }

  for (const name of FACTORIES) {
    const want = String(declared[name] ?? '').toLowerCase();
    // Match by position in the creation sequence; the deployer's nonce order is
    // the deployment order the genesis builder used.
    const idx = FACTORIES.indexOf(name);
    const got = creates[idx] ? String(creates[idx]).toLowerCase() : null;

    let status;
    if (!want) status = 'missing';
    else if (!got) status = 'no-deployment';
    else if (want === got) status = 'ok';
    else status = 'mismatch';

    if (status === 'mismatch') {
      problems.push(
        `${name} declares ${declared[name]} but the genesis transactions deploy it at ${creates[idx]}. ` +
          `Calls sent to the declared address reach an empty account: the EVM accepts the transfer, ` +
          `returns success, and no contract runs.`
      );
    } else if (status === 'missing') {
      problems.push(`${name} is not declared in system_contracts.`);
    }

    rows.push({ name, kind: 'deployed', declared: declared[name] ?? null, actual: creates[idx] ?? null, status });
  }

  for (const [name, expected] of Object.entries(NATIVE)) {
    const want = String(declared[name] ?? '').toLowerCase();
    const exp = String(expected).toLowerCase();
    let status;
    if (!want) status = 'missing';
    else if (want === exp) status = 'ok';
    else status = 'mismatch';

    if (status === 'mismatch') {
      problems.push(
        `${name} declares ${declared[name]} but the protocol layer only recognises ${expected}. ` +
          `This account has no code by design (it is a native escrow, not a contract), so a transaction ` +
          `sent to the declared address is processed by the EVM as a plain transfer, ignored by the ` +
          `protocol, and the value is stranded with no way to recover it.`
      );
    } else if (status === 'missing') {
      problems.push(`${name} is not declared in system_contracts.`);
    }

    rows.push({ name, kind: 'native', declared: declared[name] ?? null, actual: expected, status });
  }

  return { ok: problems.length === 0, rows, problems, genesisTxs: txs.length, created };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  let genesis;
  try {
    genesis = JSON.parse(fs.readFileSync(path.resolve(args.genesis), 'utf8'));
  } catch (err) {
    console.error(`cannot read genesis ${args.genesis}: ${err.message}`);
    process.exit(2);
  }

  const result = verify(genesis);

  if (args.json) {
    console.log(JSON.stringify(result, null, 2));
    process.exit(result.ok ? 0 : 1);
  }

  console.log(`genesis   ${path.resolve(args.genesis)}`);
  console.log(`chain     ${genesis.chain_id} (${genesis.name})`);
  console.log(`txs       ${result.genesisTxs} genesis transaction(s)`);
  console.log('');

  const label = { ok: 'ok', mismatch: 'MISMATCH', missing: 'MISSING', 'no-deployment': 'NO DEPLOY' };
  for (const row of result.rows) {
    const mark = row.status === 'ok' ? '  ok       ' : `  ${label[row.status].padEnd(9)}`;
    console.log(`${mark}${row.name.padEnd(22)} declared ${String(row.declared).padEnd(42)}`);
    if (row.status !== 'ok' && row.actual) {
      console.log(`  ${''.padEnd(9)}${''.padEnd(22)} actual   ${row.actual}`);
    }
  }

  console.log('');
  if (result.ok) {
    console.log('all system contract addresses agree with the genesis deployment');
    return;
  }

  console.log(`${result.problems.length} problem(s):`);
  for (const p of result.problems) console.log(`  - ${p}`);
  process.exit(1);
}

if (require.main === module) main();

module.exports = { verify, deployedAddresses, FACTORIES, NATIVE };
