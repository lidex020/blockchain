'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { createFixture } = require('./fixtures/comet-treasury-fixture');
const { cometAddressForKey } = require('../src/abci/application');

async function run(suite) {
  await suite.test('generates only disposable, matching Comet and ABCI test inputs', async () => {
    const fixture = await createFixture();
    try {
      const read = name => JSON.parse(fs.readFileSync(path.join(fixture.root, name), 'utf8'));
      const genesis = JSON.parse(fs.readFileSync(fixture.genesisPath, 'utf8'));
      const comet = read('comet-genesis.json');
      const mapping = read('comet-validator-map.json');
      const spec = read('node-spec.json');
      assert.equal(String(genesis.chain_id), '721221');
      assert.notEqual(String(genesis.chain_id), '72122');
      assert.equal(genesis.network, 'devnet');
      assert.equal(comet.validators.length, 3);
      assert.equal(mapping.validators.length, 3);
      assert.equal(spec.validators.length, 3);
      assert.equal((fs.statSync(fixture.root).mode & 0o077), 0);
      for (let i = 0; i < 3; i++) {
        const dir = path.join(fixture.root, `validator-${i + 1}`);
        const validatorPath = path.join(dir, 'priv_validator_key.json');
        const nodePath = path.join(dir, 'node_key.json');
        assert.equal(fs.statSync(validatorPath).mode & 0o077, 0);
        assert.equal(fs.statSync(nodePath).mode & 0o077, 0);
        const key = JSON.parse(fs.readFileSync(validatorPath, 'utf8'));
        const pub = Buffer.from(key.pub_key.value, 'base64');
        const secret = Buffer.from(key.priv_key.value, 'base64');
        assert.equal(secret.length, 64);
        assert.deepEqual(secret.subarray(32), pub);
        const privateKey = crypto.createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), secret.subarray(0, 32)]), format: 'der', type: 'pkcs8' });
        const publicKey = crypto.createPublicKey(privateKey).export({ format: 'der', type: 'spki' });
        assert.deepEqual(publicKey.subarray(-32), pub);
        const address = cometAddressForKey('ed25519', pub);
        assert.equal(key.address.toLowerCase(), address);
        assert(mapping.validators.some(v => v.cometAddress === address));
        assert(comet.validators.some(v => v.address.toLowerCase() === address));
        const node = JSON.parse(fs.readFileSync(nodePath, 'utf8'));
        const nodeSecret = Buffer.from(node.priv_key.value, 'base64');
        assert.equal(nodeSecret.length, 64);
        assert.equal(cometAddressForKey('ed25519', nodeSecret.subarray(32)), spec.validators[i].node_id);
      }
    } finally {
      fs.rmSync(fixture.root, { recursive: true, force: true });
    }
  });
}
module.exports = { title: 'Disposable CometBFT fixture preparation', run };
