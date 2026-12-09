---
story: us-126
kind: feature
parent: null
topics: [cost-basis, pmcc, wheel-lifecycle, ipc-handlers, position-detail]
status: planned
---

# Implementation Plan: US-126 — A position's current cost basis is the most recently recorded one, even when a leg is backdated

## Summary

The two reads that pick a position's "latest" cost-basis snapshot (`getPosition`'s `GET_QUERY`
and `listPositions`' `LIST_QUERY`) stop ordering by `snapshot_at` and take the most recently
recorded row (`ORDER BY rowid DESC`) through one shared subquery. The history read orders by trade
date, then recording order, and the renderer's `deriveRunningBasis` keeps that order within a day.
No writer, schema, migration or IPC shape changes: the wheel writers, which build each new basis on
`getPosition(...).costBasisSnapshot`, get the fix through the read, and every PMCC snapshot is
already a full recompute. Done means every OPT-31 scenario passes as an e2e test and as a service
test on the XYZ and AAPL fixtures, the in-order regressions read exactly as before, and
`/update-spec us-126` has recorded the new selector in `docs/spec`.

## Supporting Documents

Read these before starting implementation:

- **User Story & Acceptance Criteria:** Linear [OPT-31](https://linear.app/optionswheel/issue/OPT-31) (`US-126`). Linear is the source; there is no story file.
- **Research & Design Decisions:** `plans/us-126/research.md` (includes the options-expert view and the Open Questions)
- **Data Model & Selection Logic:** `plans/us-126/data-model.md` (§ 5 holds every test literal)
- **Quickstart & Verification:** `plans/us-126/quickstart.md` (includes the read-only existing-data check)

No API contract changes: `positions:get` and `positions:list` keep their request and response
shapes. What changes is which snapshot `costBasisSnapshot`, `effectiveCostBasis` and
`premiumCollected` come from, and the order of `allSnapshots`; `data-model.md` § 2 records it and
`/update-spec` carries it into `docs/spec/contracts/ipc-handlers.md` and
`docs/spec/domain/cost-basis.md`. There is no `contracts/` folder.

Every AC figure was checked against `costbasis.ts` and the PMCC ledger; none is wrong
(`research.md` § Story facts). Decisions taken as assumptions, pending John: wheel fill-date floors
stay out (open question 1); existing data is not repaired (2); US-120's `final_pnl` term is dropped
if it lands first (3); "as recorded" history figures stay (4); the wheel e2e runs on real-clock
dates with the AC's dollar figures (5); the e2e sets recorded clock times through the sqlite helper
(6).

## Prerequisites

Already on `main`:

- US-103 `appendPmccSnapshot`, `pmccLedgerFromLegs`; US-104 `rollPmccShortCallPosition`; US-105
  `rollPmccLeapsPosition`; US-119 `closePmccShortEarlyPosition`, `expirePmccShortPosition`;
  US-120 `closePmccPosition`, the closed banner's `Final P&L`.
- The wheel writers (`createPosition`, `assignCspPosition`, `openCoveredCallPosition`,
  `rollCcPosition`, `recordCallAwayPosition`, …), `deriveRunningBasis`, `LegHistoryTable`.
- Test infrastructure: `seedXyzPmcc`, `xyzBackgroundWithoutCycle9` / `xyzBackgroundThrough`
  (`src/main/services/test-fixtures/pmcc-legs.ts`), `makeTestDb`; e2e `launchTimeline`,
  `seedXyz`, `VARIANTS`, `sqlite`, `snapshots`, `reachHoldingSharesState`, the retire and close
  helpers.

Not required: US-120's unshipped same-day fix. If it is on `main` first, Area 1 replaces its
`ORDER BY` (open question 3).

No migration.

## Implementation Areas

### 1. Server reads — current snapshot is the most recently recorded, history is trade date then recording order

**Files to create or modify:**

- `src/main/services/snapshot-order-sql.ts` — new: `latestSnapshotSubquery()`, `SNAPSHOT_HISTORY_ORDER` (`data-model.md` § 2)
- `src/main/services/get-position.ts` — `GET_QUERY` interpolates `latestSnapshotSubquery()`; `GET_ALL_SNAPSHOTS_QUERY` uses `SNAPSHOT_HISTORY_ORDER`
- `src/main/services/list-positions.ts` — `LIST_QUERY` interpolates `latestSnapshotSubquery()`
- `src/main/services/test-fixtures/pmcc-legs.ts` — add `xyzAtCycle8OpenBeforeLeapsRoll` and `recordXyzLeapsRoll` (`data-model.md` § 6)
- `src/main/services/test-fixtures/wheel-chain.ts` — new: `recordAaplWheelThroughCcOpen`
- Tests: `src/main/services/snapshot-order-sql.test.ts` (new), `src/main/services/snapshot-order-sql.property.test.ts` (new), `src/main/services/get-position.test.ts`, `src/main/services/list-positions.test.ts`, `src/main/services/snapshot-order-pmcc.test.ts` (new), `src/main/services/snapshot-order-wheel.test.ts` (new)

Every test pins the clock (`vi.useFakeTimers({ toFake: ['Date'] })` + `vi.setSystemTime(new
Date(y, m, d, h, min))`, local constructor) so the stamped time of day is a literal. Expected
values are the literals in `data-model.md` § 5.

**Red — tests to write:**

_Raw-row reads_ (`get-position.test.ts`, `list-positions.test.ts`; rows inserted with an explicit
`snapshot_at` in a chosen insertion order, one position seeded with `insertPosition`):

- `costBasisSnapshot` is the later-inserted row when it carries an earlier date: insert
  `2027-07-09T16:00:00.000Z` (basis `8.5000`) then `2027-07-02T12:00:00.000Z` (basis `9.0500`) →
  `basisPerShare '9.0500'`.
- Same date, later insert at an earlier clock time: `2027-03-22T18:00:00.000Z` (`174.2000`) then
  `2027-03-22T09:00:00.000Z` (`172.4000`) → `'172.4000'`.
- Identical `snapshot_at` and `created_at` on two rows → the second inserted (no tie left to
  chance).
- `allSnapshots` orders by trade date, then insertion: insert dates `07-09`, `07-02`,
  `07-16T15:00`, `07-16T09:00` → `snapshotAt` dates `['2027-07-02', '2027-07-09', '2027-07-16',
'2027-07-16']` with the `T15:00` row before the `T09:00` row.
- The existing "allSnapshots ordered snapshot_at ASC" test still passes unchanged (in-order rows).
- `listPositions` for a wheel and a PMCC position, each with a backdated second row: the item's
  `effectiveCostBasis` and `premiumCollected` come from the second row (`'9.0500'` / `'1345.0000'`
  for the PMCC, `'172.4000'` / `'760.0000'` for the wheel); `readPmccListItem` returns the same.

_Query plan_ (`snapshot-order-sql.test.ts`): `EXPLAIN QUERY PLAN SELECT p.id,
(${latestSnapshotSubquery()}) FROM positions p WHERE p.id = ?` on a migrated test DB has a detail
row matching `SEARCH cost_basis_snapshots USING INDEX idx_snapshots_position_at (position_id=?)`
and none matching `SCAN cost_basis_snapshots` (research ADR "No migration or new index").

_Property — order agreement for in-date-order recording_ (`snapshot-order-sql.property.test.ts`):
for any non-empty list of snapshots whose `snapshot_at` values are strictly increasing (generated
from `orderedDays` in `src/main/core/test-fixtures/arbitraries.ts` plus increasing clock times),
inserted in that order, `getPosition`'s `costBasisSnapshot` is the last inserted row and
`allSnapshots` is the insertion order — the same answer the old `snapshot_at` order gives (oracle:
a `SELECT ... ORDER BY snapshot_at` run in the test). Fresh in-memory DB per run, built inside the
property.

_PMCC writers_ (`snapshot-order-pmcc.test.ts`; Background = `seedXyzPmcc(db,
xyzAtCycle8OpenBeforeLeapsRoll('seed'), SEEDED_AT)` + `recordXyzLeapsRoll(db, id,
'2027-07-09')`):

- Buyback dated before the recorded LEAPS roll (§ 5.2): `closePmccShortEarlyPosition` at `0.55`,
  fill `2027-07-02`, `today '2027-07-19'` → `costBasisSnapshot` `{ triggerEvent:
'PMCC_SHORT_CLOSED', basisPerShare: '9.0500', totalPremiumCollected: '1345.0000' }`; equals
  `pmccLedgerFromLegs(readLegs(db, id))`'s `basisPerShare` / `shortCreditsTotal`.
- Same, the list: `readPmccListItem(db, id)` has `effectiveCostBasis '9.0500'`,
  `premiumCollected '1345.0000'`.
- Same, history: `allSnapshots.map(s => s.triggerEvent)` is `['PMCC_SHORT_CLOSED',
'PMCC_LEAPS_ROLL']`, the first `snapshotAt` starting `2027-07-02`.
- Short-call roll dated before the recorded LEAPS roll (§ 5.3): `rollPmccShortCallPosition` buy
  `0.9`, sell `1.6`, `$114 · 2027-08-20`, fill `2027-07-02` → current `PMCC_SHORT_ROLL`
  `'7.8000'` / `'1470.0000'`, equal to the ledger from the legs.
- Expiration recorded after a later-dated LEAPS roll (§ 5.4): Background without the 07-09 roll,
  `recordXyzLeapsRoll(db, id, '2027-07-19')` at 10:00, then `expirePmccShortPosition` (`today
'2027-07-19'`) at 11:00 → current `triggerEvent 'PMCC_SHORT_EXPIRED'`.
- Closed the next morning on the last short's expiration date (§ 5.5): expiration recorded
  2027-07-17 15:00 (`today '2027-07-17'`), `closePmccPosition` at `24.1`, fill `2027-07-16`,
  recorded 2027-07-18 09:00 (`today '2027-07-18'`) → current `{ triggerEvent:
'PMCC_LEAPS_CLOSED', finalPnl: '1560.0000' }`; history `['PMCC_LEAPS_ROLL',
'PMCC_SHORT_EXPIRED', 'PMCC_LEAPS_CLOSED']`.
- In date order, each on its own day (§ 5.7 PMCC) → current `PMCC_LEAPS_CLOSED` `'1560.0000'`;
  list `'8.5000'` / `'1400.0000'`; history in recording order.

_Wheel writers_ (`snapshot-order-wheel.test.ts`; `recordAaplWheelThroughCcOpen` with the CC open
recorded at 2027-03-22 18:00, § 5.6):

- Roll recorded the next morning (`rollCcPosition` buy `1`, sell `2.8`, `$185 · 2027-05-21`, fill
  `2027-03-22`, recorded 2027-03-23 09:00) → `costBasisSnapshot` `{ triggerEvent: 'CC_ROLL',
basisPerShare: '172.4000', totalPremiumCollected: '760.0000' }`; `listPositions` item
  `effectiveCostBasis '172.4000'`, `premiumCollected '760.0000'`.
- The next leg builds on it: `recordCallAwayPosition` at 2027-05-21 16:30 →
  `costBasisSnapshot.finalPnl '1260.0000'` (not `'1080.0000'`).
- History and running basis: `allSnapshots` triggers `['CSP_OPEN', 'CSP_ASSIGN', 'CC_OPEN',
'CC_ROLL']`; `deriveRunningBasis(legs, allSnapshots).map(l => l.runningCostBasis)` is
  `['176.5000', '176.5000', '174.2000', null, '172.4000']` (imports the renderer helper; it is a
  pure function).
- In date order, each on its own day (§ 5.7 wheel) → current `'172.4000'` / `'760.0000'`, history
  and running basis as above, call-away `'1260.0000'`.

Run on `main`: every scenario test above fails with the "today" value in `data-model.md` § 5
except the in-order ones and the history test of the cross-day buyback (already in trade-date
order; it guards against history moving to pure recording order). The running-basis wheel test
also needs Area 2.

**Green — implementation:**

- `latestSnapshotSubquery()` and `SNAPSHOT_HISTORY_ORDER` in `src/main/services/snapshot-order-sql.ts` exactly as `data-model.md` § 2, with the comment that the first ten characters of `snapshot_at` are the literal trade date.
- `GET_QUERY`: `LEFT JOIN cost_basis_snapshots cbs ON cbs.id = (${latestSnapshotSubquery()})` (replaces the inline `ORDER BY snapshot_at DESC, rowid DESC`, or US-120's `(final_pnl IS NOT NULL) DESC, …` if it is on `main`).
- `LIST_QUERY`: same join.
- `GET_ALL_SNAPSHOTS_QUERY`: `... WHERE position_id = ? ${SNAPSHOT_HISTORY_ORDER}`.
- DEBUG log unchanged (`get_position_query_start`, `list_positions_query_start` already log the reads).

**Refactor — cleanup to consider:**

- The two readers now share one subquery; check no other inline "latest snapshot" `ORDER BY`
  remains in `src/` (`grep -rn "snapshot_at DESC" src/main --include=*.ts`).
- Test-only SQL that picks the latest row by `snapshot_at` (`close-csp-position.test.ts`,
  `expire-csp-position.test.ts`, `roll-pmcc-leaps-position.test.ts`) still passes on in-order
  data; switch it to `rowid DESC` only if it reads more clearly.
- Update the comment above `makeSnapshotAt` in `src/main/dates.ts`: the time part no longer orders
  anything (current = recording order, history = date then recording order).

**Acceptance criteria covered:**

- A buyback dated before a recorded LEAPS roll becomes the current basis (service level)
- A short-call roll dated before a recorded LEAPS roll becomes the current basis
- An expiration recorded after a later-dated LEAPS roll is the latest event
- A PMCC closed on the day its last short expired shows its final P&L
- History keeps trade-date order
- A wheel roll recorded a day late becomes the current basis
- The next wheel leg builds on the most recently recorded basis
- Wheel history keeps trade-date order (server half)
- Entries recorded in date order are unchanged

### 2. Renderer — running basis keeps recording order within a day

**Files to create or modify:**

- `src/renderer/src/lib/deriveRunningBasis.ts` — stable sort by event date only; rename `snapshotDate` → `snapshotEventDate`; document the input order
- `src/renderer/src/lib/deriveRunningBasis.test.ts`
- `src/renderer/src/components/position-cockpit/PositionCockpit.spec.tsx`

**Red — tests to write:**

- `deriveRunningBasis.test.ts` — same-day roll recorded later at an earlier clock time: legs
  `[CSP_OPEN 2027-03-01, ASSIGN 2027-03-19, CC_OPEN 2027-03-22, ROLL_FROM 2027-03-22, ROLL_TO
2027-03-22]`, snapshots in server order `[03-01T10:00 176.5000, 03-19T16:30 176.5000,
03-22T18:00 174.2000, 03-22T09:00 172.4000]` → `['176.5000', '176.5000', '174.2000', null,
'172.4000']` (today: `'172.4000'` on `CC_OPEN`, `'174.2000'` on `ROLL_TO`).
- Days passed out of order are still sorted by date while each day keeps its input order: the
  same snapshots with the 03-01 row moved last → same result.
- All existing cases pass unchanged (they pass snapshots in time order).
- `PositionCockpit.spec.tsx` — a `CC_OPEN` wheel detail whose `allSnapshots` is the server order
  above: the `Cost basis & history` drawer's leg table shows `$172.40` in the `Roll To` row's
  `Running Basis / Share` cell and `$174.20` in the `CC Open` row (query the table by role and the
  row by its role text).

No property — renderer helper, not a core engine.

**Green — implementation:**

- `deriveRunningBasis`: `const sorted = [...snapshots].sort((a, b) =>
snapshotEventDate(a).localeCompare(snapshotEventDate(b)))` (stable; equal dates keep input
  order). Doc comment: "`snapshots` in `positions:get`'s `allSnapshots` order — within a trade
  date, recording order; the clock time in `snapshotAt` orders nothing."
- `snapshotEventDate(snapshot)` keeps `snapshot.snapshotAt.slice(0, 10)` with a comment that this is
  the literal trade date `makeSnapshotAt` wrote, not an instant, so no time zone applies.

**Refactor — cleanup to consider:**

- Check for duplication and naming consistency (`snapshotEventDate` vs the server's
  `substr(snapshot_at, 1, 10)` comment say the same thing).

**Acceptance criteria covered:**

- Wheel history keeps trade-date order — "the roll's row shows $172.40" (renderer half)

### 3. E2e Tests

**Files to create or modify:**

- `e2e/backdated-leg-cost-basis.spec.ts` — new; one `it` per OPT-31 scenario, names mirror the AC
- `e2e/snapshot-order-helpers.ts` — new: `setRecordedTime(dbPath, positionId, triggerEvent, hhmm)` (research ADR), `currentSnapshot(page, id)` (`window.api.getPosition(id)` → `costBasisSnapshot`), `listItem(page, id)` (`window.api.listPositions()` → the item)
- `e2e/leg-history-helpers.ts` — new: move `getLegHistoryTable`, `getLegHistoryRowByRole`, `getCellText` out of `e2e/leg-chain-display.spec.ts` (which then imports them)
- `e2e/pmcc-timeline-helpers.ts` — add `VARIANTS.atCycle8BeforeLeapsRoll` (`data-model.md` § 6)

PMCC tests: one app per test via `launchTimeline('2027-07-19T16:00:00Z')`, `seedXyz(page,
VARIANTS.atCycle8BeforeLeapsRoll)`, then the Background LEAPS roll through
`window.api.rollPmccLeaps({ positionId, proceedsPerContract: 26, replacementDebitPerContract:
23.5, newStrike: 85, newExpiration: '2028-01-21', fillDate: '2027-07-09' })`; the step under test
goes through the US-119 / US-120 sheets (`pmcc-retire-helpers.ts`, `pmcc-close-helpers.ts`).
Wheel tests: same launch style on the real clock for the wheel writers (`WHEELBASE_FAKE_NOW` does
not reach them), `reachHoldingSharesState` and the US-7 / US-14 sheets with the AC's figures,
dates relative to the run day (open question 5). `disposeTimeline` in `afterEach`.

**Red — tests to write** (one per acceptance scenario; names mirror OPT-31):

1. **A buyback dated before a recorded LEAPS roll becomes the current basis** — `Close Short
Early →`, cost `0.55`, fill `2027-07-02`, `Confirm Close`, `Done`. `currentSnapshot` reads
   `{ triggerEvent: 'PMCC_SHORT_CLOSED', basisPerShare: '9.0500' }`; `listItem` reads
   `effectiveCostBasis '9.0500'`, `premiumCollected '1345.0000'`; both equal
   `getPosition(id).pmccLedger` (`basisPerShare`, `shortCreditsTotal`); the `Cost basis / share`
   drawer cell reads `$9.05`.
2. **A short-call roll dated before a recorded LEAPS roll becomes the current basis** —
   `window.api.rollPmccShortCall({ positionId, costToClosePerContract: 0.9,
newPremiumPerContract: 1.6, newStrike: 114, newExpiration: '2027-08-20', fillDate:
'2027-07-02' })` (the Given). `currentSnapshot.basisPerShare` is `'7.8000'` and equals
   `pmccLedger.basisPerShare`; `triggerEvent 'PMCC_SHORT_ROLL'`.
3. **An expiration recorded after a later-dated LEAPS roll is the latest event** — Background
   LEAPS roll with `fillDate: '2027-07-19'` instead; `Record Expiration →`, `Confirm Expiration`.
   `currentSnapshot.triggerEvent` is `'PMCC_SHORT_EXPIRED'`.
4. **A PMCC closed on the day its last short expired shows its final P&L** — record the
   expiration through the sheet, `setRecordedTime(…, 'PMCC_SHORT_EXPIRED', '15:00')`; close
   through `Close Position`, sale `24.10`, fill `2027-07-16`, then `setRecordedTime(…,
'PMCC_LEAPS_CLOSED', '09:00')`; reload. `currentSnapshot` is `{ triggerEvent:
'PMCC_LEAPS_CLOSED', finalPnl: '1560.0000' }` and the closed banner reads `Final P&L
+$1,560.00`.
5. **History keeps trade-date order** — after test 1's buyback, `snapshots(page, id)` lists
   `PMCC_SHORT_CLOSED` (its `snapshotAt` starting `2027-07-02`) before `PMCC_LEAPS_ROLL`
   (`2027-07-09`). Passes on `main`; it fails if history is moved to pure recording order.
6. **A wheel roll recorded a day late becomes the current basis** — `reachHoldingSharesState`
   ($180 put at $3.50, assigned today), `Open Covered Call →` $182 at $2.30 expiring
   `localDate(30)`, fill today; `setRecordedTime(…, 'CC_OPEN', '18:00')`; `Roll CC →` to $185
   expiring `localDate(60)`, cost to close `1.00`, new premium `2.80`, fill today;
   `setRecordedTime(…, 'CC_ROLL', '09:00')`; reload. `currentSnapshot` is `{ triggerEvent:
'CC_ROLL', basisPerShare: '172.4000' }`; the AAPL `WheelCard` footer reads `Cost basis $172.40`
   and `Premium collected $760.00`.
7. **The next wheel leg builds on the most recently recorded basis** — test 6's state, then
   `Record Call-Away`, submit. The success state shows `+$1,260.00` and not `$1,080`; the leg
   table footer reads `Final P&L` `$1,260.00`.
8. **Wheel history keeps trade-date order** — test 6's state: `snapshots(page, id)` triggers are
   `['CSP_OPEN', 'CSP_ASSIGN', 'CC_OPEN', 'CC_ROLL']`; in the leg table (`leg-history-helpers.ts`)
   the `CC Open` row's `Running Basis / Share` cell reads `$174.20` and the `Roll To` row's
   `$172.40`.
9. **Entries recorded in date order are unchanged** — one launch, both strategies. PMCC:
   Background, `Record Expiration →` (recorded on 2027-07-19), `Close Position` at `24.10` filled
   `2027-07-19` → `currentSnapshot` `PMCC_LEAPS_CLOSED` `finalPnl '1560.0000'`; history
   `['PMCC_LEAPS_ROLL', 'PMCC_SHORT_EXPIRED', 'PMCC_LEAPS_CLOSED']`; `listItem` `'8.5000'` /
   `'1400.0000'`. Wheel: CSP opened with fill `localDate(-3)`, assigned `localDate(-2)`, CC sold
   `localDate(-1)`, rolled today (no time rewrite) → `currentSnapshot` `'172.4000'`; card
   `$172.40` / `$760.00`; history `['CSP_OPEN', 'CSP_ASSIGN', 'CC_OPEN', 'CC_ROLL']`; running
   basis `$176.50`, `$176.50`, `$174.20`, `—`, `$172.40`. Passes on `main`; it is the
   regression guard.

Tests 1-4 and 6-8 fail on `main` (the "today" values in `data-model.md` § 5); 5 and 9 pass on
`main` and guard the change.

**Green — implementation:**

- Nothing new should be needed; a failing e2e test means Area 1 or 2 is incomplete. Fix it there.

**Refactor — cleanup to consider:**

- `leg-chain-display.spec.ts` imports the moved leg-table helpers; no copy left behind.
- Keep `setRecordedTime` the only place that edits `snapshot_at` in e2e.

**Acceptance criteria covered:**

- All 9 scenarios in OPT-31, one test each (AC Audit below).

## AC Audit

| #   | Acceptance scenario (OPT-31)                                                   | Service / unit test (Area)                                                                               | E2e test |
| --- | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- | -------- |
| 1   | A buyback dated before a recorded LEAPS roll becomes the current basis         | `snapshot-order-pmcc.test.ts` § 5.2 current, list (1)                                                    | 1        |
| 2   | A short-call roll dated before a recorded LEAPS roll becomes the current basis | `snapshot-order-pmcc.test.ts` § 5.3 (1)                                                                  | 2        |
| 3   | An expiration recorded after a later-dated LEAPS roll is the latest event      | `snapshot-order-pmcc.test.ts` § 5.4 (1)                                                                  | 3        |
| 4   | A PMCC closed on the day its last short expired shows its final P&L            | `snapshot-order-pmcc.test.ts` § 5.5 (1)                                                                  | 4        |
| 5   | History keeps trade-date order                                                 | `snapshot-order-pmcc.test.ts` § 5.2 history; `get-position.test.ts` (1)                                  | 5        |
| 6   | A wheel roll recorded a day late becomes the current basis                     | `snapshot-order-wheel.test.ts` § 5.6 current, list (1)                                                   | 6        |
| 7   | The next wheel leg builds on the most recently recorded basis                  | `snapshot-order-wheel.test.ts` § 5.6 call-away (1)                                                       | 7        |
| 8   | Wheel history keeps trade-date order                                           | `snapshot-order-wheel.test.ts` history (1); `deriveRunningBasis.test.ts`, `PositionCockpit.spec.tsx` (2) | 8        |
| 9   | Entries recorded in date order are unchanged                                   | § 5.7 tests in both scenario files; property (1)                                                         | 9        |

Every AC scenario has a named e2e test whose name is the scenario's title. The PMCC "current
cost-basis snapshot" and list figures are asserted through `positions:get` / `positions:list`,
since no PMCC screen shows them (open question 7); scenario 4 is also asserted on screen. The wheel
e2e uses real-clock dates with the AC's dollar figures (open question 5); the service tests use the
AC's literal dates. The Technical Notes' "a list-positions test for each strategy" is the
`listPositions` raw-row test (Area 1) plus the list assertions in both scenario files.

## After completion

Run `/update-spec us-126`: the latest-row selector in `docs/spec/domain/cost-basis.md` and ADR
`append-only-cost-basis-snapshots.md` ("selected with `ORDER BY snapshot_at DESC LIMIT 1`", the
stale `now + 1ms` note) change to recording order; the `deriveRunningBasis` section records the
within-day input order; the rowid/`VACUUM` risk is recorded.
