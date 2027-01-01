# Wallet network integration and directory listings

How LIDEX is added to a wallet, how that is verified, and how the directory
listing is prepared. Everything here is derived from the live chain; nothing is
typed in twice.

## 1. The descriptor every client reads

`/network.json` is the only source of truth a client needs. It is served by the
node, by the gateway, and as a static file on the website host. All three are
produced by one function, `buildNetworkDescriptor` in
`src/network-descriptor.js`, so a wallet that reads the node and a wallet that
reads the static site are told the same thing.

| Field | Used by | Value |
|---|---|---|
| `chainId` | everything | `72122` |
| `hexChainId` | EIP-3085, EIP-3326 | `0x119ba` |
| `caip2` | directory listings | `eip155:72122` |
| `chainName` | EIP-3085 | `Lidex Blockchain` |
| `nativeCurrency` | EIP-3085 | `{ name: "Lidex Coin", symbol: "LDX", decimals: 18 }` |
| `rpcUrls` | EIP-3085 | `["https://rpc.lidex.tech"]` |
| `blockExplorerUrls` | EIP-3085 | `["https://explorer.lidex.tech"]` |
| `slip44` | wallets, hardware signers | `721` |
| `features` | fee estimation | EIP-155, EIP-1559 |
| `iconUrl` | wallets, explorers, directories | `https://explorer.lidex.tech/brand/lidex-network-512.png` |

`iconUrl` is artwork over HTTPS. It is deliberately **not** the `icon` field:
ethereum-lists/chains stores icons in `_data/icons` as IPFS CIDs and rejects a
URL in that slot. `icon` therefore stays `null` in this descriptor and is set
only by the generator that produces a real registry submission with a CID.

`hexChainId` and `caip2` are derived from `chainId`, never stored separately, so a
chain id cannot exist in two formats that disagree.

## 2. One-click add and switch on the site

The explorer implements EIP-3085 and EIP-3326 directly against
`window.ethereum`. There is no SDK and no third-party script, so the buttons work
with MetaMask, Trust Wallet, Coinbase Wallet, Rabby, Frame and any other injected
EIP-1193 provider.

The buttons appear on the network overview and on the wallet tab:

* **Switch to LIDEX** sends `wallet_switchEthereumChain` with `{ chainId: "0x119ba" }`.
* **Add LIDEX network** sends `wallet_addEthereumChain` with the full payload, then
  switches.

`wallet_switchEthereumChain` answers `4902` when the wallet does not know the
chain. That is not an error: the page adds the chain and retries the switch. A
wallet whose add already selects the chain is handled as well, so the second
switch is a no-op rather than a failure. A user rejection (`4001`) is reported as
a rejection, with the wallet left untouched.

Before anything is signed, `signer()` calls the same routine, so a wallet left on
another network is moved to LIDEX instead of producing a signature the node will
reject. The header marks the connected account when the wallet reports a chain
other than `0x119ba`.

A visitor with no wallet still gets the five settings to copy, and the developer
portal documents the same values.

## 3. Verifying it against the live chain

```bash
# The descriptor must answer with the chain the node is actually running.
curl -s https://rpc.lidex.tech/network.json

# The chain id the node reports must equal the one in the descriptor.
curl -s -X POST https://rpc.lidex.tech/ \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}'
```

The repository test suite covers the same ground without a browser:

* `the wallet-network descriptor satisfies EIP-3085 and EIP-3326`
* `the shipped static descriptor has the same shape as the one the node serves`
* `a Chainlist entry is generated from the descriptor, and refuses a broken one`

Run them with:

```bash
node tests/run.js rpc
```

The browser side is exercised with a mock EIP-1193 provider that behaves like each
wallet family, including the `4902` path, wallets that select on add, wallets that
do not, user rejection, and a browser with no wallet at all.

## 4. Directory listings

Chainlist is built from `ethereum-lists/chains`: one file per chain at
`_data/chains/eip155-<chainId>.json`. Generate the file from the descriptor:

```bash
node scripts/export-chainlist-entry.js \
  --network-json web/network.json \
  --out-dir .chainlist
```

This writes:

* `.chainlist/eip155-72122.json` — the entry to copy into `_data/chains/`
* `.chainlist/submission.json` — the destinations, the pre-flight checks, and any
  remaining blocker

The script refuses to produce an entry from a descriptor with no https RPC, no
explorer, or a chain id that is not a plain decimal integer, because a listing
that quotes a dead endpoint is worse than no listing.

### Before the pull request

1. Confirm `https://rpc.lidex.tech` answers `eth_chainId` with `0x119ba`.
2. Confirm `https://explorer.lidex.tech` returns HTTP 200. The nginx enable map
   for the explorer must be `1`; while it is `0` the host answers 503 and the
   listing must wait, because the entry would advertise an explorer that does not
   serve.
3. Optional but recommended: pin `web/lidex-logo.png` to IPFS and re-run with
   `--icon-cid <cid> --icon-size <w>x<h>`. The repository requires an
   `ipfs://` URL resolved through `ipfs get`, not a hosted one, so this CID cannot
   be generated by the script.
4. Open a pull request against `ethereum-lists/chains` adding the generated file.
   Chain id 72122 is not currently claimed there, and the repository assigns a
   chain id to the first pull request that uses it.

Other EVM directories (wallet vendor network lists, chain aggregators) read the
same repository or the same fields, so the generated file is the single artefact
for all of them.

## 5. What is not automated

Listing submission is a pull request against a third-party repository and a review
by its maintainers. The generated file and the pre-flight checks are automated;
the submission itself is an action on GitHub.

## 8. Official brand assets

Two marks, two jobs. They are not interchangeable: the network mark identifies
the chain, the coin mark identifies the native currency.

| Asset | Identifies | Served at |
|---|---|---|
| `lidex-network-512.png` | the LIDEX network | `https://explorer.lidex.tech/brand/lidex-network-512.png` |
| `lidex-network-256.png` | headers, apple-touch-icon | `https://explorer.lidex.tech/brand/lidex-network-256.png` |
| `lidex-network-64.png` | favicon | `https://explorer.lidex.tech/brand/lidex-network-64.png` |
| `ldx-coin-512.png` | the LDX native currency | `https://explorer.lidex.tech/brand/ldx-coin-512.png` |
| `ldx-coin-128.png` | inline currency marks | `https://explorer.lidex.tech/brand/ldx-coin-128.png` |

They live in `web/brand/` and reach production through the existing
`deploy/scripts/mainnet-deploy-explorer.sh`, which copies everything in `web/`
into the nginx root. No new vhost, no new service.

The explorer host is used because it is the only `lidex.tech` host on the VPS
with a document root; the apex and `www` are served elsewhere.

Wallet artwork constraints that shaped these files:

- **square**, because MetaMask and the registry crop to a square;
- **transparent background**, because a black square renders as a black tile on
  a light UI - the supplied coin artwork was opaque black and is flood-filled to
  alpha here, corners only, so the disc edge and its highlight are untouched;
- **≤250 KB**, the registry's limit for `_data/icons`.

### What a wallet logo actually requires

MetaMask has no API that installs a network logo. Adding a network through
`wallet_addEthereumChain` shows a generic identicon; the real mark appears only
once the chain is listed in ethereum-lists/chains, whose `icon` field MetaMask
bundles. So "MetaMask branding" is not a client-side call - it is
`.chainlist/eip155-72122.json` plus `_data/icons/lidex.json` with an IPFS CID.
Until then the HTTPS assets above serve the website, the explorer, and any
wallet that reads `iconUrl` from `/network.json`.

### Registry submission status

Prepared, not submitted. Outstanding:

1. **IPFS CID.** `_data/icons/lidex.json` takes `ipfs://<cid>`, not a URL. Pin
   `web/brand/lidex-network-512.png` and run `scripts/export-chainlist-entry.js`
   with `--icon-cid <cid> --icon-size 512x512`.
2. **A second, independent RPC operator.** The registry's review expects a chain
   not to depend on one host; LIDEX currently serves one.
3. **Live-chain verification.** The `checkedBeforeSubmitting` probes in
   `.chainlist/submission.json` must pass at submission time, so submission has
   to wait until the chain is producing blocks again.
