# US-126: A position's current cost basis is the most recently recorded one, even when a leg is backdated

<!-- generated:from us-126 -->

## Summary

A position's current cost-basis snapshot is the one **recorded last**, even when the leg behind it
carries an earlier trade date than a leg already recorded. `positions:get` and `positions:list` take
the row with the highest `rowid` for the position; `positions:get`'s `allSnapshots` history reads in
trade-date order, then recording order within a day. The leg table's running-basis column keeps that
within-day order. Story: Linear OPT-31.

`snapshot_at` is `makeSnapshotAt(eventDate)`: the trade date followed by the local wall-clock time of
recording. Choosing the current row by `snapshot_at` let a backdated leg — or a same-day leg recorded
after the clock had passed the earlier row's time of day — lose to an older snapshot. The detail page,
the list card and the next wheel leg's basis then read a figure the trader had already replaced, and
on the wheel the next writer dropped the leg's delta for good (AAPL call-away `$1,080` instead of
`$1,260`). No writer, schema, migration or IPC shape changed: the wheel writers chain from
`getPosition(...).costBasisSnapshot`, so they get the fix through the read, and every PMCC snapshot is
already a full ledger recompute.

The story also makes call-away and Close Early work after a **covered-call roll**: the open covered
call is the active leg when it is a call opened by `CC_OPEN` or `ROLL_TO`, so shares are called away
at the rolled strike on the rolled expiration, and Close Early buys back the rolled call and measures
its P&L from the rolled premium.

## Acceptance criteria

From OPT-31 (one e2e test each, named after the scenario):

1. A buyback dated before a recorded LEAPS roll becomes the current basis — XYZ buyback at $0.55
   dated 2027-07-02, recorded after the 2027-07-09 LEAPS roll → current `PMCC_SHORT_CLOSED`, basis
   `9.0500`, premium `1345.0000`, equal to the recomputed ledger (before: `8.5000` / `1400.0000`).
2. A short-call roll dated before a recorded LEAPS roll becomes the current basis — bought back at
   $0.90, sold the $114 · 2027-08-20 at $1.60 → `PMCC_SHORT_ROLL`, `7.8000` / `1470.0000`.
3. An expiration recorded after a later-dated LEAPS roll is the latest event — current trigger
   `PMCC_SHORT_EXPIRED`.
4. A PMCC closed on the day its last short expired shows its final P&L — expiration recorded at
   3:00 PM, close (fill 2027-07-16, $24.10) recorded the next morning at 9:00 AM → current
   `PMCC_LEAPS_CLOSED`, `finalPnl 1560.0000`; banner `Final P&L +$1,560.00`.
5. History keeps trade-date order — the 2027-07-02 buyback lists before the 2027-07-09 LEAPS roll.
6. A wheel roll recorded a day late becomes the current basis — AAPL $180 put at $3.50, assigned,
   $182 call at $2.30 (recorded 6:00 PM), rolled to the $185 for $1.00 / $2.80 (recorded 9:00 AM
   next day) → `CC_ROLL`, `172.4000` / `760.0000`; card `Cost basis $172.40`,
   `Premium collected $760.00`.
7. The next wheel leg builds on the most recently recorded basis — call-away P&L `1260.0000`, not
   `1080.0000`.
8. Wheel history keeps trade-date order — `CSP_OPEN, CSP_ASSIGN, CC_OPEN, CC_ROLL`; leg table
   `CC Open` row `$174.20`, `Roll To` row `$172.40`.
9. Entries recorded in date order are unchanged (regression guard, wheel and PMCC).

Added during the build: closing a rolled covered call early buys back the call it was rolled to.

## What was built

### Snapshot order

One module, `src/main/services/snapshot-order-sql.ts`, owns both rules and every read of
`cost_basis_snapshots` uses it:

```
current snapshot = the position's row with the highest rowid          (latestSnapshotSubquery)
history order    = substr(snapshot_at, 1, 10) ASC, rowid ASC           (SNAPSHOT_HISTORY_ORDER)
```

`getPosition`'s `GET_QUERY` and `listPositions`' `LIST_QUERY` join the snapshot chosen by
`latestSnapshotSubquery()`; `GET_ALL_SNAPSHOTS_QUERY` orders by `SNAPSHOT_HISTORY_ORDER`. Rows are
only ever appended, so `rowid` order is recording order and never ties. The first ten characters of
`snapshot_at` are the trade date `makeSnapshotAt` writes literally (not an instant); its time part
orders nothing, and `makeSnapshotAt`'s comment in `src/main/dates.ts` now says so. The module sits
beside `active-leg-sql.ts`, whose `activeLegSubquery()` is the precedent.

Consumers that see the change without a code change: the wheel writers that read
`costBasisSnapshot` (`rollCspPosition`, `closeCspPosition`, `expireCspPosition`,
`openCoveredCallPosition`, `rollCcPosition`, `recordCallAwayPosition`), `expireCcPosition`'s echoed
snapshot, `PositionCockpit` (stats card, Cost basis drawer), the roll sheets' basis pre-fill, the
closed PMCC banner's `Final P&L`, and the `WheelCard` footer. The PMCC timeline, PMCC card, alerts,
management queue and calendar read legs, not snapshots, and are unaffected.

### Running basis

`deriveRunningBasis` (`src/renderer/src/lib/deriveRunningBasis.ts`) stable-sorts snapshots by trade
date only (`snapshotEventDate`, renamed from `snapshotDate`), so each day keeps the recording order
the server sent. Pairing is unchanged: a day's n-th eligible leg takes the day's n-th snapshot,
`ROLL_FROM` takes none. AAPL legs `CSP_OPEN, ASSIGN, CC_OPEN, ROLL_FROM, ROLL_TO` read
`176.50, 176.50, 174.20, —, 172.40`.

### Covered call after a roll

`openCoveredCallLeg` (`src/shared/covered-call-leg.ts`) returns the active leg when it is a `CALL`
opened by `CC_OPEN` or `ROLL_TO`, else `null`. `recordCallAwayPosition`,
`closeCoveredCallPosition` and `usePositionDetailSheets` (Close Early and Call-Away sheets) all use
it. Before, they accepted only `CC_OPEN`: after a roll the sheets opened on the replaced call and both
services rejected the action with `no_cc_open_leg`. A close dated before the roll is refused.

### Deviations from the plan

- The call-away success view and the leg table footer print P&L without a thousands separator
  (`+$1260.00`), as before this story; the e2e test asserts what the app prints (the plan's literal
  was `+$1,260.00`).
- Call-away and early close after a covered-call roll were added at John's request (tasks.md
  Area 2b).

### Known limits

- `rowid` is recording order only while rows are never rewritten. The table has no
  `INTEGER PRIMARY KEY`, so `VACUUM` may renumber its rowids; SQLite copies rows in rowid order, so
  the order survives in practice, but that is not guaranteed. The app never runs `VACUUM`.
- History rows are "as recorded": a backdated leg's snapshot carries the cumulative figure at the
  time it was entered (XYZ: $9.05 on a row dated 2027-07-02, when the basis as of that date was
  $11.55). Out of scope (open question 4).
- Snapshots already chained from a stale basis are not repaired; `plans/us-126/quickstart.md`
  § Existing data lists a read-only query for affected positions (open question 2).
- The active leg is still chosen by `fill_date DESC, created_at DESC`. A covered-call roll dated
  before the leg it replaces leaves the replaced call as the active leg — wheel fill-date floors are
  a follow-up story (open question 1).

## Architecture decisions

- **Current-state reads pick the most recently recorded snapshot (`ORDER BY rowid DESC`).** Recording
  order is the wheel chain's true order and, for the PMCC, the latest row is a full recompute;
  `rowid` never ties and needs no migration. Rejected: `created_at DESC`, a wheel ledger recomputed
  from legs, changing `makeSnapshotAt`, an explicit `seq` column. Risk: `VACUUM` renumbering rowids.
  See [append-only-cost-basis-snapshots](../architecture/02-adrs/append-only-cost-basis-snapshots.md)
  and [domain/cost-basis](../domain/cost-basis.md).
- **History is trade date, then recording order (`substr(snapshot_at, 1, 10)`, `rowid`).** `substr`
  reads the literal trade date; `date()` would reinterpret the local clock time as UTC. See
  [domain/cost-basis](../domain/cost-basis.md).
- **The renderer keeps the server's order within a day** — stable sort by event date only.
- **One shared SQL module owns snapshot order**, as `activeLegSubquery()` does for the active leg;
  see [active-leg-resolution](../architecture/02-adrs/active-leg-resolution.md) for the precedent.
- **No migration or new index.** `idx_snapshots_position_at` serves the `position_id` lookup; an
  `EXPLAIN QUERY PLAN` test guards against a full-table rowid scan.
- **Writers are unchanged; they get the fix through `getPosition`.**
- **US-126's order supersedes US-120's same-day fix.** A terminal snapshot is always the last row
  recorded, so `rowid DESC` already prefers it; the `(final_pnl IS NOT NULL) DESC` term is dropped.
  See [us-120](./us-120-close-pmcc-position.md).
- **An open covered call is a `CC_OPEN` or a `ROLL_TO` call**, in one helper shared by main and
  renderer.
- **e2e reproduces "recorded later, at an earlier time of day" by rewriting the recorded time**
  (`setRecordedTime`); rowids, legs and `created_at` stay as recorded. `WHEELBASE_FAKE_NOW` does not
  reach `makeSnapshotAt` or the wheel writers.
- **Wheel e2e uses real-clock relative dates with the AC's dollar figures**, because the wheel
  writers judge "in the future" against `localToday()`.

## Contracts touched

No request or response shape changed.

- `positions:get` — `costBasisSnapshot` is the most recently recorded row; `allSnapshots` is ordered
  trade date, then recording order → [contracts/ipc-handlers.md](../contracts/ipc-handlers.md)
- `positions:list` — `effectiveCostBasis` / `premiumCollected` (and `readPmccListItem`) come from the
  most recently recorded row → [contracts/ipc-handlers.md](../contracts/ipc-handlers.md)
- `positions:record-call-away`, `positions:close-cc-early` — read the open covered call through
  `openCoveredCallLeg`, so they accept a `ROLL_TO` call →
  [contracts/ipc-handlers.md](../contracts/ipc-handlers.md)
- Schema: none; `cost_basis_snapshots`' implicit `rowid` now carries meaning (recording order) →
  [schema/tables.md](../schema/tables.md), [domain/cost-basis.md](../domain/cost-basis.md)

## Source files

- `src/main/services/snapshot-order-sql.ts` (new)
- `src/main/services/get-position.ts`
- `src/main/services/list-positions.ts`
- `src/main/services/record-call-away-position.ts`
- `src/main/services/close-covered-call-position.ts`
- `src/main/dates.ts`
- `src/shared/covered-call-leg.ts` (new)
- `src/renderer/src/pages/usePositionDetailSheets.ts`
- `src/renderer/src/lib/deriveRunningBasis.ts`
- `src/main/services/test-fixtures/pmcc-legs.ts` (`xyzAtCycle8OpenBeforeLeapsRoll`, `recordXyzLeapsRoll`)
- `src/main/services/test-fixtures/wheel-chain.ts` (new; `recordAaplWheelThroughCcOpen`)
- `src/main/services/snapshot-order-pmcc.test.ts`, `src/main/services/snapshot-order-wheel.test.ts`,
  `src/main/services/snapshot-order-sql.property.test.ts` (new scenario and property suites, not
  sibling tests)
- `e2e/backdated-leg-cost-basis.spec.ts` (new; nine AC scenarios plus early close after a roll)
- `e2e/snapshot-order-helpers.ts` (new; `setRecordedTime`, `currentSnapshot`, `listItem`)
- `e2e/leg-history-helpers.ts` (new; moved out of `e2e/leg-chain-display.spec.ts`)
- `e2e/pmcc-timeline-helpers.ts` (`VARIANTS.atCycle8BeforeLeapsRoll`)

<!-- /generated -->

<!-- Hand-written notes below this line are preserved across regeneration. -->
