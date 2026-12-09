# Data Model: US-126 — A position's current cost basis is the most recently recorded one, even when a leg is backdated

No schema change, no new table or column, no new IPC field. The story changes **which rows the
reads choose and in what order**. Decisions and their reasons are in `research.md`.

## 1. Entity: `cost_basis_snapshots` (unchanged)

| Column                                                                     | Type       | Role in ordering after US-126                                                                                                                                                                                |
| -------------------------------------------------------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `rowid` (implicit)                                                         | INTEGER    | **Recording order.** Strictly increasing per insert (`max + 1`), never ties. Picks the current row; breaks ties within a trade date in history                                                               |
| `id`                                                                       | TEXT PK    | none                                                                                                                                                                                                         |
| `position_id`                                                              | TEXT FK    | filter; leading column of `idx_snapshots_position_at`                                                                                                                                                        |
| `snapshot_at`                                                              | TEXT       | **Unchanged content**: `makeSnapshotAt(eventDate)` = trade date + local wall-clock time + literal `Z`. Its date part (`substr(snapshot_at, 1, 10)`) orders history across days; its time part orders nothing |
| `created_at`                                                               | TEXT (ISO) | none (can tie; see `research.md`)                                                                                                                                                                            |
| `basis_per_share`, `total_premium_collected`, `final_pnl`, `trigger_event` | TEXT       | unchanged; returned as before                                                                                                                                                                                |

Index `idx_snapshots_position_at (position_id, snapshot_at DESC)` stays; no migration.

Invariants the reads rely on (no code enforces them; `research.md` records the evidence):

- Rows are never deleted or updated in production, and the database is never `VACUUM`ed, so rowid
  order equals recording order.
- A snapshot with `final_pnl` is the last row recorded for its position: every terminal writer
  closes the position and every writer's phase guard rejects a closed one.

## 2. Selection logic (`src/main/services/snapshot-order-sql.ts`, new)

```ts
/** The current snapshot of `p.id`: the most recently recorded row. */
export function latestSnapshotSubquery(): string {
  return `SELECT id FROM cost_basis_snapshots
    WHERE position_id = p.id
    ORDER BY rowid DESC
    LIMIT 1`
}

/**
 * History order: trade date, then recording order. The first ten characters of snapshot_at are
 * the trade date makeSnapshotAt wrote literally (not an instant), so no time-zone conversion applies.
 */
export const SNAPSHOT_HISTORY_ORDER = 'ORDER BY substr(snapshot_at, 1, 10) ASC, rowid ASC'
```

| Read                                                                                | Query                                                                                        | Before                         | After                                       |
| ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------ | ------------------------------------------- |
| `GetPositionResult.costBasisSnapshot`                                               | `GET_QUERY` → `LEFT JOIN cost_basis_snapshots cbs ON cbs.id = (${latestSnapshotSubquery()})` | `snapshot_at DESC, rowid DESC` | `rowid DESC`                                |
| `PositionListItem.effectiveCostBasis`, `.premiumCollected` (and `readPmccListItem`) | `LIST_QUERY` → same subquery                                                                 | `snapshot_at DESC, rowid DESC` | `rowid DESC`                                |
| `GetPositionResult.allSnapshots`                                                    | `GET_ALL_SNAPSHOTS_QUERY` → `... WHERE position_id = ? ${SNAPSHOT_HISTORY_ORDER}`            | `snapshot_at ASC`              | `substr(snapshot_at, 1, 10) ASC, rowid ASC` |

If US-120's unshipped `ORDER BY (final_pnl IS NOT NULL) DESC, snapshot_at DESC, rowid DESC` is
on `main` first, the shared subquery replaces it (open question 3).

## 3. Renderer derivation (`src/renderer/src/lib/deriveRunningBasis.ts`)

| Step                                 | Before                                                                                                 | After                                                                                                          |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| Sort snapshots                       | `localeCompare` on the full `snapshotAt` (date **and** clock time)                                     | Stable sort on `snapshotEventDate(s)` only; same-day snapshots keep the input order (server's recording order) |
| Date of a snapshot                   | `snapshotDate` = `snapshotAt.slice(0, 10)`                                                             | Renamed `snapshotEventDate`, same expression, comment: the literal trade date `makeSnapshotAt` wrote           |
| Pair a day's snapshots with its legs | unchanged (n-th eligible leg ← n-th snapshot; last eligible leg ← last snapshot; `ROLL_FROM` → `null`) | unchanged                                                                                                      |

Input contract (documented on the function): `snapshots` in `positions:get`'s `allSnapshots`
order; days may arrive unsorted, but within a day the array order is the recording order.

## 4. Who changes behaviour

| Consumer                                                                                                                                                                     | Change it sees                                                                                      |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Wheel writers reading `costBasisSnapshot`: `rollCspPosition`, `closeCspPosition`, `expireCspPosition`, `openCoveredCallPosition`, `rollCcPosition`, `recordCallAwayPosition` | Build on the row recorded just before (no code change)                                              |
| `expireCcPosition` result's `costBasisSnapshot`                                                                                                                              | Echoes the most recently recorded row                                                               |
| `PositionCockpit` (`PositionStatsCard`, `CostBasisDrawer`, leg table running basis)                                                                                          | Current figures and the running-basis column follow recording order within a day                    |
| `PositionDetailPage` roll sheets, `usePositionDetailSheets`                                                                                                                  | Pre-fill the current basis from the most recently recorded row                                      |
| `PositionDetailContent.pmccFinalPnl` (closed PMCC banner)                                                                                                                    | Reads the close's `final_pnl` even when the close is stamped earlier in the day than the expiration |
| `WheelCard` footer (`Cost basis`, `Premium collected`)                                                                                                                       | Most recently recorded figures                                                                      |
| `createPmccPosition` via `readPmccListItem`                                                                                                                                  | None in practice (a new PMCC has one snapshot)                                                      |
| PMCC timeline, PMCC card summary, alerts, management queue, calendar                                                                                                         | None (they read legs, not snapshots)                                                                |

## 5. Worked scenarios (test literals)

All money is 4 dp as stored. "Recorded" is the system time a test pins (`vi.useFakeTimers({
toFake: ['Date'] })` + `vi.setSystemTime(new Date(y, m, d, h, min))`, local constructor so the
stamped clock time is the literal below in any TZ). Rows are listed in **recording (rowid) order**.

### 5.1 PMCC Background — `xyzAtCycle8OpenBeforeLeapsRoll` + recorded LEAPS roll

`xyzAtCycle8OpenBeforeLeapsRoll(positionId)` = US-109's Background legs through 2027-06-22
(cycle 8's $112 · 2027-07-16 sold at $2.40 still open; the $80 · 2027-09-17 LEAPS still held; no
snapshot — the seed writes none). Then `rollPmccLeapsPosition(db, id, { positionId: id,
proceedsPerContract: 26, replacementDebitPerContract: 23.5, newStrike: 85, newExpiration:
'2028-01-21', fillDate: '2027-07-09' })` recorded 2027-07-09 16:00:

| #   | trigger           | snapshot_at date | basis    | total premium | final_pnl |
| --- | ----------------- | ---------------- | -------- | ------------- | --------- |
| 1   | `PMCC_LEAPS_ROLL` | 2027-07-09       | `8.5000` | `1400.0000`   | null      |

### 5.2 Buyback dated before the recorded LEAPS roll (AC 1, AC 5)

Background, then `closePmccShortEarlyPosition(db, id, { positionId: id, costToClosePerContract:
0.55, fillDate: '2027-07-02' }, { today: '2027-07-19' })` recorded 2027-07-19 12:00:

| #   | trigger             | date       | basis    | total       |
| --- | ------------------- | ---------- | -------- | ----------- |
| 1   | `PMCC_LEAPS_ROLL`   | 2027-07-09 | `8.5000` | `1400.0000` |
| 2   | `PMCC_SHORT_CLOSED` | 2027-07-02 | `9.0500` | `1345.0000` |

- Current (`costBasisSnapshot`): row 2 — `9.0500` / `1345.0000`. Today's code returns row 1.
- List: `effectiveCostBasis '9.0500'`, `premiumCollected '1345.0000'` (today `8.5000` / `1400.0000`).
- Ledger from legs (`pmccLedgerFromLegs(readLegs(db, id))`): `basisPerShare '9.0500'`,
  `shortCreditsTotal '1345.0000'` — equal to both.
- History (`allSnapshots` triggers): `['PMCC_SHORT_CLOSED', 'PMCC_LEAPS_ROLL']`, the first dated
  2027-07-02.

### 5.3 Short-call roll dated before the recorded LEAPS roll (AC 2)

Background, then `rollPmccShortCallPosition(db, id, { positionId: id, costToClosePerContract:
0.9, newPremiumPerContract: 1.6, newStrike: 114, newExpiration: '2027-08-20', fillDate:
'2027-07-02' })` recorded 2027-07-19 12:00:

| #   | trigger           | date       | basis    | total       |
| --- | ----------------- | ---------- | -------- | ----------- |
| 1   | `PMCC_LEAPS_ROLL` | 2027-07-09 | `8.5000` | `1400.0000` |
| 2   | `PMCC_SHORT_ROLL` | 2027-07-02 | `7.8000` | `1470.0000` |

Short credits 14.00 − 0.90 + 1.60 = 14.70; basis 22.50 − 14.70 = 7.80. Current = row 2, equal to
`pmccLedgerFromLegs` (`7.8000` / `1470.0000`). List: `7.8000` / `1470.0000`.

### 5.4 Expiration recorded after a later-dated LEAPS roll (AC 3)

`xyzAtCycle8OpenBeforeLeapsRoll`, then the LEAPS roll of § 5.1 with `fillDate: '2027-07-19'`
recorded 2027-07-19 10:00, then `expirePmccShortPosition(db, id, { positionId: id }, { today:
'2027-07-19' })` recorded 2027-07-19 11:00:

| #   | trigger              | date       | basis    | total       |
| --- | -------------------- | ---------- | -------- | ----------- |
| 1   | `PMCC_LEAPS_ROLL`    | 2027-07-19 | `8.5000` | `1400.0000` |
| 2   | `PMCC_SHORT_EXPIRED` | 2027-07-16 | `8.5000` | `1400.0000` |

Current trigger: `PMCC_SHORT_EXPIRED` (today `PMCC_LEAPS_ROLL`). The basis is the same either way,
so the trigger is the assertion that can fail.

### 5.5 PMCC closed the next morning, same trade date as the last expiration (AC 4)

Background (§ 5.1), then `expirePmccShortPosition(..., { today: '2027-07-17' })` recorded
**2027-07-17 15:00**, then `closePmccPosition(db, id, { positionId: id, salePricePerShare: 24.1,
fillDate: '2027-07-16' }, { today: '2027-07-18' })` recorded **2027-07-18 09:00**:

| #   | trigger              | snapshot_at              | basis    | total       | final_pnl   |
| --- | -------------------- | ------------------------ | -------- | ----------- | ----------- |
| 1   | `PMCC_LEAPS_ROLL`    | 2027-07-09T16:00:00.000Z | `8.5000` | `1400.0000` | null        |
| 2   | `PMCC_SHORT_EXPIRED` | 2027-07-16T15:00:00.000Z | `8.5000` | `1400.0000` | null        |
| 3   | `PMCC_LEAPS_CLOSED`  | 2027-07-16T09:00:00.000Z | `8.5000` | `1400.0000` | `1560.0000` |

Current: row 3, `finalPnl '1560.0000'` (24.10 × 100 − 0 − 850.00; US-120's settlement). Today's
code returns row 2 (`finalPnl null`). History: `[PMCC_LEAPS_ROLL, PMCC_SHORT_EXPIRED,
PMCC_LEAPS_CLOSED]` (recording order within 2027-07-16; today's code lists the close before the
expiration).

### 5.6 Wheel — the AAPL chain with a roll recorded a day late (AC 6, 7, 8)

Real services, AC dates:

| #   | Call (recorded at)                                                                                                                                                                              | trigger      | snapshot_at              | basis      | total      | final_pnl   |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ | ------------------------ | ---------- | ---------- | ----------- |
| 1   | `createPosition(db, { ticker: 'AAPL', strike: 180, expiration: '2027-03-19', contracts: 1, premiumPerContract: 3.5, fillDate: '2027-03-01' })` (2027-03-01 10:00)                               | `CSP_OPEN`   | 2027-03-01T10:00:00.000Z | `176.5000` | `350.0000` | null        |
| 2   | `assignCspPosition(db, id, { positionId: id, assignmentDate: '2027-03-19' })` (2027-03-19 16:30)                                                                                                | `CSP_ASSIGN` | 2027-03-19T16:30:00.000Z | `176.5000` | `350.0000` | null        |
| 3   | `openCoveredCallPosition(db, id, { positionId: id, strike: 182, expiration: '2027-04-16', contracts: 1, premiumPerContract: 2.3, fillDate: '2027-03-22' })` (**2027-03-22 18:00**)              | `CC_OPEN`    | 2027-03-22T18:00:00.000Z | `174.2000` | `580.0000` | null        |
| 4   | `rollCcPosition(db, id, { positionId: id, costToClosePerContract: 1, newPremiumPerContract: 2.8, newStrike: 185, newExpiration: '2027-05-21', fillDate: '2027-03-22' })` (**2027-03-23 09:00**) | `CC_ROLL`    | 2027-03-22T09:00:00.000Z | `172.4000` | `760.0000` | null        |
| 5   | `recordCallAwayPosition(db, id, { positionId: id })` (2027-05-21 16:30)                                                                                                                         | `CALL_AWAY`  | 2027-05-21T16:30:00.000Z | `172.4000` | `760.0000` | `1260.0000` |

- After row 4 — current: `172.4000` / `760.0000` (today `174.2000` / `580.0000`); list the same.
- Row 5's `final_pnl` is `1260.0000` = (185 − 172.40) × 100 (today `1080.0000`, from `174.2000`).
- History: `[CSP_OPEN, CSP_ASSIGN, CC_OPEN, CC_ROLL]` (today `CC_ROLL` before `CC_OPEN`).
- Running basis (`deriveRunningBasis(legs, allSnapshots)`), legs in `readLegs` order:
  `CSP_OPEN 176.5000`, `ASSIGN 176.5000`, `CC_OPEN 174.2000`, `ROLL_FROM null`, `ROLL_TO 172.4000`
  (today `CC_OPEN 172.4000`, `ROLL_TO 174.2000`).

### 5.7 Recorded in date order, each on its own day (AC 9 — regressions)

- **Wheel:** rows 1-3 of § 5.6 with the CC open recorded 2027-03-22 10:00; the roll filled and
  recorded 2027-03-29 10:00; call-away recorded 2027-05-21 16:30. Current after the roll
  `172.4000` / `760.0000`; history `[CSP_OPEN, CSP_ASSIGN, CC_OPEN, CC_ROLL]`; running basis
  `176.5000, 176.5000, 174.2000, null, 172.4000`; call-away `1260.0000`.
- **PMCC:** Background (§ 5.1, recorded 2027-07-09); expiration recorded 2027-07-17 10:00
  (`today: '2027-07-17'`); close filled and recorded 2027-07-19 10:00 at 24.10 (`today:
'2027-07-19'`). Current `PMCC_LEAPS_CLOSED` `1560.0000`; history `[PMCC_LEAPS_ROLL,
PMCC_SHORT_EXPIRED, PMCC_LEAPS_CLOSED]`; list `8.5000` / `1400.0000`.
- Both give the same result under the old and the new order (the property Area 1 asserts).

## 6. Fixtures

| Fixture                                                    | File                                                        | Content                                                                                                       |
| ---------------------------------------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `xyzAtCycle8OpenBeforeLeapsRoll`                           | `src/main/services/test-fixtures/pmcc-legs.ts` (new export) | `xyzBackgroundThrough(positionId, '2027-06-22')`                                                              |
| `recordXyzLeapsRoll(db, id, fillDate)`                     | same file (new)                                             | The § 5.1 `rollPmccLeapsPosition` call; returns its result                                                    |
| `recordAaplWheelThroughCcOpen(db, times)`                  | `src/main/services/test-fixtures/wheel-chain.ts` (new)      | Rows 1-3 of § 5.6 through the real services, each under `vi.setSystemTime(times[i])`; returns the position id |
| `VARIANTS.atCycle8BeforeLeapsRoll` (e2e)                   | `e2e/pmcc-timeline-helpers.ts`                              | `{ patch: { leapsRollFrom: null, leapsRollTo: null, c8Expire: null, c9Sell: null } }`                         |
| `setRecordedTime(dbPath, positionId, trigger, hhmm)` (e2e) | `e2e/snapshot-order-helpers.ts` (new)                       | Rewrites the time part of that snapshot's `snapshot_at` (research ADR)                                        |

## 7. Validation rules and state transitions

None. No writer, lifecycle rule, phase or error code changes. Wheel fill-date floors are a
follow-up (open question 1).

## Type Design

Plain types — no advanced constructs needed.

| Type / symbol                                                      | File                                         | Construct                   | Note                                                                                                                                                                                                     |
| ------------------------------------------------------------------ | -------------------------------------------- | --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `latestSnapshotSubquery`                                           | `src/main/services/snapshot-order-sql.ts`    | `() => string`              | Same shape as `activeLegSubquery`; both readers interpolate it, so their order cannot drift                                                                                                              |
| `SNAPSHOT_HISTORY_ORDER`                                           | `src/main/services/snapshot-order-sql.ts`    | `const` string              | One order clause for the history read                                                                                                                                                                    |
| `SnapshotInput`                                                    | `src/renderer/src/lib/deriveRunningBasis.ts` | Unchanged plain object type | Order is a property of the array, not of an element; encoding it in the type (a branded `RecordingOrdered<T[]>`) would need a cast at the IPC boundary and buys nothing the doc comment and tests do not |
| `CostBasisSnapshotRecord`, `GetPositionResult`, `PositionListItem` | `src/main/schemas.ts`                        | Unchanged                   | No IPC shape changes; only the meaning of "current" and the order of `allSnapshots`                                                                                                                      |
