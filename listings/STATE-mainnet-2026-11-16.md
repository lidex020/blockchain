# Mainnet state snapshot — 2026-11-16

Produced by `scripts/vesting-report.js` run on the production host against both
`https://rpc.lidex.tech` and `http://127.0.0.1:7300`. Both returned identical values, which
also proves the public RPC does not filter the custom `fs_rewards`/`fs_supply` methods.

## Height

**158,529.** Last recorded height in this repo was 78,485 after the consensus repair, so the
chain has produced 80,044 further blocks uninterrupted (~33 hours at 1.5s blocks).

## Supply

| Field | Value |
|---|---|
| maxSupply | 100,000,000 LDX |
| totalIssued | 75,015,852.9 LDX |
| burned | 1,000 LDX |
| unissued | 24,984,147.1 LDX |
| locked (protocol modules) | 74,599,998 LDX |
| **circulatingLowerBound** | **415,854.9 LDX** |

The circulating figure is the important one for listing submissions. `totalIssued` is
75 million, but 99.4% of it sits in protocol modules. Any market-data platform will treat
LIDEX as a ~416k circulating asset. Submissions must state circulating, not issued, or the
numbers will be rejected as inconsistent.

## Module balances

| Module | Balance |
|---|---|
| vesting | 39,599,998 LDX |
| communityPool | 35,000,000 LDX |
| validatorPool | 0.9 LDX |
| feeCollector | 0.0063 LDX |

`validatorPool` being near-empty is expected under `protocol-pool` issuance: rewards are
minted per round rather than pre-funded. It will never show a 25M balance.

## Reconciliation

Scheduled genesis-locked total is 40,000,000 LDX; the module holds 39,599,998, a difference
of −400,002 LDX. That gap is disbursements already paid out of the pools, not an error.

## Unlock schedule (at height 158,529)

| Allocation | Amount | Releasable |
|---|---|---|
| Foundation | 10,000,000 | cliff in ~6.4 days |
| Developers | 15,000,000 | cliff in ~15.5 days |
| Partnerships | 15,000,000 | cliff in ~15.5 days |

The foundation cliff is the first real liquidity event. It changes the credibility of every
market-data and RPC-provider conversation, so submissions in Categories 4–6 are better made
after it than before.

## Consequence for the listing programme

1. **Market-data platforms** (CoinMarketCap, CoinGecko, CoinSniper, DEX Screener) should be
   given `circulatingLowerBound`, not `totalIssued`.
2. **Trust Wallet** becomes submittable once a real transaction exists, which the unlock
   will naturally produce.
3. **Alchemy** and other infrastructure asks get materially stronger after the foundation
   cliff, because there will be spendable treasury behind the project.
