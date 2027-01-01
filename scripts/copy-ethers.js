#!/usr/bin/env node
'use strict';
/**
 * Stage the ethers UMD build into web/ so the site never depends on a CDN.
 *
 * The explorer loads ethers lazily, on the first write. It used to load it from
 * cdn.jsdelivr.net, which means a blocked CDN or a hostile network could stop
 * every visitor from building a transaction, and a content blocker that drops
 * the request without firing onload or onerror could stop the button entirely.
 * Serving the same file from our own origin removes that dependency.
 *
 * Run by `npm run build:wallet`, which Vercel executes on every deploy, and by
 * `npm run build` locally. The file is committed so the site works without a
 * build step.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'node_modules', 'ethers', 'dist', 'ethers.umd.min.js');
const DEST = path.join(ROOT, 'web', 'ethers.umd.min.js');

function main() {
  if (!fs.existsSync(SRC)) {
    // A deploy that cannot see node_modules must not ship a broken write path.
    if (fs.existsSync(DEST)) {
      process.stdout.write(
        `copy-ethers: node_modules/ethers is not present; keeping the committed web/ethers.umd.min.js (${fs.statSync(DEST).size} bytes)\n`,
      );
      process.exit(0);
    }
    process.stderr.write('copy-ethers: nothing to copy from and no committed web/ethers.umd.min.js. Run npm ci first.\n');
    process.exit(1);
  }
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'node_modules', 'ethers', 'package.json'), 'utf8'));
  const body = fs.readFileSync(SRC);
  const same = fs.existsSync(DEST) && fs.readFileSync(DEST).equals(body);
  if (!same) fs.writeFileSync(DEST, body);
  process.stdout.write(
    `copy-ethers: ethers ${pkg.version} ${same ? 'already staged' : 'staged'} at web/ethers.umd.min.js (${body.length} bytes)\n`,
  );
}

main();
