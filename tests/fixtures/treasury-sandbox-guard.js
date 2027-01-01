'use strict';
// Read-only, fail-closed guard for a FUTURE disposable CometBFT test harness.
// Passing does not prove the host or live chain will remain healthy.
const fs = require('node:fs');
const path = require('node:path');
const { readAsset, assetPath } = require('./treasury-trusted-assets');

const MAX_MEMORY = 768n * 1024n * 1024n;
const MAX_TASKS = 128n;

function unsigned(value, name) {
  if (!/^\d+$/.test(String(value).trim())) throw new Error(`${name} must have a finite integer limit`);
  return BigInt(String(value).trim());
}

function evaluateSandbox(state) {
  const problems = [];
  if (!/^net:\[\d+\]$/.test(state.selfNetwork ?? '') || !/^net:\[\d+\]$/.test(state.initNetwork ?? '') || state.selfNetwork === state.initNetwork) {
    problems.push('private network namespace is not established relative to PID 1');
  }
  if (!Array.isArray(state.interfaces) || state.interfaces.length !== 1 || state.interfaces[0] !== 'lo') {
    problems.push('network namespace must contain only the loopback interface');
  }
  for (const [name, value, max] of [
    ['memory.max', state.memoryMax, MAX_MEMORY],
    ['memory.swap.max', state.swapMax, 0n],
    ['pids.max', state.pidsMax, MAX_TASKS],
  ]) {
    try {
      const n = unsigned(value, name);
      if ((name !== 'memory.swap.max' && n === 0n) || n > max) problems.push(`${name} exceeds the proposed limit`);
    } catch (error) { problems.push(error.message); }
  }
  const cpu = String(state.cpuMax ?? '').trim().split(/\s+/);
  try {
    if (cpu.length !== 2) throw new Error('invalid cpu.max');
    const quota = unsigned(cpu[0], 'CPU quota');
    const period = unsigned(cpu[1], 'CPU period');
    if (quota === 0n || period === 0n || quota * 2n > period) problems.push('cpu.max exceeds half of one CPU');
  } catch (error) { problems.push(error.message); }
  return problems;
}

function parseNetworkDevices(text) {
  const interfaces = [];
  for (const line of text.split('\n')) {
    const match = /^\s*([^\s:]+):\s*\d/.exec(line);
    if (match) interfaces.push(match[1]);
  }
  if (!interfaces.length || new Set(interfaces).size !== interfaces.length) throw new Error('invalid network interface listing');
  return interfaces;
}

function readTrustedHostNetwork(file) {
  const match = /^\/run\/lidex-treasury-assets-([0-9a-f]{16})\/host-netns$/.exec(file ?? '');
  if (!match) throw new Error('trusted host namespace file is required');
  const unit = `lidex-treasury-test-${match[1]}.service`;
  if (file !== assetPath(unit, 'host-netns')) throw new Error('invalid host namespace reference');
  const text = readAsset(unit, 'host-netns').trim();
  if (!/^net:\[\d+\]$/.test(text)) throw new Error('invalid trusted host namespace');
  return text;
}

function inspectSandbox() {
  const cgroup = fs.readFileSync('/proc/self/cgroup', 'utf8').split('\n').find(line => line.startsWith('0::'));
  if (!cgroup) throw new Error('unified cgroup v2 is required');
  const relative = cgroup.slice(3);
  if (!relative.startsWith('/') || relative.split('/').includes('..')) throw new Error('invalid cgroup path');
  const root = path.resolve('/sys/fs/cgroup');
  const group = path.resolve(root, '.' + relative);
  if (group !== root && !group.startsWith(root + path.sep)) throw new Error('cgroup path escapes root');
  const read = name => fs.readFileSync(path.join(group, name), 'utf8').trim();
  return {
    selfNetwork: fs.readlinkSync('/proc/self/ns/net'), initNetwork: readTrustedHostNetwork(process.env.LIDEX_HOST_NETNS_FILE),
    // /proc/net/dev is scoped to the reading process's network namespace.
    interfaces: parseNetworkDevices(fs.readFileSync('/proc/net/dev', 'utf8')),
    memoryMax: read('memory.max'), swapMax: read('memory.swap.max'),
    pidsMax: read('pids.max'), cpuMax: read('cpu.max'),
  };
}

function requireSandbox() {
  const issues = evaluateSandbox(inspectSandbox());
  if (issues.length) throw new Error(`unsafe test environment: ${issues.join('; ')}`);
}
module.exports = { evaluateSandbox, inspectSandbox, requireSandbox, parseNetworkDevices, readTrustedHostNetwork };
