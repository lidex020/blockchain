#!/usr/bin/env node
'use strict';
/**
 * Generate the static network.json a website needs to talk to a LIDEX chain.
 *
 * The explorer in web/ is a static client: it fetches /network.json from
 * whatever host serves it, then sends JSON-RPC straight to the rpcUrl in that
 * file. On the VPS the node answers /network.json itself. On an external static
 * host (Vercel and similar) there is no node, so the site reports "Node
 * connection unavailable" unless this file is present next to index.html.
 *
 * Only public information is written: chain id, public endpoint URLs, the
 * currency, and the system contract addresses that are already in the genesis.
 * No keys, no secrets.
 *
 * Usage:
 *   node scripts/export-network-json.js \
 *     --genesis /srv/lidex/mainnet/genesis.json \
 *     --rpc https://rpc.lidex.tech \
 *     --ws https://ws.lidex.tech \
 *     --explorer https://explorer.lidex.tech \
 *     --out web/network.json
 */
const fs = require('node:fs');
const path = require('node:path');

const { COIN, CHAIN } = require('../src/constants');
const { loadGenesis } = require('../src/genesis');
const { buildNetworkDescriptor } = require('../src/network-descriptor');

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) out[key] = true;
    else {
      out[key] = next;
      i++;
    }
  }
  return out;
}

function fail(message) {
  process.stderr.write(`ERROR: ${message}\n`);
  process.exit(2);
}

// The explorer compares these URLs against the chain it reaches, and
// src/node.js refuses a public URL that belongs to another network's domain, so
// the same rule applies here: a Mainnet genesis must not advertise testnet
// hosts or vice versa.
const EXPECTED_HOSTS = {
  mainnet: { rpc: 'rpc.lidex.tech', ws: 'ws.lidex.tech', explorer: 'explorer.lidex.tech' },
  testnet: { rpc: 'testnet-rpc.lidex.tech', ws: 'testnet-rpc.lidex.tech', explorer: 'testnet.lidex.tech' },
};

function absoluteUrl(name, value) {
  if (!value) fail(`--${name} is required`);
  let url;
  try {
    url = new URL(value);
  } catch {
    fail(`--${name} must be an absolute URL (got "${value}")`);
  }
  if (url.protocol !== 'https:' && url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') {
    fail(`--${name} must be https for a public site (got "${value}")`);
  }
  if (url.pathname !== '/' || url.search || url.hash || url.username || url.password) {
    fail(`--${name} must be a bare origin with path "/" (got "${value}")`);
  }
  return url.origin;
}

function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (args.help) {
    process.stdout.write(
      [
        'Generate a static network.json for an externally hosted LIDEX frontend',
        '',
        '  --genesis <file>   genesis to read chain id, contracts and fees from (required)',
        '  --rpc <url>        public JSON-RPC origin (required)',
        '  --ws <url>         public WebSocket origin (required)',
        '  --explorer <url>   public explorer origin (required)',
        '  --out <file>       write here (default: stdout)',
        '',
      ].join('\n')
    );
    return;
  }

  if (!args.genesis) fail('--genesis is required');
  const genesis = loadGenesis(args.genesis);

  if (genesis.network === 'devnet') {
    fail('refusing to publish devnet endpoints; a public site must target mainnet or testnet');
  }

  const rpcUrl = absoluteUrl('rpc', args.rpc);
  const wsUrl = absoluteUrl('ws', args.ws);
  const explorerUrl = absoluteUrl('explorer', args.explorer);

  const expected = EXPECTED_HOSTS[genesis.network];
  if (expected) {
    const checks = [
      ['rpc', rpcUrl, expected.rpc],
      ['ws', wsUrl, expected.ws],
      ['explorer', explorerUrl, expected.explorer],
    ];
    for (const [name, got, want] of checks) {
      if (new URL(got).hostname !== want) {
        fail(`--${name} ${got} is not the ${genesis.network} host ${want}`);
      }
    }
  }

  // Same builder the node uses, so the file a static host ships and the document
  // the node serves cannot describe the chain differently. A wallet that reads
  // one and then the other must be told the same thing.
  const payload = buildNetworkDescriptor({
    chainId: genesis.chain_id,
    chainName: CHAIN.displayName,
    rpcUrl,
    wsUrl,
    explorerUrl,
    currency: { name: COIN.name, symbol: COIN.ticker, decimals: COIN.decimals },
    contracts: genesis.system_contracts ?? {},
    // Publish only what a client can act on. A disabled faucet contributes
    // nothing but a key file path and an address a client might try to fund:
    // on Mainnet that address is not in the allocation and holds no coin, so
    // the detail is misleading rather than merely redundant.
    faucet: genesis.faucet?.enabled
      ? { enabled: true, address: genesis.faucet.address, amount: genesis.faucet.amount, cooldown_ms: genesis.faucet.cooldown_ms }
      : { enabled: false },
    minGasPrice: genesis.protocol?.min_gas_price ?? 1000000000,
    slip44: CHAIN.slip44,
    shortName: CHAIN.name,
  });

  const text = `${JSON.stringify(payload, null, 2)}\n`;
  if (args.out) {
    const dest = path.resolve(args.out);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, text);
    process.stdout.write(`wrote ${dest}\n`);
    process.stdout.write(`  chain     ${payload.chainId} (${payload.chainName})\n`);
    process.stdout.write(`  rpc       ${payload.rpcUrl}\n`);
    process.stdout.write(`  ws        ${payload.wsUrl}\n`);
    process.stdout.write(`  explorer  ${payload.explorerUrl}\n`);
    process.stdout.write(`  contracts ${Object.keys(payload.contracts).length} system contracts\n`);
  } else {
    process.stdout.write(text);
  }
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    process.stderr.write(`ERROR: ${err.message}\n`);
    process.exitCode = 1;
  }
}

module.exports = { parseArgs };
