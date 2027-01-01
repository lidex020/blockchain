# Foundation (dead-wallet) migration design

**Status: PROPOSAL — not deployed, not wired in, deliberately inactive.**
This document designs a one-time, exactly-once sweep that moves stranded
released vesting balances from the dead (key-less) recipient addresses to the
verified real treasury wallets. It is a **consensus change** and must go
through a coordinated network upgrade — never activated ad hoc on a live
chain.

## 1. Problem

Genesis-locked allocations (foundation, developers, partnerships) vest
automatically once their cliff height passes. Each block, the protocol credits
the release to a **dead recipient address** — a deterministic, key-less address
under the reserved `0x…f5` prefix:

| Allocation | Dead recipient (no key) | Cliff (blocks) |
| --- | --- | --- |
| Foundation | `0x00000000000000000000000000000000f5700310` | 525,600 |
| Developers | `0x00000000000000000000000000000000f5700210` | 1,051,200 |
| Partnerships | `0x00000000000000000000000000000000f5700410` | 1,051,200 |

These addresses have **no private key**. They can receive (the protocol credits
them) but can never send (no key to sign). The released coin is therefore
**stranded** — real, counted, but unspendable by any wallet.

The protocol has no runtime path that moves a released balance onward:
`genesisRelease` is genesis-only and draws from the *locked module*, the
vesting loop only credits the recipient, and the EVM can only move balances
between accounts that can sign. This migration closes that gap.

## 2. Verified figures (Phase 1 reconciliation, read-only)

Reconciled against the live chain at **height 592,078** (chain ID 72122):

| Allocation | Total released | Dead-wallet balance | Genesis release | Status |
| --- | --- | --- | --- | --- |
| Foundation | 2,816,200.532724505327245053 LDX | **2,816,200.532724505327245053 LDX** | 0 | stranded, exact match |
| Developers | 400,002 LDX | 0 | 400,002 | benign (genesis routed to validators) |
| Partnerships | 0 | 0 | 0 | none yet |

- The **dead-wallet balance equals the vesting-released portion**. A dead
  recipient only ever receives *vesting* releases; *genesis* releases go to
  named accounts (validators, etc.), never to the dead wallet. So
  `genesis release = total released − dead-wallet balance`.
- **Only foundation has stranded funds today.** Developers' 400,002 LDX was a
  genesis release routed to validators (controllable) — not stranded.
- Foundation's balance **grows every block** past the cliff. The migration
  must capture the exact balance at the moment it executes, not a stale
  reconciliation figure.

## 3. Design

### 3.1 What it does

At **exactly one block** (`activationHeight`), for each allocation that has a
stranded balance, move the dead wallet's **entire current balance** to the
verified real wallet:

```
dead wallet  -<balance>   (reason: dead-wallet-migration:<key>)
real wallet  +<balance>   (reason: dead-wallet-migration:<key>)
```

It is a **pure transfer** — no mint, no burn — so the supply conservation
invariant (`minted − burned == sum of all EVM balances`) still holds.

### 3.2 The module

`src/treasury-migration.js` (proposal, inactive) defines:

- `TREASURY_MIGRATION` — frozen policy: `chainId`, `activationHeight` (null),
  and a `sweeps` map of `{ dead, real }` per allocation.
- `migrationActiveAt(policy, chainId, height)` — true **only** at
  `height === activationHeight` (exactly one block).
- `planSweep(policy, chainId, height, key, deadBalance, executed)` — returns
  the two balance deltas, or `null` if:
  - not at the activation block,
  - the key was already swept (`executed` guard),
  - there is nothing to sweep (`deadBalance <= 0`).

### 3.3 Exactly-once guard

The ledger gains a serialized state field `migrationExecuted: { <key>: true }`.
When a sweep is planned for a key, the ledger sets
`migrationExecuted[key] = true` **and records an auditable event**
(`{ type: 'dead-wallet-migration', key, amount }`) in the event log. The event
feeds the hash-chained `eventRoot`, which is part of the app hash — so the
sweep is provably on-chain and cannot be replayed.

The guard is part of the serialized ledger state (like `locked`, `released`),
so it persists across restarts and is identical on every node. `planSweep`
refuses to sweep a key that is already `executed`, making a second sweep
impossible by construction.

### 3.4 Determinism

The swept amount is the dead wallet's **actual balance at the activation
block**, read from EVM state. Because every validator applies the same
transactions and the same protocol rules up to that height, the EVM state —
including the dead wallet's balance — is identical on every node. The sweep is
therefore deterministic: all validators produce the same deltas, the same
`migrationExecuted` flag, and the same app hash.

### 3.5 Wiring (implemented, inactive)

The migration is wired into the block pipeline, **gated by the activation
height** so it is a no-op before activation. It is committed and tested but
**not deployed**; `activationHeight` remains `null`.

1. In `Protocol.applyBlock`, after `_syncModuleBalances` and before
   `ledger.planBlock`, the protocol reads the dead wallet balances from
   execution **only when the migration is active** and passes them as
   `deadBalances`:

   ```js
   const deadBalances = {};
   if (migrationActiveAt(TREASURY_MIGRATION, this.ledger.chainId, height)) {
     for (const [key, sweep] of Object.entries(TREASURY_MIGRATION.sweeps)) {
       deadBalances[key] = await execution.balance(sweep.dead);
     }
   }
   const plan = this.ledger.planBlock({ height, fees, validators, communityClaims, deadBalances });
   ```

2. In `Ledger.planBlock`, a step (3b, after the vesting-release loop) calls
   `planSweep(...)` for each key with `ctx.deadBalances[key]` and
   `this.state.migrationExecuted?.[key]`. On a non-null result it appends the
   deltas, sets `this.state.migrationExecuted[key] = true`, and records
   `{ type: 'dead-wallet-migration', key, amount }`.

3. `migrationExecuted` is part of `Ledger.serialize()` / `fromSerialized()`, so
   it persists, is identical on every node, and feeds the app hash.

The deltas flow through the normal `execution.applyDeltas(deltas)` path, and the
conservation assertion after the block proves the transfer was balanced.

Tests: `tests/26-treasury-migration.test.js` (unit + scenario fixture
`tests/fixtures/treasury-migration-scenario.js`) verifies the no-op-before
activation, the exactly-once sweep, the drained dead wallet, the credited real
wallet, the guard, and serialization round-trip.

## 4. Safety properties

- **Exactly once.** The `migrationExecuted` guard + single activation block
  make a second sweep impossible. No double payment.
- **Bounded.** The sweep is capped by the dead wallet's actual balance — the
  ledger never over-drafts. The `planSweep` cap is the live balance itself.
- **No third-party funds.** The dead wallet only ever received protocol
  vesting releases (verified by reconciliation: `dead balance == vesting
  released`). The sweep moves only that amount to the designated real wallet.
- **No supply change.** Pure transfer; `minted` and `burned` are untouched.
  Conservation holds and is re-asserted every block.
- **Deterministic.** Same state → same sweep → same app hash on every node.
- **Auditable.** The sweep is recorded in the event log and reflected in
  `fs_supply` / `fs_supplyAudit`.
- **Inactive by default.** `activationHeight: null` means the code is a no-op
  until a coordinated upgrade sets it.

## 5. What this is NOT

- **Not a routing activation.** Activating `TREASURY_ROUTING` redirects
  *future* releases to the real wallets; it does **not** move the stranded
  balance. This migration moves the stranded balance. **Both** are needed:
  migration (this) for what is already stranded, routing activation for what
  would otherwise keep stranded. They should ship in the **same coordinated
  upgrade**.
- **Not a governance mechanism.** The real wallet addresses are fixed in the
  compiled policy and approved as part of the upgrade. There is no on-chain
  dynamic address change or claim action here.
- **Not deployable ad hoc.** It is a consensus change. See §6.

## 6. Activation process (mandatory)

1. **Independently verify** every real wallet address, wallet control and
   recovery, and chain ID / exchange compatibility. Never place signing
   secrets on validators or in chat.
2. **Re-run the reconciliation** immediately before activation to capture the
   exact stranded balances at the chosen activation height.
3. **Set `activationHeight`** in the upgrade build and record it.
4. **Deploy the build to every validator** and agree on the activation height
   beforehand. Verify genesis-replay and app-hash compatibility across a
   multi-validator testnet, including restart/replay and the
   disabled-policy-rejection case.
5. **Obtain independent code/security review** of this design and the wiring,
   plus a written rollout/rollback and monitoring plan.
6. **Get explicit approval** of the exact addresses, the activation height and
   the build. Stop if any prerequisite is uncertain.
7. **Monitor** the activation block: confirm the sweep fired, the dead wallets
   are at 0, the real wallets received the exact amounts, `fs_supplyAudit`
   passes, and routing is active so no new funds strand.

## 7. Testing plan (before any live deployment)

- Pre-activation: migration is a no-op; state and app hashes match the old
  code exactly.
- At activation: sweep fires once; `migrationExecuted` set; event recorded.
- Post-activation: a second sweep is refused (guard); dead wallets at 0;
  real wallets credited; conservation holds.
- Restart/replay from genesis through activation: deterministic state roots and
  app hashes; the disabled-policy node rejects the activated journal.
- Rounding / edge cases: zero balance at activation (no sweep); partial
  balances; multiple allocations (foundation today, developers/partnerships
  later); insufficient balance; invalid address.
- Funded local wallets: verify a real-wallet outgoing transfer works after the
  sweep (the sweep itself is protocol-initiated, not a signed tx — confirm
  wallet/explorer software recognises the resulting balance).

## 8. Open questions / prerequisites

- **Wallet control:** confirm the foundation real wallet
  `0x4BdF98A58e0021B3836cca6E3883Ed65b5C04B91` is independently verified and
  the owner can sign/recover it before any deployment.
- **Timing:** the stranded foundation balance grows each block. Choose the
  activation height deliberately; the sweep captures the balance at that
  height.
- **Scope:** developers/partnerships have no stranded balance yet. The policy
  includes them so a single upgrade handles all three when their cliffs pass —
  but they are no-ops until then.
- **Routing:** confirm `TREASURY_ROUTING` activation is bundled so future
  releases stop strand-ing after the sweep.
