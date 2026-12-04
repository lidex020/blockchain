# Recovery

A Lidex node does not persist the state trie. On restart it rebuilds state by
replaying `blocks.jsonl` from genesis through the **same** execution path used
for live blocks, comparing every recomputed state root and application hash
with what the block headers claim. Recovery lives on `Chain` (`_recover`) rather
than in a separate module.

## What that means in practice

- **Replay cost is linear in chain length.** A restart takes longer as the chain
  grows. There are no state snapshots yet, so a node that falls far behind is
  recovered by replaying, not by syncing state.
- **A torn write is a hard failure.** Malformed JSON at the end of a log,
  including a partial trailing write, stops recovery. The block and receipt
  logs are never truncated, rewritten or partially accepted to get past it.
- **A mismatched build stops the node.** If the running software disagrees with
  the network's rule set, recovery stops at the first mismatching root instead
  of serving wrong data. This is the intended behaviour: a node that cannot
  prove its state is correct must not answer queries.
- **Never reset logs to bypass a mismatch.** Preserve the original data, copy it,
  and diagnose the copy. Deleting or truncating a log destroys the evidence and
  the chain.

## When a node will not start

1. Read the failure. Recovery names the height and the root it expected versus
   the root it computed. That pair is the diagnosis; do not skip past it.
2. Check disk space and permissions on the data directory first. A full disk
   produces confusing replay errors.
3. Copy the data directory, then attempt recovery against the copy. The original
   stays untouched until the cause is understood.
4. If the copy recovers, the original is damaged. If the copy fails the same
   way, suspect the binary or the genesis, not the data.
5. Never regenerate genesis to "fix" a node. A new genesis is a new chain.

## Keys

The validator key archive is `/root/lidex-mainnet-keys-20261203.tar.enc`
(about 152 KB), with a recorded sha256. It is encrypted.

**There is no off-host copy.** If the host is lost, the validator set's signing
keys are lost with it. Restoring from this archive requires the passphrase,
which is not stored on the host; keep the two apart.

## Backups

- The encrypted key archive above is the only backup of key material.
- The chain can be rebuilt from `blocks.jsonl`; a copy of the block log is
  therefore a copy of the chain's history, not of its keys.
- A chain archive exists at `/root/lidex-mainnet-chain-archive-*.tar.gz`. It is a
  record of the discarded pre-Mainnet chain, not a backup of the running one.

## Known gaps

- No off-host copy of the key archive.
- No state snapshots, so restart time grows with chain length.
- No state sync, so catching up after a long outage means replaying.
