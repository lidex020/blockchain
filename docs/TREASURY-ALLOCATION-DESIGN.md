# Design proposal: matured allocation treasury access

**Status: proposal only. No wallet, transfer, protocol upgrade, activation height, or governance authority is approved or deployed.** This does not change the live chain.

## Objective and current behaviour

Enable the organisation to receive eligible foundation, developer and partnership allocations in an organisation-controlled treasury without accelerating vesting, changing the supply cap, touching validator stake, or rewriting history.

The live genesis data supplied by the operator specifies, in blocks: foundation cliff 525,600 / vesting 2,102,400; developers 1,051,200 / 2,102,400; partnerships 1,051,200 / 3,153,600. Re-read the live genesis and height before making any decision. Blocks, not elapsed calendar time, drive vesting. A halted chain does not advance the schedule.

`src/ledger.js` calculates cumulative due as floor(allocation × height / vestingBlocks), capped at the allocation; before the cliff it pays zero. Once the cliff is reached it pays the difference between cumulative due and already released, limited by the remaining locked amount. **A catch-up amount may become due at the cliff**; vesting does not start linearly from zero at the cliff. Genesis disbursements count as already released. Do not use `scripts/vesting-report.js`'s present percentage/end-height display as authority; it does not mirror that calculation. Fix and test the report separately with approval.

Currently scheduled releases move from the shared vesting module to deterministic per-allocation protocol addresses (`treasuryRecipientFor`). The inspected system ABI has no action to withdraw those balances to an organisation wallet. A protocol upgrade would therefore be needed for a new access route; simply adding a wallet to a frontend cannot change these consensus rules. Community contribution rewards and validator rewards/stake use separate rules and are out of scope.

At the operator-reported `fs_supply` height of 202,012, no developer, foundation or partnerships cliff had been reached. Locked balances were 14,599,998 LDX for developers, 10,000,000 LDX for foundation, and 15,000,000 LDX for partnerships. This is a historical snapshot, not proof of current balances or available legacy funds. The operator confirmed 400,000 LDX of genesis developer allocations went to validators and a genesis summary identified 2 LDX to other accounts. Do not treat these allocations as treasury liquidity or assume current balances/ownership; never alter or unbond validator funds for this design.

## Local implementation status

The owner approved local implementation using the existing release formula even if cliff receipts exceed the requested initial figures. A preliminary routing implementation exists in `src/treasury-routing.js` and `src/ledger.js`; its compiled-in activation height is **null**, so it is disabled on every network. It includes no migration or separate initial payment. `tests/08-treasury-routing.test.js` tests the disabled policy and a hypothetical activated policy, including ledger-level vesting accounting, restoration and synthetic EVM balance and state-root replay checks. The hypothetical activation is injected only in tests; these are not end-to-end activated consensus tests. The build, 5 focused tests and all 40 existing protocol tests passed; the latter used a newly generated deterministic local-only devnet fixture, not mainnet data. The owner re-supplied the earlier mainnet replay archive; its SHA-256 matched the VPS-reported `b07c1341a4fe2c2c5366453b9ab10777dc7b53f94a2893acd5a644c34c8ab01c`. With routing disabled, the offline diagnostic verified all 158,913 journal app hashes through height 158,913 (no legacy-header or RPC comparisons in this run). This historical journal does not cover later blocks or activation. No activation height has been selected and no deployment has been authorized.

A synthetic integration test (`tests/09-treasury-activation.test.js`) runs three independent local ABCI applications with a test-only injected height and accelerated fixture vesting. They agree on app hashes over four blocks, preserve execution and ledger state after speculative proposal/finalize, route pre-activation and post-activation releases as expected, and one application successfully restarts and replays across activation. A separate clean process using the disabled policy also rejects the synthetic activated journal at the first divergent height, illustrating the need for coordinated upgrades. The test uses simulated vote data, no actual CometBFT processes or network consensus, and an in-process test policy replacement; it does not test the exact final production activation build. No live configuration was changed. This workspace has no CometBFT or Go executable; the upstream v0.39.4 GitHub release lists no binary assets. An actual CometBFT test remains blocked pending a suitable, verifiable executable.

After activation, changing recipient balances necessarily changes the EVM state root and consequently chain commitments; the local ledger-only comparison does not establish post-activation app-hash compatibility. Replay against a recent journal, actual CometBFT multi-validator activation/restart, crash recovery, historical RPC, native wallet transfers, actual allocation genesis and state reconciliation, independent review, and the other checks below remain required. Chain ID alone does not identify a specific chain history; the rollout must also verify genesis and the targeted chain before any activation is set.

## Legacy recipient balance check

The operator queried addresses derived from `/srv/lidex/mainnet/genesis.json` allocation order. Between heights 202,211 and 202,212, `eth_getBalance` reported 0 LDX at developers `0x00000000000000000000000000000000f5700210`, foundation `0x00000000000000000000000000000000f5700310`, and partnerships `0x00000000000000000000000000000000f5700410`. This is a point-in-time balance check, not an origin audit; verify the file matches the running node's configuration and recheck before activation. It does not establish balances in other previously allocated accounts.

## Owner's requested initial distribution

The owner confirmed the allocation-to-address mapping below and requests an initial distribution of 1,500,000 LDX to developers, 2,000,000 LDX to foundation, and 1,500,000 LDX to partnerships, as soon as possible, followed by automatic scheduled releases to the respective wallets. The owner requires unchanged vesting periods and release conditions, allocation percentages and maximum supply, no manual claim and no additional issuance.

These requested amounts are targets, **not an authorization to accelerate vesting or create new entitlements**. An initial distribution is feasible under these constraints only to the extent that existing rules and a current, allocation-specific reconciliation establish sufficient eligible, attributable and available funds. Previously released amounts count toward their original allocations and must not be released twice. Validator allocations and unrelated deposits must not be used. If the available eligible amount is insufficient, do not transfer the shortfall; report it and seek the owner's decision without modifying vesting conditions. At the historical height 185,555 all three cliffs were still ahead; that snapshot does not establish present eligibility or balances. The exact initial distribution mechanism, including any eligible legacy migration, requires a reviewed coordinated upgrade and separate approval.

## Proposed custody and release approach

The owner supplied the following public addresses for consideration. Their address syntax and mixed-case checksums validate, and they are distinct and outside the reserved protocol range. **Control, wallet compatibility and final destination approval are not yet independently verified. These addresses have not been configured on-chain.**

| Allocation | Proposed public address |
| --- | --- |
| Foundation | `0x4BdF98A58e0021B3836cca6E3883Ed65b5C04B91` |
| Developers | `0x9cE9d7a6Db19D6359Ddd426B99b31fB4e9f3bA47` |
| Partnerships | `0x6feE0211aC3Af4B911F31a885E437E4228facd8C` |

1. The project owner has selected three separate single-controller treasury wallets: one each for foundation, developers and partnerships; multisignature wallets are not desired. The public receiving addresses and signing/recovery process must be independently verified and approved before deployment. Use ordinary user-controlled wallets compatible with native LDX on chain ID 72122, not exchange deposit addresses. Single-controller custody carries concentrated loss and compromise risk; the owner must independently secure and recover each wallet. Never collect private keys, seed phrases or wallet backups.
2. Make any protocol change conditional on a pre-announced activation **block height**, after a coordinated validator deployment. Before that height the old code path and serialized state must remain exactly compatible, including replay from genesis and app hashes. An uncoordinated or retrospective change can split or halt consensus.
3. After activation, the proposed mechanism would direct **only newly scheduled, otherwise eligible** releases for each approved allocation to its verified treasury address. Preserve the existing cliff, formula, rounding, caps, released/locked accounting and event commitments except where a deliberately designed versioned change is required. No minting, changes to allocations, or new entitlement is implied.
4. Existing balances in legacy per-allocation addresses need a **separate, reconciled migration decision**. Before proposing movement, establish their origins and attributable amounts from journal/state and check for unrelated deposits. A migration must be narrowly bounded, deterministic, auditable, and exactly once, with no double payment or transfer of third-party funds. If no legacy balances are eligible, migrate nothing. No automatic sweep is approved here.
5. An exchange deposit must be a separate authorised transfer from the treasury, with the exchange's actual network, address, minimum and confirmation requirements verified first. Confirm that the treasury implementation can send native LDX and that a small test is accepted. Scheduled protocol balance changes are not necessarily ordinary signed transfers or standard token `Transfer` events; do not promise that wallet/explorer/exchange software will recognise them without testing.

## Authorisation design constraint

`Protocol.applyBlock` inspects top-level transactions directed at the protocol module. Calls made internally by an EVM contract must **not** be assumed to become authorised protocol actions under the existing decoder. For the fixed-destination approach, each treasury address is approved as part of the coordinated upgrade and the wallet controls subsequent outgoing transfers. Any future dynamic destination change or claim action needs a separately specified authentication and governance design, including rotation, recovery, revocation, replay protection and clear on-chain state. Do not rely on an undefined governance mechanism or an operator-supplied address alone.

## Required verification before any deployment

- Independently verify all three public recipient addresses, wallet control and recovery, chain ID and exchange compatibility. Never place signing secrets on validators or in chat.
- Record current heights, balances, allocation parameters, active validator set and verified state backups. Reconcile every legacy account and genesis release; confirm no duplication, supply-cap change or unintended spend of deposits/stake.
- On an isolated copy of the current full journal, verify every pre-activation app hash with the proposed code. Run multi-validator tests across activation, after activation, and on restart/replay from genesis. Verify deterministic state roots and block/app hashes at each height, including speculative execution rollback and crash recovery around activation.
- Cover pre-cliff, cliff catch-up, genesis releases, rounding, end of vesting, insufficient balances, failed authorisation, duplicate migration, invalid addresses, chain restart and all relevant RPC/explorer reads. Test funded local single-signer wallets and native-LDX transfers without using production credentials.
- Obtain independent code/security review and a written validator rollout/rollback and monitoring plan. Obtain explicit approval of the exact public addresses, migration amounts, upgrade build and activation height. Stop if prerequisites or quorum are uncertain.
- Deploy only after separate authorisation. Monitor releases, balances, app hashes, validator health, public RPC and chain progress; verify any exchange deposit independently.

## Decisions needed

- Foundation, developers and partnerships will have separate treasury wallets. The owner has supplied proposed public addresses above; independently verify control, recipient mapping and final approval before any deployment.
- The owner selected single-controller custody. What signing and recovery process will the owner use for each wallet? Public addresses only when selected; never disclose keys.
- Are any legacy allocation-address balances present and eligible to migrate? This requires a current read-only reconciliation; no existing balance should be presumed.
- Which exchange and deposit/market-making requirements apply? An exchange listing, deposit and market-making inventory are distinct, and a listing may not require an immediate deposit.
