'use strict';
// Coordination for a future independent monitor. Injected adapters only;
// this module has no CLI and does not call systemctl by itself.
const { assess } = require('../../scripts/treasury-test-preflight');
const { initialMonitor, evaluateMonitor } = require('./treasury-monitor-policy');
const UNIT = /^lidex-treasury-test-[0-9a-f]{16}\.service$/;
const METHODS = ['sample', 'inspectTarget', 'stopTarget', 'notifyReady', 'watchdog', 'heartbeat', 'sleep'];

function validateTarget(target, status) {
  if (!target || !UNIT.test(target.unit ?? '') || !/^[0-9a-f]{32}$/.test(target.invocation ?? '')) throw new Error('invalid disposable target identity');
  const token = target.unit.slice('lidex-treasury-test-'.length, -'.service'.length);
  if (!status || status.Id !== target.unit || status.Transient !== 'yes' ||
      status.Description !== `LIDEX disposable treasury test ${token}` ||
      status.InvocationID !== target.invocation) throw new Error('disposable target identity mismatch');
  if (target.monitorUnit !== undefined) {
    const expected = `lidex-treasury-monitor-${token}.service`;
    if (target.monitorUnit !== expected || status.LoadState !== 'loaded' ||
        !String(status.BindsTo ?? '').split(/\s+/).includes(expected) ||
        !String(status.After ?? '').split(/\s+/).includes(expected)) {
      throw new Error('disposable test is not bound to the expected monitor');
    }
  }
  if (!['active', 'activating', 'inactive', 'failed'].includes(status.ActiveState)) throw new Error('unknown disposable target state');
  return status.ActiveState;
}
function validateAdapter(adapter) {
  for (const name of METHODS) if (typeof adapter?.[name] !== 'function') throw new Error(`missing supervisor adapter: ${name}`);
}
async function safeStop(adapter, target) {
  const status = await adapter.inspectTarget(target.unit);
  const state = validateTarget(target, status);
  if (state === 'inactive' || state === 'failed') return false;
  await adapter.stopTarget(target.unit);
  return true;
}
async function baseline(adapter) {
  const samples = [];
  for (let i = 0; i < 3; i++) {
    samples.push(await adapter.sample());
    if (i < 2) await adapter.sleep(15000);
  }
  const issues = assess(samples);
  if (issues.length) throw new Error(`host preflight failed: ${issues.join('; ')}`);
  return initialMonitor(samples[2]);
}
async function monitorActive(adapter, target, state) {
  for (let i = 0; i < 60; i++) {
    await adapter.watchdog();
    await adapter.sleep(5000);
    const unitState = validateTarget(target, await adapter.inspectTarget(target.unit));
    if (unitState === 'inactive') return { outcome: 'finished' };
    if (unitState === 'failed') throw new Error('disposable test service failed');
    const decision = evaluateMonitor(state, await adapter.sample());
    state = decision.state;
    if (decision.stop) throw new Error(`host monitor requested stop: ${decision.reasons.join('; ')}`);
    await adapter.heartbeat(target);
  }
  throw new Error('disposable test exceeded monitor runtime');
}
async function stopAfterError(adapter, target, error) {
  try { await safeStop(adapter, target); }
  catch (stopError) { throw new AggregateError([error, stopError], 'monitor failed and disposable target could not be stopped safely'); }
  throw error;
}

// For a test already running and waiting for monitor readiness.
async function supervise(adapter, target) {
  validateAdapter(adapter);
  validateTarget(target, await adapter.inspectTarget(target?.unit));
  try {
    const state = await baseline(adapter);
    const current = validateTarget(target, await adapter.inspectTarget(target.unit));
    if (current !== 'active' && current !== 'activating') throw new Error('disposable test service stopped before readiness');
    await adapter.heartbeat(target);
    await adapter.notifyReady();
    return await monitorActive(adapter, target, state);
  } catch (error) { return stopAfterError(adapter, target, error); }
}

// Monitor starts first, confirms host health, signals systemd readiness, then
// waits for the BindsTo-dependent disposable service and learns its invocation.
async function superviseBootstrap(adapter, unit) {
  validateAdapter(adapter);
  if (!UNIT.test(unit ?? '')) throw new Error('invalid disposable target unit');
  let target = null;
  try {
    let state = await baseline(adapter);
    await adapter.notifyReady();
    for (let i = 0; i < 12; i++) {
      await adapter.watchdog();
      const status = await adapter.inspectTarget(unit);
      if (status.LoadState !== 'not-found') {
        const token = unit.slice('lidex-treasury-test-'.length, -'.service'.length);
        target = { unit, invocation: status.InvocationID, monitorUnit: `lidex-treasury-monitor-${token}.service` };
        const active = validateTarget(target, status);
        if (active !== 'active' && active !== 'activating') throw new Error('disposable test service failed to start');
        const decision = evaluateMonitor(state, await adapter.sample());
        state = decision.state;
        if (decision.stop) throw new Error(`host monitor requested stop: ${decision.reasons.join('; ')}`);
        await adapter.heartbeat(target);
        return await monitorActive(adapter, target, state);
      }
      const decision = evaluateMonitor(state, await adapter.sample());
      state = decision.state;
      if (decision.stop) throw new Error(`host monitor requested stop: ${decision.reasons.join('; ')}`);
      await adapter.sleep(5000);
    }
    throw new Error('disposable test service did not start before timeout');
  } catch (error) {
    // systemd BindsTo is still required so an unexpected monitor exit stops a
    // dependent test, including races before an invocation has been observed.
    if (target) return stopAfterError(adapter, target, error);
    throw error;
  }
}
module.exports = { validateTarget, safeStop, supervise, superviseBootstrap };
