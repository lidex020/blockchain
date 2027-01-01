'use strict';
const assert = require('node:assert/strict');
const { UNITS } = require('../scripts/treasury-test-preflight');
const { initialMonitor, evaluateMonitor } = require('./fixtures/treasury-monitor-policy');
const MIB = 1024 * 1024;
const sample = (t = 0, h = 100) => ({ nowMs: t, height: h, chainId: 72122, rpcAvailable: true,
  availableBytes: 3500 * MIB, swapUsedBytes: 32 * MIB, load1: 1,
  units: Object.fromEntries(UNITS.map(u => [u, { activeState: 'active', restarts: 0 }])) });
async function run(suite) {
  await suite.test('requires a healthy baseline and stays active on progressing samples', () => {
    assert.throws(() => initialMonitor({ ...sample(), availableBytes: 2800 * MIB }));
    assert.throws(() => initialMonitor({ ...sample(), rpcAvailable: false }));
    const baseline = initialMonitor(sample());
    const result = evaluateMonitor(baseline, sample(15000, 101));
    assert.equal(result.stop, false);
    assert.equal(result.state.lastProgressTime, 15000);
  });
  await suite.test('stops on unhealthy services, memory, swap, missing metrics or wrong chain', () => {
    const baseline = initialMonitor(sample());
    const mutate = [
      s => { s.availableBytes = 2500 * MIB; },
      s => { s.swapUsedBytes = 289 * MIB; },
      s => { delete s.availableBytes; },
      s => { delete s.load1; },
      s => { s.chainId = 1; },
      s => { s.height = 99; },
      s => { s.units[UNITS[0]].activeState = 'inactive'; },
      s => { s.units[UNITS[1]].restarts = 1; },
      s => { delete s.units[UNITS[2]]; },
    ];
    for (const change of mutate) {
      const s = sample(15000, 101); change(s);
      const result = evaluateMonitor(baseline, s);
      assert.equal(result.stop, true);
      assert.equal(evaluateMonitor(result.state, sample(16000, 102)).stop, true, 'stop decision must remain sticky');
    }
    assert.equal(evaluateMonitor(baseline, sample(-1, 101)).stop, true);
  });
  await suite.test('stops after repeated RPC failures, a 60 second stall or sustained CPU load', () => {
    let state = initialMonitor(sample());
    for (let i = 1; i <= 3; i++) {
      const s = sample(i * 10000, 100); s.rpcAvailable = false;
      const decision = evaluateMonitor(state, s); state = decision.state;
      assert.equal(decision.stop, i === 3);
    }
    state = initialMonitor(sample());
    assert.equal(evaluateMonitor(state, sample(59999, 100)).stop, false);
    assert.equal(evaluateMonitor(state, sample(60000, 100)).stop, true);
    state = initialMonitor(sample());
    for (let i = 1; i <= 3; i++) {
      const s = sample(i * 10000, 100 + i); s.load1 = 3.1;
      const decision = evaluateMonitor(state, s); state = decision.state;
      assert.equal(decision.stop, i === 3);
    }
  });
}
module.exports = { title: 'Treasury VPS test monitoring policy', run };
