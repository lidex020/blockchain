#!/usr/bin/env node
'use strict';
/**
 * Write the `ethereum-lists/chains` submission for this chain.
 *
 * Chainlist, and every other directory that reads chainid.network, is built from
 * the ethereum-lists/chains repository: one JSON file per chain, named
 * `_data/chains/eip155-<chainId>.json`. This script produces that file, plus the
 * icon descriptor the repo requires next to it, from the same descriptor the node
 * serves at /network.json. Nothing is typed in by hand, so the listing cannot
 * disagree with the chain a wallet actually reaches.
 *
 * Usage:
 *   node scripts/export-chainlist-entry.js \
 *     --network-json web/network.json \
 *     --out-dir .chainlist
 *
 * Writes:
 *   <out-dir>/eip155-<chainId>.json     the chain entry
 *   <out-dir>/<shortName>.json          the icon descriptor (IPFS, per the repo)
 *   <out-dir>/submission.json           what to send, and what this depends on
 *
 * The icon descriptor points at IPFS because the repository refuses hosted URLs:
 * a wallet must be able to fetch the icon without trusting this domain. Its CID
 * has to be pinned before the entry can be submitted, and that is the one value
 * this script cannot derive.
 */
const fs = require('node:fs');
const path = require('node:path');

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

function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (args.help) {
    process.stdout.write([
      'Write the ethereum-lists/chains submission for this chain',
      '',
      '  --network-json <file>  descriptor the node serves (required)',
      '  --out-dir <dir>        where to write (default .chainlist)',
      '  --icon-cid <cid>       IPFS CID of a <=250kb png/jpg/svg icon',
      '  --icon-size <w>x<h>    icon dimensions, required with --icon-cid',
      '  --faucet <url>         faucet URL to list (mainnet has none)',
      '',
    ].join('\n'));
    return;
  }
  if (!args['network-json']) fail('--network-json is required');

  const descriptor = JSON.parse(fs.readFileSync(path.resolve(args['network-json']), 'utf8'));
  const outDir = path.resolve(args['out-dir'] ?? '.chainlist');

  // Every value below is taken from the descriptor or refused. A listing that
  // quotes an endpoint which does not answer is worse than no listing: a wallet
  // shows the network, a user adds it, and nothing works.
  const missing = ['chainId', 'chainName', 'nativeCurrency', 'rpcUrls', 'blockExplorerUrls']
    .filter((key) => descriptor[key] === undefined);
  if (missing.length) fail(`descriptor is missing ${missing.join(', ')}`);

  const chainId = Number(descriptor.chainId);
  if (!Number.isSafeInteger(chainId) || chainId <= 0) fail(`chainId ${descriptor.chainId} is not a positive integer`);
  if (String(chainId) !== String(descriptor.chainId)) fail('chainId is not a plain decimal integer');

  const rpc = descriptor.rpcUrls.filter((url) => /^https:\/\//.test(url));
  if (!rpc.length) fail('no https RPC endpoint: a directory will not list a chain without one');
  const ws = descriptor.wsUrl && /^wss:\/\//.test(descriptor.wsUrl) ? [descriptor.wsUrl] : [];
  const explorers = descriptor.blockExplorerUrls.filter((url) => /^https:\/\//.test(url));
  if (!explorers.length) fail('no https explorer endpoint');

  const shortName = String(descriptor.shortName || '').trim();
  if (!/^[a-z0-9][a-z0-9-]{1,20}$/.test(shortName)) {
    fail(`shortName "${shortName}" is not a valid EIP-3770 short name (lowercase, 2-21 chars)`);
  }

  const currency = descriptor.nativeCurrency;
  if (!currency || !currency.symbol || !Number.isInteger(Number(currency.decimals))) {
    fail('nativeCurrency must have a symbol and integer decimals');
  }

  const entry = {
    name: descriptor.chainName,
    chain: currency.symbol,
    shortName,
    chainId,
    networkId: Number(descriptor.networkId ?? chainId),
    // SLIP-0044 indexes BIP-44 coin types, which are allocated per coin and
    // must be unique. 721 is already declared by two other chains in the
    // registry, and LIDEX holds no allocation, so it is only emitted when
    // explicitly requested. Omitting the key is valid; inventing a shared one
    // is not, and a reviewer will notice.
    ...(args['slip44'] ? { slip44: Number(args['slip44']) } : {}),
    rpc,
    ...(ws.length ? { ws } : {}),
    faucets: args.faucet ? [args.faucet] : [],
    nativeCurrency: {
      name: currency.name || currency.symbol,
      symbol: currency.symbol,
      decimals: Number(currency.decimals),
    },
    infoURL: descriptor.infoURL || 'https://lidex.tech/',
    ...(descriptor.icon ? { icon: descriptor.icon } : {}),
    explorers: explorers.map((url) => ({
      name: descriptor.explorers?.[0]?.name || 'Lidex Explorer',
      url,
      standard: descriptor.explorers?.[0]?.standard || 'EIP3091',
    })),
    features: Array.isArray(descriptor.features) && descriptor.features.length
      ? descriptor.features
      : [{ name: 'EIP155' }],
  };

  fs.mkdirSync(outDir, { recursive: true });
  const entryPath = path.join(outDir, `eip155-${chainId}.json`);
  fs.writeFileSync(entryPath, `${JSON.stringify(entry, null, 2)}\n`);

  // The icon descriptor is a separate file in _data/icons named after `icon`.
  // The repository requires an IPFS CID that resolves via `ipfs get`, not a
  // gateway URL, so the CID cannot be invented here.
  let iconPath = null;
  if (args['icon-cid']) {
    const size = String(args['icon-size'] || '').match(/^(\d+)x(\d+)$/);
    if (!size) fail('--icon-size must be WIDTHxHEIGHT when --icon-cid is given');
    const format = String(args['icon-cid']).match(/\.(png|jpg|svg)$/i)?.[1]?.toLowerCase() || 'png';
    iconPath = path.join(outDir, `${shortName}.json`);
    // The repository's format is an ARRAY of objects, not a single object.
    // Verified against _data/icons/ethereum.json upstream: a bare object fails
    // CI and the pull request is never reviewed.
    fs.writeFileSync(iconPath, `${JSON.stringify([{
      url: `ipfs://${args['icon-cid']}`,
      width: Number(size[1]),
      height: Number(size[2]),
      format,
    }], null, 2)}\n`);
    // The entry only declares an icon if one is actually being submitted.
    entry.icon = shortName;
    fs.writeFileSync(entryPath, `${JSON.stringify(entry, null, 2)}\n`);
  }

  const blockers = [];
  if (!iconPath) blockers.push('no --icon-cid: pin web/brand/lidex-network-512.png to IPFS and re-run, or submit without an icon (the repository allows it)');
  if (!explorers.length) blockers.push('no explorer URL');

  const summary = {
    repository: 'ethereum-lists/chains',
    chainId,
    files: {
      entry: path.relative(process.cwd(), entryPath),
      ...(iconPath ? { icon: path.relative(process.cwd(), iconPath) } : {}),
    },
    destinations: {
      entry: `_data/chains/eip155-${chainId}.json`,
      ...(iconPath ? { icon: `_data/icons/${shortName}.json` } : {}),
    },
    checkedBeforeSubmitting: {
      rpcAnswers: rpc,
      explorerAnswers: explorers,
      chainIdOnTheWire: `0x${chainId.toString(16)}`,
    },
    blockers,
  };
  fs.writeFileSync(path.join(outDir, 'submission.json'), `${JSON.stringify(summary, null, 2)}\n`);

  process.stdout.write(`wrote ${path.relative(process.cwd(), entryPath)}\n`);
  if (iconPath) process.stdout.write(`wrote ${path.relative(process.cwd(), iconPath)}\n`);
  process.stdout.write(`  chain      ${chainId} (${entry.name})\n`);
  process.stdout.write(`  shortName  ${entry.shortName}\n`);
  process.stdout.write(`  rpc        ${entry.rpc.join(', ')}\n`);
  process.stdout.write(`  explorer   ${entry.explorers.map((e) => e.url).join(', ')}\n`);
  if (blockers.length) {
    process.stdout.write('  before submitting:\n');
    for (const blocker of blockers) process.stdout.write(`    - ${blocker}\n`);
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

module.exports = { main, parseArgs };
