# Validator Operations

## Current status

Mainnet (chain id 72122) runs on CometBFT v0.39.4 with the Lidex ABCI++
application. Four validators are bonded with equal power and produce blocks on
one host; the public RPC, WebSocket and API hosts face the internet through
nginx, and the explorer reads the same chain.

Two constraints are enforced by code and must not be removed:

- `src/node.js` refuses to start a genesis marked `mainnet`. Mainnet is served
  by `src/abci/serve.js` through CometBFT, not by the custom-consensus node.
  The custom node remains for local tests and has no lock safety.
- The ABCI transport is unauthenticated. `deploy/systemd/lidex-abci-mainnet@.service`
  binds it to loopback and it must only ever be reachable by the local CometBFT
  process.

`scripts/init-devnet.js` is a development bootstrap. It writes plaintext test
keys and must never be used to create a network that holds value. Mainnet
genesis was produced once and re-running it would discard the chain.

## Key custody

Keep these key roles separate:

| Key role | Current handling | Production requirement |
|---|---|---|
| Consensus signing key | CometBFT validator key, held as a file on the validator host | Should move to an isolated remote signer or HSM; the Lidex application must never receive or log the private key |
| Operator / staking identity | Loaded through `src/keys.js` and used by application features | Define a separate custody and recovery policy; do not reuse the consensus key |
| User transaction keys | Wallet/user responsibility | Never collect or persist user private keys in the validator process |

Key handling on the running network:

1. Consensus keys are provisioned per validator and live only on the validator
   host, in the data directory owned by the service user. They were not
   generated from the devnet seed and are not in source control.
2. Remote signing is not configured yet. It requires a separate signer process
   reachable only over a private path; until then the CometBFT process holds its
   own key, which is the standard single-host arrangement.
3. Operator and consensus identities are separate keys. Do not reuse one for
   the other, and do not put an operator key on a public gateway.
4. User transaction keys are the user's. The gateway holds no keys and receives
   only signed transactions through `eth_sendRawTransaction`.
5. The key archive at `/root/lidex-mainnet-keys-20261203.tar.enc` is encrypted
   and has a recorded sha256. **It has no off-host copy.** That is the most
   significant operational gap on this deployment: a single disk failure loses
   the validator set's keys. See `docs/RECOVERY-NOTE.md`.

## Genesis

Mainnet genesis was generated once, deployed the four system contracts, and was
written to `/srv/lidex/mainnet-v2/`. **Do not regenerate it.** A new genesis is a
new chain: it discards height, state and every balance.

If a genesis ever has to be produced again — for a genuinely separate network,
never to "fix" Mainnet — the process is:

1. Fix the chain id, network name and every tokenomic parameter in advance.
2. Agree the validator set, consensus public keys, voting power, operator
   addresses, self-bonds and recovery contacts.
3. Approve issuance, allocations, vesting, protocol parameters, system-contract
   addresses and contract artifact hashes.
4. Generate with a process that does not create or write private keys, and
   validate the output with the exact release binary.
5. Have every validator independently check the genesis hash, chain id,
   validator set, allocations and contract hashes.

`scripts/init-devnet.js` is not that process.

## Operating the network

Each validator has its own ABCI instance from the templated unit
`lidex-abci-mainnet@<i>.service`. CometBFT runs one service per host home
directory (`lidex-cometbft-mainnet.service`); on a single-host deployment each
validator is a separate home with its own ports and keys. The gateway is one
process for the whole host.

Bring components up in this order:

1. `lidex-abci-mainnet@<i>` — the ABCI application, bound to loopback.
2. `lidex-cometbft-mainnet` — consensus, which dials the ABCI socket.
3. `lidex-gateway-mainnet` — the loopback gateway that nginx proxies to.

Shut down in the reverse order, so the ABCI socket does not close under a
running CometBFT.

Health checks that matter:

- `curl` the gateway's `/health` on loopback, and the public
  `https://api.lidex.tech/health` from off-host. The RPC host does not serve
  `/health`; pointing a monitor there returns 404.
- `fs_status` reports height, proposer, validator count and peers. Every node
  should see three peers.
- `fs_supplyAudit` walks the state trie and compares it to the supply ledger.
  `ok: false` means stop and investigate; it is not a warning to ignore.
- `bash deploy/scripts/mainnet-rpc-audit.sh` exercises every method the
  explorer calls and reports each one. Run it after any node, gateway or nginx
  change.

Recovery replays blocks from genesis and is linear in chain length. A restart
therefore takes longer as the chain grows; `docs/RECOVERY-NOTE.md` covers the
procedure and the archive. State snapshots are not implemented, so a node that
falls far behind is recovered by replay rather than by state sync.

## Operational gaps

Known and accepted, in order of how much they would hurt:

1. **No off-host copy of the validator key archive.** A disk failure loses the
   validator set's signing keys.
2. **No remote signer.** Consensus keys sit on the validator host.
3. **Restart replay time grows with chain length**, because there are no state
   snapshots.
4. **`explorer.lidex.tech` is not enabled.** The explorer is served at the apex.
5. **The faucet is disabled**, so a new account cannot obtain gas without being
   sent LDX by an existing holder.
