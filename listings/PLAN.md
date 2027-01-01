# LIDEX Listing Programme — Working Plan

Purpose: stop the work drifting. One target at a time, a clear owner for each step, and a
rule about when a step is genuinely finished so finished steps do not get reopened.

Last updated: 2026-11-16

---

## Rule 1 — "Filed" means finished

A target is **done when the submission exists at the platform**, regardless of whether the
platform has accepted it. Accepting is not in our control.

Once a target moves to `Submitted`, we do **not** revisit it unless:

- a reviewer leaves a comment or change request, or
- CI reports a defect in our file (not an outage), or
- the file is found to be wrong when re-read.

Otherwise it sits in the `Waiting` queue and gets checked on a cadence. No new instructions
are issued for a filed target.

## Rule 2 — One target in progress at a time

We do not start target N+1 until target N is either `Submitted` or `Not Eligible`. No
half-finished pair, no interleaving.

## Rule 3 — Every instruction names the repository

Filenames collide across repositories (`_data/icons` exists in ethereum-lists and not in
ChainList; `chainid-*.js` exists only in ChainList). Every instruction states the full
repository path and the exact URL to open.

---

## Done — filed and waiting

| # | Target | Reference | Who acts next |
|---|---|---|---|
| 2 | ethereum-lists/chains | PR #9215 | **Them.** Maintainer must approve first-time-contributor CI run. |
| 1 | ChainList (DefiLlama) | PR #3467 | **Them.** 2 write-access approvals + their `Validate Chain Files` workflow is in `startup_failure` across all recent PRs. |

**Check cadence:** every 2–3 days. If #9215 shows no CI run after 5 days, one short comment
asking a maintainer to approve the workflow. If #3467's workflow is still `startup_failure`
after 5 days, one short factual comment noting the shared outage.

**Open defect on a filed target:** #9215 declares `"icon": "lidex"` but `_data/icons/lidex.json`
was never added. This registry requires the icon file to exist when the field is used, so the
check will fail when it finally runs. Two ways to close it, both one action:
add the file, or drop the `icon` field. Decided: **add the file**, because it also supplies
the network logo to ChainID Network and downstream wallets.

---

## Not eligible — settled, no work to do

| # | Target | Reason |
|---|---|---|
| 3 | ChainID Network | Auto-generated mirror of ethereum-lists. Nothing to submit. |
| 5 | LlamaNodes | Serves RPC for chains that already exist. No chain-add channel. |
| 6 | 1RPC | Curated, no application channel. |
| 9 | Blockscout / Chainscout | Indexes networks running Blockscout. Ours is a custom explorer. |

---

## Next in line — in priority order

Ordered by reach per unit of effort, and by whether the channel actually exists.

### A. ~~Trust Wallet (Category 3, #23)~~ — INVESTIGATED, NOT ELIGIBLE TODAY
See `listings/RESEARCH-trustwallet.md`. Network support lives in
`wallet-core/registry.json` and requires a real `sampleTx` mainnet hash plus a `coinId`
allocation. LIDEX has zero transactions on chain, so the entry cannot be filed honestly.
The real Trust Wallet path for LIDEX is the in-app custom-network flow, which reads
**ChainList** — already filed as #3467. Revisit after the first real transaction.

### A2. Alchemy (Category 1 #4 / Category 4 #39) — NOW THE NEXT TARGET
Editorial chain directory plus RPC. No self-serve form, so an outbound email is the only path.
Owner: me (draft), user (sends from lidex.tech address).
Value: high discoverability, zero technical work, no fee, no token requirement.

### A3. RootData (Category 7, #61) — PACKAGE PREPARED
Free, no fee, no activity requirement, and the ownership-proof email must match the
project domain — `lidex.tech` satisfies it. Package handed over: description text, category,
socials taken from the repo (`x.com/lidexOfficial`, `t.me/lidexOfficial`), logo URL.
Status: awaiting the user running the search ("Get Listed" vs "Claim") and submitting.

### C. Chainbase (Category 1, #10)
Contact form. Unverified whether `chainbase.com` accepts new chains — needs the user to look,
because the sandbox cannot reach the domain.

### D. DefiLlama Chains (Category 1, #8)
Auto-indexes once the chain has TVL. No submission exists. Deferred until LIDEX has a
tracked protocol.

---

## Blocked on the user (cannot proceed from the sandbox)

| Item | Why me = no | What I need |
|---|---|---|
| Forking / creating repositories | Token has no repository-creation scope (403) | User opens all PRs, or reconnect GitHub in Arena with repo scope |
| `chainslist.org`, `chainbase.com`, `alchemy.com` forms | Sandbox egress limited to GitHub + package registries | User reports what the pages show |
| Pinning new files to IPFS | No IPFS access | User pins, supplies CID |
| Coin logo over size limit | Pin is 980,406 B vs 250 KB cap | Re-pin `web/brand/ldx-coin-512.png` (199,050 B) |

---

## Honest totals

- Filed: **2 of 100**
- Settled as not eligible: **4 of 100**
- Remaining: **94**, of which a large share of Category 3 (wallets) will follow automatically
  from #9215 rather than needing individual applications. The brief's 100 is closer to ~25
  real channels plus ~75 downstream consumers.
