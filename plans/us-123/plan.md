---
story: us-123
kind: feature
parent: null
topics: [alerts, management-queue, pmcc, positions-list]
status: planned
---

# Implementation Plan: US-123 — Flag a PMCC with no open short call — action-queue alert and top-of-list ordering

## Summary

Add a medium-urgency `NO_SHORT_OPEN` alert rule that fires for every active PMCC whose
LEAPS is open with no short call open, read from the recorded open legs (`pmccOpenLegs`)
through the PMCC evaluation path US-107 already built. The positions list orders such a PMCC
as if its DTE were 0, independent of the alert, while the card keeps showing the LEAPS DTE.
The queue labels the row `PMCC · LEAPS`, hides alerts of closed positions, and its empty
state says "positions". Done means the 8 Linear scenarios pass as 8 named e2e cases, wheel
behaviour is unchanged, and the five pre-existing "nothing open on a LEAPS-only PMCC"
assertions are restated around the new rule.

## Supporting Documents

- **User Story & Acceptance Criteria:** [OPT-29 / US-123](https://linear.app/optionswheel/issue/OPT-29/us-123-flag-a-pmcc-with-no-open-short-call-action-queue-alert-and-top)
  (Linear is the authority; the audit table below is a test index, not a copy)
- **Research & Design Decisions:** `plans/us-123/research.md` (incl. options-expert review
  and Open Questions with chosen defaults)
- **Data Model & Selection Logic:** `plans/us-123/data-model.md` (incl. § Type Design)
- **API Contracts:** `plans/us-123/contracts/alerts-list.md` (status filter, new rule code),
  `plans/us-123/contracts/positions-list.md` (order only)
- **Quickstart & Verification:** `plans/us-123/quickstart.md`
- **Mockups:** none for US-123. `mockups/epic-09-pmcc-alerts.mdx` gives the queue-row
  conventions (PMCC badge in place of the phase badge; the summary names the leg).

## Prerequisites

All on `main` (`f23d799`), verified 2026-12-04 (research § Starting point):

- US-107: `loadPmccEvaluableRows` emits LEAPS-only PMCC rows (`instrumentType: null`,
  `leapsStrike`), `RuleLeg` / `LEG_PRESENT` inapplicability, `ManagementQueueItem.ruleCode`,
  `pmccBadgeLabel` in `ManagementQueueRow`, `e2e/pmcc-alert-helpers.ts`.
- US-108: PMCC card (`LEAPS open · no short call`, `"{n}d to next decision"` from
  `pmccNextDecisionDte`).
- US-115 `sellPmccShortPosition` / `positions:sell-pmcc-short`; US-119
  `expirePmccShortPosition`; US-120 `closePmccPosition` / `positions:close-pmcc`,
  `PMCC_CLOSED` + `status = 'CLOSED'`.
- US-50/51/59 alert engine, queue and dismissal. No migration.

## Acceptance coverage audit

| Ref | Linear scenario → e2e test name                                                     | Areas     |
| --- | ----------------------------------------------------------------------------------- | --------- |
| S1  | A PMCC with no open short call raises a Management Queue alert                      | 2,4,5,7,8 |
| S2  | Selling a new short call resolves the alert                                         | 2,4,8     |
| S3  | Closing the PMCC resolves the alert                                                 | 4,5,8     |
| S4  | A dismissed alert stays dismissed until a short is sold, then can fire again        | 4,8       |
| S5  | A PMCC with an open short call raises no NO_SHORT_OPEN alert                        | 2,4,8     |
| S6  | A no-short PMCC sorts at the top of the positions list                              | 3,6,8     |
| S7  | Sorting does not depend on the alert's state                                        | 3,6,8     |
| S8  | Leave classic wheels unaffected                                                     | 2,3,4,6,8 |

Total: 8 scenarios, 8 named e2e cases.

## Implementation Areas

### 1. Export the rule→leg table (`RULE_LEG`)

Behaviour-preserving refactor of US-107's leg declaration, so the engine and the queue badge
read one table (research ADR "Export the rule→leg table").

**Files to create or modify:**

- `src/main/core/alerts.ts` — export `RuleLeg`; add `RULE_LEG`; drop `leg` from
  `RuleDefinition` and every `RULES` entry; filter via `RULE_LEG`.
- `src/main/core/alerts.test.ts` — `RULE_LEG` cases.

**Red — tests to write:**

- `alerts.test.ts` › `RULE_LEG`: `RULE_LEG.PMCC_LEAPS_ROLL_WINDOW === 'leaps'`; each of
  `EXPIRATION_IMMINENT`, `MANAGEMENT_WINDOW`, `PROFIT_TARGET`, `STRIKE_PROXIMITY`,
  `EARNINGS_PROXIMITY`, `COVERED_CALL_BREACH`, `PMCC_ASSIGNMENT_RISK` is `'short'`
  (`it.each` with literal expectations).
- Type test (`expectTypeOf`): `RULE_LEG` is assignable to `Record<RuleCode, RuleLeg>`, and
  a `Record` missing one code is not (`// @ts-expect-error` on a literal missing
  `PMCC_LEAPS_ROLL_WINDOW`).
- The existing US-107 applicability suite (`evaluatePosition — leg applicability`) and every
  property in `alerts.property.test.ts` stay green unchanged — they are the regression net.
- Property: no property — a constant table; its exhaustiveness is a compile-time check and
  its effect is already pinned by the US-107 applicability properties.

**Green — implementation:**

- `export type RuleLeg = 'short' | 'leaps'`;
  `export const RULE_LEG: Readonly<Record<RuleCode, RuleLeg>>` exactly as data-model
  § Type Design (without `NO_SHORT_OPEN` until Area 2).
- Remove `leg` from `RuleDefinition` and from each `RULES` entry.
- In `evaluatePosition`: `const applicable = RULES.filter((rule) => LEG_PRESENT[RULE_LEG[rule.code]](input))`.

**Refactor — cleanup to consider:**

- Update the registry header comment ("Each rule declares the leg it reads" → "`RULE_LEG`
  says which leg each rule reads"). Keep `LEG_PRESENT` module-private (Area 2 uses it in
  the same file). Check duplication and naming consistency.

**Acceptance criteria covered:** groundwork for S1 (badge) and S8 (wheel rules stay `short`).

### 2. Pure `NO_SHORT_OPEN` rule

**Files to create or modify:**

- `src/main/core/alerts.ts` — `RuleCode`, `RULE_LEG` entry, `ticker` on the input,
  `NoShortOpenInput`, `noShortOpenSummary`, `RULES` entry.
- `src/main/core/alerts.test.ts` — `makeInput` gains `ticker: 'XYZ'`; new describe block;
  update US-107's "evaluates only the LEAPS rule when the PMCC has no short call".
- `src/main/core/alerts.property.test.ts` — `input()` gains `ticker: 'XYZ'`; new properties;
  update US-107's applicability property.
- `src/main/services/evaluate-alerts.ts` — `toEvaluationInput` adds `ticker: row.ticker`
  (one line, so `pnpm typecheck` stays green; Area 4 tests it).

**Red — tests to write:**

- `alerts.test.ts` › `NO_SHORT_OPEN` (LEAPS-only input as US-107's `leapsOnlyInput`:
  `phase: 'PMCC_OPEN'`, `instrumentType: null`, short fields null, `ticker: 'XYZ'`,
  `leapsStrike: '80.0000'`, `leapsDte: 287`):
  - one match `{ ruleCode: 'NO_SHORT_OPEN', urgency: 'medium', summary: 'No short call open — the XYZ $80.00 LEAPS is uncovered.', quickAction: 'Review position' }`
    and no skips.
  - `leapsDte: null` → still the same `NO_SHORT_OPEN` match (rule does not read DTE); the
    only skip is US-107's `missing_leaps_dte`.
  - `leapsStrike: null` (and `'abc'`) → skip `{ ruleCode: 'NO_SHORT_OPEN', reason: 'missing_strike' }`,
    no match, no `$0.00` summary anywhere.
  - Short open: PMCC input with `instrumentType: 'CALL'`, `strike: '112.0000'`, `dte: 30`,
    with `leapsStrike: '80.0000'` **and** with `leapsStrike: null` → no `NO_SHORT_OPEN`
    match or skip (S5 at engine level).
  - Expired-but-unrecorded short: `instrumentType: 'CALL'`, `dte: -3` → no `NO_SHORT_OPEN`
    match or skip (research ADR "recorded open legs").
  - Wheels: `CSP_OPEN` / `CC_OPEN` (makeInput defaults) and a `CC_OPEN` input with
    `instrumentType: null` → no `NO_SHORT_OPEN` match or skip (S8; `leaps` leg absent).
  - Co-fire: LEAPS-only with `leapsDte: 30` → exactly two matches, `PMCC_LEAPS_ROLL_WINDOW`
    then `NO_SHORT_OPEN` (registry order), no skips.
  - `RULE_LEG.NO_SHORT_OPEN === 'leaps'`.
  - Update US-107's "evaluates only the LEAPS rule when the PMCC has no short call…" to
    "evaluates only the LEAPS-leg rules when the PMCC has no short call: the LEAPS window
    and NO_SHORT_OPEN, no skips" with both literal matches.
- `alerts.property.test.ts` (reuse `shortLegFields`, `leapsDteArb`, `nonPmccPhase`,
  `positiveMoney`; add `fc.option(fc.constantFrom('PUT', 'CALL'), { nil: null })` for
  `instrumentType`):
  - **Oracle:** for every input, `NO_SHORT_OPEN` matches ⇔
    `phase === 'PMCC_OPEN' && instrumentType === null && leapsStrike` is a positive money
    string (independent restatement from the story: "a PMCC with only the LEAPS open").
  - **Guard / mutual exclusion:** for every input, a `NO_SHORT_OPEN` match or skip never
    appears together with any match or skip whose `RULE_LEG` is `short`.
  - **Invariant (leg independence, extended):** US-107's "leaves every short-leg match and
    skip unchanged whatever the LEAPS fields hold" — its local `shortLeg` filter drops every
    code with `RULE_LEG[code] === 'leaps'` instead of only `PMCC_LEAPS_ROLL_WINDOW`; must
    still hold with `NO_SHORT_OPEN` present (it proves a null `leapsStrike` adds no skip
    while a short is open).
  - **Update** US-107's "evaluates no rule but PMCC_LEAPS_ROLL_WINDOW on a PMCC with no short
    call" → "evaluates no rule but the LEAPS-leg rules…": every code in `matches`/`skipped`
    has `RULE_LEG[code] === 'leaps'`.
  - **Invariant (summary bound):** for every LEAPS-only PMCC with a positive-money strike
    `s`, the summary equals `` `No short call open — the XYZ $${new Decimal(s).toFixed(2)} LEAPS is uncovered.` ``
    (independent formatting via `Decimal`, not `formatStrike`).

**Green — implementation:**

- `RuleCode` gains `'NO_SHORT_OPEN' // US-123`; `RULE_LEG.NO_SHORT_OPEN = 'leaps'`.
- `AlertEvaluationInput` gains `ticker: string` (comment: summary only — OQ 1).
- `export type NoShortOpenInput = Pick<AlertEvaluationInput, 'ticker' | 'leapsStrike'>`;
  `noShortOpenSummary(input: NoShortOpenInput)` builds the data-model § Rule string with
  `formatStrike`.
- Append the `RULES` entry after `PMCC_LEAPS_ROLL_WINDOW`: `urgency: 'medium'`,
  `missingData: (input) => LEG_PRESENT.short(input) || isNumeric(input.leapsStrike) ? null : MISSING_STRIKE`,
  `test: (input) => !LEG_PRESENT.short(input)`, `summary: noShortOpenSummary`.
- `toEvaluationInput` (`evaluate-alerts.ts`): `ticker: row.ticker`.
- Stress the new properties across ~5 seeds (quickstart), then delete the scratch setup.

**Refactor — cleanup to consider:**

- Registry header: name `NO_SHORT_OPEN` as the second LEAPS-leg rule and that it matches
  exactly when the short leg is absent. Reuse `formatStrike` / `isNumeric`; no new
  `MISSING_*` constant. No logging in core. Check the `Stryker disable` comment pattern if
  a mutant on the `missingData` short-check is equivalent (it is not: the leg-independence
  property kills it).

**Acceptance criteria covered:** S1 (summary, urgency, quick action), S5, S8 (engine).

### 3. Order an active no-short PMCC as DTE 0

**Files to create or modify:**

- `src/main/core/position-order.ts` — `status` on `PositionOrderInput`, `NO_SHORT_ORDER_DTE`,
  `orderDte`; header comment.
- `src/main/core/position-order.test.ts` — fixtures gain `status: 'ACTIVE'`; new cases;
  update the LEAPS-only case.
- `src/main/core/position-order.property.test.ts` — `item` arbitrary gains `status`; oracle
  updated.

**Red — tests to write:**

- `position-order.test.ts`:
  - Story example: `MSFT` wheel `dte: 7`, `ABC` PMCC legs `[LONG 287, SHORT 12]`, `XYZ`
    PMCC legs `[LONG 287]`, `AAPL` wheel `dte: null`, all `ACTIVE`, given in that order →
    `['XYZ', 'MSFT', 'ABC', 'AAPL']` (S6, S8 position).
  - Replace "orders a PMCC with only its LEAPS open by the LEAPS DTE, ahead of held shares"
    with "orders an active PMCC with only its LEAPS open as DTE 0, ahead of every dated
    row": expected `['XYZ', 'MSFT', 'AAPL', 'SHARES']`.
  - Boundary around 0: wheel `dte: -1` sorts before the idle PMCC, wheel `dte: 1` after it;
    a wheel at `dte: 0` listed **before** the PMCC keeps its place and one listed **after**
    keeps its place (stable tie, OQ 7).
  - Expired-unrecorded short: PMCC legs `[LONG 287, SHORT -3]` sorts before an idle PMCC
    (key `-3` < `0`).
  - Closed PMCC: `status: 'CLOSED'`, legs `[LONG 287]` keeps key 287 — sorts after a wheel
    at 30 DTE.
  - `pmccNextDecisionDte([{ side: 'LONG', dte: 333 }])` still `333` (card subline unchanged).
  - Type test: `{ dte: 1 }` without `status` is not a `PositionOrderInput`.
- `position-order.property.test.ts` — `item` draws `status` from
  `fc.constantFrom('ACTIVE', 'CLOSED')`; the oracle `orderDte` becomes "a wheel's `dte`; for
  an ACTIVE PMCC with no SHORT, the literal `0`; else `nextDecisionOracle(legs)`":
  - **Invariant/bound (existing, re-pointed):** dated keys non-decreasing, undated last —
    now against the updated oracle.
  - **Invariant:** every ACTIVE no-short PMCC precedes every row whose key is > 0, whatever
    its LEAPS DTE.
  - **Order independence:** the key does not depend on the LEAPS DTE of an ACTIVE no-short
    PMCC — changing it leaves the sorted id sequence unchanged.
  - Permutation and idempotence properties unchanged.

**Green — implementation:**

- Per data-model § Type Design: `import type { WheelStatus } from './types'`;
  `export const NO_SHORT_ORDER_DTE = 0`; `PositionOrderInput.status: WheelStatus` (required);
  `orderDte` returns `NO_SHORT_ORDER_DTE` when `item.pmcc && item.status === 'ACTIVE' &&`
  no leg has `side === 'SHORT'`, else the existing branches. `pmccNextDecisionDte` untouched.
- Header comment: "…or, while no short call is open on an active PMCC, as DTE 0: an idle
  LEAPS needs its next decision now [US-123]. The key knows nothing of alerts."

**Refactor — cleanup to consider:**

- `hasNoShort` vs reusing the `shorts.length > 0` filter inside `pmccNextDecisionDte`:
  extract one `shortsOf(legs)` helper if both read it. Keep the comparator stable. Check
  naming consistency.

**Acceptance criteria covered:** S6, S7 (no alert input exists), S8 (wheel keys unchanged).

### 4. Evaluation service: `NO_SHORT_OPEN` lifecycle on real PMCC events

**Files to create or modify:**

- `src/main/services/evaluate-alerts.ts` — DEBUG `pmcc_alert_legs_selected` in
  `loadPmccEvaluableRows`; module header names the new rule.
- `src/main/services/evaluate-alerts-pmcc.test.ts` — new `describe('evaluateAlerts — PMCC
  with no open short call (US-123)')`; restate two US-106/US-107 tests.
- `src/main/services/evaluate-alerts.test.ts` — wheel regression only if a fixture needs
  `ticker` (it builds rows through the DB, so probably none).

**Red — tests to write** (`TZ=America/New_York`; US-106's `seedBackground` — LEAPS $80
`2027-09-17`, short $110 `2026-10-16` — then `expirePmccShortPosition(db, PMCC_ID, { positionId: PMCC_ID }, { today: '2026-10-19' })`
for the no-short Background; `run` at `valuedAt('2026-10-19')` unless stated; LEAPS ≈ 333
DTE so US-107's window stays quiet):

- **Opens (S1):** one open row `{ rule_code: 'NO_SHORT_OPEN', urgency: 'medium', summary: 'No short call open — the XYZ $80.00 LEAPS is uncovered.', quick_action: 'Review position' }`,
  and it is the only open XYZ row. `listManagementQueue(db)` returns it with
  `phase: 'PMCC_OPEN'`, `ruleCode: 'NO_SHORT_OPEN'`.
- **Refresh in place:** a second run at `2026-10-20` keeps the same id and `triggered_at`.
- **Resolves on sale (S2):** `sellPmccShortPosition(db, PMCC_ID, { positionId: PMCC_ID, strike: 112, expiration: '2026-11-20', contracts: 1, fillPrice: 2.1, fillDate: '2026-10-20', fees: 0 }, { today: '2026-10-20' })`,
  run → the row is `resolved` with `resolved_at` set, no open `NO_SHORT_OPEN` row.
- **Resolves on close (S3):** `closePmccPosition(db, PMCC_ID, { positionId: PMCC_ID, salePricePerShare: 30, fillDate: '2026-10-20', fees: 0 }, { today: '2026-10-20' })`,
  run → row `resolved`; a later run creates no new row.
- **Dismissal (S4):** `dismissAlert`, run → stays `dismissed`, no open row (`suppressed`);
  sell (as above), run → the dismissed row is `resolved`; `expirePmccShortPosition` with
  `today: '2026-11-23'`, run at `2026-11-23` → a **new** open row with a different id;
  the old row stays `resolved`.
- **Dismissal gap (OQ 6, documents current behaviour):** dismiss; sell and expire with no
  run in between; run → no open row (the dismissal still suppresses). Name the test after
  the behaviour so a future change is deliberate.
- **Open short (S5):** US-106's `seedBackground` alone (short open, 18 DTE) → no
  `NO_SHORT_OPEN` row of any status and no `alert_rule_skipped` for it (spy logger).
- **Expired-but-unrecorded short:** `seedBackground`, run at `2026-10-19` (short at −3 DTE,
  no expiry leg) → no `NO_SHORT_OPEN` row.
- **Co-fire with the LEAPS window:** US-107's `seedWindowPmcc` + `expirePmccShortPosition`
  (`today: '2027-08-23'`), run at `valuedAt('2027-08-23')` → open `PMCC_LEAPS_ROLL_WINDOW`
  `LEAPS expires in 25 days…` and open `NO_SHORT_OPEN`, no other open XYZ row.
- **Held position keeps it:** an open `NO_SHORT_OPEN` row, then `bulkRead.fail = true` →
  row unchanged (`open`, same summary).
- **Wheel (S8):** a CSP assigned into `HOLDING_SHARES` (no CC) and a `CC_OPEN` wheel → no
  `NO_SHORT_OPEN` row for either, in the same batch as an alerting no-short PMCC (positive
  control).
- **DEBUG input log:** spy logger has `pmcc_alert_legs_selected` with
  `{ positionId: PMCC_ID, leapsLegId: <LEAPS id>, shortLegId: null }` for the no-short PMCC
  and the short's id when one is open.
- **Restate (research § Existing tests):** US-106 `excludes a PMCC whose short call was
  closed by %s…` → rename "resolves the short-leg alerts of a PMCC whose short call was
  closed by %s"; assert every row whose `RULE_LEG` is `short` is `resolved` and one
  `NO_SHORT_OPEN` row is `open`. US-107 S4 → expected open rows are the LEAPS row **and**
  the `NO_SHORT_OPEN` row (sorted by `rule_code`).

**Green — implementation:**

- The rule already flows through `loadPmccEvaluableRows` → `toEvaluationInput` (with Area
  2's `ticker`). Add in `loadPmccEvaluableRows`, after `pmccOpenLegs`:
  `logger.debug({ positionId: candidate.positionId, leapsLegId: long.id, shortLegId: short?.id ?? null }, 'pmcc_alert_legs_selected')`.
- Module header: "…PMCCs with an open LEAPS; the short-leg rules read the short, the LEAPS
  rules (`PMCC_LEAPS_ROLL_WINDOW`, `NO_SHORT_OPEN`) read the LEAPS".

**Refactor — cleanup to consider:**

- Share a `seedNoShortBackground(db)` helper inside the test file for the new describe
  block. Keep US-106/US-107 constants untouched. Check duplication and naming consistency.

**Acceptance criteria covered:** S1–S5, S8 (service lifecycle and dismissal).

### 5. Alert persistence: INFO events and an active-only queue

**Files to create or modify:**

- `src/main/services/alerts.ts` — `upsertOpenAlert` INFO `alert_opened`; `resolveStaleRows`
  INFO `alert_resolved` per row; `listManagementQueue` `AND p.status = 'ACTIVE'`.
- `src/main/services/alerts-logging.test.ts` — new (mocks `../logger`, so the main
  `alerts.test.ts` keeps the real logger).
- `src/main/services/alerts.test.ts` — queue filter cases.
- `src/main/ipc/alerts.test.ts` — envelope excludes a closed position's alert.

**Red — tests to write:**

- `alerts-logging.test.ts` (`vi.mock('../logger', …)` as `alert-defaults.test.ts` does):
  - insert of an `EXPIRATION_IMMINENT` / `high` match → `logger.info` called with
    `{ positionId, ruleCode: 'EXPIRATION_IMMINENT', urgency: 'high', alertId }` and
    `'alert_opened'`; an update or a suppressed upsert logs no `alert_opened`. (An existing
    rule code keeps this area free of Area 2; the events are rule-agnostic.)
  - `resolveAlertsNotIn` with an uncovered open row → `logger.info` with
    `{ alertId, positionId, ruleCode, from: 'open' }`, `'alert_resolved'`; a covered row logs
    nothing. `clearStaleDismissals` → same event with `from: 'dismissed'`.
- `alerts.test.ts` › `listManagementQueue`: seed an open alert on an ACTIVE position and one
  on a position updated to `status = 'CLOSED'` → only the active one is listed (positive
  control: the active row is present). Ordering cases unchanged.
- `ipc/alerts.test.ts`: `alerts:list` omits the closed position's alert.

**Green — implementation:**

- `upsertOpenAlert` insert branch: replace `logger.debug(…, 'alert_inserted')` with
  `logger.info({ positionId, ruleCode: match.ruleCode, urgency: match.urgency, alertId: id }, 'alert_opened')`.
- `resolveStaleRows`: inside the per-row update, `logger.info({ alertId: row.id, positionId: row.position_id, ruleCode: row.rule_code, from: fromStatus }, 'alert_resolved')`;
  keep the DEBUG count.
- `listManagementQueue` SQL: `WHERE a.status = 'open' AND p.status = 'ACTIVE'`; update its
  doc comment (contract `contracts/alerts-list.md`).

**Refactor — cleanup to consider:**

- `forEach` with two statements → keep it readable (a small `resolveRow` closure). Update
  the `dismissAlert` comment if it mentions the queue. Check naming consistency with the
  existing `alert_dismissed` INFO event.

**Acceptance criteria covered:** S3 (queue no longer lists the closed PMCC's alert); story
logging note.

### 6. Positions list: integration of the new order

**Requires:** Area 3 Green.

**Files to create or modify:**

- `src/main/services/list-positions.test.ts` — PMCC ordering cases.
- `src/renderer/src/lib/position-list-items.test.ts` — insert path.

**Red — tests to write:**

- `list-positions.test.ts` (existing `PMCC_NOW` fake clock): a PMCC made LEAPS-only with a
  `SHORT_CALL_EXPIRED` leg (`insertLegs` + `makePmccLeg`), a wheel at 10 DTE and a PMCC with
  its short at 32 DTE → `listPositions` tickers start with the LEAPS-only PMCC; its row's
  `pmcc.legs` is exactly `[{ side: 'LONG', dte: <LEAPS DTE literal>, … }]` (row data
  unchanged — S6 "still shows the LEAPS DTE").
- Same file: a PMCC closed through `closePmccPosition` is not moved to the top: it sorts by
  its LEAPS DTE among the returned rows (status gate).
- `position-list-items.test.ts`: `insertPositionListItem` of a wheel at 7 DTE into a cached
  list holding an ACTIVE LEAPS-only `PmccListItem` puts the wheel **after** the PMCC.

**Green — implementation:**

- None expected: both call sites pass `PositionListItem`, which carries `status`. Fix any
  fixture literal that typecheck flags.

**Refactor — cleanup to consider:**

- Check duplication and naming consistency; reuse the file's existing PMCC fixtures.

**Acceptance criteria covered:** S6, S7, S8 (service and renderer insert path).

### 7. Management Queue UI: badge and empty-state copy

**Requires:** Area 1 Green (`RULE_LEG`), Area 2 Green (`'NO_SHORT_OPEN'` in `RuleCode`).

**Files to create or modify:**

- `src/renderer/src/components/ManagementQueueRow.tsx`
- `src/renderer/src/components/ManagementQueueRow.test.tsx`
- `src/renderer/src/components/ManagementQueue.tsx`
- `src/renderer/src/components/ManagementQueue.test.tsx`

**Red — tests to write:**

- `ManagementQueueRow.test.tsx`: extend US-107's badge table with
  `{ ruleCode: 'NO_SHORT_OPEN', label: 'PMCC · LEAPS' }`. A `NO_SHORT_OPEN` item
  (`phase: 'PMCC_OPEN'`, `urgency: 'medium'`, summary
  `No short call open — the XYZ $80.00 LEAPS is uncovered.`) renders `XYZ`, `MED`,
  `PMCC · LEAPS` and the summary; `PMCC · short call` is absent (positive control: the badge
  renders). `Review position` sets `#/positions/<id>` (S1 quick action).
  US-106/US-107 labels unchanged (`PMCC_ASSIGNMENT_RISK` → `PMCC · short call`,
  `PMCC_LEAPS_ROLL_WINDOW` → `PMCC · LEAPS`).
- `ManagementQueue.test.tsx`: empty queue renders "No positions need attention right now"
  and "All active positions are outside the management window and below their alert
  thresholds."; the old "All active wheels…" text is absent.

**Green — implementation:**

- `ManagementQueueRow.tsx`: replace `pmccBadgeLabel` with
  `PMCC_LEG_LABEL: Record<RuleLeg, string>` and
  `label={item.phase === 'PMCC_OPEN' ? PMCC_LEG_LABEL[RULE_LEG[item.ruleCode]] : undefined}`
  (data-model § Type Design). Layout, tint, dot, 150px column unchanged — the
  `epic-09-pmcc-alerts.mdx` queue row: ticker over `UrgencyPill`, PMCC badge, summary, gold
  `Review position`, red `Dismiss`. No new sheet, overlay or highlight.
- `ManagementQueue.tsx`: second empty-state line → "All active positions are outside the
  management window and below their alert thresholds." (OQ 3).

**Refactor — cleanup to consider:**

- Remove the now-unused `RuleCode` type import if only `RULE_LEG` is needed. `wb-*` tokens
  only, no inline style. Check naming consistency.

**Acceptance criteria covered:** S1 (queue row, badge, quick action).

### 8. E2e Tests

**Requires:** all Green tasks.

**Files to create or modify:**

- `e2e/pmcc-no-short-alert.spec.ts` — new.
- `e2e/pmcc-assignment-risk-alert.spec.ts` — restate `A PMCC with no open short call is not
  evaluated` (research § Existing tests): assert `PMCC_ASSIGNMENT_RISK` and every other
  short-leg row resolved; `expectNoLeapsReference` ignores `NO_SHORT_OPEN` rows (it guards
  short-leg summaries only); add a positive control that the `NO_SHORT_OPEN` row is open.
- `e2e/pmcc-leaps-roll-window-alert.spec.ts` — S4 `A PMCC with only the LEAPS open is still
  evaluated for this rule`: open XYZ rows are the LEAPS row and the `NO_SHORT_OPEN` row.
- Reuse `launch` / `disposeHarness` / `queueRowWith` / `seedMsftCoveredCall`
  (`pmcc-alert-helpers`), `runAlertEvaluation` / `listManagementQueueItems` /
  `readAlertRows` / `dismissAlertViaQueue` / `QUEUE_ROW` / `cspAtDte` (`alert-helpers`),
  `recordEvent` (`pmcc-ledger-helpers`), `seedCsp` / `goToPositionsList` (`assignment-helpers`),
  `legDte` (`pmcc-card-readers`), `cardFor` (`position-card-helpers`), `localDate` /
  `localToday` (`dates`). Spec-local helpers: `createNoShortXyz(page)` (createPmccPosition +
  `recordEvent` `SHORT_CALL_EXPIRED`, quickstart), `sellShort(page, id)` (`window.api.sellPmccShort`),
  `activeCardTickers(page)` (`[data-testid="position-card"] [data-testid="position-ticker"]`
  texts in DOM order).

Run-day-relative dates (quickstart): LEAPS `$80` at `localDate(287)`, so only
`NO_SHORT_OPEN` fires for XYZ. Expected summaries are the Linear literal, never built with
the production helper: `No short call open — the XYZ $80.00 LEAPS is uncovered.`

**Red — tests to write** (one `it` per scenario; names mirror Linear):

- **S1** `A PMCC with no open short call raises a Management Queue alert`: evaluate; the
  queue row with the exact summary shows `MED` and `PMCC · LEAPS`; `readAlertRows` has it
  `open`/`medium`; clicking its `Review position` navigates to `#/positions/<xyzId>` and
  `[data-testid="position-detail"]` renders.
- **S2** `Selling a new short call resolves the alert`: open alert; `sellPmccShort` ($112,
  `localDate(30)`) → `ok`; evaluate; the row is `resolved`, no queue row has the summary.
- **S3** `Closing the PMCC resolves the alert`: open alert; `closePmcc` → `ok`; **without
  an evaluation**, `listManagementQueueItems` has no `NO_SHORT_OPEN` item for XYZ and the
  dashboard shows no row with the summary. (Then evaluate once: the stored row is
  `resolved` — the data follows the queue.)
- **S4** `A dismissed alert stays dismissed until a short is sold, then can fire again`:
  dismiss via the queue; evaluate → stored row `dismissed`, no queue row; sell a short and
  evaluate (dismissal cleared → `resolved`); `recordEvent` `SHORT_CALL_EXPIRED` for that
  short; evaluate → a new open `NO_SHORT_OPEN` row with a different id is in the queue.
- **S5** `A PMCC with an open short call raises no NO_SHORT_OPEN alert`: createPmccPosition
  with a $112 short at `localDate(30)`; evaluate; no `NO_SHORT_OPEN` row of any status for
  XYZ. Positive control: a sibling no-short PMCC (ticker `ABC`) gets one in the same run.
- **S6** `A no-short PMCC sorts at the top of the positions list`: MSFT CC at 7 DTE
  (`seedMsftCoveredCall(page, 7)`), ABC PMCC with its short at `localDate(12)`, XYZ no-short.
  `activeCardTickers` is `['XYZ', 'MSFT', 'ABC']`; XYZ's `L` leg DTE reads its LEAPS DTE
  (`287`), and the card shows `LEAPS open · no short call` (the shipped wording of
  "No short open", research § Starting point).
- **S7** `Sorting does not depend on the alert's state`: as S6, then evaluate, dismiss
  XYZ's alert via the queue, reload the list → `activeCardTickers` still starts with `XYZ`.
- **S8** `Leave classic wheels unaffected`: AAPL CSP assigned into `HOLDING_SHARES`
  (`seedCsp` + `window.api.assignPosition`), MSFT CC at 7 DTE and XYZ no-short; evaluate →
  no `NO_SHORT_OPEN` row for AAPL or MSFT (positive control: XYZ has one); the active order
  is `['XYZ', 'MSFT', 'AAPL']` (held shares stay last, as before).

**Green — implementation:**

- Fixture orchestration and assertions only. No hand-inserted alert rows, no clock or quote
  IPC; the fake market session stays closed; wait on locators, never sleep.

**Refactor — cleanup to consider:**

- Lift `createNoShortXyz` into `e2e/pmcc-alert-helpers.ts` only if the restated US-106 /
  US-107 specs use it verbatim. Each case seeds independently and disposes Electron and the
  temp DB. Run the regressions and gates in `quickstart.md`, then `/update-spec us-123`.

**Acceptance criteria covered:** S1–S8, one named case each.
