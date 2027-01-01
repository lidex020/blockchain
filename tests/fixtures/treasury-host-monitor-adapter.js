'use strict';
// Experimental adapter: no CLI. Do not deploy until systemd watchdog, service
// dependency and real-host behaviour have been independently tested.
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { performance } = require('node:perf_hooks');
const { sample } = require('../../scripts/treasury-test-preflight');
const execDefault = promisify(execFile);
const UNIT = /^lidex-treasury-test-[0-9a-f]{16}\.service$/;
const KEYS = ['Id', 'LoadState', 'Transient', 'Description', 'InvocationID', 'ActiveState', 'BindsTo', 'After'];

function parseSystemdStatus(text) {
  const result = {};
  for (const line of text.trim().split('\n')) {
    const i = line.indexOf('=');
    if (i < 0) throw new Error('malformed systemd status');
    const key = line.slice(0, i), value = line.slice(i + 1);
    if (!KEYS.includes(key) || Object.hasOwn(result, key)) throw new Error('unexpected or duplicate systemd status field');
    result[key] = value;
  }
  for (const key of KEYS) if (!Object.hasOwn(result, key)) throw new Error('missing systemd status field');
  return result;
}

function createHostMonitorAdapter({ rpc, exec = execDefault, readSample = sample, clock = () => performance.now(),
  wallClock = () => Date.now(), monitorInvocation, heartbeatWriter }) {
  const url = new URL(rpc);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Error('invalid monitoring RPC URL');
  function unitName(unit) { if (!UNIT.test(unit ?? '')) throw new Error('refusing non-test unit'); return unit; }
  async function command(binary, args) {
    const result = await exec(binary, args, { timeout: 5000, maxBuffer: 128 * 1024 });
    return result.stdout;
  }
  let sequence = 0;
  return {
    async sample() {
      const state = await readSample(url.href);
      return { ...state, nowMs: clock(), rpcAvailable: true };
    },
    async inspectTarget(unit) {
      unitName(unit);
      const args = ['show', unit, '--no-pager', ...KEYS.map(key => `--property=${key}`)];
      return parseSystemdStatus(await command('/usr/bin/systemctl', args));
    },
    async stopTarget(unit) {
      unitName(unit);
      await command('/usr/bin/systemctl', ['stop', unit]);
    },
    async notifyReady() { await command('/usr/bin/systemd-notify', ['--ready']); },
    async watchdog() { await command('/usr/bin/systemd-notify', ['WATCHDOG=1']); },
    async heartbeat(target) {
      const unit = unitName(target?.unit);
      const token = unit.slice('lidex-treasury-test-'.length, -'.service'.length);
      const monitorUnit = `lidex-treasury-monitor-${token}.service`;
      if (target.monitorUnit !== monitorUnit || !/^[0-9a-f]{32}$/.test(target.invocation ?? '') || /^0+$/.test(target.invocation) ||
          !/^[0-9a-f]{32}$/.test(monitorInvocation ?? '') || /^0+$/.test(monitorInvocation) || typeof heartbeatWriter !== 'function') {
        throw new Error('invalid heartbeat target or monitor identity');
      }
      const timeMs = wallClock();
      if (!Number.isSafeInteger(timeMs) || timeMs < 0) throw new Error('invalid heartbeat time');
      await heartbeatWriter({ schema: 'lidex-disposable-monitor-v1', phase: 'approved', testUnit: unit,
        testInvocation: target.invocation, monitorUnit, monitorInvocation, sequence, timeMs });
      sequence++;
    },
    async sleep(ms) {
      if (!Number.isSafeInteger(ms) || ms < 0 || ms > 15000) throw new Error('invalid monitor sleep');
      await new Promise(resolve => setTimeout(resolve, ms));
    },
  };
}
module.exports = { parseSystemdStatus, createHostMonitorAdapter };
