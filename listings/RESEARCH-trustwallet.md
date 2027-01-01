# Trust Wallet — eligibility research

Date: 2026-11-16. Conclusion: **not submittable today.** Recorded so the target is not
re-attempted from assumption later.

## What Trust Wallet actually exposes

| Surface | What it accepts | Fit for LIDEX |
|---|---|---|
| `trustwallet/assets` | **Tokens only** — `blockchains/<chain>/assets/<contract>/info.json` + `logo.png`, plus `blockchains/<chain>/info/` for the coin | ⚠️ coin entry is possible; assets need a real token |
| `trustwallet/wallet-core` `registry.json` | **Network support** — 168 entries, each with `id`, `coinId`, `chainId`, `explorer.sampleTx`, `explorer.sampleAccount`, `info.rpc` | ❌ requires a **mainnet transaction hash** as proof of life, plus a `coinId` allocation |
| Assets web app (`assets.trustwallet.com`) | Token submissions with GitHub login | ❌ token flow, not network flow |
| Custom network (in-app) | Manual entry | ✅ already possible today via ChainList data — no submission needed |

## The hard blocker

`registry.json` entries carry:

```json
"explorer": {
  "url": "...",
  "txPath": "/tx/",
  "accountPath": "/address/",
  "sampleTx": "0x…64 hex…",
  "sampleAccount": "0x…40 hex…"
}
```

50 of the 61 EVM entries require a real `sampleTx`. Trust Wallet's checks fetch that
transaction from the explorer to verify the network is live and the explorer works. LIDEX
currently has **no transactions on the explorer** — block after block commits with `0` txs.
A fabricated or placeholder hash would fail the check and is also dishonest, which is
against the brief's rules.

## Secondary blocker

Every entry also needs a `coinId`. The pattern is either the SLIP-44 number
(`coinId: 10000787` for Acala EVM, i.e. `10000000 + 787`) or the chain ID (`coinId: 8453`
for Base). LIDEX has no SLIP-44 allocation, so it would use the chain-ID form — a decision
for Trust Wallet maintainers, not something we can assert.

## The cheap win instead

Trust Wallet documents that any EVM network can be added **as a custom network**, and names
ChainList as the recommended source. So ChainList PR #3467, once merged, is what makes
LIDEX reachable in Trust Wallet without touching `registry.json` at all. That is already
filed.

## What would change this verdict

1. **A real transaction on chain.** One transfer of LDX between two addresses. This is
   already needed for CoinMarketCap, CoinGecko, DEX Screener and every analytics platform —
   a chain with zero transactions cannot be indexed meaningfully by any of them.
2. **A verified explorer tx route** at `https://explorer.lidex.tech/tx/<hash>` returning a
   page, so `txPath` works.

Once those exist, `registry.json` becomes a legitimate PR with a real `sampleTx`.

## Recommended replacement target

**Alchemy chain directory** (Category 1 #4, Category 4 #39). Editorial, no fee, no token
requirement, no sampleTx. Improves discoverability and RPC availability. Channel is an
outbound email from a `lidex.tech` address.
