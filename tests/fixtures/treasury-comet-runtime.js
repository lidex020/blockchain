'use strict';
// Experimental local-test adapter. No CLI and no automatic execution. A real
// external monitor, exact service procedure and CometBFT run remain unverified.
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { decodeResponse, decodeVarint, requestFrame } = require('../../src/abci/protobuf');
const { requireSandbox } = require('./treasury-sandbox-guard');
const { assertFixture, prepareCometHomes } = require('./comet-treasury-setup');
const execFileAsync = promisify(execFile);
const MAX_OUTPUT = 256 * 1024;

async function hashFile(file) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
function checkedIndex(index) {
  if (!Number.isInteger(index) || index < 0 || index > 2) throw new Error('invalid disposable validator index');
  return index;
}
function isRunning(child) { return !!child && child.exitCode === null && child.signalCode === null; }
function disposableEnvironment(root) {
  return { PATH: '/usr/bin:/bin', HOME: root, TMPDIR: path.dirname(root), LANG: 'C', NODE_ENV: 'test' };
}

async function createCometRuntime({ root, cometPath, expectedSha256, monitorHealthy }) {
  // Must run before fixture creation, init, or any child process is launched.
  requireSandbox();
  root = assertFixture(root);
  if (typeof monitorHealthy !== 'function' || await monitorHealthy() !== true) throw new Error('external monitor is not confirmed');
  const binary = fs.realpathSync(cometPath);
  if (!/^[0-9a-f]{64}$/.test(expectedSha256 ?? '') || await hashFile(binary) !== expectedSha256) throw new Error('CometBFT executable checksum mismatch');
  const env = disposableEnvironment(root);
  const runComet = async args => {
    requireSandbox();
    if (await monitorHealthy() !== true) throw new Error('external monitor unavailable');
    const result = await execFileAsync(binary, args, { timeout: 20000, maxBuffer: MAX_OUTPUT, env });
    return result.stdout;
  };
  const version = (await runComet(['version'])).trim();
  if (version !== '0.39.4') throw new Error('unexpected CometBFT version');
  const homes = await prepareCometHomes(root, runComet);
  const apps = [null, null, null], validators = [null, null, null];
  const output = [];
  let abnormalExit = null;
  let stopping = false;

  function start(program, args, label) {
    requireSandbox();
    const child = spawn(program, args, { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
    const entry = { child, label, log: '', total: 0, overflow: false, ready: false, expectedStop: false };
    output.push(entry);
    const read = chunk => {
      entry.total += chunk.length;
      if (entry.total > MAX_OUTPUT) {
        entry.overflow = true;
        abnormalExit = `${label} exceeded bounded output`;
        child.kill('SIGKILL');
        return;
      }
      entry.log += chunk.toString();
      if (/TEST_READY \d+/.test(entry.log)) entry.ready = true;
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    child.once('error', error => { abnormalExit = `${label}: ${error.message}`; });
    child.once('exit', (code, signal) => {
      if (!entry.expectedStop && !stopping) abnormalExit = `${label} exited unexpectedly (${code ?? signal})`;
    });
    return entry;
  }
  async function sleep(ms) { await new Promise(resolve => setTimeout(resolve, ms)); }
  async function ensureHealthy() {
    if (abnormalExit) throw new Error(abnormalExit);
    if (await monitorHealthy() !== true) throw new Error('external monitor unavailable or stopped');
    return true;
  }
  async function stop(entry) {
    if (!entry || !isRunning(entry.child)) return;
    entry.expectedStop = true;
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { entry.child.kill('SIGKILL'); reject(new Error(`${entry.label} did not stop cleanly`)); }, 5000);
      entry.child.once('exit', () => { clearTimeout(timer); resolve(); });
      entry.child.kill('SIGTERM');
    });
  }
  async function api(index, pathname) {
    await ensureHealthy();
    checkedIndex(index);
    const response = await fetch(`http://127.0.0.1:${homes[index].rpcPort}${pathname}`, { signal: AbortSignal.timeout(3000), redirect: 'error' });
    if (!response.ok) throw new Error('test CometBFT RPC failed');
    const body = await response.json();
    if (body.error || !body.result) throw new Error('invalid test CometBFT RPC response');
    return body.result;
  }
  async function query(index, address) {
    await ensureHealthy();
    checkedIndex(index);
    if (!/^0x[0-9a-f]{40}$/i.test(address)) throw new Error('invalid synthetic query address');
    return new Promise((resolve, reject) => {
      const socket = net.createConnection({ host: '127.0.0.1', port: homes[index].abciPort });
      let buffer = Buffer.alloc(0), done = false;
      const finish = (error, value) => { if (done) return; done = true; clearTimeout(timer); socket.destroy(); error ? reject(error) : resolve(value); };
      const timer = setTimeout(() => finish(new Error('synthetic ABCI query timed out')), 3000);
      socket.on('connect', () => socket.write(requestFrame({ query: { path: `/account/${address}` } })));
      socket.on('error', error => finish(error));
      socket.on('data', data => {
        try {
          buffer = Buffer.concat([buffer, data]);
          if (buffer.length > MAX_OUTPUT) return finish(new Error('synthetic ABCI query too large'));
          const frame = decodeVarint(buffer, 0);
          if (!frame || buffer.length < frame.bytes + frame.value) return;
          const response = decodeResponse(buffer.subarray(frame.bytes, frame.bytes + frame.value));
          if ((response.query?.code ?? 0) !== 0 || !response.query?.value) return finish(new Error('synthetic ABCI query failed'));
          const account = JSON.parse(Buffer.from(response.query.value).toString('utf8'));
          if (!/^\d+$/.test(account.balance ?? '')) return finish(new Error('invalid synthetic balance'));
          finish(null, BigInt(account.balance));
        } catch (error) { finish(error); }
      });
    });
  }
  return {
    monitorHealthy: ensureHealthy, sleep,
    async startApp(index) {
      checkedIndex(index); await ensureHealthy();
      if (apps[index] && isRunning(apps[index].child)) throw new Error('test app is already running');
      const script = path.join(__dirname, 'treasury-abci-socket-child.js');
      const entry = start(process.execPath, [script, root, String(index + 1), String(homes[index].abciPort)], `app-${index + 1}`);
      apps[index] = entry;
      for (let i = 0; i < 200; i++) {
        await ensureHealthy();
        if (entry.ready) {
          if (!entry.log.includes(`TEST_READY ${homes[index].abciPort}`)) throw new Error('test app bound an unexpected port');
          return;
        }
        await sleep(100);
      }
      throw new Error('test app startup timeout');
    },
    async startValidator(index) {
      checkedIndex(index); await ensureHealthy();
      if (validators[index] && isRunning(validators[index].child)) throw new Error('test validator is already running');
      validators[index] = start(binary, ['start', '--home', homes[index].home], `comet-${index + 1}`);
    },
    async status(index) {
      const result = await api(index, '/status');
      const h = result.sync_info?.latest_block_height;
      if (!/^\d+$/.test(String(h ?? ''))) throw new Error('invalid synthetic validator height');
      const height = Number(h);
      if (!Number.isSafeInteger(height)) throw new Error('synthetic height exceeds safe range');
      return { height };
    },
    async block(index, height) {
      if (!Number.isSafeInteger(height) || height <= 0) throw new Error('invalid synthetic block height');
      const result = await api(index, `/block?height=${height}`);
      return { blockHash: result.block_id?.hash, appHash: result.block?.header?.app_hash };
    },
    balance: query,
    async stopValidator(index) { checkedIndex(index); await stop(validators[index]); },
    async stopApp(index) { checkedIndex(index); await stop(apps[index]); },
    async cleanup() {
      stopping = true;
      const results = await Promise.allSettled([...validators, ...apps].map(stop));
      const failures = results.filter(r => r.status === 'rejected');
      if (failures.length) throw new Error(`${failures.length} disposable processes did not stop cleanly`);
    },
    // Bounded synthetic logs only. Never point this at production data.
    logs() { return output.map(entry => ({ label: entry.label, log: entry.log, overflow: entry.overflow })); },
  };
}
module.exports = { createCometRuntime, hashFile, disposableEnvironment };
