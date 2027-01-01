'use strict';
const assert = require('node:assert/strict');
const { makeCometTestConfig } = require('./fixtures/comet-treasury-config');
const template = `proxy_app = "tcp://127.0.0.1:26658"
priv_validator_laddr = ""
[rpc]
laddr = "tcp://0.0.0.0:26657"
grpc_laddr = "tcp://0.0.0.0:9090"
pprof_laddr = "localhost:6060"
[p2p]
laddr = "tcp://0.0.0.0:26656"
external_address = "example.invalid:26656"
seeds = "untrusted-seed"
persistent_peers = ""
addr_book_strict = true
pex = true
allow_duplicate_ip = false
[instrumentation]
prometheus = true
`;
const config = { p2pPort: 28001, rpcPort: 28101, abciPort: 28201,
  peers: [{ nodeId: '1'.repeat(40), p2pPort: 28002 }, { nodeId: '2'.repeat(40), p2pPort: 28003 }] };
async function run(suite) {
  await suite.test('constructs loopback-only synthetic test endpoints and disables discovery', () => {
    const out = makeCometTestConfig(template, config);
    assert.match(out, /proxy_app = "tcp:\/\/127\.0\.0\.1:28201"/);
    assert.match(out, /laddr = "tcp:\/\/127\.0\.0\.1:28101"/);
    assert.match(out, /laddr = "tcp:\/\/127\.0\.0\.1:28001"/);
    assert.match(out, /grpc_laddr = ""/);
    assert.match(out, /pprof_laddr = ""/);
    assert.match(out, /external_address = ""/);
    assert.match(out, /seeds = ""/);
    assert.match(out, /pex = false/);
    assert.match(out, /prometheus = false/);
    assert(!out.includes('0.0.0.0'));
    assert(!out.includes('example.invalid'));
  });
  await suite.test('refuses ambiguous templates, duplicate ports and invalid peers', () => {
    assert.throws(() => makeCometTestConfig(template.replace('pex = true', ''), config));
    assert.throws(() => makeCometTestConfig(template.replace('pex = true', 'pex = true\npex = false'), config));
    assert.throws(() => makeCometTestConfig(template, { ...config, rpcPort: config.p2pPort }));
    assert.throws(() => makeCometTestConfig(template, { ...config, peers: [config.peers[0], config.peers[0]] }));
    assert.throws(() => makeCometTestConfig(template, { ...config, peers: [{ nodeId: 'bad', p2pPort: 28002 }, config.peers[1]] }));
  });
}
module.exports = { title: 'Isolated CometBFT test configuration', run };
