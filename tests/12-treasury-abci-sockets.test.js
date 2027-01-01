'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { createFixture } = require('./fixtures/comet-treasury-fixture');
const { decodeResponse, decodeVarint, requestFrame } = require('../src/abci/protobuf');
const { TREASURY_ROUTING } = require('../src/treasury-routing');

async function launch(root, index, requestedPort = 0) {
  const script = path.join(__dirname, 'fixtures', 'treasury-abci-socket-child.js');
  const child = spawn(process.execPath, [script, root, String(index), String(requestedPort)], { stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`test child ${index} startup timed out: ${output}`)), 15000);
    child.stdout.on('data', data => {
      output += data;
      const match = /TEST_READY (\d+)/.exec(output);
      if (match) { clearTimeout(timer); resolve(Number(match[1])); }
    });
    child.stderr.on('data', data => { output += data; });
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('exit', code => { clearTimeout(timer); reject(new Error(`test child ${index} exited ${code}: ${output}`)); });
  }).catch(error => { child.kill('SIGKILL'); throw error; });
  const socket = net.createConnection({ host: '127.0.0.1', port });
  await once(socket, 'connect');
  let buffer = Buffer.alloc(0);
  const waiters = [];
  socket.on('data', data => {
    buffer = Buffer.concat([buffer, data]);
    while (buffer.length) {
      const frame = decodeVarint(buffer, 0);
      if (!frame || buffer.length < frame.bytes + frame.value) break;
      const message = decodeResponse(buffer.subarray(frame.bytes, frame.bytes + frame.value));
      buffer = buffer.subarray(frame.bytes + frame.value);
      const waiter = waiters.shift();
      if (waiter) waiter.resolve(message);
    }
  });
  socket.on('error', error => { while (waiters.length) waiters.shift().reject(error); });
  return {
    child, socket,
    request(message) {
      return new Promise((resolve, reject) => { waiters.push({ resolve, reject }); socket.write(requestFrame(message)); });
    },
    async close() {
      socket.destroy();
      if (child.exitCode === null && child.signalCode === null) {
        const exited = once(child, 'exit');
        child.kill('SIGTERM');
        await exited;
      }
    },
  };
}

async function run(suite) {
  await suite.test('disposable ABCI app can bind an explicitly selected loopback test port', async () => {
    const fixture = await createFixture();
    let child;
    try {
      const reservation = net.createServer();
      reservation.listen(0, '127.0.0.1');
      await once(reservation, 'listening');
      const port = reservation.address().port;
      await new Promise((resolve, reject) => reservation.close(error => error ? reject(error) : resolve()));
      child = await launch(fixture.root, 1, port);
      assert.equal(child.socket.remotePort, port);
      const info = await child.request({ info: {} });
      assert.equal(String(info.info.lastBlockHeight), '0');
    } finally {
      if (child) await child.close();
      fs.rmSync(fixture.root, { recursive: true, force: true });
    }
  });

  await suite.test('three socket applications agree and restart across synthetic activation', async () => {
    const fixture = await createFixture();
    const children = [];
    try {
      const comet = JSON.parse(fs.readFileSync(path.join(fixture.root, 'comet-genesis.json'), 'utf8'));
      const votes = comet.validators.map(v => ({ validator: { address: Buffer.from(v.address, 'hex'), votingPower: v.power }, blockIdFlag: 2 }));
      for (let i = 1; i <= 3; i++) children.push(await launch(fixture.root, i));
      for (let height = 1; height <= 4; height++) {
        const hashes = [];
        for (let index = 0; index < children.length; index++) {
          let child = children[index];
          const time = { seconds: String(1800000000 + height), nanos: 0 };
          const lastCommit = { votes: height === 1 ? [] : votes };
          const common = { height: String(height), time, txs: [] };
          const proposal = await child.request({ processProposal: { ...common, proposedLastCommit: lastCommit } });
          assert.equal(proposal.processProposal.status, 1);
          const finalized = await child.request({ finalizeBlock: { ...common, decidedLastCommit: lastCommit } });
          const hash = Buffer.from(finalized.finalizeBlock.appHash).toString('hex');
          hashes.push(hash);
          if (height === 3 && index === 2) {
            // Deliberate disposable-process crash after FinalizeBlock and before
            // Commit: no journal record for this height must be assumed.
            const exited = once(child.child, 'exit');
            child.child.kill('SIGKILL');
            child.socket.destroy();
            await exited;
            child = await launch(fixture.root, 3);
            children[index] = child;
            const info = await child.request({ info: {} });
            assert.equal(String(info.info.lastBlockHeight), '2');
            const retried = await child.request({ finalizeBlock: { ...common, decidedLastCommit: lastCommit } });
            assert.equal(Buffer.from(retried.finalizeBlock.appHash).toString('hex'), hash);
          }
          await child.request({ commit: {} });
        }
        assert.equal(new Set(hashes).size, 1, `apps disagree at height ${height}`);
        async function balance(child, address) {
          const result = await child.request({ query: { path: `/account/${address}` } });
          assert.equal(result.query.code ?? 0, 0);
          return BigInt(JSON.parse(Buffer.from(result.query.value).toString('utf8')).balance);
        }
        const foundation = TREASURY_ROUTING.recipients.foundation;
        if (height === 2) {
          assert(await balance(children[0], '0x00000000000000000000000000000000f5700310') > 0n);
          assert.equal(await balance(children[0], foundation), 0n);
        }
        if (height === 3) {
          for (const address of Object.values(TREASURY_ROUTING.recipients)) assert(await balance(children[0], address) > 0n);
          await children[2].close();
          children[2] = await launch(fixture.root, 3);
          const info = await children[2].request({ info: {} });
          assert.equal(String(info.info.lastBlockHeight), '3');
          assert.equal(Buffer.from(info.info.lastBlockAppHash).toString('hex'), hashes[0]);
          assert.equal(await balance(children[2], foundation), await balance(children[0], foundation));
        }
        if (height === 4) {
          // Crash after Commit has returned: the journal must recover height 4.
          const crashed = children[2];
          const exited = once(crashed.child, 'exit');
          crashed.child.kill('SIGKILL');
          crashed.socket.destroy();
          await exited;
          children[2] = await launch(fixture.root, 3);
          const info = await children[2].request({ info: {} });
          assert.equal(String(info.info.lastBlockHeight), '4');
          assert.equal(Buffer.from(info.info.lastBlockAppHash).toString('hex'), hashes[0]);
          assert.equal(await balance(children[2], foundation), await balance(children[0], foundation));
        }
      }
    } finally {
      await Promise.all(children.map(child => child.close()));
      fs.rmSync(fixture.root, { recursive: true, force: true });
    }
  }, { timeoutMs: 90000 });
}
module.exports = { title: 'Disposable treasury ABCI socket processes', run };
