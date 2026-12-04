// Drive a real node the way the site does, deploy one ERC-20 through the
// factory, then read it back through fs_assets exactly like viewCreate does.
const path = require('path');
const { spawn } = require('child_process');
const { ethers } = require('ethers');
process.chdir('/home/user/blockchain');
const NETDIR = path.join(process.cwd(), 'data', 'probe-kind');
const fs = require('fs');
if (!fs.existsSync(path.join(NETDIR, 'genesis.json'))) {
  const r = require('child_process').spawnSync(process.execPath,
    ['scripts/init-devnet.js', '--out', NETDIR, '--validators', '1', '--seed', 'fs-probe-kind', '--block-time', '250', '--quiet'],
    { encoding: 'utf8' });
  if (r.status !== 0) { console.error(r.stdout, r.stderr); process.exit(1); }
}
console.log('network at', NETDIR);
