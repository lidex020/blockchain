#!/usr/bin/env node
'use strict';

/**
 * Builds the per-registry submission files for LIDEX from a single descriptor.
 *
 * Every listing target wants the same facts in a slightly different shape. Writing
 * those files by hand invites the two failure modes that get a submission rejected:
 * the numbers drift apart between platforms, and one file quietly keeps a stale
 * value long after the source changed. Both registry formats are derived from
 * buildNetworkDescriptor() here, so the repo has exactly one place where the chain
 * facts live and every emitted file is a rendering of it.
 *
 * Output is written to listings/packages/<target>/ and is meant to be committed:
 * a reviewer should be able to see the exact bytes we propose to send.
 */

const fs = require('fs');
const path = require('path');

const { buildNetworkDescriptor } = require('../src/network-descriptor');
const { CHAIN } = require('../src/constants');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'listings', 'packages');

function descriptor() {
  return buildNetworkDescriptor({
    chainId: CHAIN.chainId,
    chainName: 'Lidex Blockchain',
    rpcUrl: 'https://rpc.lidex.tech',
    wsUrl: 'wss://ws.lidex.tech/ws',
    explorerUrl: 'https://explorer.lidex.tech',
    currency: { name: 'Lidex Coin', symbol: 'LDX', decimals: 18 },
    shortName: 'lidex',
  });
}

/**
 * ethereum-lists/chains entry, i.e. _data/chains/eip155-72122.json.
 *
 * Deliberate omissions:
 *  - slip44: 721 is claimed by two other chains in that registry. BIP-44 coin
 *    types are allocated per coin, LIDEX holds no allocation, and reusing a
 *    neighbour's number is the kind of thing a reviewer rejects on sight. The
 *    field is optional in the schema, so it is left out rather than faked.
 *  - icon: only declared when an IPFS CID is actually supplied, because the
 *    repository requires the icon JSON to resolve through IPFS itself.
 */
function ethereumListsEntry(d, iconStem) {
  return {
    name: d.chainName,
    chain: d.currency.symbol,
    shortName: d.shortName,
    chainId: Number(d.chainId),
    networkId: Number(d.networkId),
    rpc: d.rpcUrls,
    ...(d.wsUrl ? { ws: [d.wsUrl] } : {}),
    faucets: [],
    nativeCurrency: d.nativeCurrency,
    infoURL: d.infoURL,
    explorers: d.explorers.map((e) => ({
      name: e.name,
      url: e.url,
      standard: e.standard,
    })),
    features: d.features,
    ...(iconStem ? { icon: iconStem } : {}),
  };
}

/**
 * DefiLlama/chainlist file, i.e. constants/additionalChainRegistry/chainid-72122.js.
 * That repository takes an ES module exporting `data`, and its entries use a
 * narrower schema than ethereum-lists (no `ws`, no `standard` on explorers).
 */
function chainlistModule(d, iconStem) {
  const entry = {
    name: d.chainName,
    chain: d.currency.symbol,
    rpc: d.rpcUrls,
    faucets: [],
    nativeCurrency: d.nativeCurrency,
    features: [{ name: 'EIP155' }, { name: 'EIP1559' }],
    infoURL: d.infoURL,
    shortName: d.shortName,
    chainId: Number(d.chainId),
    networkId: Number(d.networkId),
    explorers: d.explorers.map((e) => ({ name: e.name, url: e.url })),
    ...(iconStem ? { icon: iconStem } : {}),
  };
  return `export const data = ${JSON.stringify(entry, null, 2)}\n`;
}

function write(target, file, contents) {
  const dir = path.join(OUT, target);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, file), contents);
  return path.relative(ROOT, path.join(dir, file));
}

function main() {
  if (!CHAIN || !CHAIN.chainId) {
    console.error('ERROR: CHAIN constants unavailable; refusing to emit listing files');
    process.exitCode = 1;
    return;
  }

  const d = descriptor();
  const written = [];
  const iconStem = process.env.LIDEX_ICON_CID ? d.shortName : null;

  // Prettier-formatted with the upstream .prettierrc.json, because that
  // repository runs `prettier --check` in CI and does not review red builds.
  // Its config keeps short arrays inline, so a plain JSON.stringify of these
  // two fields fails the check even though the JSON is perfectly valid.
  const entryJson = `${JSON.stringify(ethereumListsEntry(d, iconStem), null, 2)}\n`
    .replace(
      /"rpc": \[\s*"([^"]+)"\s*\],/,
      '"rpc": ["$1"],',
    )
    .replace(
      /"ws": \[\s*"([^"]+)"\s*\],/,
      '"ws": ["$1"],',
    );
  written.push(write('02-ethereum-lists-chains', `eip155-${d.chainId}.json`, entryJson));

  // The icon file, only when a CID has been verified to resolve to a single
  // image under the repository's 250 KB ceiling. The schema is an ARRAY of
  // image descriptors; a bare object fails CI.
  if (iconStem) {
    written.push(write(
      '02-ethereum-lists-chains',
      `${iconStem}.json`,
      `${JSON.stringify([{
        url: `ipfs://${process.env.LIDEX_ICON_CID}`,
        width: Number(process.env.LIDEX_ICON_W || 512),
        height: Number(process.env.LIDEX_ICON_H || 512),
        format: 'png',
      }], null, 2)}\n`,
    ));
  }

  written.push(write(
    '01-chainlist',
    `chainid-${d.chainId}.js`,
    chainlistModule(d, iconStem),
  ));

  // A short, identical fact sheet for the targets that only accept a free-text
  // application or an email. Same numbers, no drift.
  const factSheet = [
    `# LIDEX Blockchain — network fact sheet`,
    ``,
    `- Network name: ${d.chainName}`,
    `- Native coin: ${d.currency.name} (${d.currency.symbol})`,
    `- Chain ID: ${d.chainId} (${d.hexChainId})`,
    `- Network ID: ${d.networkId}`,
    `- CAIP-2: ${d.caip2}`,
    `- Decimals: ${d.currency.decimals}`,
    `- RPC URL: ${d.rpcUrl}`,
    `- WebSocket: ${d.wsUrl}`,
    `- Block explorer: ${d.explorerUrl}`,
    `- Website: ${d.infoURL}`,
    `- GitHub: https://github.com/lidex020/blockchain`,
    `- Logo (512px PNG): https://explorer.lidex.tech/brand/lidex-network-512.png`,
    `- Chain list entry: https://explorer.lidex.tech/network.json`,
    ``,
  ].join('\n');
  written.push(write('common', 'FACT-SHEET.md', factSheet));

  for (const f of written) console.log('wrote', f);

  // Warn on the one thing that silently breaks a registry submission.
  if (!process.env.LIDEX_ICON_CID) {
    console.log('');
    console.log('NOTE: no icon CID supplied, so neither entry declares an icon.');
    console.log('      Both registries accept an entry without one. To add it, pin');
    console.log('      web/brand/lidex-network-512.png and set LIDEX_IPFS_CID.');
  }
}

main();
