# ADR: `cost_basis_snapshots` is append-only

<!-- generated:from us-4, us-5, us-6, us-7, us-8, us-9, us-12, us-126 -->

## Decision

Every financial event that changes cost basis (CSP open, CSP close, CSP expire, assignment, CC open, roll) inserts a **new** row into `cost_basis_snapshots`. Existing rows are never mutated. `final_pnl` is only populated when the wheel itself terminates (CSP close, CSP expire, CC call-away); on intermediate transitions (assignment, CC open, roll) `final_pnl` is `NULL`.

Two carve-outs: **closing a covered call early** and **CC expiring worthless** explicitly do **not** insert a snapshot — the CC premium was already captured in the snapshot written when the CC was opened, and the wheel is still alive.

**Which row is current, and in what order history reads** (us-126). Because rows are only ever appended, `rowid` order is recording order:

- The **current** snapshot is the most recently recorded row: `ORDER BY rowid DESC LIMIT 1` per position (`latestSnapshotSubquery()`). `snapshot_at` takes no part in choosing it.
- **History** (`positions:get`'s `allSnapshots`) is trade date, then recording order: `ORDER BY substr(snapshot_at, 1, 10) ASC, rowid ASC` (`SNAPSHOT_HISTORY_ORDER`).
- Both rules live in one module, `src/main/services/snapshot-order-sql.ts`, which `GET_QUERY`, `LIST_QUERY` and `GET_ALL_SNAPSHOTS_QUERY` interpolate.

`snapshot_at` is unchanged: `makeSnapshotAt(eventDate)` writes the trade date followed by the local wall-clock time of recording. Its date part orders history across days; its time part orders nothing.

## Context / Why

- The wheel is a sequence of premium-collecting events. Each new snapshot answers "what is the cost basis as of this moment?" given everything that has been recorded so far.
- Mutating snapshots in place would destroy the audit trail and break the current-row reads used by `listPositions` and `getPosition`.
- Consistent with the rolls-as-linked-leg-pairs principle (see ADR [rolls-as-linked-leg-pairs](./rolls-as-linked-leg-pairs.md)): history is preserved by appending, never overwriting.
- The "no new snapshot on CC close/expire" carve-out is deliberate — re-adding the CC premium would double-count it because CC-open already booked the credit against basis.
- **Recording order, not `snapshot_at`** (us-126). A trader journals after the fact, so a leg can be recorded with an earlier trade date than a row already present, or on the same date at an earlier clock time. Ordered by `snapshot_at`, such a row lost to an older one: the detail page and list card showed a replaced figure, and the wheel writers — which chain each new basis from `getPosition(...).costBasisSnapshot` — dropped its delta (a covered-call roll recorded the next morning left call-away P&L at $1,080 instead of $1,260). Each wheel writer reads the row recorded just before it and its delta is additive, so recording order is the chain's true order; every PMCC snapshot is a full ledger recompute, so its most recently recorded row is the full figure. `rowid` never ties and needs no migration, and no writer changed.
- A terminal snapshot is always the last row recorded for its position — every terminal writer closes the position and every writer's phase guard rejects a closed one — so `rowid DESC` already prefers it. This supersedes US-120's unshipped `(final_pnl IS NOT NULL) DESC` same-day term.
- History keeps trade-date order across days because the trader reads it as a timeline; inside a day the journal knows no fill time, only entry order. `substr(snapshot_at, 1, 10)` reads the literal trade date; SQLite's `date()` would reinterpret the local clock time as UTC.

## Alternatives considered

- **Update the existing snapshot in place on close/expire** — violates immutability; loses history; breaks the current-row query.
- **Add a `cc_leg_pnl` column on the snapshot for CC close** — rejected; P&L is derivable from leg data, and the snapshot's role is the basis figure, not per-leg P&L. The CC close handler returns `ccLegPnl` on the IPC envelope instead.
- **Keep `ORDER BY snapshot_at DESC` (with a `rowid` tie-break)** — the pre-us-126 rule; a backdated or late-recorded leg loses to an older row.
- **`created_at DESC`** — ties at millisecond resolution and under every service test's fixed `NOW`; it needs `rowid` anyway.
- **Recompute the wheel basis from legs** — the wheel has no ledger engine (its basis is only chained through snapshots); a much larger story.
- **Fix `makeSnapshotAt` to stamp the trade's own order** — `snapshot_at`'s content was out of scope, and a backdated leg has no "right" time to stamp.
- **An explicit `seq` column** — a migration plus a change to all nine snapshot writers for what `rowid` already gives.
- **History by `rowid` alone** — a backdated buyback would list after the later-dated LEAPS roll.

## Consequences

- Services that mutate position state insert (not update) one snapshot row per call, inside the same transaction as the leg insert and `positions` row update.
- No `+1ms` offset exists or is needed: the expiration snapshot (like every snapshot) is current because it is recorded last.
- CC close and CC expire services touch only `legs` and `positions` — not `cost_basis_snapshots`.
- `final_pnl` semantics: `NULL` means "wheel still in flight"; non-null means "this is the terminal figure for this wheel".
- The renderer's `deriveRunningBasis` stable-sorts snapshots by trade date only, so each day keeps the recording order the server sent.
- History rows are "as recorded": a backdated leg's row carries the cumulative figure at the time it was entered, not the basis as of its trade date.
- Existing rows chained from a stale basis before us-126 are not repaired.
- No index was added: `idx_snapshots_position_at (position_id, snapshot_at DESC)` serves the `position_id` lookup, and an `EXPLAIN QUERY PLAN` test guards against a full-table rowid scan.
- **Risk — rowid stability.** `rowid` is recording order only while rows are never rewritten. The table has no `INTEGER PRIMARY KEY`, so `VACUUM` (or a dump/restore that does not preserve row order) may renumber its rowids. SQLite copies rows in rowid order, so the order survives in practice, but that is not guaranteed. The app never runs `VACUUM`; a story that adds it must keep rowid order or introduce an explicit sequence.

## Sources

- [extract: us-4](../../.extracts/us-4.md) — ADR "cost_basis_snapshots — insert new vs update existing on close"
- [extract: us-5](../../.extracts/us-5.md) — Schema "cost_basis_snapshots row INSERT — expiration snapshot"
- [extract: us-6](../../.extracts/us-6.md) — ADR "Cost basis snapshot on assignment — new row, final_pnl=NULL, position stays ACTIVE"
- [extract: us-7](../../.extracts/us-7.md) — Schema "cost_basis_snapshots row INSERT — post-CC-open snapshot"
- [extract: us-8](../../.extracts/us-8.md) — ADR "No new cost-basis snapshot on CC close" + Schema "cost_basis_snapshots — explicitly NOT touched"
- [extract: us-9](../../.extracts/us-9.md) — ADR "No cost basis snapshot on CC expiry"
- [extract: us-12](../../.extracts/us-12.md) — Schema "cost_basis_snapshots — new snapshot row per roll"
- [extract: us-126](../../.extracts/us-126.md) — ADRs "Current-state reads pick the most recently recorded snapshot", "History is trade date, then recording order", "One shared SQL module owns snapshot order", "No migration or new index", "US-126's order supersedes US-120's same-day fix"
- [feature: us-4-close-csp](../../features/us-4-close-csp.md)
- [feature: us-5-expire-csp](../../features/us-5-expire-csp.md)
- [feature: us-6-record-assignment](../../features/us-6-record-assignment.md)
- [feature: us-7-open-covered-call](../../features/us-7-open-covered-call.md)
- [feature: us-8-close-cc-early](../../features/us-8-close-cc-early.md)
- [feature: us-9-expire-cc](../../features/us-9-expire-cc.md)
- [feature: us-12-roll-csp](../../features/us-12-roll-csp.md)
- [feature: us-126-current-basis-recording-order](../../features/us-126-current-basis-recording-order.md)
- Topic: [domain/cost-basis](../../domain/cost-basis.md)
<!-- /generated -->
