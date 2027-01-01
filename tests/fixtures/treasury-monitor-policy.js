'use strict';
// Pure decision policy for a proposed external VPS test monitor.
// It does not read the host, start/stop services, or enforce limits.
const { UNITS } = require('../../scripts/treasury-test-preflight');
const MIB = 1024 * 1024;
const MIN_AVAILABLE = 2560 * MIB; // 2.5 GiB
const MAX_SWAP_GROWTH = 256 * MIB;
const STALL_MS = 60000;

function isNumber(n) { return Number.isFinite(n) && n >= 0; }
function initialMonitor(sample) {
  if (!sample || !isNumber(sample.nowMs) || !Number.isSafeInteger(sample.height) || sample.height < 0 ||
      sample.rpcAvailable !== true || sample.chainId !== 72122 || !isNumber(sample.swapUsedBytes) ||
      !isNumber(sample.availableBytes) || !isNumber(sample.load1)) throw new Error('invalid monitor baseline');
  const counters = {};
  for (const unit of UNITS) {
    const state = sample.units?.[unit];
    if (state?.activeState !== 'active' || !Number.isSafeInteger(state?.restarts) || state.restarts < 0) throw new Error('invalid service baseline');
    counters[unit] = state.restarts;
  }
  if (sample.availableBytes < 3 * 1024 * MIB || sample.load1 > 2.5) throw new Error('insufficient baseline headroom');
  return { lastTime: sample.nowMs, lastHeight: sample.height, lastProgressTime: sample.nowMs,
    baselineSwap: sample.swapUsedBytes, restartCounters: counters, rpcFailures: 0, highLoadSamples: 0, stopped: false };
}
function evaluateMonitor(state, sample) {
  if (!state || !sample || !isNumber(sample.nowMs) || sample.nowMs < state.lastTime) return { stop: true, reasons: ['missing or non-monotonic monitoring data'], state: state ? { ...state, stopped: true } : state };
  if (state.stopped) return { stop: true, reasons: ['test was already stopped'], state };
  const next = { ...state, lastTime: sample.nowMs };
  const reasons = [];
  if (!isNumber(sample.availableBytes) || sample.availableBytes < MIN_AVAILABLE) reasons.push('available memory below threshold or unavailable');
  if (!isNumber(sample.swapUsedBytes) || sample.swapUsedBytes > state.baselineSwap + MAX_SWAP_GROWTH) reasons.push('swap increased beyond threshold or unavailable');
  if (!isNumber(sample.load1)) reasons.push('CPU load unavailable');
  else {
    next.highLoadSamples = sample.load1 > 3 ? state.highLoadSamples + 1 : 0;
    if (next.highLoadSamples >= 3) reasons.push('sustained high CPU load');
  }
  for (const unit of UNITS) {
    const unitState = sample.units?.[unit];
    if (unitState?.activeState !== 'active' || !Number.isSafeInteger(unitState?.restarts) || unitState.restarts !== state.restartCounters[unit]) reasons.push(`service unhealthy or restarted: ${unit}`);
  }
  if (sample.rpcAvailable === false) {
    next.rpcFailures = state.rpcFailures + 1;
    if (next.rpcFailures >= 3) reasons.push('production RPC failed repeatedly');
  } else if (sample.rpcAvailable === true) {
    next.rpcFailures = 0;
    if (sample.chainId !== 72122 || !Number.isSafeInteger(sample.height) || sample.height < state.lastHeight) reasons.push('invalid RPC chain or height');
    else if (sample.height > state.lastHeight) { next.lastHeight = sample.height; next.lastProgressTime = sample.nowMs; }
  } else reasons.push('RPC monitoring status unavailable');
  if (sample.nowMs - next.lastProgressTime >= STALL_MS) reasons.push('production height did not advance for 60 seconds');
  next.stopped = reasons.length > 0;
  return { stop: next.stopped, reasons, state: next };
}
module.exports = { initialMonitor, evaluateMonitor };
