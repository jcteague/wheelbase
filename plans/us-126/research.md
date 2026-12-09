# Research: US-126 — A position's current cost basis is the most recently recorded one, even when a leg is backdated

Story: Linear [OPT-31](https://linear.app/optionswheel/issue/OPT-31) (`US-126`). Linear is the
source; the planning input was a faithful copy of the issue taken on 2026-12-04. No mockup (no UI
change). Spec pages consulted: `docs/spec/domain/cost-basis.md` (latest-row selector, running
basis derivation), ADR
[append-only-cost-basis-snapshots](../../docs/spec/architecture/02-adrs/append-only-cost-basis-snapshots.md),
ADR [pmcc-ledger-recomputed-from-legs](../../docs/spec/architecture/02-adrs/pmcc-ledger-recomputed-from-legs.md),
ADR [pmcc-snapshot-single-writer-in-caller-transaction](../../docs/spec/architecture/02-adrs/pmcc-snapshot-single-writer-in-caller-transaction.md).
Every spec claim used below was checked against `src/` on `main` (US-119 and US-120 have both
landed).

## What the code does today

### The three snapshot reads

| Read                                              | Where                                                               | Order today                                     | Consumers                                                                                                                                                                                                                                                                                                          |
| ------------------------------------------------- | ------------------------------------------------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Current snapshot of one position                  | `GET_QUERY` in `src/main/services/get-position.ts` (lines 192-197)  | `ORDER BY snapshot_at DESC, rowid DESC LIMIT 1` | `GetPositionResult.costBasisSnapshot` → every wheel writer (below), `expire-cc-position.ts` (echoes it in its result), `PositionCockpit` (`PositionStatsCard`, `CostBasisDrawer`), `PositionDetailPage` (roll sheets' basis), `usePositionDetailSheets`, `PositionDetailContent.pmccFinalPnl` (closed PMCC banner) |
| Current snapshot of every position (and one PMCC) | `LIST_QUERY` in `src/main/services/list-positions.ts` (lines 67-72) | `ORDER BY snapshot_at DESC, rowid DESC LIMIT 1` | `PositionListItemBase.effectiveCostBasis` / `premiumCollected` → `WheelCard` footer (`Cost basis`, `Premium collected`); `readPmccListItem` → `createPmccPosition`'s result. The PMCC card does not show these two fields (it reads the US-108 summary from the legs)                                              |
| Snapshot history                                  | `GET_ALL_SNAPSHOTS_QUERY` in `get-position.ts` (lines 142-148)      | `ORDER BY snapshot_at ASC` (no tie-break)       | `GetPositionResult.allSnapshots` → `deriveRunningBasis` in `PositionCockpit` (wheel `Running Basis / Share` column); e2e `snapshots(page, id)` (`e2e/pmcc-ledger-helpers.ts`). The PMCC detail does not use `allSnapshots` (its timeline folds the legs)                                                           |

Nothing else reads `cost_basis_snapshots` in production: `grep` for `cost_basis_snapshots`,
`snapshot_at`, `costBasisSnapshot`, `allSnapshots`, `effectiveCostBasis`, `premiumCollected` over
`src/` finds only the writers, these three queries and the consumers listed. `evaluate-alerts.ts`,
`ManagementQueue*`, `CalendarAgenda`, `list-positions-pmcc.ts` and the PMCC timeline read no
snapshot. The renderer's `position-list-items.ts` builds a provisional list row from a writer's
own result, not from a read.

### What `snapshot_at` holds

`makeSnapshotAt(eventDate)` (`src/main/dates.ts`) returns the event date followed by the **local
wall-clock** time of recording, written with a literal `Z`
(`format(new Date(), "'T'HH:mm:ss.SSS'Z'")`). Its date part is the trade date by construction; its
time part is "when the trader typed it", not when the trade happened. Every writer uses it
(CSP open in `positions.ts`, CSP roll / close / expiration, assignment, CC open / roll,
call-away, and `appendPmccSnapshot` for every PMCC trigger). The fake clock
(`WHEELBASE_FAKE_NOW`) does **not** reach it: `makeSnapshotAt` reads `new Date()`.

`created_at` is `new Date().toISOString()` in the wheel writers and the `now` option in the PMCC
writers; service tests pass a fixed `NOW`, so `created_at` ties are common in tests and possible in
production (millisecond resolution, two writes in one tick).

### How each writer gets its basis

| Writer                                                                                               | Reads the latest snapshot?                                                 | Effect of a stale read                                                   |
| ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `createPosition` (CSP open, `positions.ts`)                                                          | No — first snapshot                                                        | —                                                                        |
| `rollCspPosition`, `closeCspPosition`, `expireCspPosition`                                           | Yes, `getPosition(...).costBasisSnapshot`                                  | Builds on the stale basis / premium                                      |
| `assignCspPosition`                                                                                  | No — recomputes from `CSP_OPEN` + roll chains (`calculateAssignmentBasis`) | —                                                                        |
| `openCoveredCallPosition`, `rollCcPosition`, `recordCallAwayPosition`                                | Yes                                                                        | Builds on the stale basis; call-away's final P&L is wrong for good       |
| `closeCoveredCallPosition`, `expireCcPosition`                                                       | No snapshot written; `expireCc` echoes the read in its result              | Result shows a stale snapshot                                            |
| Every PMCC writer (`appendPmccSnapshot` via open, sell short, short roll, LEAPS roll, retire, close) | No — recomputes the whole ledger from the legs (`pmccLedgerFromLegs`)      | None: the most recently recorded PMCC snapshot is always the full figure |

The wheel's basis arithmetic is a running sum of per-event deltas (premium in, roll net, strike
difference on a CSP roll to a new strike, call-away against the basis). Each delta is
independent of the others, so a chain built in **recording order**, each writer reading the row
recorded just before it, is complete. Read in `snapshot_at` order, a leg recorded with an earlier
trade date (or the same date at an earlier clock time) than an existing snapshot is skipped by the
next writer, and its delta drops out of the chain.

### Legs are ordered differently, and correctly

`readLegs` orders `fill_date ASC, created_at ASC` (`LEG_ORDER`, `src/main/services/leg-rows.ts`);
`activeLegSubquery` orders `fill_date DESC, created_at DESC`. `created_at` is the real recording
instant (UTC ISO), so a same-day roll recorded the next morning sorts after the open it rolled. A
roll's two legs share one `created_at`, so their relative order is not defined by the query;
`deriveRunningBasis` already handles a `ROLL_FROM` anywhere in the day (it never takes a
snapshot). Nothing in this story changes leg ordering.

### `deriveRunningBasis` pairs a day's snapshots with that day's legs by index

`src/renderer/src/lib/deriveRunningBasis.ts` re-sorts the snapshots by the full `snapshotAt`
string, groups them by date, and gives the day's n-th eligible (non-`ROLL_FROM`) leg the day's
n-th snapshot (the last eligible leg takes the day's last snapshot). For the wheel scenario
(CC open recorded 18:00, same-day roll recorded next morning 09:00), the day's snapshots sort as
`[CC_ROLL 172.40, CC_OPEN 174.20]` while the legs are `[CC_OPEN, ROLL_FROM, ROLL_TO]`, so the
`CC Open` row shows `$172.40` and the roll row `$174.20` — the reverse of the AC.

### Indexes and row ids

- `migrations/002_add_query_indexes.sql`: `idx_snapshots_position_at ON cost_basis_snapshots
(position_id, snapshot_at DESC)`. Every index entry also carries the rowid.
- `cost_basis_snapshots` is a rowid table (`id TEXT PRIMARY KEY`, no `INTEGER PRIMARY KEY`, no
  `AUTOINCREMENT`). A new rowid is `max(rowid) + 1`, so rowid order is insertion order among the
  rows present, even after deletes. Nothing deletes snapshot rows outside tests (`grep DELETE FROM
cost_basis_snapshots` over `src/` and `migrations/`: none), and nothing runs `VACUUM` (the only
  pragmas are `journal_mode = WAL` and `foreign_keys = ON`, `src/main/db/index.ts`). `VACUUM` is
  the one operation SQLite documents as free to renumber rowids of a table without an
  `INTEGER PRIMARY KEY`.

### US-120's unshipped same-day fix

The US-120 build thread holds a local, unpushed change to `GET_QUERY` only:
`ORDER BY (final_pnl IS NOT NULL) DESC, snapshot_at DESC, rowid DESC`. It makes a terminal PMCC
snapshot win a same-date tie when the close was recorded at an earlier clock time than the
expiration. `LIST_QUERY` is not changed by it. Whether it ships alone or inside US-126 is John's
call (open question 3); this plan does not depend on it. See the ADR "US-126's order supersedes
US-120's same-day fix".

## Story facts checked against the code

| AC figure                                                 | Check                                                                                                                                                                                                                          | Result           |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------- |
| XYZ basis $8.50 after the 2027-07-09 LEAPS roll           | LONG: 25.00 − 26.00 + 23.50 = 22.50; SHORT credits through cycle 8's sale: 2.00 + 1.80 − 3.00 + 2.40 + 1.70 + 1.55 + 2.20 − 0.55 + 1.75 + 1.75 + 2.40 = 14.00; 22.50 − 14.00 (`calculatePmccLedger`, `ledgerFromTotals`)       | ✓                |
| Buyback at $0.55 → $9.05 / share                          | short credits 14.00 − 0.55 = 13.45; 22.50 − 13.45 = 9.05                                                                                                                                                                       | ✓                |
| Premium collected $1,345.00                               | `appendPmccSnapshot` stores `total_premium_collected = ledger.shortCreditsTotal` = 13.45 × 100                                                                                                                                 | ✓                |
| AAPL basis $176.50 after the $3.50 put, assigned at $180  | `calculateAssignmentBasis`: 180 − 3.50                                                                                                                                                                                         | ✓                |
| $174.20 after the $182 CC at $2.30                        | `calculateCcOpenBasis`: 176.50 − 2.30 × 100 / 100; premium 350 + 230 = 580                                                                                                                                                     | ✓                |
| $172.40 / $760.00 after the roll, net $1.80               | `calculateRollBasis` (CC): net 2.80 − 1.00 = 1.80; 174.20 − 1.80 = 172.40; premium 580 + 180 = 760                                                                                                                             | ✓                |
| Call-away P&L $1,260.00, not $1,080.00                    | `calculateCallAway`: (185 − 172.40) × 100 = 1,260; (185 − 174.20) × 100 = 1,080. The call-away's strike is the `ROLL_TO`'s $185 (`activeLegSubquery` picks it: same fill date, later `created_at`); fill date = its expiration | ✓                |
| Expiration "recorded at 3:00 PM" before the 9:00 AM close | `expirePmccShort` requires today > the expiration (US-119), so the 3:00 PM recording is on 2027-07-17 or later, stamped `2027-07-16T15:00`; the close the next morning is stamped `2027-07-16T09:00`                           | ✓ (read as such) |
| Close fill 2027-07-16 on the day the last short expired   | `pmccFillDateFloor` allows the tie (US-120)                                                                                                                                                                                    | ✓                |

No AC figure is wrong. Two scenarios leave their figures open and this plan fixes them in
`data-model.md` § 5: the short-call roll (bought back at $0.90 and sold the $114 · 2027-08-20 at
$1.60 on 2027-07-02 → $7.80 / share, $1,470.00) and the same-day close (sold at $24.10 → final
P&L $1,560.00, US-120's figure).

## Options-expert view

Recorded from the `options-expert` persona (`.claude/skills/options-expert/SKILL.md`), applied to
the trader-facing questions. It is a proxy for a trader's view, not John's decision; the items it
leaves open are listed under Open Questions.

### Expert take

A journal is kept after the fact. Traders log from broker confirms, often in batches, and the
order they type legs in is rarely the order they traded them: the buyback from Tuesday gets entered
after the LEAPS roll from the following week because the roll was the trade they were thinking
about. The trade date is the fact that matters for days held, the timeline and taxes; it must not
be bent to make the software happy. So the story's premise is right: the current basis has to
include every leg the trader has recorded, whatever its date, and the fix belongs in how the app
picks the "current" row, not in validation.

Within one trade date the journal knows no fill time, only the order the trader entered things.
If they entered the covered call and then the roll, that is the order they happened in. Recording
order is the only honest tie-break inside a day; the clock time of data entry is noise.

### Why traders care

- On the wheel, the basis is the number that drives the next decision (which strike is "above
  basis" for the next call, whether a call-away is a win). A dropped roll credit understates
  income and, at call-away, misstates the realized P&L permanently — $180 in the AC's example.
- The trader will not notice: every figure looks plausible. This is the worst kind of journal
  error.

### Implications for Wheelbase

1. **Current figures = most recently recorded snapshot**, for both strategies. Correct for the
   PMCC because each snapshot is a full recompute; correct for the wheel because each writer
   chains from the row recorded just before it and the deltas are additive.
2. **History stays in trade-date order across days**, recording order within a day. The trader
   reads history as a timeline.
3. **History rows are "as recorded", not "as of the trade date".** A backdated buyback's snapshot
   carries the cumulative figure at the time it was entered ($9.05 on a row dated 2027-07-02,
   listed before the 2027-07-09 LEAPS roll's $8.50). The true basis as of 2027-07-02 was $11.55.
   For a PMCC this only shows in the raw snapshot list (the US-109 timeline recomputes as-of
   figures from the legs). For a wheel it would show in the leg table's running-basis column when
   a leg is backdated across days. Acceptable for this story — the AC only asks for the order —
   but worth a follow-up (open question 4).
4. **Wheel fill-date floors are a different thing from rejecting backdated entries.** The rules
   that make sense mirror what the PMCC already enforces (US-104 / US-119): a covered-call roll's
   fill date on or after the open call's fill date and on or before its expiration; a CSP roll's
   fill date on or after the open put's fill date and on or before its expiration; a covered
   call's fill date on or after the last terminal event of the previous call (its close,
   expiration or roll), not just the assignment date. These reject _impossible_ sequences
   (buying back a call before it was sold), never a late but real entry. They are new validation
   with new error copy and new AC, so they belong in their own story, not US-126 (open
   question 1).
5. **Existing data**: a completed wheel whose call-away was built on a stale basis has a wrong
   final P&L stored in an append-only row. An automatic rewrite of financial history is not
   something a trader expects from an upgrade; show them which positions are affected and let them
   decide (open question 2).

### Questions to validate (with John)

- Do you ever enter a roll before the open it rolls, or a CC before the expiration of the previous
  one? (Tests the floors' value.)
- When you look at snapshot history, do you read the figures as "basis on that date" or "what the
  app said when I entered it"?
- Have you completed a wheel in Wheelbase where you backfilled legs out of order? (Sizes the
  existing-data question.)

### Edge cases and risks

- A wheel covered-call roll backdated before an earlier recorded roll of the same call: the
  wheel's `activeLegSubquery` picks the open leg by `fill_date`, so the earlier-dated `ROLL_TO`
  would not become active and the wrong contract would read as open. The new read order does not
  cause this and cannot fix it; the floors in implication 4 prevent it. Out of scope, noted for the
  follow-up.
- A same-day roll pair recorded across midnight (open logged 11:59 PM, roll logged 12:01 AM next
  day): still recording order, still right.
- Re-validating an earlier LEAPS roll's shape checks after a backdated buyback is out of scope
  (story).

## Architecture Decisions

### ADR: Current-state reads pick the most recently recorded snapshot — `ORDER BY rowid DESC`

- **Decision:** The "latest snapshot" subquery in `GET_QUERY` and `LIST_QUERY` becomes
  `SELECT id FROM cost_basis_snapshots WHERE position_id = p.id ORDER BY rowid DESC LIMIT 1`.
  `snapshot_at` no longer takes part in choosing the current row. `makeSnapshotAt` and what
  `snapshot_at` holds are unchanged (story Technical Notes).
- **Why:** Recording order is the true order of the wheel's chain (each writer reads the row
  recorded just before it) and, for the PMCC, the most recently recorded snapshot is the full
  recomputed ledger. `rowid` is strictly increasing in insertion order for this table (new rowid =
  `max + 1`; no production deletes; no `VACUUM`), it never ties, and it needs no schema change.
  One rule covers every writer of both strategies, including the same-day close.
- **Alternatives considered:** `created_at DESC` — ties at millisecond resolution and under every
  service test's fixed `NOW` (PMCC writers take `now` as an option), so it needs `rowid` as a
  tie-break anyway and adds nothing. Recompute from the legs — the PMCC already has
  `pmccLedgerFromLegs`, but the wheel has no ledger engine (its basis is only ever chained through
  snapshots) and building one is a much larger story with its own rounding questions; it would
  also leave the stored chain and the displayed figure free to disagree. Keep `snapshot_at DESC`
  and fix `makeSnapshotAt` to stamp the trade's own order — the story forbids changing what
  `snapshot_at` holds, and a backdated leg has no "right" time to stamp. Add an explicit `seq`
  column — a migration and a change to all nine snapshot writers (eight wheel services and `appendPmccSnapshot`) for what `rowid` already gives.
- **Risk:** `VACUUM`, or a dump/restore that does not preserve row order, may renumber rowids. The
  app does neither today. A future story that adds either must keep rowid order or introduce an
  explicit sequence; the ADR in `docs/spec` records this when `/update-spec us-126` runs.

### ADR: History is trade date, then recording order — `ORDER BY substr(snapshot_at, 1, 10), rowid`

- **Decision:** `GET_ALL_SNAPSHOTS_QUERY` orders `ORDER BY substr(snapshot_at, 1, 10) ASC, rowid
ASC`. The date key is the first ten characters of `snapshot_at`, which `makeSnapshotAt` writes
  as the literal event date.
- **Why:** The AC wants history in trade-date order across days (the backdated buyback listed
  before the LEAPS roll) and recording order within a day (the covered call before the
  late-recorded roll). `substr` reads the event date exactly as written. SQLite's `date()` would
  parse the trailing `Z` and treat the local wall-clock time as UTC — harmless today only because
  no conversion moves the date, and wrong the day `makeSnapshotAt` writes a real offset. The
  CLAUDE.md rule against slicing timestamps is about deciding same-day behaviour for an instant
  in some time zone; this column's date part is not an instant, it is the trade date, and the
  query comment says so.
- **Alternatives considered:** `ORDER BY rowid ASC` alone — breaks "History keeps trade-date
  order" (the buyback would list after the LEAPS roll). `ORDER BY snapshot_at, rowid` — today's
  bug within a day. `date(snapshot_at)` — see Why. A server-computed `sequence` field on each
  `CostBasisSnapshotRecord` — widens the IPC shape for an order the array already carries.

### ADR: The renderer keeps the server's order within a day — stable sort by event date only

- **Decision:** `deriveRunningBasis` sorts snapshots by their event date only (the existing
  `snapshotDate` helper, renamed `snapshotEventDate` with a comment that it reads the literal
  trade date `makeSnapshotAt` wrote), relying on `Array.prototype.sort` being stable (ES2019) so
  same-day snapshots keep the order `positions:get` sent — recording order. The pairing logic is
  unchanged.
- **Why:** With the server's new order, the day's snapshots arrive `[CC_OPEN, CC_ROLL]`; pairing by
  index then gives the `CC Open` row $174.20 and the roll row $172.40, as the AC requires. Sorting
  by date only keeps the helper's existing guarantee that days are in order even if a caller
  passes them unsorted (its existing tests do), without letting the clock time reorder a day.
- **Alternatives considered:** Drop the sort and trust the input entirely — loses the cross-day
  guarantee the existing unit tests exercise. Sort by `createdAt` — not monotonic in tests with a
  fixed `NOW`, and the same tie problem as the server's `created_at`. A server-provided `seq` —
  see the previous ADR.

### ADR: One shared SQL module owns snapshot order

- **Decision:** New `src/main/services/snapshot-order-sql.ts`, beside `active-leg-sql.ts`, exports
  `latestSnapshotSubquery()` (the `ORDER BY rowid DESC LIMIT 1` subquery on `p.id`) and
  `SNAPSHOT_HISTORY_ORDER` (`ORDER BY substr(snapshot_at, 1, 10) ASC, rowid ASC`). `GET_QUERY`,
  `LIST_QUERY` and `GET_ALL_SNAPSHOTS_QUERY` interpolate them.
- **Why:** Two copies of the latest-snapshot subquery are how the two readers could drift (US-120's
  fix touches only one of them). `activeLegSubquery()` is the existing precedent for exactly this.
- **Alternatives considered:** Edit the two strings in place — keeps the duplication the bug
  report had to name twice.

### ADR: No migration or new index

- **Decision:** Keep `idx_snapshots_position_at (position_id, snapshot_at DESC)`; add no index.
  An integration test asserts, through `EXPLAIN QUERY PLAN`, that the latest-snapshot subquery
  searches `cost_basis_snapshots` by `position_id` through an index rather than scanning the
  table in rowid order.
- **Why:** The equality on `position_id` uses the existing index's leading column; the matching
  rows per position are tens at most (one per leg event), so ordering them by rowid is a trivial
  in-memory sort. The one real risk is the planner choosing a backwards rowid scan of the whole
  table to satisfy `ORDER BY rowid DESC LIMIT 1` without a sort; the plan test catches that.
  A migration costs a version bump and a schema-spec change for no measurable gain.
- **Alternatives considered:** `CREATE INDEX idx_snapshots_position ON cost_basis_snapshots
(position_id)` — index order would be `(position_id, rowid)`, sort-free, but the gain is a sort
  of ~10 rows. Drop `idx_snapshots_position_at` — still the only index on `position_id` for this
  table.

### ADR: Writers are unchanged; they get the fix through `getPosition`

- **Decision:** No wheel or PMCC writer changes. The wheel writers keep reading
  `getPosition(...).costBasisSnapshot`; with the new read it is the row recorded just before.
  `appendPmccSnapshot` is untouched. `expireCcPosition`'s echoed snapshot is fixed by the same
  read.
- **Why:** The story's diagnosis is a read bug. Changing the six wheel writers that read it to compute their "previous"
  differently would duplicate the rule the read now owns.
- **Alternatives considered:** Have each wheel writer read the previous snapshot by `rowid`
  itself — six copies of one `ORDER BY`.

### ADR: US-126's order supersedes US-120's same-day fix

- **Decision:** US-126 replaces the latest-snapshot `ORDER BY` in both readers with `rowid DESC`
  regardless of whether US-120's unshipped fix lands first. If it lands first, US-126's Green
  removes its `(final_pnl IS NOT NULL) DESC, snapshot_at DESC` terms (the shared subquery replaces
  the whole clause) and its same-day-close test keeps passing unchanged. If US-126 lands first,
  the US-120 fix is no longer needed. US-126 carries its own same-day-close scenario (service test
  and e2e) so it does not depend on the US-120 test existing.
- **Why:** A terminal snapshot is always the most recently recorded row of its position: every
  terminal writer closes the position (`status = 'CLOSED'`; `PMCC_CLOSED` / `WHEEL_COMPLETE`) and
  every writer's phase guard rejects a closed position, so nothing can be recorded after it.
  `rowid DESC` therefore already prefers it; the `final_pnl` term would be a second rule saying the
  same thing, and it fixes only `GET_QUERY`, not the list.
- **Alternatives considered:** Keep `(final_pnl IS NOT NULL) DESC` ahead of `rowid DESC` as a
  belt-and-braces term — harmless but unreachable; recorded as open question 3 for John.

### ADR: e2e reproduces "recorded later, at an earlier time of day" by rewriting the recorded time

- **Decision:** The same-day e2e scenarios record each leg through the app, then set the time part
  of that leg's snapshot to the AC's clock time with the existing `sqlite(dbPath, sql)` helper
  (`e2e/pmcc-helpers.ts`), via a new `setRecordedTime(dbPath, positionId, triggerEvent, 'HH:MM')`
  in a new `e2e/snapshot-order-helpers.ts`:
  `UPDATE cost_basis_snapshots SET snapshot_at = substr(snapshot_at, 1, 10) || 'T18:00:00.000Z'
WHERE position_id = … AND trigger_event = …`. Rowids, legs and `created_at` are left as recorded.
- **Why:** `snapshot_at`'s time part is exactly the wall clock at recording; rewriting it to 6:00
  PM / 9:00 AM produces the same row a trader recording at those times would have produced, while
  the rows' recording order (rowid) stays the real one. `WHEELBASE_FAKE_NOW` cannot do it: it pins
  `getCurrentDate` for the handlers, not `new Date()` inside `makeSnapshotAt`, and it does not
  reach the wheel writers at all (they call `localToday()`). The sqlite helper already edits the
  live WAL database in other specs (`pmcc-card-helpers.ts`, storage-failure triggers).
- **Alternatives considered:** Monkey-patch `Date` in the main process with `app.evaluate` —
  affects every timer and job in the process. Thread an injectable clock into `makeSnapshotAt`
  and every writer — a production change across all nine snapshot writers for testability only. A new
  `_test:` channel that writes snapshots with a given time — writes rows the real writers did not,
  so the "next wheel leg builds on" scenario would not exercise the real chain.

### ADR: Wheel e2e uses real-clock relative dates with the AC's dollar figures

- **Decision:** The three wheel e2e scenarios run on the real clock (as every wheel e2e does) and
  reach the AC's state with `reachHoldingSharesState` / the US-7 and US-14 sheets: $180 put at
  $3.50 assigned today, the $182 call sold today at $2.30 expiring `localDate(30)`, rolled today to
  the $185 expiring `localDate(60)` buying at $1.00 and selling at $2.80, called away at its
  expiration. Every dollar figure is the AC's literal; the dates are relative to the run day.
- **Why:** The wheel writers judge "in the future" against `localToday()`; the AC's 2027 dates are
  in the future of a 2026 run and would be rejected. The scenario is about recording order and
  basis, which the dates do not affect; the unit tests (Area 3) use the AC's literal dates under
  `vi.setSystemTime`.
- **Alternatives considered:** Route `WHEELBASE_FAKE_NOW` into the wheel writers — production
  change outside the story. Seed the wheel through raw SQL — skips the real writers whose chaining
  is the subject of the scenario.

## Open Questions

Each has a default so the plan is complete. None blocks Phase 1 (no `NEEDS CLARIFICATION` left).

1. **Wheel fill-date floors.** Options-expert view: add a CC-roll floor (≥ the open call's fill
   date, ≤ its expiration), a CSP-roll floor (≥ the open put's fill date, ≤ its expiration) and a
   CC-open floor (≥ the previous call's terminal event, not just the assignment date), mirroring
   the PMCC's US-104 / US-119 rules. They reject impossible sequences, not late entries. —
   **Assumption: not in US-126** (not in OPT-31's AC; new validation needs its own AC and copy).
   Recommendation: a follow-up story, which also closes the wheel `activeLegSubquery` edge case
   above.
2. **Existing databases with a stale wheel chain.** Changing the read does not repair snapshots
   already chained from a stale basis (e.g. a completed wheel whose call-away stored $1,080 instead
   of $1,260). — **Assumption: no migration, no automatic repair.** `quickstart.md` § Existing
   data gives a read-only query that lists every position with a snapshot recorded out of trade
   order, for John to review. Recommendation: review by hand; if any are found and matter, a
   follow-up story can add a wheel ledger recomputed from legs (as the PMCC has), which would make
   the wheel self-correcting. PMCC positions need nothing: their latest-recorded snapshot is
   already a full recompute.
3. **US-120's `(final_pnl IS NOT NULL) DESC` term.** If the US-120 fix ships first, US-126 replaces
   its `ORDER BY` with `rowid DESC` (the term is unreachable, see ADR). — **Assumption: drop it.**
   Whether the US-120 fix ships as its own PR or inside US-126 stays John's decision; the plan
   works either way.
4. **"As recorded" history figures for backdated legs.** A backdated leg's snapshot (and, for a
   wheel leg backdated across days, its running-basis cell) shows the cumulative figure at
   recording time, not the basis as of its trade date. — **Assumption: out of scope** (the AC asks
   only for order). Recommendation: a follow-up if John reads history as "basis on that date".
5. **Wheel e2e dates.** Real-clock relative dates instead of the AC's 2027 literals; dollar figures
   literal (ADR above). — **Assumption (pending John).**
6. **e2e time-of-day reproduction.** The recorded time is rewritten through the sqlite helper
   (ADR above). — **Assumption (pending John).**
7. **Where the PMCC "current snapshot" is asserted.** No PMCC screen shows `costBasisSnapshot` or
   the list's `effectiveCostBasis` / `premiumCollected` (the drawer and card read the recomputed
   ledger), so the PMCC e2e scenarios read them through `window.api.getPosition` /
   `window.api.listPositions`, as US-103's and US-119's specs do; the same-day close is also
   asserted on screen through the closed banner's `Final P&L`. — **Assumption.**
