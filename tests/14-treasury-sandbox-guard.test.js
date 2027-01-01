'use strict';
const assert = require('node:assert/strict');
const { evaluateSandbox, parseNetworkDevices, readTrustedHostNetwork } = require('./fixtures/treasury-sandbox-guard');
const safe = () => ({ selfNetwork: 'net:[101]', initNetwork: 'net:[100]', interfaces: ['lo'],
  memoryMax: String(768 * 1024 * 1024), swapMax: '0', pidsMax: '128', cpuMax: '50000 100000' });
async function run(suite) {
  await suite.test('refuses an unspecified or untrusted host namespace reference', () => {
    assert.throws(() => readTrustedHostNetwork());
    assert.throws(() => readTrustedHostNetwork('/tmp/host-netns'));
    assert.throws(() => readTrustedHostNetwork('/run/lidex-treasury-assets-0000000000000000/../host-netns'));
  });
  await suite.test('reads interface names from the current network namespace', () => {
    assert.deepEqual(parseNetworkDevices('Inter-| Receive | Transmit\n face |bytes packets\n lo: 0 0 0 0\n'), ['lo']);
    assert.deepEqual(parseNetworkDevices(' lo: 0 0\n eth0: 10 11\n'), ['lo', 'eth0']);
    assert.throws(() => parseNetworkDevices('no devices'));
    assert.throws(() => parseNetworkDevices('lo: 0\nlo: 1\n'));
  });
  await suite.test('accepts only a loopback-only namespace with finite conservative cgroup limits', () => {
    assert.deepEqual(evaluateSandbox(safe()), []);
    const mutations = [
      s => { s.selfNetwork = s.initNetwork; },
      s => { s.selfNetwork = ''; },
      s => { s.interfaces = ['lo', 'eth0']; },
      s => { s.interfaces = []; },
      s => { s.memoryMax = 'max'; },
      s => { s.memoryMax = String(769 * 1024 * 1024); },
      s => { s.swapMax = '1'; },
      s => { s.pidsMax = '129'; },
      s => { s.cpuMax = 'max 100000'; },
      s => { s.cpuMax = '50001 100000'; },
      s => { s.cpuMax = '0 100000'; },
      s => { s.cpuMax = '50000 0'; },
    ];
    for (const mutate of mutations) {
      const state = safe();
      mutate(state);
      assert(evaluateSandbox(state).length > 0);
    }
  });
}
module.exports = { title: 'Disposable validator sandbox guard', run };
