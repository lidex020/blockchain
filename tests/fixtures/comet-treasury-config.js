'use strict';
// Local test configuration transformation only. No listeners or processes.
// Real execution still requires a separately verified private network namespace.
function port(value) {
  if (!Number.isInteger(value) || value < 1024 || value > 65535) throw new Error('invalid test port');
  return value;
}
function replaceUnique(text, section, key, value) {
  const lines = text.split('\n');
  let current = '';
  let matches = 0;
  for (let i = 0; i < lines.length; i++) {
    const header = /^\s*\[([^\]]+)\]\s*(?:#.*)?$/.exec(lines[i]);
    if (header) { current = header[1]; continue; }
    if (current !== section) continue;
    const entry = /^\s*([A-Za-z0-9_-]+)\s*=/.exec(lines[i]);
    if (entry && entry[1] === key) { lines[i] = `${key} = ${value}`; matches++; }
  }
  if (matches !== 1) throw new Error(`expected exactly one ${section || 'top-level'}.${key}; found ${matches}`);
  return lines.join('\n');
}
function makeCometTestConfig(template, settings) {
  const p2p = port(settings.p2pPort), rpc = port(settings.rpcPort), abci = port(settings.abciPort);
  if (new Set([p2p, rpc, abci]).size !== 3) throw new Error('test service ports must be distinct');
  if (!Array.isArray(settings.peers) || settings.peers.length !== 2) throw new Error('exactly two isolated test peers required');
  const peers = settings.peers.map(peer => {
    if (!/^[0-9a-f]{40}$/.test(peer.nodeId)) throw new Error('invalid peer node id');
    return `${peer.nodeId}@127.0.0.1:${port(peer.p2pPort)}`;
  });
  if (new Set(settings.peers.map(peer => peer.nodeId)).size !== 2 ||
      new Set([p2p, rpc, abci, ...settings.peers.map(peer => peer.p2pPort)]).size !== 5) {
    throw new Error('duplicate peer identity or test port');
  }
  const changes = [
    ['', 'proxy_app', `"tcp://127.0.0.1:${abci}"`],
    ['', 'priv_validator_laddr', '""'],
    ['rpc', 'laddr', `"tcp://127.0.0.1:${rpc}"`],
    ['rpc', 'grpc_laddr', '""'],
    ['rpc', 'pprof_laddr', '""'],
    ['p2p', 'laddr', `"tcp://127.0.0.1:${p2p}"`],
    ['p2p', 'external_address', '""'],
    ['p2p', 'seeds', '""'],
    ['p2p', 'persistent_peers', `"${peers.join(',')}"`],
    ['p2p', 'addr_book_strict', 'false'],
    ['p2p', 'pex', 'false'],
    ['p2p', 'allow_duplicate_ip', 'true'],
    ['instrumentation', 'prometheus', 'false'],
  ];
  let result = template;
  for (const [section, key, value] of changes) result = replaceUnique(result, section, key, value);
  return result;
}
module.exports = { makeCometTestConfig };
