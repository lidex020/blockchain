# LIDEX CometBFT ABCI++ application

## Status and scope

`src/abci/serve.js` is the CometBFT v0.39.4 ABCI++ application that runs
Mainnet. It accepts the length-delimited protobuf socket protocol and implements
`Info`, `InitChain`, `CheckTx`, proposal processing, `FinalizeBlock` and
`Commit`, with journal replay on restart. The same application also runs local
devnet and testnet networks, which is how it is tested.

What is true of the running deployment:

- Mainnet is served by this application through CometBFT, with four validators
  and one ABCI instance per validator, each bound to loopback.
- A genesis marked `mainnet` must go through this path. `src/node.js` refuses to
  start Mainnet on the custom-consensus node, which has no lock safety and
  exists for local tests.
- The ABCI journal lives in a dedicated data directory per validator and replays
  its own committed transactions. It does not adopt or reset an unmarked
  directory: it initialises an empty one, or reopens one carrying a matching
  LIDEX ABCI marker.

What is not implemented:

- **CometBFT state sync / snapshots.** A restart replays the journal. Catching
  up after a long outage means replay, not state sync.
- **Evidence mapping.** LIDEX-side slashing and CometBFT evidence are not
  bridged; unsupported evidence is rejected rather than silently accepted.
- **Remote signing.** Each CometBFT process holds its own validator key.

The RPC, wallet and explorer read this chain through the gateway. The
custom-consensus node is not part of the Mainnet path.

## Pinned development environment

`.devcontainer/Dockerfile` pins the amd64 Go and Node base images by digest,
builds the official CometBFT `v0.39.4` command, and installs official `protoc`
29.5 only after checking the release archive's SHA-256. Go 1.25.0 is selected
because the CometBFT v0.39.4 module declares that version. The Docker build
checks the resolved Go, Node, protoc, and CometBFT versions and checks for
`make`, `gcc`, `g++`, and `git`.

Build/open the `.devcontainer` with a Docker-compatible development-container
runtime. In the container, from the repository directory:

```sh
npm ci
npm run build
npm test
```

Interoperability with the real CometBFT binary is verified on Mainnet itself:
the running network is CometBFT v0.39.4 driving this application, not a test
client. The pinned image is for reproducible local runs.

## Disposable network bootstrap

Prerequisites:

1. Use a disposable devnet/testnet genesis and a **new empty** ABCI data
   directory. Do not reuse the existing node, wallet, or chain data directory.
2. Provide an explicit public-only validator mapping file with schema
   `lidex-comet-validator-map-v1`. Every active LIDEX validator must have a
   verified mapping; mapping validation checks the Comet address derived from
   the supplied public key and derives voting power from the LIDEX active set.
3. Use only disposable test fixtures or independently verified testnet
   enrollment records. Never infer a Comet public key from an EVM address.
   Never place a private key, seed, credential, or secret in the mapping file.
   The loader rejects secret-like field names.

Mapping file shape (public fields only; populate values from verified test
records, not from this illustrative template):

```json
{
  "schema": "lidex-comet-validator-map-v1",
  "validators": [
    {
      "operator": "0x<existing-operator-EVM-address>",
      "consensusAddress": "0x<existing-LIDEX-consensus-address>",
      "keyType": "secp256k1",
      "publicKey": "0x<compressed-CometBFT-public-key>",
      "cometAddress": "<CometBFT-address-hex>"
    }
  ]
}
```

For an independently provisioned testnet, start with explicit dedicated paths
and its verified testnet genesis and public mapping:

```sh
npm run abci:testnet -- \
  --genesis /absolute/path/to/testnet/genesis.json \
  --validator-map /absolute/path/to/testnet-public-validator-map.json \
  --datadir /absolute/path/to/new-empty-lidex-abci-data \
  --listen tcp://127.0.0.1:26658
```

The available fixture under `data/testnet` currently declares `network:
"devnet"`; no testnet genesis is present in this workspace. The checked-in
profile `profiles/cometbft.devnet.json` accurately pins that devnet genesis,
the public validator mapping, dedicated ABCI data directory, and local socket
address. The mapping is public-only and was derived from the existing
disposable fixture keys. Rebuild or verify that file with:

```sh
npm run abci:devnet:map
```

The exporter verifies the fixture operator and LIDEX consensus identities. It
only writes public keys and addresses, refuses to replace a different existing
mapping, and never prints or serializes private-key material. The profile can
then be used directly:

```sh
npm run abci:devnet
```

Command-line `--genesis`, `--validator-map`, `--datadir`, and `--listen`
options override profile values; environment `LIDEX_ABCI_LISTEN` overrides
the profile socket address. This profile requires a devnet genesis and cannot
be used to bypass the Mainnet startup guard. A separate testnet, if one is ever
deployed, needs its own verified genesis and public mapping and its own
profile; it must not share a data directory, gateway or key store with Mainnet.

The wrapper starts the LIDEX ABCI socket application only. It does not create
or start a CometBFT node, rewrite CometBFT genesis, or change the ordinary
LIDEX `start`/`devnet` consensus selection.

The ABCI TCP transport is unauthenticated and therefore accepts only
`127.0.0.1` or `::1` bind addresses. Do not expose it through a public
interface, reverse proxy, or port-forward. Treat access by other local
processes as trusted; run the app and CometBFT under an appropriately isolated
OS account/container.

## Validator enrollment

How a validator's CometBFT identity joins the set, and what must be verified
before its vote counts.

1. **Fixed genesis.** Chain id, validator set, voting power, allocations and
   system-contract addresses are fixed in genesis. Nothing here edits them.
2. **Consensus key.** The operator supplies a CometBFT consensus public key
   produced by an authenticated key process on their own host. Only the public
   portion leaves that host: never export, email, paste, log or commit a private
   key or seed.
3. **Independent verification.** Recompute the Comet address from the supplied
   public key and check it against the operator's proof of control. An EVM
   address is not evidence of a Comet public key — the two are separate
   identities and both are recorded, side by side.
4. **One-to-one mapping.** Every active validator maps to exactly one Comet
   address, with no duplicates and documented handling for jailed or inactive
   validators. A validator with no verified mapping stays unmapped and does not
   sign; never guess or substitute.
5. **Publish the manifest.** Only public mapping material goes into the change
   record, and independent operators verify the recomputation, membership,
   voting power and hashes before it is used.
6. **Power reconciliation.** Voting power is derived from bonded stake, so a
   stake change alters the set. Reconcile after any delegation, unbonding or
   slashing before assuming the mapping is still current.

Mainnet is already running on this mapping. Changing it is a validator-set
change, not a node restart, and it should be treated with the same care as a
release.
