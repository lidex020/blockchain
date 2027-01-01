#!/usr/bin/env node
'use strict';
// Read-only assessment only: never starts or stops services or the proposed test.
// This is not a guarantee of safety or approval to run a test on a live host.
const fs = require('node:fs');
const os = require('node:os');
const { execFileSync } = require('node:child_process');

const UNITS = Object.freeze([
  'lidex-abci-mainnet@v1.service', 'lidex-abci-mainnet@v3.service', 'lidex-abci-mainnet@v4.service',
  'lidex-validator-mainnet@v1.service', 'lidex-validator-mainnet@v3.service', 'lidex-validator-mainnet@v4.service',
  'lidex-gateway-mainnet.service',
]);
const MIB = 1024 * 1024;
const LIMITS = Object.freeze({ minimumAvailableBytes: 3 * 1024 * MIB, maxSwapIncreaseBytes: 128 * MIB, maxLoad1: 2.5, minimumFreeDiskBytes: 2 * 1024 * MIB });

function memoryFromText(text) {
  const fields = {};
  for (const line of text.split('\n')) {
    const match = /^(MemAvailable|SwapTotal|SwapFree):\s+(\d+)\s+kB\s*$/.exec(line);
    if (match) fields[match[1]] = Number(match[2]) * 1024;
  }
  for (const key of ['MemAvailable', 'SwapTotal', 'SwapFree']) {
    if (!Number.isSafeInteger(fields[key]) || fields[key] < 0) throw new Error(`missing or invalid ${key}`);
  }
  if (fields.SwapFree > fields.SwapTotal) throw new Error('invalid swap counters');
  return { availableBytes: fields.MemAvailable, swapUsedBytes: fields.SwapTotal - fields.SwapFree };
}

function parseUnit(text, unit) {
  const pairs = Object.fromEntries(text.trim().split('\n').map(line => {
    const i = line.indexOf('=');
    if (i < 0) throw new Error(`invalid systemctl response for ${unit}`);
    return [line.slice(0, i), line.slice(i + 1)];
  }));
  if (!pairs.ActiveState || !/^\d+$/.test(pairs.NRestarts ?? '')) throw new Error(`missing status or restart count for ${unit}`);
  const restarts = Number(pairs.NRestarts);
  if (!Number.isSafeInteger(restarts)) throw new Error(`invalid restart count for ${unit}`);
  return { activeState: pairs.ActiveState, restarts };
}

async function rpc(url, method) {
  const response = await fetch(url, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: [] }),
    signal: AbortSignal.timeout(8000), redirect: 'error',
  });
  if (!response.ok) throw new Error(`RPC HTTP status ${response.status}`);
  const data = await response.json();
  if (data.error || data.id !== 1 || typeof data.result !== 'string' || !/^0x[0-9a-f]+$/i.test(data.result)) {
    throw new Error(`invalid ${method} response`);
  }
  const value = Number(BigInt(data.result));
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`invalid ${method} value`);
  return value;
}

async function sample(url) {
  const memory = memoryFromText(fs.readFileSync('/proc/meminfo', 'utf8'));
  const disk = fs.statfsSync('/tmp', { bigint: true });
  const freeDisk = disk.bavail * disk.bsize;
  if (freeDisk > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('disk size exceeds safe integer range');
  const units = {};
  for (const unit of UNITS) {
    const out = execFileSync('systemctl', ['show', unit, '--property=ActiveState', '--property=NRestarts', '--no-pager'], { encoding: 'utf8', timeout: 5000 });
    units[unit] = parseUnit(out, unit);
  }
  return {
    time: new Date().toISOString(), ...memory, freeDiskBytes: Number(freeDisk),
    cpuCount: os.availableParallelism(), load1: os.loadavg()[0], units,
    chainId: await rpc(url, 'eth_chainId'), height: await rpc(url, 'eth_blockNumber'),
  };
}

function assess(samples) {
  const issues = [];
  if (!Array.isArray(samples) || samples.length !== 3) return ['exactly three complete samples are required'];
  const baseline = samples[0];
  for (const [i, s] of samples.entries()) {
    if (s.chainId !== 72122) issues.push(`sample ${i + 1}: unexpected chain ID`);
    if (!(s.availableBytes >= LIMITS.minimumAvailableBytes)) issues.push(`sample ${i + 1}: insufficient available memory`);
    if (!(s.freeDiskBytes >= LIMITS.minimumFreeDiskBytes)) issues.push(`sample ${i + 1}: insufficient /tmp disk space`);
    if (!(s.cpuCount >= 4)) issues.push(`sample ${i + 1}: fewer than four available CPUs`);
    if (!Number.isFinite(s.load1) || s.load1 > LIMITS.maxLoad1) issues.push(`sample ${i + 1}: CPU load exceeds proposed threshold`);
    if (!Number.isFinite(s.swapUsedBytes) || s.swapUsedBytes > baseline.swapUsedBytes + LIMITS.maxSwapIncreaseBytes) issues.push(`sample ${i + 1}: swap increased beyond proposed threshold`);
    if (i > 0 && !(s.height > samples[i - 1].height)) issues.push(`sample ${i + 1}: RPC height did not advance`);
    for (const unit of UNITS) {
      const state = s.units?.[unit];
      if (state?.activeState !== 'active') issues.push(`sample ${i + 1}: ${unit} is not active`);
      if (!Number.isSafeInteger(state?.restarts) || state.restarts !== baseline.units?.[unit]?.restarts) issues.push(`sample ${i + 1}: ${unit} restart counter missing or changed`);
    }
  }
  return issues;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length !== 2 || args[0] !== '--rpc') throw new Error('usage: node scripts/treasury-test-preflight.js --rpc https://<public-rpc>');
  const url = new URL(args[1]);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Error('RPC must be an HTTPS URL without credentials, query or fragment');
  const samples = [];
  for (let i = 0; i < 3; i++) {
    const s = await sample(url.href);
    samples.push(s);
    console.log(JSON.stringify({ event: 'sample', ...s }));
    if (i < 2) await new Promise(resolve => setTimeout(resolve, 15000));
  }
  const issues = assess(samples);
  console.log(JSON.stringify({ event: 'assessment', passed: issues.length === 0, issues, note: 'Read-only screening only; no guarantee of safety and no test approval.' }));
  if (issues.length) process.exitCode = 2;
}

if (require.main === module) main().catch(error => { console.error(`preflight failed: ${error.message}`); process.exitCode = 1; });
module.exports = { UNITS, LIMITS, memoryFromText, parseUnit, assess, sample };
