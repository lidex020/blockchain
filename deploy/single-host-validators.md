# Single-host multi-validator rehearsal

This document covers running **more than one validator on one machine** with
unique ports, and the path back to a real multi-host deployment.

## Why this exists, and what it is not

CometBFT needs **more than two thirds** of total voting power online to commit a
block. With 4 validators of equal weight, at least 3 must be running. A single
validator process can never produce a block on its own — the chain correctly
stays at height 0.

So a one-host deployment with one validator is not a working chain. This
rehearsal topology runs all N validators on one machine on distinct ports so
block production, EVM execution, RPC and the explorer can be proven end to end.

**Limits you must not forget:**

- One machine failure stops consensus. There is no fault tolerance.
- All validator keys live on one filesystem. A production key ceremony requires
  each key to exist only on its operator's own host.
- It is a rehearsal of the software, not a production validator set.

Do not present a single-host set as a fault-tolerant public network.

## Port allocation

Ports are derived from base values and are defined in exactly one place:
`/srv/lidex/<network>/instances/v<N>/instance.env`. The systemd template units
read that file.

| Purpose | Base | Instance *i* |
|---|---|---|
| CometBFT P2P | 26600 | 26600 + *i* − 1 |
| CometBFT RPC | 26700 | 26700 + *i* − 1 |
| ABCI socket | 26800 | 26800 + *i* − 1 |
| EVM JSON-RPC / WS | 7300 | 7300 + *i* − 1 |
| Gateway | 8080 | 8080 + *i* − 1 |

P2P and ABCI bind **loopback only** and must never be exposed. Only the gateway
port is ever fronted by nginx.

## Step 1 — build the CometBFT genesis and the ABCI validator map

CometBFT and the LIDEX ABCI app need two *different* files that must agree:

- `comet-genesis.json` — CometBFT format: plain-hex (no `0x`) addresses, Ed25519
  public keys, power as a decimal string.
- `comet-validator-map.json` — `lidex-comet-validator-map-v1`, which the ABCI
  app uses to verify the CometBFT validator set matches LIDEX's.

Both are derived from verified inputs, never hand-written:

```bash
cd /workspaces/lidex
node scripts/comet-genesis.js \
  --genesis    /srv/lidex/mainnet/genesis.json \
  --map        /srv/lidex/mainnet/validator-map.json \
  --out-comet  /srv/lidex/mainnet/comet-genesis.json \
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

The generator enforces these rules and fails loudly rather than guessing:

- Every CometBFT address is recomputed as `sha256(pubkey)[0:20]`. A record whose
  stored address disagrees with its public key is rejected.
- Voting power is derived from the LIDEX genesis `self_stake` with the staking
  module's own formula — it is never invented.
- Only Ed25519 keys are accepted; secp256k1 consensus keys are rejected.
- Every ceremony record must correspond to a valid validator in the LIDEX
  genesis, and every genesis validator must have a record.
- Refuses the devnet chain ID 721220.
- Refuses to overwrite an output file with different content.

## Step 2 — provision the instances

```bash
sudo ./deploy/scripts/multi-host-init.sh \
  --network mainnet \
  --base-dir /srv/lidex/mainnet \
  --validators 4
```

For each instance this creates its own CometBFT home, ABCI datadir, node key and
`instance.env`, copies the shared CometBFT genesis in, sets loopback-only
`laddr` values on unique ports, writes `persistent_peers` pointing at the other
instances on loopback, and disables PEX so loopback addresses are never gossiped.

If `/srv/lidex/<network>/ceremony/priv_validator_key.v<N>.json` exists it is
installed as that instance's validator key. Otherwise the locally generated key
is kept and a warning is printed — acceptable for a rehearsal, never for
production.

Existing instance directories are never wiped without `--force`.

## Step 3 — start and verify

```bash
sudo ./deploy/scripts/multi-host-deploy.sh --network mainnet --validators 4
```

The script installs the template units, releases systemd's failed-restart rate
limit, refuses to start if a stray process holds any port, starts every
CometBFT instance then every ABCI app, and then **waits for a real block**.

It exits non-zero if `latest_block_height` stays 0, and prints each instance's
service state, peer count and ports. "Started" is not success; a committed block
is.

## Step 4 — stop

```bash
sudo ./deploy/scripts/multi-host-stop.sh --network mainnet --validators 4
```

Data, keys and genesis are never touched.

## Moving to separate hosts later

The topology is designed so this is a port change, not a rewrite:

1. Copy `/srv/lidex/<network>/instances/v<N>/cometbft` to host *N*.
2. On each host keep the same `instance.env` but set `p2p_port` back to `26656`.
3. Set `persistent_peers` to `node_id@<public-ip>:26656` for the other hosts.
4. Keep the existing `priv_validator_key.json` for that validator on that host
   only. Never place two copies of one validator key on two running nodes —
   that is equivocation and is slashed.
5. Keep P2P open only between validator hosts, and keep the RPC and ABCI ports
   loopback-only. Public access goes through nginx to the gateway.

Because `persistent_peers` is generated from `node_id` values, gather the real
IDs with:

```bash
cometbft show-node-id --home /srv/lidex/<network>/instances/v<N>/cometbft
```

## Troubleshooting

**Every unit fails with `status=203/EXEC`.** The `ExecStart` executable path must
be literal. systemd does not expand `${VAR}` in the command position, only in
the arguments.

**CometBFT runs but the ABCI connection is refused.** The ABCI app is not up, or
is on a different port than `config.toml` expects. Confirm with
`ss -ltnp | grep 2680`. This log line is normal while the app starts:

```
abci.socketClient failed to connect to tcp://127.0.0.1:26800. Retrying after 3s...
```

**Height stays 0.** Fewer than two thirds of voting power is signing. Check that
every instance is `active` and that `persistent_peers` contains the other
instances: `curl -s localhost:26700/net_info | grep n_peers`.

**`encoding/hex: invalid byte: U+0078 'x'`.** A LIDEX-format genesis was copied
where CometBFT expects its own format. Regenerate with `scripts/comet-genesis.js`.
