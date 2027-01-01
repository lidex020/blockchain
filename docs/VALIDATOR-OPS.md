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

Each validator is a pair of templated units, `<i>` being the instance
directory name under `/srv/lidex/mainnet/instances/` — `v1`, `v2`, … The
network is already part of the unit name, so it must not be repeated in `<i>`:

| Role | Unit | Example |
| --- | --- | --- |
| ABCI application | `lidex-abci-mainnet@<i>.service` | `lidex-abci-mainnet@v1.service` |
| Consensus | `lidex-validator-mainnet@<i>.service` | `lidex-validator-mainnet@v1.service` |

`lidex-validator-mainnet@mainnet-v1.service` does not exist and never did: the
template resolves `EnvironmentFile=/srv/lidex/mainnet/instances/<i>/instance.env`,
which becomes `instances/mainnet-v1/` and fails. See the note in
`deploy/systemd/lidex-validator-mainnet@.service`.

`lidex-cometbft-mainnet.service` belongs to the **single-host** topology and
must not run on a multi-host host: it starts a second CometBFT with one
validator's consensus key and dials an ABCI socket (`:26658`) that nothing
serves on this layout. It is masked on the production host. `mainnet-deploy.sh`
now refuses to run when `instances/v1` exists.

Bring components up in this order:

1. `lidex-abci-mainnet@<i>` — the ABCI application, bound to loopback.
2. `lidex-validator-mainnet@<i>` — consensus, which dials the ABCI socket.
3. `lidex-gateway-mainnet` — the loopback gateway that nginx proxies to.

Shut down in the reverse order, so the ABCI socket does not close under a
running CometBFT.

Health checks that matter:

- `bash deploy/scripts/mainnet-watchdog.sh` — the only check that compares
  height against its **previous** reading, so it detects a chain that is up but
  frozen. Exit 0 healthy, 1 degraded, 2 cannot determine.
  `deploy/systemd/lidex-watchdog-mainnet.timer` runs it every minute.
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

**A clean stop is invisible to monitoring that only asks "is the port open".**
On 2026-12-04 08:40:11 all four validators received a clean stop
(`ExecMainStatus=0`, transition to `inactive dead`, no restart, because
`Restart=on-failure` correctly ignores a deliberate stop). The ABCI apps kept
running and kept answering with their last recovered state, so the gateway and
explorer served a plausible frozen height for 30 hours. Nothing crashed; the
chain simply had no block producers while four validators reported their last
state as if it were current.

Two consequences worth keeping in mind:

- `Restart=always` would not have helped. systemd never restarts a unit after
  an explicit `systemctl stop`.
- Any health check that reports *current* height looks identical on a healthy
  chain and a frozen one. Liveness is a property of the **delta**, which is why
  the watchdog stores the last height and its timestamp.

Recovery replays blocks from genesis and is linear in chain length. A restart
therefore takes longer as the chain grows; `docs/RECOVERY-NOTE.md` covers the
procedure and the archive. State snapshots are not implemented, so a node that
falls far behind is recovered by replay rather than by state sync.

## Restarting an ABCI app at high block height

Measured on 2026-12-06 at ~78,500 blocks, and the numbers are the point:

| Item | Value |
| --- | --- |
| one ABCI app, steady state RSS | 1.9 – 2.1 GB |
| v8 heap cap in the unit (`NODE_OPTIONS`) | 2048 MB |
| three running apps | ~4.6 GB |
| host RAM | 7.9 GB |
| swap | 4 GB, 2.3 GB of it in use |
| **ABCI journal** (`abci/abci/blocks.jsonl`) | **43 MB** |

**Memory is the state working set, not the journal.** A restart replays
`blocks.jsonl` from genesis through the EVM executor because the state trie is
never persisted, so the process needs to hold the whole trie in RAM. At 78.5k
blocks that exceeds the 2048 MB cap and the process dies with
`Ineffective mark-compacts near heap limit`, roughly 20 minutes in, having never
bound its RPC port. `Restart=on-failure` then retries, so it crash-loops.

Do not read the journal size as evidence that replay is cheap. 43 MB of input
produces ~2 GB of resident state.

### Do not start a fourth app while three are running

Each app needs ~2 GB. There is no configuration that makes four fit. A start
attempt that succeeds in starting will likely get one of the *running* apps
OOM-killed instead, and a killed app cannot be restarted — restarting it needs
the memory that is not there. Prefer, in order:

1. **More RAM on the host.** Removes the constraint permanently. Requires a
   deliberate reboot, done when the network can be paused.
2. **State snapshots.** Removes the replay-from-genesis cost entirely. Not
   implemented; see `docs/RECOVERY-NOTE.md`.
3. **Swap headroom only** (e.g. a second swapfile). Buys time against the
   kernel OOM killer. Does **not** make a fourth app fit and does not fix a
   restart that already exceeds the cap.

### Quorum margin

Four validators at 100,000 power each; quorum is 266,667. **Three signers is
one above the line, with no margin.** With one app down you are at exactly
3/4. Stopping a second app halts the chain (200,000 < 266,667), so freeing
memory by stopping apps is a planned halt, not a maintenance window.

### A `systemctl stop` can fail against a thrashing process

A process inside heap-limit thrash does not handle SIGTERM promptly. Observed:
`Stopping` at 13:38:52, `code=killed, status=9/KILL` at 13:40:23 — 91 seconds,
i.e. `TimeoutStopUSec=1min 30s` expiring — after which `Restart=on-failure`
started it again within 5 seconds. A plain `stop` loses that race. Mask first,
then stop:

```bash
sudo systemctl mask lidex-abci-mainnet@v1.service   # blocks the restart path
sudo systemctl stop lidex-abci-mainnet@v1.service
```

**Then unmask.** A masked unit does not start at boot, so leaving it masked
converts "one app is down" into "one app is down after every reboot".

## Operational gaps

Known and accepted, in order of how much they would hurt:

1. **No off-host copy of the validator key archive.** A disk failure loses the
   validator set's signing keys.
2. **No remote signer.** Consensus keys sit on the validator host.
3. **A restarted ABCI app no longer fits beside the running three.** Replay needs
   ~2 GB of resident state per app because there are no snapshots, and four
   copies exceed the host's 7.9 GB. This is the most serious gap on the list:
   it means a single ABCI crash cannot be recovered without either more RAM or
   stopping another app (which halts the chain). See "Restarting an ABCI app at
   high block height" above.
4. **`explorer.lidex.tech` is enabled on the host but reads `0` in the repo
   config.** `deploy/nginx/lidex-mainnet.conf` ships `explorer.lidex.tech 0` as
   a safe default, and the running host has been flipped to `1` by hand.
   Re-running `mainnet-tls-issue.sh`, or copying the repo file over
   `/etc/nginx/conf.d/lidex-mainnet.conf`, silently puts the explorer back to
   503. Flip the map on the host, not in the repo.
5. **The watchdog alerts only through its exit code.** It has no pager, email or
   chat delivery configured (`LIDEX_ALERT_WEBHOOK` is supported but unset), so
   it only helps if something reads `systemctl --failed`. Until a delivery path
   exists, a silent failure is still possible.
6. **All four validators share one host.** Any host-level problem — kernel
   panic, disk failure, accidental stop — takes the whole network down at once.
   Quorum tolerance across four validators is meaningless within a single
   failure domain.
7. **The faucet is disabled**, so a new account cannot obtain gas without being
   sent LDX by an existing holder.
