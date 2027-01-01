#!/usr/bin/env node
'use strict';

// Offline, baseline-only diagnostic. Never run on a production validator host:
// replay is CPU/memory intensive and requires an isolated host and input copies.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const v8 = require('node:v8');
const { ethers } = require('ethers');
const { RpcServer } = require('../src/rpc');
const { Chain } = require('../src/chain');
const { loadConfig } = require('../src/node');
const { toExecutionGenesis } = require('../src/genesis');
const { ABCIApplication } = require('../src/abci/application');
const { loadValidatorMappings } = require('../src/abci/serve');

function parseArgs(args) {
  if (args.includes('--help')) return { help: true };
  const allowed = new Set(['--genesis', '--validator-map', '--journal', '--interval', '--limit', '--discard-test', '--flatten-blooms', '--compact-headers', '--verify-legacy-headers']);
  const options = {};
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i];
    if (!allowed.has(key) || options[key] !== undefined || !args[i + 1] || args[i + 1].startsWith('--')) {
      throw new Error(`invalid or repeated option: ${key}`);
    }
    options[key] = args[i + 1];
  }
  for (const key of ['--genesis', '--validator-map', '--journal']) {
    if (!options[key]) throw new Error(`required: ${key}`);
  }
  for (const key of ['--interval', '--limit']) {
    if (options[key] !== undefined && (!/^\d+$/.test(options[key]) || !Number.isSafeInteger(Number(options[key])) || Number(options[key]) < 1)) {
      throw new Error(`${key} must be a positive safe integer`);
    }
  }
  for (const key of ['--discard-test', '--flatten-blooms', '--compact-headers', '--verify-legacy-headers']) {
    if (options[key] !== undefined && options[key] !== 'yes') throw new Error(`${key} accepts only yes`);
  }
  return options;
}

function metrics(app) {
  // With --expose-gc, sample retained heap after collection; without it report
  // the ordinary instantaneous heap rather than implying it was collected.
  const forcedGC = typeof global.gc === 'function';
  if (forcedGC) global.gc();
  const mem = process.memoryUsage();
  const heap = v8.getHeapStatistics();
  // Private dependency internals are used only for diagnostic measurements.
  // A changed upstream layout must be reported, not silently treated as zero.
  const db = app.chain.execution.stateManager._trie?._db?.db?._database;
  const entries = db instanceof Map ? db.size : null;
  return {
    height: app.height,
    forcedGC,
    indexedBlocks: app.chain.blocks.size,
    indexedEvmHeaders: app.chain.evmHeaders.size,
    heapUsedMiB: +(mem.heapUsed / 1048576).toFixed(1),
    heapLimitMiB: +(heap.heap_size_limit / 1048576).toFixed(1),
    rssMiB: +(mem.rss / 1048576).toFixed(1),
    trieMapEntries: entries,
    trieMeasurement: entries === null ? 'unavailable: database is not an inspected MapDB' : 'MapDB entries',
  };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log('Offline only: node scripts/diagnose-abci-replay.js --genesis FILE --validator-map FILE --journal FILE [--interval N] [--limit N]');
    console.log('Copies all inputs into a new temporary directory, replays without network listeners, and checks each journal app hash.');
    return;
  }
  const interval = Number(opts['--interval'] ?? 5000);
  const limit = opts['--limit'] === undefined ? null : Number(opts['--limit']);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'lidex-offline-replay-'));
  let chain;
  try {
    const inputs = {};
    for (const [key, name] of [['--genesis', 'genesis.json'], ['--validator-map', 'validator-map.json'], ['--journal', 'journal.jsonl']]) {
      inputs[key] = path.join(scratch, name);
      fs.copyFileSync(path.resolve(opts[key]), inputs[key], fs.constants.COPYFILE_EXCL);
    }
    const config = loadConfig({ genesis: inputs['--genesis'], datadir: path.join(scratch, 'chain'), allowMainnet: true });
    const mappings = loadValidatorMappings(inputs['--validator-map']);
    chain = await Chain.create({ genesis: toExecutionGenesis(config.genesis), datadir: config.datadir, params: config.params, mode: 'full' });
    const app = new ABCIApplication({ chain, network: config.genesis.network, validatorMappings: mappings, stateFile: inputs['--journal'] });
    console.log(JSON.stringify({ event: 'start', scratch, ...metrics(app) }));
    let count = 0;
    let rpcComparisons = 0;
    let limited = false;
    for (const record of app.readJournal()) {
      if (record.height !== app.height + 1) throw new Error(`journal height ${record.height} does not follow ${app.height}`);
      const outcome = await app.executeCommitted(record, app.voteInfoFromRecord(record));
      if (opts['--verify-legacy-headers'] === 'yes') {
        const h = outcome.evmBlock.header;
        const legacy = {
          number: Number(h.number), hash: ethers.hexlify(outcome.evmBlock.hash()),
          parentHash: ethers.hexlify(h.parentHash), stateRoot: ethers.hexlify(h.stateRoot),
          receiptsRoot: ethers.hexlify(h.receiptTrie), transactionsRoot: ethers.hexlify(h.transactionsTrie),
          logsBloom: ethers.hexlify(h.logsBloom), gasUsed: h.gasUsed.toString(), gasLimit: h.gasLimit.toString(),
          timestamp: h.timestamp.toString(), baseFeePerGas: (h.baseFeePerGas ?? 0n).toString(),
          miner: h.coinbase.toString(), extraData: ethers.hexlify(h.extraData),
        };
        const header = chain.evmHeaders.get(record.height);
        if (JSON.stringify(header) !== JSON.stringify(legacy)) throw new Error(`legacy header mismatch at ${record.height}`);
        if (record.height === 1 || record.height % 20000 === 0) {
          const rpc = Object.create(RpcServer.prototype);
          rpc.chain = chain;
          const before = JSON.stringify(await rpc.renderBlockByTag(record.height, false));
          chain.evmHeaders.set(record.height, legacy);
          try {
            const after = JSON.stringify(await rpc.renderBlockByTag(record.height, false));
            if (before !== after) throw new Error(`historical RPC mismatch at ${record.height}`);
          } finally { chain.evmHeaders.set(record.height, header); }
          rpcComparisons += 1;
        }
      }
      if (opts['--compact-headers'] === 'yes') {
        const header = chain.evmHeaders.get(record.height);
        for (const [key, previous] of Object.entries(header)) {
          if (typeof previous !== 'string' || !/^0x(?:[0-9a-f]{2})*$/.test(previous)) continue;
          const replacement = `0x${Buffer.from(previous.slice(2), 'hex').toString('hex')}`;
          if (replacement !== previous) throw new Error(`header ${key} changed during offline experiment`);
          header[key] = replacement;
        }
      }
      count += 1;
      if (count % interval === 0) console.log(JSON.stringify({ event: 'progress', ...metrics(app) }));
      if (limit !== null && count >= limit) { limited = true; break; }
    }
    console.log(JSON.stringify({ event: 'complete', recordsVerified: count, fullJournalVerified: !limited, legacyHeadersVerified: opts['--verify-legacy-headers'] === 'yes' ? count : null, rpcComparisons, ...metrics(app) }));
    if (opts['--flatten-blooms'] === 'yes') {
      if (typeof global.gc !== 'function') throw new Error('--flatten-blooms requires node --expose-gc');
      for (const header of chain.evmHeaders.values()) {
        const previous = header.logsBloom;
        const replacement = `0x${Buffer.from(previous.slice(2), 'hex').toString('hex')}`;
        if (replacement !== previous) throw new Error('logs bloom changed during offline experiment');
        header.logsBloom = replacement;
      }
      console.log(JSON.stringify({ event: 'after-flatten-blooms', ...metrics(app) }));
    }
    // Disposable process only: after all verification, destroy historical
    // indexes and the in-memory trie separately to estimate retained heap.
    // The chain must never execute another block after this experiment.
    if (opts['--discard-test'] === 'yes') {
      if (typeof global.gc !== 'function') throw new Error('--discard-test requires node --expose-gc');
      for (const name of ['blocks', 'blockIndex']) chain[name].clear();
      console.log(JSON.stringify({ event: 'after-discard-block-indexes', ...metrics(app) }));
      chain.evmHeaders.clear();
      console.log(JSON.stringify({ event: 'after-discard-evm-headers', ...metrics(app) }));
      for (const name of ['receiptsByHeight', 'receiptByTx', 'txPosition', 'addressTransactions']) chain[name].clear();
      console.log(JSON.stringify({ event: 'after-discard-receipt-indexes', ...metrics(app) }));
      const db = chain.execution.stateManager._trie?._db?.db?._database;
      if (!(db instanceof Map)) throw new Error('cannot measure: trie database is not an inspected MapDB');
      db.clear();
      console.log(JSON.stringify({ event: 'after-discard-trie', ...metrics(app) }));
    }
  } finally {
    chain?.store?.releaseLock?.();
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

main().catch((error) => { console.error(`Offline replay failed: ${error.stack || error.message}`); process.exitCode = 1; });
