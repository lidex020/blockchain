'use strict';
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { createFixture } = require('./fixtures/comet-treasury-fixture');
const { prepareCometHomes } = require('./fixtures/comet-treasury-setup');

// A CLI stub for testing setup logic only; this is NOT a CometBFT process.
const mockTemplate = `proxy_app = ""
priv_validator_laddr = ""
[rpc]
laddr = ""
grpc_laddr = ""
pprof_laddr = ""
[p2p]
laddr = ""
external_address = ""
seeds = ""
persistent_peers = ""
addr_book_strict = true
pex = true
allow_duplicate_ip = false
[instrumentation]
prometheus = true
`;
async function mockCli(args) {
  assert.equal(args[1], '--home');
  const home = args[2];
  if (args[0] === 'init') {
    const dir = path.join(home, 'config');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'config.toml'), mockTemplate);
    fs.writeFileSync(path.join(dir, 'genesis.json'), '{}');
    return '';
  }
  if (args[0] === 'show-node-id') {
    const key = JSON.parse(fs.readFileSync(path.join(home, 'config', 'node_key.json'), 'utf8'));
    const pub = Buffer.from(key.priv_key.value, 'base64').subarray(32);
    return crypto.createHash('sha256').update(pub).digest().subarray(0, 20).toString('hex');
  }
  throw new Error('unexpected mock CLI command');
}
async function run(suite) {
  await suite.test('prepares three isolated homes with a stub CLI and refuses reuse', async () => {
    const fixture = await createFixture();
    try {
      const homes = await prepareCometHomes(fixture.root, mockCli);
      assert.equal(homes.length, 3);
      for (const [i, h] of homes.entries()) {
        const dir = path.join(h.home, 'config');
        const config = fs.readFileSync(path.join(dir, 'config.toml'), 'utf8');
        assert(config.includes(`proxy_app = "tcp://127.0.0.1:${h.abciPort}"`));
        assert(config.includes(`laddr = "tcp://127.0.0.1:${h.rpcPort}"`));
        assert(config.includes('pex = false'));
        assert.equal(fs.statSync(path.join(dir, 'node_key.json')).mode & 0o077, 0);
        assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'genesis.json'), 'utf8')).chain_id, '721221');
        assert.equal(h.p2pPort, 28001 + i);
      }
      await assert.rejects(prepareCometHomes(fixture.root, mockCli), /refusing to reuse/);
    } finally { fs.rmSync(fixture.root, { recursive: true, force: true }); }
  });
  await suite.test('refuses a CLI whose generated node identity disagrees', async () => {
    const fixture = await createFixture();
    try {
      await assert.rejects(prepareCometHomes(fixture.root, args => args[0] === 'show-node-id' ? '0'.repeat(40) : mockCli(args)), /node ID disagrees/);
    } finally { fs.rmSync(fixture.root, { recursive: true, force: true }); }
  });
}
module.exports = { title: 'Disposable CometBFT home preparation', run };
