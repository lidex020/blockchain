'use strict';
const assert = require('node:assert/strict');
const { UNITS, LIMITS, memoryFromText, parseUnit, assess } = require('../scripts/treasury-test-preflight');

function healthy(height) {
  return {
    chainId: 72122, height, availableBytes: LIMITS.minimumAvailableBytes,
    freeDiskBytes: LIMITS.minimumFreeDiskBytes, cpuCount: 4, load1: 1,
    swapUsedBytes: 32 * 1024 * 1024,
    units: Object.fromEntries(UNITS.map(u => [u, { activeState: 'active', restarts: 0 }])),
  };
}
async function run(suite) {
  await suite.test('parses memory and systemd status without defaulting missing values', async () => {
    assert.deepEqual(memoryFromText('MemAvailable: 4096 kB\nSwapTotal: 100 kB\nSwapFree: 75 kB\n'), { availableBytes: 4096 * 1024, swapUsedBytes: 25 * 1024 });
    assert.throws(() => memoryFromText('MemAvailable: 100 kB\nSwapTotal: 10 kB\n'));
    assert.throws(() => memoryFromText('MemAvailable: 100 kB\nSwapTotal: 10 kB\nSwapFree: 11 kB\n'));
    assert.deepEqual(parseUnit('NRestarts=1\nActiveState=active\n', 'test'), { activeState: 'active', restarts: 1 });
    assert.throws(() => parseUnit('ActiveState=active\n', 'test'));
  });
  await suite.test('requires complete healthy advancing samples and stable services', async () => {
    assert.deepEqual(assess([healthy(10), healthy(11), healthy(12)]), []);
    assert(assess([healthy(10)]).length > 0);
    const cases = [
      s => { s[1].height = 10; },
      s => { s[2].chainId = 1; },
      s => { s[1].availableBytes--; },
      s => { s[1].freeDiskBytes--; },
      s => { s[1].load1 = 3; },
      s => { s[1].cpuCount = 3; },
      s => { s[1].swapUsedBytes += LIMITS.maxSwapIncreaseBytes + 1; },
      s => { s[1].units[UNITS[0]].activeState = 'inactive'; },
      s => { s[2].units[UNITS[1]].restarts++; },
      s => { delete s[2].units[UNITS[2]]; },
    ];
    for (const mutate of cases) {
      const samples = [healthy(10), healthy(11), healthy(12)];
      mutate(samples);
      assert(assess(samples).length > 0);
    }
  });
}
module.exports = { title: 'Read-only treasury test preflight', run };
