'use strict';
// Root-owned control files shared read-only with the disposable test user.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function assetDirectory(testUnit) {
  const match = /^lidex-treasury-test-([0-9a-f]{16})\.service$/.exec(testUnit ?? '');
  if (!match) throw new Error('invalid disposable test unit');
  return `/run/lidex-treasury-assets-${match[1]}`;
}
function assetPath(testUnit, name) {
  if (!['host-netns', 'monitor-heartbeat.json'].includes(name)) throw new Error('invalid control asset');
  return path.join(assetDirectory(testUnit), name);
}
function verifyRootOwned(file, expectDirectory, io = fs) {
  if (io.realpathSync(file) !== file) throw new Error('control path must not contain symlinks');
  let current = file;
  while (true) {
    const stat = io.lstatSync(current);
    const directory = current !== file || expectDirectory;
    if (stat.uid !== 0 || (stat.mode & 0o022) !== 0 || (directory ? !stat.isDirectory() : !stat.isFile())) {
      throw new Error('control path must be root-owned and not writable by other users');
    }
    if (current === '/') break;
    current = path.dirname(current);
  }
}
function readAsset(testUnit, name) {
  const file = assetPath(testUnit, name);
  verifyRootOwned(file, false);
  const stat = fs.statSync(file);
  if (stat.size > 4096) throw new Error('control file is too large');
  return fs.readFileSync(file, 'utf8');
}
function writeHeartbeat(testUnit, value) {
  const dir = assetDirectory(testUnit);
  verifyRootOwned(dir, true);
  const file = assetPath(testUnit, 'monitor-heartbeat.json');
  let existing = false;
  try { fs.lstatSync(file); existing = true; } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (existing) verifyRootOwned(file, false);
  const temp = path.join(dir, `.monitor-heartbeat-${crypto.randomBytes(12).toString('hex')}`);
  let fd;
  try {
    fd = fs.openSync(temp, 'wx', 0o644);
    fs.fchmodSync(fd, 0o644);
    fs.writeFileSync(fd, JSON.stringify(value) + '\n');
    fs.fsyncSync(fd);
    fs.closeSync(fd); fd = undefined;
    fs.renameSync(temp, file);
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    if (fs.existsSync(temp)) fs.unlinkSync(temp);
  }
}
module.exports = { assetDirectory, assetPath, readAsset, writeHeartbeat, verifyRootOwned };
