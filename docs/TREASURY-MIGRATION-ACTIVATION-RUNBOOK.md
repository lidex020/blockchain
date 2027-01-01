# Dead-wallet migration — mainnet activation runbook

**Status: ACTIVATION BUILD COMMITTED.** The migration and routing policies are
set to activate together at **height 651765** (commit `4503d6c`). This document
is the coordinated rollout procedure to deploy that build to the live chain and
verify activation. **Nothing here has been deployed to mainnet yet** — that is
the operator/validator step.

This is a **consensus change**. Activating it alone, uncoordinated, or
retrospectively can **split or halt** the chain: the serialized ledger state
shape changes (a `migrationExecuted` field is added), so a node still running
the old code rejects the new journal. **All validators must switch to the new
build together before the activation block.**

## What activates

Two policies are activated **bundled at the same block height**:

| Policy | File | Effect at activation |
| --- | --- | --- |
| `TREASURY_MIGRATION` | `src/treasury-migration.js` | One-time sweep: moves each dead wallet's entire balance to its real wallet, exactly once. |
| `TREASURY_ROUTING` | `src/treasury-routing.js` | Redirects all *future* vesting releases to the real wallets, so no new funds strand. |

Both must be active at the same height. Activating only the migration would
sweep what is already stranded but leave future releases strand-ing; activating
only routing would redirect future releases but leave the existing stranded
balance untouched.

## Prerequisites (all must be confirmed before proceeding)

- [ ] **Wallet control verified** — the owner confirmed control of the real
      wallets: foundation `0x4BdF98A58e0021B3836cca6E3883Ed65b5C04B91`,
      developers `0x9cE9d7a6Db19D6359Ddd426B99b31fB4e9f3bA47`,
      partnerships `0x6feE0211aC3Af4B911F31a885E437E4228facd8C`. Signing/recovery
      process independently confirmed. **Status: ✅ verified.**
- [ ] **Independent code/security review** of the migration wiring
      (`src/ledger.js`, `src/protocol.js`, `src/treasury-migration.js`,
      `src/treasury-routing.js`) and this runbook.
- [ ] **Isolated multi-validator test passes** (see `TREASURY-ISOLATED-TEST-PLAN.md`):
      block production, app-hash agreement, restart/replay, and the
      disabled-policy-rejection case.
- [ ] **Full test suite green** on the upgrade build (`npm test`), including
      `tests/26-treasury-migration.test.js`.
- [ ] **Explicit owner approval** of the exact addresses, the activation height,
      and the build hash.

## Phase 1 — Build the upgrade (DONE)

**Status: complete.** The activation build is committed at `4503d6c` with
**both** activation heights set to **651765**:

```js
// src/treasury-migration.js  → activationHeight: 651765
// src/treasury-routing.js    → activationHeight: 651765
```

- **Build hash:** commit `4503d6c` (push to `origin/arena/db9fd578-blockchain`).
- **Chosen activation height:** **651765** (24h lead from live height 594,165
  at ~1.5s/block; foundation accumulates ~4.8 LDX/block during the lead).
- **Reconciliation:** run `scripts/reconcile-dead-wallets.js` against the live
  chain to capture the exact stranded balances at the current height and confirm
  the state is clean (foundation was 2,826,127.28 LDX at height 594,165 and
  growing; the sweep reads the balance at the activation block, not now).

> If you later choose a different window, edit **both** files and re-commit
> before deploying — the two heights must always match.

## Phase 2 — Choose and announce the activation height

The activation height must satisfy:

- **In the future**, with enough lead time for all validators to deploy
  (recommend ≥ 24h, or the network's standard upgrade window).
- **≥ the foundation cliff (525,600)** so foundation has a stranded balance to
  sweep (already passed at the last reconciliation: height 592,078).
- **Developers/partnerships cliffs (1,051,200) have NOT passed**, so their dead
  wallets hold 0 — the migration is a no-op for them at activation. The policy
  already includes them so a single upgrade handles them when their cliffs pass.

Announce the height to all validators with the build hash. Confirm every
validator has deployed the build **before** the height.

## Phase 3 — Pre-activation verification

At a block comfortably **before** the activation height, on every validator:

1. Confirm the node is running the upgrade build and syncing.
2. Confirm `fs_supply` reports the expected height, locked balances, and that
   `migrationExecuted` is empty (no sweep yet).
3. Confirm the dead wallets still hold their stranded balances and the real
   wallets are at 0.
4. Confirm **all validators agree** on the current app hash / state root.

If any validator is not on the build, **stop** — do not proceed to the
activation height.

## Phase 4 — Activation block

At exactly **651765**, on every validator the block pipeline:

1. Reads each dead wallet's balance from EVM state (`Protocol.applyBlock`).
2. `Ledger.planBlock` step 3b sweeps it to the real wallet and sets
   `migrationExecuted[key] = true` + records an auditable event.
3. The vesting release for that block is redirected to the real wallet
   (routing active), so no residue strands.

## Phase 5 — Post-activation verification (run on every validator)

Use `scripts/verify-migration-activation.js` (read-only) and confirm:

- [ ] **Foundation dead wallet** (`0x…f5700310`) is at **0**.
- [ ] **Foundation real wallet** (`0x4BdF…`) received the exact swept amount
      (the reconciliation figure captured at the activation block).
- [ ] **Developers / partnerships dead wallets** are at **0** (they held 0 at
      activation; they stay 0).
- [ ] **`fs_supplyAudit` passes** — conservation holds
      (`minted − burned == sum of all balances`).
- [ ] **`fs_supply`** reports `migrationExecuted.foundation = true` and the
      unlock event is recorded.
- [ ] **No new dead-wallet credits** — watch a few subsequent blocks and confirm
      vesting releases go to the **real** wallets, not the dead ones.
- [ ] **All validators agree** on the app hash / state root at and after the
      activation block.

If any check fails, **stop** and investigate before taking further action.

## Phase 6 — Rollback (read this before activating)

**There is no simple downgrade after activation.** Once the sweep has fired:

- The ledger state contains `migrationExecuted` and the balances have moved.
- A node running the **old** code rejects this journal (different state shape /
  app hash). So you cannot just revert the binary and expect the chain to
  continue.

Rollback therefore requires a **coordinated fork-revert**: a new build that
reverts the policy (and the state-shape change), deployed to **all** validators
together, replaying from a common point. This is complex and itself a consensus
change. **Plan the rollback build and test it on the isolated test environment
before activation**, and only proceed with activation if you are confident the
sweep will succeed. Prevention (the pre-activation checks + reconciliation) is
far cheaper than rollback.

## Phase 7 — Post-activation monitoring

For a sustained period after activation:

- Monitor chain height progression and validator health.
- Monitor the real wallets' balances (expected to grow as releases continue).
- Confirm no dead-wallet credits appear (routing is active).
- Confirm `fs_supplyAudit` continues to pass on every block boundary.
- Watch for any validator disagreement on app hashes (would indicate a
  mis-coordinated deployment).

## Monitoring commands (read-only JSON-RPC)

```bash
# Current height, locked, migrationExecuted
curl -s -X POST https://rpc.lidex.tech -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"fs_supply","params":[]}'

# Dead-wallet balance (should be 0 after activation)
curl -s -X POST https://rpc.lidex.tech -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"eth_getBalance","params":["0x00000000000000000000000000000000f5700310","latest"]}'

# Real-wallet balance (should equal the swept amount + subsequent releases)
curl -s -X POST https://rpc.lidex.tech -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"eth_getBalance","params":["0x4BdF98A58e0021B3836cca6E3883Ed65b5C04B91","latest"]}'

# Conservation audit
curl -s -X POST https://rpc.lidex.tech -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"fs_supplyAudit","params":[]}'
```

## Summary

Activate **migration + routing together** at one pre-announced height, after
wallet verification, independent review, and a passing isolated test. Verify
pre-activation agreement, confirm the sweep at the activation block, verify
post-activation state, and plan a coordinated rollback before you start —
because once the sweep fires, a simple downgrade is not possible.
