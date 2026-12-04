# US-126 — The current cost basis is the most recently recorded one

A position's current cost basis is now the snapshot that was **recorded last**, even when the leg
behind it is dated before a leg already recorded. Before this story `positions:get` and
`positions:list` picked the snapshot with the latest `snapshot_at`, whose time part is the clock
time of recording. A leg backdated to an earlier trade date, or a same-day leg recorded after the
clock had passed the earlier snapshot's time of day, could lose to an older snapshot, so the
detail page, the list card and the next leg's basis read a figure the trader had already
replaced. History still reads in trade-date order.

Story: Linear [OPT-31](https://linear.app/optionswheel/issue/OPT-31) · Plan:
`plans/us-126/plan.md` · Figures: `plans/us-126/data-model.md` · Decisions:
`plans/us-126/research.md`

## Scope

- **In:** the current snapshot for wheel and PMCC positions, in `positions:get` and
  `positions:list`; history order in `positions:get`'s `allSnapshots`; the leg table's running
  basis; the US-120 same-day gap (a LEAPS close recorded on the day of an earlier same-day leg);
  call-away and early close after a covered-call roll, in the services and in the detail page's
  sheets.
- **Out:** wheel fill-date floors (plan open question 1); repairing snapshots already recorded out
  of order; any change to what a snapshot stores; any migration. History shows each snapshot's
  basis as it was recorded.

## Behaviour

```
current snapshot = the position's cost_basis_snapshots row with the highest rowid
history order    = substr(snapshot_at, 1, 10) ASC, rowid ASC
```

Snapshots are only ever appended, so `rowid` order is recording order. The first ten characters
of `snapshot_at` are the trade date `makeSnapshotAt` writes literally; the time part orders
nothing. Both rules live in one place, `src/main/services/snapshot-order-sql.ts`, and every read
of the table uses them.

The leg table pairs snapshots with legs by trade date (`deriveRunningBasis`), sorting days with a
stable sort so each day's snapshots stay in recording order.

A covered call that was rolled is still the covered call. `openCoveredCallLeg`
(`src/shared/covered-call-leg.ts`) returns the active leg when it is a call opened by `CC_OPEN` or
`ROLL_TO`. Call-away, early close and the two detail-page sheets all use it, so after a roll the
shares are called away at the rolled strike on the rolled expiration, and Close Early buys back
the rolled call and measures its P&L from the rolled premium. Before, the sheets opened on the
replaced call and both services rejected the action with `no_cc_open_leg`.

AAPL (the story's wheel): $180 put at $3.50, assigned, $182 call at $2.30, rolled to the $185 for
$1.00 to close and $2.80 → basis $172.40, call-away P&L `+$1260.00` (not `1080`), close-early P&L
on the rolled call at $1.00 `+$180.00`. XYZ (US-109's PMCC): a buyback dated 2027-07-02 recorded
after the 2027-07-09 LEAPS roll is the current basis; history still reads the buyback first.

## Key files

**Main process**

- `src/main/services/snapshot-order-sql.ts` — `latestSnapshotSubquery`, `SNAPSHOT_HISTORY_ORDER`.
- `src/main/services/get-position.ts`, `list-positions.ts` — use them.
- `src/main/services/record-call-away-position.ts`, `close-covered-call-position.ts` — read the
  open covered call through `openCoveredCallLeg`.
- `src/main/dates.ts` — `makeSnapshotAt`'s comment now says the time part orders nothing.

**Shared and renderer**

- `src/shared/covered-call-leg.ts` — `openCoveredCallLeg`.
- `src/renderer/src/pages/usePositionDetailSheets.ts` — the Close Early and Call-Away sheets read
  the open covered call through it.
- `src/renderer/src/lib/deriveRunningBasis.ts` — sorts by trade date only.

**Tests**

- `snapshot-order-sql.test.ts`, `snapshot-order-sql.property.test.ts` (fast-check: for snapshots appended in date order, the reads agree with the old `snapshot_at` order),
  `snapshot-order-wheel.test.ts`, `snapshot-order-pmcc.test.ts`, plus `get-position`,
  `list-positions`, `deriveRunningBasis`, `PositionCockpit`, `usePositionDetailSheets` and the
  two covered-call services.
- `e2e/backdated-leg-cost-basis.spec.ts` — one test per acceptance scenario (9) and one for early
  close after a roll. Helpers: `e2e/snapshot-order-helpers.ts` (`setRecordedTime` sets the time
  of day a snapshot was recorded at), `e2e/leg-history-helpers.ts` (moved out of
  `leg-chain-display.spec.ts`).

## Flow

```mermaid
flowchart LR
  W[Writer service<br/>appends a snapshot] --> T[(cost_basis_snapshots<br/>rowid = recording order)]
  T -->|latestSnapshotSubquery<br/>ORDER BY rowid DESC| C[Current basis<br/>detail, list card, next leg]
  T -->|SNAPSHOT_HISTORY_ORDER<br/>trade date, rowid| H[allSnapshots]
  H --> R[deriveRunningBasis<br/>stable sort by trade date]
  R --> L[Leg table running basis]
```

```mermaid
flowchart TD
  A[activeLeg] --> Q{openCoveredCallLeg}
  Q -->|CC_OPEN or ROLL_TO, CALL| O[open covered call]
  Q -->|anything else| N[null]
  O --> CA[recordCallAwayPosition<br/>strike, expiration]
  O --> CE[closeCoveredCallPosition<br/>strike, premium, open date]
  O --> S[usePositionDetailSheets<br/>Close Early and Call-Away sheets]
```

## Deviations from the plan

- The call-away success view and the leg table footer print P&L without a thousands separator
  (`+$1260.00`), as they did before this story. The e2e test asserts what the app prints; the
  plan's literal was `+$1,260.00`.
- Call-away and early close after a covered-call roll were added at John's request (Area 2b in
  `plans/us-126/tasks.md`).

## Known limits

- `rowid` order is recording order only while rows are never rewritten. The table has no
  `INTEGER PRIMARY KEY`, so `VACUUM` may renumber its rowids. SQLite copies rows in rowid order, so
  the order survives in practice, but that is not guaranteed. The app never runs `VACUUM`.
- The active leg is still chosen by `fill_date DESC, created_at DESC`. A covered-call roll dated
  before the leg it replaces leaves the replaced call as the active leg (no wheel fill-date
  floors yet).
