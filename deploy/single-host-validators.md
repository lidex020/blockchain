# Mainnet validator operations

Running the LIDEX Mainnet validator set with multiple validator instances,
distinct ports, and a single public entry point.

## Validator set and consensus

LIDEX Mainnet (`chain_id` 72122) runs on CometBFT. CometBFT commits a block when
**more than two thirds of total voting power** signs it. With 4 validators at
100,000 voting power each (400,000 total), at least 3 must be signing. Fewer than
that and the chain correctly stalls at its current height — this is the
byzantine fault tolerance threshold working, not a fault to work around.

Total voting power and the threshold are properties of the approved genesis:

| Item | Value |
|---|---|
| Chain ID | 72122 |
| Validators | 4 |
| Voting power per validator | 100,000 |
| Total voting power | 400,000 |
| Commit threshold (>2/3) | 266,667 |

## Port allocation

Ports are derived from base values and defined in exactly one place:
`/srv/lidex/mainnet/instances/v<N>/instance.env`. The systemd template units
consume that file, so a port is never duplicated across shell and unit files.

| Purpose | Base | Instance *i* |
|---|---|---|
| CometBFT P2P | 26600 | 26600 + *i* − 1 |
| CometBFT RPC | 26700 | 26700 + *i* − 1 |
| ABCI socket | 26800 | 26800 + *i* − 1 |
| EVM JSON-RPC / WS | 7300 | 7300 + *i* − 1 |
| Gateway | 8080 | 8080 + *i* − 1 |

P2P, RPC and the ABCI socket bind **loopback only**. They are unauthenticated
consensus transport and are never exposed. All public traffic terminates at
nginx and is forwarded to the gateway port.

## Step 1 — build the CometBFT genesis and the ABCI validator map

CometBFT and the LIDEX ABCI application need two different files that must agree
with each other:

- `comet-genesis.json` — CometBFT format: plain-hex addresses (no `0x`),
  Ed25519 public keys, voting power as a decimal string.
- `comet-validator-map.json` — `lidex-comet-validator-map-v1`, which the ABCI
  app uses to verify that the CometBFT validator set matches LIDEX's own active
  set, validator by validator.

Both are derived from verified inputs. Neither is hand-written:

```bash
cd /workspaces/lidex
node scripts/comet-genesis.js \
  --genesis     /srv/lidex/mainnet/genesis.json \
  --map         /srv/lidex/mainnet/validator-map.json \
  --out-comet   /srv/lidex/mainnet/comet-genesis.json \
  --out-app-map /srv/lidex/mainnet/comet-validator-map.json \
  --node-spec-out /srv/lidex/mainnet/node-spec.json
```

The `--map` file supplies, per validator, the operator EVM address, `node_id`
and Ed25519 consensus public key from the key ceremony:

```json
{
  "validators": [
    {
      "operator_address": "0x60BE2a6F2345a39153A98bB4b28b8984e8629a53",
      "node_id": "e901282e545d3a7c8ac77752e026598a8e8c6a6a",
      "consensus_pubkey": { "type": "tendermint/PubKeyEd25519", "value": "<base64>" },
      "p2p_port": 26600
    }
  ]
}
```

The generator enforces these invariants and fails rather than guessing:

- Every CometBFT address is recomputed as `sha256(pubkey)[0:20]`. A record whose
  stored address disagrees with its public key is rejected.
- Voting power is derived from the LIDEX genesis `self_stake` using the staking
  module's own formula. It is never invented.
- Only Ed25519 consensus keys are accepted.
- Every ceremony record must correspond to a validator in the LIDEX genesis, and
  every genesis validator must have a record.
- Refuses the devnet chain ID 721220.
- Refuses to overwrite an output file that differs from what it would produce.

## Step 2 — provision the instances

```bash
sudo ./deploy/scripts/multi-host-init.sh \
  --network mainnet \
  --base-dir /srv/lidex/mainnet \
  --validators 4
```

For each instance this creates its CometBFT home, ABCI datadir, node key and
`instance.env`, installs the shared CometBFT genesis, sets loopback-only `laddr`
values on the instance's unique ports, writes `persistent_peers` for the other
instances, and disables PEX so private addresses are never gossiped.

### Required P2P options when peers share a host

Three `[p2p]` settings decide whether a single-host peer set can connect at all.
`multi-host-init.sh` writes all three; the preflight verifies all three.

| option | value | why |
|---|---|---|
| `addr_book_strict` | `false` | The strict rule rejects peer entries for private and loopback addresses, so `127.0.0.1` peers are undiallable. |
| `allow_duplicate_ip` | `true` | CometBFT's duplicate-connection filter keys on the **peer address, not the node ID**. Every validator here reaches the others from `127.0.0.1`, so with this `false` the first inbound from that address wins and the rest are dropped. |
| `pex` | `false` | Private addresses must not be gossiped. The peer set is fixed in `persistent_peers`, so no discovery is wanted. |

`allow_duplicate_ip` is the one that fails quietly. The symptom is a node
reporting **one** peer while its `persistent_peers` correctly lists all the
others, with `filtered CONN<127.0.0.1:…>: duplicate CONN<127.0.0.1:…>` in the
journal and no connection ever reaching the other instances' ports. Consensus
then cannot reach the two-thirds threshold and height stays 0.

Place each validator's consensus key at
`/srv/lidex/mainnet/ceremony/priv_validator_key.v<N>.json` before running this
step; it is installed as that instance's `priv_validator_key.json` with mode
0600. If a file is absent the instance keeps its locally generated key and the
script prints a warning naming the instance.

Existing instance directories are never wiped without `--force`.

## Step 3 — start and verify

```bash
sudo ./deploy/scripts/multi-host-deploy.sh --network mainnet --validators 4
```

The script installs the template units, clears systemd's failed-restart rate
limit, refuses to start while a stray process holds any port, starts each
CometBFT instance and then each ABCI application, and waits for a **committed
block**.

It exits non-zero if `latest_block_height` stays 0, and prints every instance's
service state, peer count and port assignments. Started processes are not
success; a committed block is.

## Step 4 — stop

```bash
sudo ./deploy/scripts/multi-host-stop.sh --network mainnet --validators 4
```

Services stop in reverse order. Chain data, keys and genesis are never touched.

## Backing up the validator keys

The four consensus keys under `/srv/lidex/mainnet/ceremony/` are the validator
set for chain 72122. The genesis names exactly those keys, so they cannot be
regenerated: losing them means the chain can never produce another block. Treat
this backup as part of running the network, not as routine housekeeping.

```bash
sudo ./deploy/scripts/mainnet-backup-keys.sh --out /root/lidex-mainnet-keys-$(date +%Y%m%d).tar.enc
```

The archive is encrypted with AES-256-CBC and PBKDF2 at 200,000 iterations, and
is written mode 0600. It therefore survives being stored somewhere you do not
fully trust, which matters because the passphrase and the archive belong in
*different* places -- keeping them together gains nothing over leaving the keys
unprotected on the VPS.

Verify an archive at any time, including on a machine that is not the validator
host:

```bash
sudo ./deploy/scripts/mainnet-backup-keys.sh --verify <archive>
```

It decrypts, reports the sha256, and asserts that all four consensus keys and the
genesis set are present. A backup that has never been decrypted is not a backup.

What is deliberately **not** in the archive: `priv_validator_state.json` and all
chain data. That state file records the last height and round signed, which is
live signing state rather than identity. Restoring a stale copy can make a
validator refuse to sign -- the exact failure this backup is meant to survive.
A replacement host therefore needs its instances re-provisioned with
`multi-host-init.sh` after the identity material is restored.

**Outstanding risk while only one copy exists.** An archive that lives on the
same disk as the keys it protects does not survive disk loss, host loss, or a
corrupted filesystem. Until a second copy is stored off this host, losing
`/srv/lidex/mainnet` means chain 72122 stops permanently. Because the archive is
encrypted, any storage is acceptable for it -- a private repository, cloud
storage, or another host -- as long as the passphrase is kept separately.

## Operating the validator set

**Check chain health**

```bash
curl -s localhost:26700/status | sed -n 's/.*"latest_block_height":"\([0-9]*\)".*/height=\1/p'
curl -s localhost:26700/net_info | grep -o '"n_peers":"[0-9]*"'
```

**Read the consensus key fingerprint of each instance**

```bash
for i in 1 2 3 4; do
  cometbft show-validator --home /srv/lidex/mainnet/instances/v$i/cometbft
done
```

Compare these against the address in `comet-genesis.json` for the instance. A
mismatch means the wrong key is installed for that validator and that instance
will not be counted in the commit.

**Logs**

```bash
journalctl -u lidex-validator-mainnet@mainnet-v1.service -f
journalctl -u lidex-abci-mainnet@mainnet-v1.service -f
```

## Exposing the public endpoints

The chain produces blocks with nothing reachable from outside; every nginx
enablement map ships at `0`, so the public hostnames answer `503`. Turning them
on is a separate, reversible step.

```bash
sudo ./deploy/scripts/mainnet-public-endpoints.sh --enable
sudo ./deploy/scripts/mainnet-public-endpoints.sh --status
sudo ./deploy/scripts/mainnet-public-endpoints.sh --disable
```

`--enable` refuses to run unless the chain is actually producing blocks and the
EVM backend reports chain 72122. It starts the gateway, proves the gateway
blocks `/p2p` and `/metrics`, then flips the maps. If `nginx -t` rejects the
enabled config it reverts the maps before exiting, so a failed attempt cannot
leave a broken configuration behind. `--disable` restores the shipped file
byte-for-byte, and closes the maps before stopping the gateway so no client sees
a `502` mid-shutdown.

The gateway is the only process that faces the internet. `/p2p/*`, `/metrics`
and every path other than `POST /`, `GET /network.json`, `GET /health` and the
`/ws` upgrade return `403`/`404`. It proxies to the EVM RPC of the v1 ABCI
process on loopback, so the public API reads the same chain state as the
validator it fronts.

### Prerequisites: DNS and TLS

Neither is managed by the enablement script. Both are required before the
endpoints answer on 443.

**DNS.** Four `A` records, each pointing at this host:

| Host | Serves |
|---|---|
| `rpc.lidex.tech` | JSON-RPC |
| `ws.lidex.tech` | WebSocket |
| `api.lidex.tech` | REST gateway, `/health`, `/network.json` |
| `explorer.lidex.tech` | explorer static app |

The apex `lidex.tech` is deliberately **not** among them. It is served by an
external host for the public website, so an HTTP-01 challenge for the apex would
be answered by that host, not this one, and validation would fail. The
certificate therefore covers the four subdomains only; the website's own TLS is
that host's responsibility. `https://lidex.tech` remains in the CORS map so the
website can call these APIs from a browser.

**TLS.** One command issues the certificate and installs the config:

```bash
sudo ./deploy/scripts/mainnet-tls-issue.sh --email <address>
```

It exists because certbot and the full config need each other: certbot needs a
working nginx to answer the challenge on port 80, and `lidex-mainnet.conf`
cannot load until the certificate it references exists. It breaks that loop in a
fixed order, and moves `sites-enabled/default` aside first, since two
`default_server` blocks on `:80` is a hard nginx error.

Run it once with `--staging` to exercise the whole flow without consuming the
production rate limit, then again without. The second run detects the staging CA
in `/etc/letsencrypt/renewal/` and forces renewal; without that, certbot would
see a valid certificate that is not due for replacement and leave the untrusted
staging one in place, so the endpoints would come up with a certificate browsers
reject. The output prints the issuer, which is how to tell the two apart: a real
certificate names `Let's Encrypt` and a short code such as `YE2` or `R11`, while
a staging one contains `STAGING`.

Certificate paths are fixed at `/etc/letsencrypt/live/lidex.tech/`, which is the
certificate *label*, not a claim that the apex is covered.

**Verify from outside the host.** Loopback cannot prove public reachability:

```bash
curl -s -X POST https://rpc.lidex.tech/ -H 'content-type: application/json' \
  -d '{\"jsonrpc\":\"2.0\",\"method\":\"eth_chainId\",\"params\":[],\"id\":1}'
```

Expect `{"result":"0x119ba"}`. 72122 in hex is `0x119ba`; comparing chain ids as
decoded numbers rather than hex strings avoids mistaking a correct backend for
the wrong chain.

**What is not exposed.** CometBFT P2P (2660x), CometBFT RPC (2670x), the ABCI
sockets (2680x) and the per-instance EVM ports (7300-7303) stay bound to
127.0.0.1. Only nginx holds 80/443.

## Serving the explorer

`explorer.lidex.tech` is served from `/srv/lidex/mainnet/explorer` with
`try_files /index.html =503`, so an empty directory answers 503. Install the
frontend with:

```bash
sudo ./deploy/scripts/mainnet-deploy-explorer.sh
```

It copies `web/` into that directory and replaces `contract-abis.json` with the
document the running node serves, so the studio's ABIs match the deployed
contracts instead of a possibly stale checkout. It refuses to run unless the
chain answers on the EVM port and the on-disk genesis agrees with the live chain,
because installing a frontend against the wrong chain is worse than not
installing one.

**`/network.json` is not written to disk.** nginx proxies that path to the
gateway, so the chain id, RPC URLs and system contract addresses always come from
the running node. A static copy would drift silently the moment contracts change.

That proxy is why `instance.env` carries public origins:

```
LIDEX_PUBLIC_RPC_URL=https://rpc.lidex.tech
LIDEX_PUBLIC_WS_URL=wss://ws.lidex.tech/ws
LIDEX_EXPLORER_URL=https://explorer.lidex.tech
```

Without them the node derives URLs from the incoming request, and behind the
gateway that yields the wrong scheme — the page would be told `http://` RPC URLs
and the browser would block them as mixed content. `LIDEX_PUBLIC_WS_URL` must be
`wss://` with path `/ws`; `src/node.js` rejects anything else and the ABCI app
will not start.

## Host memory and swap

Four ABCI applications on one host each replay the whole chain on start, and
resident memory per instance grows with chain height. Two consequences:

**Restarts get slower as the chain grows.** Replay is not incremental: at ~64k
blocks an instance took 11 minutes to go from "chain ready" to binding its ABCI
socket, with the process pegged near 40% CPU the whole time. `multi-host-deploy.sh`
waits up to 900s per instance and prints progress, so this reads as slow rather
than hung. Do not restart all four at once unless you can afford that window; the
chain halts while fewer than three of four are signing.

**A host with no swap kills processes instead of slowing down.** Three instances
were killed by the kernel OOM killer on one day, at different times, each at a
~1.8G peak. With no swap there is nothing to page out, so the kernel shoots the
largest process. Add a cushion:

```bash
sudo ./deploy/scripts/mainnet-add-swap.sh --size 4G
```

It also sets `vm.swappiness=10`, so the kernel prefers reclaiming page cache over
swapping live validator memory, and persists both across reboot.

The ABCI unit caps the V8 heap at 2048 MB (`--max-old-space-size`). The cap is a
safety valve that turns a silent kernel kill into a visible JS error, not a
working limit: **768 MB was tried first and the app aborted with "Ineffective
mark-compacts near heap limit" before it could bind its socket**, which presents
as a hang rather than a crash. Any cap must sit above the real replay working
set. With four instances, 4 × 2048 MB exceeds physical RAM, so the cap will not
save you from genuine over-subscription — that needs more RAM or fewer validators
per host.

## Scaling to separate hosts

The instance layout is portable. To move validator *N* to its own machine:

1. Copy `/srv/lidex/mainnet/instances/v<N>/cometbft` to that host, preserving
   ownership and file modes.
2. Keep the same `instance.env`; change only `p2p_port` if that host will use the
   default `26656`.
3. Set `persistent_peers` to `node_id@<public-ip>:<p2p_port>` for the other
   validators, and allow that port between validator hosts only.
4. Keep `rpc.laddr` and the ABCI socket on loopback on every host.
5. Outside traffic continues to reach only nginx, which forwards to that host's
   gateway port.

Never run one validator key on two hosts simultaneously. Duplicate signing is
equivocation and is slashed.

## Troubleshooting

**Every unit fails with `status=203/EXEC`.** The `ExecStart` executable path must
be literal. systemd does not expand `${VAR}` in the command position, only in the
arguments.

**CometBFT runs but the ABCI socket is refused.** The ABCI application is not up,
or listens on a different port than `config.toml` expects. Confirm with
`ss -ltnp | grep 2680`. This line is expected while the app starts:

```
abci.socketClient failed to connect to tcp://127.0.0.1:26800. Retrying after 3s...
```

**Height stays 0.** Fewer than two thirds of voting power is signing. Confirm
every instance is `active`, that `persistent_peers` contains the others, and that
each instance holds the correct consensus key for the validator it represents.

Check the mesh first, because it fails silently:

```
curl -s http://127.0.0.1:26700/net_info | grep -o '"n_peers":"[0-9]*"'
```

Each instance must report `3` with four validators. A node reporting `1` while
its `persistent_peers` names the other three is the `allow_duplicate_ip`
signature described above, not a port or firewall problem. Cross-check with
`ss -tnp | grep -E '2660[0-3]'`: if a P2P port appears in no established socket,
that instance is not in the mesh. Run `mainnet-preflight.sh`; it checks this.

**Height advanced once and then stalled.** Look for evidence of a validator that
refused to sign, which happens when its `priv_validator_state.json` records a
height at or above the one the network is on. The journal will name it:
`CONFLICT: vote ... regression` or `double signing attempt`. With a single
committed block still in the chain, the safe remedy is to stop all instances,
reset every `priv_validator_state.json` to `{"height":"0","round":0,"step":0}`,
and restart. Reset all of them together; resetting one leaves the set
inconsistent.

**`encoding/hex: invalid byte: U+0078 'x'`.** A LIDEX-format genesis was placed
where CometBFT expects its own format. Regenerate it with
`scripts/comet-genesis.js`.
