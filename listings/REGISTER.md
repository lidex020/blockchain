# LIDEX — 100 Platform Listing & Integration Register

Central tracking file for the LIDEX global listing programme. One row per platform,
original numbering preserved. This file is the single source of truth for status: if a
platform is not marked `Submitted` here, **nothing has been sent to it**.

Last updated: 2026-11-16

## Status vocabulary

`Not Started` · `Researching` · `Requirements Identified` · `Preparing` ·
`Awaiting My Approval` · `Submitted` · `Under Review` · `Additional Information Required` ·
`Approved` · `Integrated` · `Rejected` · `Not Eligible` · `No Response`

## Verified project facts (used in every submission)

| Field | Value | Verified how |
|---|---|---|
| Network | LIDEX Blockchain, independent EVM L1 | repo `src/constants.js` |
| Chain ID | `72122` / `0x119ba` | repo constants + user `/status` |
| Native coin | Lidex Coin, `LDX`, 18 decimals | repo constants |
| Max supply | 100,000,000 LDX | repo tokenomics |
| RPC | `https://rpc.lidex.tech` | live (user-verified) |
| WebSocket | `wss://ws.lidex.tech/ws` | repo config |
| Explorer | `https://explorer.lidex.tech` | live, HTTP 200 |
| Website | `https://lidex.tech` | live |
| GitHub | `https://github.com/lidex020/blockchain` | **public, verified via API** |
| Logo 512 | `https://explorer.lidex.tech/brand/lidex-network-512.png` | live, 181,482 bytes |
| Chain-list entry | `https://explorer.lidex.tech/network.json` | live, `iconUrl` present |

### Corrections to the brief

1. **GitHub URL in the brief is wrong.** `https://github.com/lidex020/lidexblockchain`
   returns **404**. The real public repository is
   `https://github.com/lidex020/blockchain`. Every submission uses the latter.
   Submitting a 404 repository link is the fastest way to be treated as a fake listing.
2. `72122` is **unclaimed** in `ethereum-lists/chains` (checked: `_data/chains/eip155-72122.json` → 404).
3. `shortName` `lidex` is **free** in that registry (only "G*Lide*x" substring matches).
4. `slip44: 721` is **already claimed by two other chains** in the registry. LIDEX holds
   no SLIP-0044 allocation, so registry entries **omit** the field rather than reuse
   someone else's coin type. Production constants are left untouched.

## Verified live evidence (from the VPS, 2026-11-16)

These are real command outputs, not expectations. Each one is the exact check a
registry reviewer performs before merging.

| Check | Command | Result |
|---|---|---|
| HTTPS JSON-RPC | `curl -s -X POST https://rpc.lidex.tech -H 'content-type: application/json' --data '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}'` | `{"jsonrpc":"2.0","result":"0x119ba","id":1}` · http=200 |
| Chain ID decodes correctly | `0x119ba` | `72122` ✅ |
| Network icon resolves | `curl -sI https://…pinata…/ipfs/bafkreihp47wy…` | `200 · image/png · 117,387 B` |
| Coin icon size | same, coin CID | `200 · image/png · 980,406 B` ❌ over 250 KB |
| Chain producing blocks | explorer block list | height 102,169, 3 validators rotating |

**`eth_chainId` answering over HTTPS is the gate.** Registries and wallets call that
endpoint from outside; if it 403s or hangs, a merged entry actively damages users.
It answers. Note the brief gave `http://rpc.lidex.tech` — the listing correctly says
`https://`, and HTTPS is what was just proven.

## Upstream schema facts that change the work

| Target | Real mechanism | Accepts a chain without... |
|---|---|---|
| ChainList (1) | PR to `DefiLlama/chainlist`, file `constants/additionalChainRegistry/chainid-72122.js` exporting `data` | icon: yes |
| ethereum-lists/chains (2) | PR adding `_data/chains/eip155-72122.json` (+ optional `_data/icons/lidex.json`) | icon: yes |
| ChainID Network (3) | **Not a submission target** — it is an auto-generated mirror of (2) | n/a |
| Alchemy (4/39) | Editorial chain directory, no self-serve form; business contact only | — |
| LlamaNodes (5) | No chain-request form; RPC for existing chains only | — |
| 1RPC (6) | Curated, no application channel | — |

**Consequence:** the brief's Stage 1 lists 10 "registries", but only **two** are self-serve
and chain-agnostic. Item 3 is downstream of item 2, and items 4–7 are curated RPC
providers that do not add chains on request. This is recorded honestly rather than
filed as ten pending applications.

## Stage 1 — Network visibility

| # | Platform | Type | Submission channel | Status | Notes |
|---|---|---|---|---|---|
| 1 | ChainList | chain registry + RPC list | PR `DefiLlama/chainlist` | **Submitted** — PR **#3467** | file verified byte-identical to the tested package, correct path. Blocked on 2 approvals (repo policy) and on a repo-wide `Validate Chain Files` startup_failure affecting every open PR |
| 2 | ethereum-lists/chains | canonical chain registry | PR `_data/chains/eip155-72122.json` + `_data/icons/lidex.json` | **Submitted** — PR **#9215** | chain file verified byte-correct and path-correct; icon still at `_data/icons/_data/icons/lidex.json`, needs reopening at the correct path. CI pending maintainer approval (first-time contributor) |
| 3 | ChainID Network | mirror of (2) | none — automatic | `Not Eligible` (downstream) | updates ~1 day after (2) merges |
| 4 | Alchemy | RPC directory | editorial / BD contact | `Requirements Identified` | no public form; needs outbound email |
| 5 | LlamaNodes | RPC provider | none for new chains | `Not Eligible` | only serves established chains |
| 6 | 1RPC | RPC gateway | curated, no channel | `Not Eligible` | |
| 7 | ChainsList | chain list site | unknown | `Researching` | `chainslist.org` unreachable from the sandbox (egress restricted); needs a check from your browser |
| 8 | DefiLlama Chains | TVL tracker | auto-indexes once (2) has an entry + a protocol | `Researching` | requires on-chain TVL to display |
| 9 | Blockscout Chains (Chainscout) | Blockscout-instance directory | PR `blockscout/chainscout` → `data/chains.json` | `Not Eligible` | **lists only networks running Blockscout.** LIDEX runs a custom explorer. Every entry is tagged `hostedBy: blockscout` or `self-hosted` (meaning self-hosted *Blockscout*). Eligibility would require deploying a Blockscout instance, which is out of scope |
| 10 | Chainbase | data platform | contact form | `Researching` | `chainbase.com` unreachable from the sandbox; needs a check from your browser |

## Stage 2–6

All 90 remaining platforms: `Not Started`. Rows are added as each stage opens so that
no platform carries a status it has not earned.

## Submission log

| Date | Platform | Action | Reference | Outcome |
|---|---|---|---|---|
| 2026-11-16 | ChainList (#1) | Pull request opened | **#3467** · `https://github.com/DefiLlama/chainlist/pull/3467` | Open, mergeable, 1 file. `Validate Chain Files` = `startup_failure` (workflow never started), and 9 other authors' PRs show the same in the last 10 runs — repo-wide outage, not our file. Requires 2 approvals from write-access reviewers |
| 2026-11-16 | ethereum-lists/chains (#2) | Pull request opened | **#9215** · `https://github.com/ethereum-lists/chains/pull/9215` | Open, 2 files, mergeable. `build` + `validate_json` both "Waiting for status to be reported" — first-time contributor, maintainer must approve the run. Icon file at wrong path; correction pending |

Nothing has been submitted to any other platform. No other reference IDs exist.

## Open blockers

0. **The agent GitHub token cannot fork.** `gh repo fork` on both target repositories
   returns `403 Resource not accessible by integration`, and `POST user/repos` is also
   403 (`X-OAuth-Scopes:` empty). The packages are final; the user opens the PRs, or
   GitHub is reconnected in Arena with repository-creation scope.
1. **Icon needs IPFS.**

1. **Icons — network done, coin oversized.**
   - Network logo `bafkreihp47wjydrm2cezsdpm3x54aajo6ofc7rwe5376uos6i2zk3lbftq`
     serves `image/png`, **117,387 B** → within the 250 KB limit, declared in both packages.
   - Coin logo `bafybeiaeq3jqa7gaxitmmacnqlicapu76kt7e63dgmcneihbmziy43aqsy`
     serves `image/png`, **980,406 B** → ~4× the limit, **not** declared. Re-pin
     `web/brand/ldx-coin-512.png` (512×512, 199,050 B) instead.
   - Note: all 1,345 upstream icon files use `ipfs://`. No entry uses a gateway URL,
     so the bare CID is what goes in the file, not the Pinata URL.
2. **GitHub repo needs a README and licence.** Reviewers check the `infoURL` and the
   repository. `lidex020/blockchain` currently has **no description, no README on the
   landing view, and no licence** — that is a visible "unfinished project" signal.
3. ~~**RPC public availability.**~~ **Verified.** `https://rpc.lidex.tech` answers
   `eth_chainId` with `0x119ba` over HTTPS, HTTP 200, no auth. See the evidence table above.
4. **Supply figure.** The brief says max supply 100,000,000 LDX; the live explorer
   earlier showed 75,007,804 LDX issued. These are different metrics (cap vs issued) and
   both statements can be true, but any submission that states supply must say which.
