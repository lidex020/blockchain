'use strict';

const assert = require('node:assert/strict');
const { ethers } = require('ethers');
const { evmHeaderFields } = require('../src/chain');
const { RpcServer } = require('../src/rpc');

function outcomeFor(seed) {
  const bytes = (length, salt) => Uint8Array.from({ length }, (_, i) => (seed + i * 19 + salt) % 256);
  return { evmBlock: {
    hash: () => bytes(32, 1),
    header: {
      number: 123n, parentHash: bytes(32, 2), stateRoot: bytes(32, 3),
      receiptTrie: bytes(32, 4), transactionsTrie: bytes(32, 5),
      logsBloom: bytes(256, 6), extraData: bytes(seed % 33, 7),
      gasUsed: 123n, gasLimit: 30000000n, timestamp: 1700000000n,
      baseFeePerGas: 0n, coinbase: { toString: () => '0x0000000000000000000000000000000000000001' },
    },
  } };
}

function legacyFields(outcome) {
  const h = outcome.evmBlock.header;
  return {
    number: Number(h.number), hash: ethers.hexlify(outcome.evmBlock.hash()),
    parentHash: ethers.hexlify(h.parentHash), stateRoot: ethers.hexlify(h.stateRoot),
    receiptsRoot: ethers.hexlify(h.receiptTrie), transactionsRoot: ethers.hexlify(h.transactionsTrie),
    logsBloom: ethers.hexlify(h.logsBloom), gasUsed: h.gasUsed.toString(),
    gasLimit: h.gasLimit.toString(), timestamp: h.timestamp.toString(),
    baseFeePerGas: (h.baseFeePerGas ?? 0n).toString(), miner: h.coinbase.toString(),
    extraData: ethers.hexlify(h.extraData),
  };
}

async function run(suite) {
  await suite.test('compact fields exactly match legacy hex values', async () => {
    for (let i = 0; i < 256; i++) {
      const outcome = outcomeFor(i);
      assert.deepStrictEqual(evmHeaderFields(outcome), legacyFields(outcome));
    }
    const outcome = outcomeFor(0);
    outcome.evmBlock.header.parentHash = '0xABCD';
    assert.deepStrictEqual(evmHeaderFields(outcome), legacyFields(outcome));
    outcome.evmBlock.header.parentHash = '0x123';
    assert.throws(() => evmHeaderFields(outcome));
    assert.throws(() => legacyFields(outcome));
  });

  await suite.test('historical block RPC renders identical JSON', async () => {
    const oldHeaders = new Map();
    const newHeaders = new Map();
    const blocks = new Map();
    for (let i = 0; i <= 3; i++) {
      const outcome = outcomeFor(i);
      const evm = legacyFields(outcome);
      oldHeaders.set(i, evm);
      newHeaders.set(i, evmHeaderFields(outcome));
      const h = { height: i, parentHash: evm.parentHash, stateRoot: evm.stateRoot, appHash: evm.extraData,
        dataHash: evm.transactionsRoot, gasLimit: evm.gasLimit, gasUsed: evm.gasUsed,
        time: Number(evm.timestamp) * 1000, proposer: evm.miner, round: 0, validatorsHash: evm.hash, software: 'test' };
      blocks.set(i, { header: h, hash: evm.hash, txs: [], evidence: [], toJSON() { return { header: h, txs: [] }; } });
    }
    const chain = { blocks, evmHeaders: oldHeaders, head: blocks.get(3) };
    const rpc = Object.create(RpcServer.prototype);
    rpc.chain = chain;
    for (const tag of ['earliest', '0x1', '0x2', 'latest']) {
      const before = await rpc.renderBlockByTag(tag, false);
      chain.evmHeaders = newHeaders;
      const after = await rpc.renderBlockByTag(tag, false);
      assert.deepStrictEqual(after, before);
      chain.evmHeaders = oldHeaders;
    }
    for (const tag of ['0x1', '0x2', 'latest']) {
      const before = await rpc.renderBlockByTag(tag, true);
      chain.evmHeaders = newHeaders;
      const after = await rpc.renderBlockByTag(tag, true);
      assert.deepStrictEqual(after, before);
      chain.evmHeaders = oldHeaders;
    }
  });
}
module.exports = { title: 'EVM header memory and RPC compatibility', run };
