# US-123 — Flag a PMCC with no open short call — action-queue alert and top-of-list ordering — Tasks

Story: [OPT-29 / US-123](https://linear.app/optionswheel/issue/OPT-29/us-123-flag-a-pmcc-with-no-open-short-call-action-queue-alert-and-top)
(Linear is the authority for acceptance criteria). Plan: `plans/us-123/plan.md`.

## How to Use

- Check off tasks as they complete: change `[ ]` to `[x]`
- Tasks within each area run **sequentially**: Red → Green → Refactor
- Areas in the same layer run **in parallel** — dispatch separate agents for each
- Cross-area dependencies are noted inline; do not start a task until its dependency is checked off
- Vitest areas (1–7) need the Node ABI (`pnpm rebuild:node`); the e2e area needs the
  Electron ABI (`pnpm rebuild:electron`). Never run both kinds of agent at the same time
- Run Vitest with `TZ=America/New_York` (service fixtures are calendar-pinned)
- Expected summaries are literal strings from Linear, never built with the production helper:
  `No short call open — the XYZ $80.00 LEAPS is uncovered.`

---

## Layer 1 — Foundation (no dependencies)

> Three areas in three different files; start immediately and run in parallel.

### Area 1 — Export the rule→leg table (`RULE_LEG`)

- [x] **[Red]** Write failing tests — `src/main/core/alerts.test.ts`
  - Test cases:
    - `it.each`: `RULE_LEG.PMCC_LEAPS_ROLL_WINDOW` is `'leaps'`; `EXPIRATION_IMMINENT`,
      `MANAGEMENT_WINDOW`, `PROFIT_TARGET`, `STRIKE_PROXIMITY`, `EARNINGS_PROXIMITY`,
      `COVERED_CALL_BREACH`, `PMCC_ASSIGNMENT_RISK` are `'short'`
    - type test: `RULE_LEG` satisfies `Record<RuleCode, RuleLeg>`; a literal missing
      `PMCC_LEAPS_ROLL_WINDOW` fails (`// @ts-expect-error`)
    - US-107's `evaluatePosition — leg applicability` suite and every property in
      `alerts.property.test.ts` stay green unchanged (regression net)
  - Property cases: no property — a constant table; exhaustiveness is compile-time and its
    effect is pinned by US-107's applicability properties
  - Run `TZ=America/New_York pnpm exec vitest run src/main/core/alerts.test.ts` — all new tests must fail
- [x] **[Green]** Implement — `src/main/core/alerts.ts` _(depends on: Area 1 Red ✓)_
  - `export type RuleLeg = 'short' | 'leaps'`;
    `export const RULE_LEG: Readonly<Record<RuleCode, RuleLeg>>` (data-model § Type Design,
    without `NO_SHORT_OPEN` yet)
  - Remove `leg` from `RuleDefinition` and every `RULES` entry
  - `evaluatePosition`: `RULES.filter((rule) => LEG_PRESENT[RULE_LEG[rule.code]](input))`
  - Run the core files — all tests must pass
- [x] **[Refactor]** `/refactor` — `src/main/core/alerts.ts` _(depends on: Area 1 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Registry header: "`RULE_LEG` says which leg each rule reads"; `LEG_PRESENT` stays private
  - Run `pnpm test && pnpm lint && pnpm typecheck`

### Area 3 — Order an active no-short PMCC as DTE 0

- [x] **[Red]** Write failing tests — `src/main/core/position-order.test.ts`, `src/main/core/position-order.property.test.ts`
  - Test cases (all fixtures gain `status: 'ACTIVE'` unless stated):
    - story example: MSFT wheel 7, ABC PMCC `[LONG 287, SHORT 12]`, XYZ PMCC `[LONG 287]`,
      AAPL wheel `null` → `['XYZ', 'MSFT', 'ABC', 'AAPL']`
    - replace "orders a PMCC with only its LEAPS open by the LEAPS DTE, ahead of held shares"
      with "orders an active PMCC with only its LEAPS open as DTE 0, ahead of every dated row"
      → `['XYZ', 'MSFT', 'AAPL', 'SHARES']`
    - boundary: wheel `-1` before the idle PMCC, wheel `1` after; a wheel at `0` keeps its input
      position relative to the PMCC either way (stable tie)
    - expired-unrecorded short `[LONG 287, SHORT -3]` sorts before an idle PMCC
    - `status: 'CLOSED'`, `[LONG 287]` keeps key 287 (after a wheel at 30)
    - `pmccNextDecisionDte([{ side: 'LONG', dte: 333 }])` is still `333`
    - type test: `{ dte: 1 }` without `status` is not a `PositionOrderInput`
  - Property cases — `position-order.property.test.ts` (`item` draws
    `status` from `fc.constantFrom('ACTIVE', 'CLOSED')`; oracle restates literal `0` for an
    ACTIVE PMCC with no SHORT leg):
    - **Invariant/bound:** dated keys non-decreasing, undated last, against the updated oracle
    - **Invariant:** every ACTIVE no-short PMCC precedes every row whose key is > 0
    - **Order independence:** changing an ACTIVE no-short PMCC's LEAPS DTE leaves the sorted id
      sequence unchanged
    - permutation and idempotence properties unchanged
  - Run `pnpm exec vitest run src/main/core/position-order.test.ts src/main/core/position-order.property.test.ts` — all new tests must fail
- [x] **[Green]** Implement — `src/main/core/position-order.ts` _(depends on: Area 3 Red ✓)_
  - `import type { WheelStatus } from './types'`; `export const NO_SHORT_ORDER_DTE = 0`;
    `PositionOrderInput.status: WheelStatus` (required)
  - `orderDte`: wheel → `dte`; PMCC with `status === 'ACTIVE'` and no `side === 'SHORT'` leg →
    `NO_SHORT_ORDER_DTE`; else `pmccNextDecisionDte(legs)` (unchanged)
  - Header comment: an idle LEAPS on an active PMCC needs its next decision now; the key knows
    nothing of alerts [US-123]
  - Fix any `sortPositionsByDte` caller fixture that typecheck flags
  - Run the two files — all tests must pass
- [x] **[Refactor]** `/refactor` — `src/main/core/position-order.ts` _(depends on: Area 3 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - One `shortsOf(legs)` helper if both `hasNoShort` and `pmccNextDecisionDte` filter shorts;
    comparator stays stable
  - Run `pnpm test && pnpm lint && pnpm typecheck`

### Area 5 — Alert persistence: INFO events and an active-only queue

- [x] **[Red]** Write failing tests — `src/main/services/alerts-logging.test.ts` (new), `src/main/services/alerts.test.ts`, `src/main/ipc/alerts.test.ts`
  - Test cases:
    - `alerts-logging.test.ts` (`vi.mock('../logger', …)` as `alert-defaults.test.ts` does):
      inserting an `EXPIRATION_IMMINENT` / `high` match → `logger.info` with
      `{ positionId, ruleCode: 'EXPIRATION_IMMINENT', urgency: 'high', alertId }`, `'alert_opened'`;
      an update and a suppressed upsert log no `alert_opened`
    - `resolveAlertsNotIn` on an uncovered open row → `logger.info`
      `{ alertId, positionId, ruleCode, from: 'open' }`, `'alert_resolved'`; a covered row logs
      nothing; `clearStaleDismissals` → same event with `from: 'dismissed'`
    - `listManagementQueue`: open alert on an ACTIVE position and one on a position set to
      `status = 'CLOSED'` → only the active one listed (positive control: it is present);
      ordering cases unchanged
    - `alerts:list` envelope omits the closed position's alert
      _(Not added: `src/main/ipc/alerts.test.ts` mocks the service, so the filter is proven in `src/main/services/alerts.test.ts` and e2e S3 instead.)_
  - Run `pnpm exec vitest run src/main/services/alerts-logging.test.ts src/main/services/alerts.test.ts src/main/ipc/alerts.test.ts` — all new tests must fail
- [x] **[Green]** Implement — `src/main/services/alerts.ts` _(depends on: Area 5 Red ✓)_
  - `upsertOpenAlert` insert branch: DEBUG `alert_inserted` → INFO `alert_opened`
    `{ positionId, ruleCode, urgency, alertId }`
  - `resolveStaleRows`: INFO `alert_resolved` `{ alertId, positionId, ruleCode, from }` per row;
    keep the DEBUG count
  - `listManagementQueue` SQL: `WHERE a.status = 'open' AND p.status = 'ACTIVE'`; doc comment
    per `contracts/alerts-list.md`. Handler and preload unchanged
  - Run the three files — all tests must pass
- [x] **[Refactor]** `/refactor` — `src/main/services/alerts.ts` _(depends on: Area 5 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Small `resolveRow` closure if the per-row loop grows; event names consistent with
    `alert_dismissed`
  - Run `pnpm test && pnpm lint && pnpm typecheck`

---

## Layer 2 — New rule + list integration (depends on Layer 1)

> Area 2 needs `RULE_LEG` (Area 1); Area 6 needs the new order key (Area 3). Different files;
> run in parallel.

### Area 2 — Pure `NO_SHORT_OPEN` rule

**Requires:** Area 1 Green ✓

- [x] **[Red]** Write failing tests — `src/main/core/alerts.test.ts`, `src/main/core/alerts.property.test.ts` _(depends on: Area 1 Green ✓)_
  - `makeInput` and the property file's `input()` gain `ticker: 'XYZ'`
  - Test cases (`NO_SHORT_OPEN` describe block; LEAPS-only input `phase: 'PMCC_OPEN'`,
    `instrumentType: null`, short fields null, `leapsStrike: '80.0000'`, `leapsDte: 287`):
    - one match `{ ruleCode: 'NO_SHORT_OPEN', urgency: 'medium', summary: 'No short call open — the XYZ $80.00 LEAPS is uncovered.', quickAction: 'Review position' }`, no skips
    - `leapsDte: null` → same match; only skip is `PMCC_LEAPS_ROLL_WINDOW` `missing_leaps_dte`
    - `leapsStrike: null` and `'abc'` → skip `{ ruleCode: 'NO_SHORT_OPEN', reason: 'missing_strike' }`,
      no match, no `$0.00`
    - short open (`instrumentType: 'CALL'`, `strike: '112.0000'`, `dte: 30`) with `leapsStrike`
      `'80.0000'` and with `null` → no `NO_SHORT_OPEN` match or skip
    - expired-unrecorded short (`instrumentType: 'CALL'`, `dte: -3`) → no match or skip
    - `CSP_OPEN` / `CC_OPEN` defaults and `CC_OPEN` with `instrumentType: null` → no match or skip
    - co-fire `leapsDte: 30` → exactly `PMCC_LEAPS_ROLL_WINDOW` then `NO_SHORT_OPEN`, no skips
    - `RULE_LEG.NO_SHORT_OPEN === 'leaps'`
    - update US-107's "evaluates only the LEAPS rule when the PMCC has no short call…" →
      "evaluates only the LEAPS-leg rules…" with both literal matches
  - Property cases — `alerts.property.test.ts` (`instrumentType` from
    `fc.option(fc.constantFrom('PUT', 'CALL'), { nil: null })`; reuse `shortLegFields`,
    `leapsDteArb`, `nonPmccPhase`, `positiveMoney`):
    - **Oracle:** match ⇔ `phase === 'PMCC_OPEN' && instrumentType === null` && `leapsStrike`
      is a positive money string
    - **Guard / mutual exclusion:** a `NO_SHORT_OPEN` match or skip never appears with any
      match or skip whose `RULE_LEG` is `short`
    - **Leg independence (extended):** US-107's property filters out every `leaps`-leg code
      via `RULE_LEG`; still holds
    - **Update** US-107's "evaluates no rule but PMCC_LEAPS_ROLL_WINDOW…" → every code in
      `matches`/`skipped` has `RULE_LEG[code] === 'leaps'`
    - **Invariant (summary):** summary equals the template with `new Decimal(s).toFixed(2)`
  - Run `TZ=America/New_York pnpm exec vitest run src/main/core/alerts.test.ts src/main/core/alerts.property.test.ts` — all new tests must fail
- [x] **[Green]** Implement — `src/main/core/alerts.ts`, `src/main/services/evaluate-alerts.ts` _(depends on: Area 2 Red ✓)_
  - `RuleCode` + `'NO_SHORT_OPEN'`; `RULE_LEG.NO_SHORT_OPEN = 'leaps'`
  - `AlertEvaluationInput.ticker: string` (summary only — research OQ 1)
  - `NoShortOpenInput = Pick<AlertEvaluationInput, 'ticker' | 'leapsStrike'>`;
    `noShortOpenSummary` via `formatStrike`
  - `RULES` entry after `PMCC_LEAPS_ROLL_WINDOW`: `urgency: 'medium'`,
    `missingData: (i) => LEG_PRESENT.short(i) || isNumeric(i.leapsStrike) ? null : MISSING_STRIKE`,
    `test: (i) => !LEG_PRESENT.short(i)`
  - `toEvaluationInput`: `ticker: row.ticker` (one line, keeps typecheck green)
  - Stress the new properties: scratch `fc.configureGlobal({ numRuns: 500, seed, endOnFailure: true })`
    across ~5 seeds, then delete the setup file
  - Run the two core files — all tests must pass; `pnpm typecheck` clean
- [x] **[Refactor]** `/refactor` — `src/main/core/alerts.ts` _(depends on: Area 2 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Registry header names `NO_SHORT_OPEN` as the second LEAPS-leg rule; no new `MISSING_*`
    constant; no logging in core
  - Run `pnpm test && pnpm lint && pnpm typecheck`

### Area 6 — Positions list: integration of the new order

**Requires:** Area 3 Green ✓

- [x] **[Red]** Write failing tests — `src/main/services/list-positions.test.ts`, `src/renderer/src/lib/position-list-items.test.ts` _(depends on: Area 3 Green ✓)_
  - Test cases:
    - `listPositions` (`PMCC_NOW` fake clock): a PMCC made LEAPS-only with a
      `SHORT_CALL_EXPIRED` leg (`makePmccLeg` + `insertLegs`), a wheel at 10 DTE and a PMCC with
      its short at 32 DTE → the LEAPS-only PMCC is first; its `pmcc.legs` is exactly the LONG
      leg with its literal LEAPS DTE (row data unchanged)
    - a PMCC closed through `closePmccPosition` sorts by its LEAPS DTE, not first
    - `insertPositionListItem` of a wheel at 7 DTE into a list holding an ACTIVE LEAPS-only
      `PmccListItem` → the wheel lands after the PMCC
  - Run `TZ=America/New_York pnpm exec vitest run src/main/services/list-positions.test.ts src/renderer/src/lib/position-list-items.test.ts` — all new tests must fail
- [x] **[Green]** Implement _(depends on: Area 6 Red ✓)_
  - None expected: both call sites pass `PositionListItem`, which carries `status`. Fix any
    fixture literal typecheck flags
  - Run the two files — all tests must pass
- [x] **[Refactor]** `/refactor` _(depends on: Area 6 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Reuse the files' existing PMCC fixtures
  - Run `pnpm test && pnpm lint && pnpm typecheck`

---

## Layer 3 — Service lifecycle + queue UI (depends on Layer 2)

> Area 4 needs the rule (Area 2); Area 7 needs `RULE_LEG` with `NO_SHORT_OPEN` (Areas 1–2).
> Different files; run in parallel.

### Area 4 — Evaluation service: `NO_SHORT_OPEN` lifecycle on real PMCC events

**Requires:** Area 2 Green ✓

- [x] **[Red]** Write failing tests — `src/main/services/evaluate-alerts-pmcc.test.ts` (new `describe('evaluateAlerts — PMCC with no open short call (US-123)')`) _(depends on: Area 2 Green ✓)_
  - Background: US-106's `seedBackground` (LEAPS $80 `2027-09-17`, short $110 `2026-10-16`), then
    `expirePmccShortPosition(db, PMCC_ID, { positionId: PMCC_ID }, { today: '2026-10-19' })`;
    `run` at `valuedAt('2026-10-19')` (LEAPS ≈ 333 DTE, window quiet). Do not edit US-106 /
    US-107 constants; add a local `seedNoShortBackground(db)`
  - Test cases:
    - opens: one open row `NO_SHORT_OPEN` / `medium` / exact summary / `Review position`, the only
      open XYZ row; `listManagementQueue` returns it with `phase: 'PMCC_OPEN'`
    - refresh in place at `2026-10-20`: same id and `triggered_at`
    - sale: `sellPmccShortPosition(… { strike: 112, expiration: '2026-11-20', contracts: 1, fillPrice: 2.1, fillDate: '2026-10-20', fees: 0 }, { today: '2026-10-20' })`,
      run → `resolved`, `resolved_at` set
    - close: `closePmccPosition(… { salePricePerShare: 30, fillDate: '2026-10-20', fees: 0 }, { today: '2026-10-20' })`,
      run → `resolved`; a later run creates no row
    - dismissal: dismiss, run → `dismissed`; sell, run → `resolved`; expire with
      `today: '2026-11-23'`, run at `2026-11-23` → new open row, different id
    - dismissal gap (OQ 6): dismiss; sell and expire with no run between; run → no open row
      (test name states the current behaviour)
    - short open: `seedBackground` alone → no `NO_SHORT_OPEN` row, no `alert_rule_skipped` for it
    - expired-unrecorded short: `seedBackground`, run at `2026-10-19` → no `NO_SHORT_OPEN` row
    - co-fire: `seedWindowPmcc` + expire (`today: '2027-08-23'`), run → open LEAPS-window row
      `LEAPS expires in 25 days…` and open `NO_SHORT_OPEN`, nothing else open for XYZ
    - held: open row, then `bulkRead.fail = true` → row unchanged
    - wheel: CSP assigned into `HOLDING_SHARES` and a `CC_OPEN` wheel → no `NO_SHORT_OPEN` row,
      alongside an alerting no-short PMCC (positive control)
    - DEBUG `pmcc_alert_legs_selected` `{ positionId, leapsLegId, shortLegId: null }` (and the
      short's id when open)
    - restate US-106 `excludes a PMCC whose short call was closed by %s…` → "resolves the
      short-leg alerts…": every `short`-leg row `resolved`, one `NO_SHORT_OPEN` open
    - restate US-107 S4: open rows are the LEAPS row and the `NO_SHORT_OPEN` row
  - Run `TZ=America/New_York pnpm exec vitest run src/main/services/evaluate-alerts-pmcc.test.ts src/main/services/evaluate-alerts.test.ts` — all new tests must fail
- [x] **[Green]** Implement — `src/main/services/evaluate-alerts.ts` _(depends on: Area 4 Red ✓)_
  - `loadPmccEvaluableRows`: after `pmccOpenLegs`, `logger.debug({ positionId, leapsLegId: long.id, shortLegId: short?.id ?? null }, 'pmcc_alert_legs_selected')`
  - Module header: the LEAPS rules (`PMCC_LEAPS_ROLL_WINDOW`, `NO_SHORT_OPEN`) read the LEAPS
  - Run the two service files — all tests must pass
- [x] **[Refactor]** `/refactor` — `src/main/services/evaluate-alerts.ts` _(depends on: Area 4 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Run `pnpm test && pnpm lint && pnpm typecheck`

### Area 7 — Management Queue UI: badge and empty-state copy

**Requires:** Area 1 Green ✓, Area 2 Green ✓

- [x] **[Red]** Write failing tests — `src/renderer/src/components/ManagementQueueRow.test.tsx`, `src/renderer/src/components/ManagementQueue.test.tsx` _(depends on: Area 2 Green ✓)_
  - Test cases:
    - badge table gains `{ ruleCode: 'NO_SHORT_OPEN', label: 'PMCC · LEAPS' }`
    - a `NO_SHORT_OPEN` item (`phase: 'PMCC_OPEN'`, `urgency: 'medium'`, the literal summary)
      renders `XYZ`, `MED`, `PMCC · LEAPS`, the summary; `PMCC · short call` absent;
      `Review position` sets `#/positions/<id>`
    - US-106/US-107 labels unchanged
    - empty queue renders "No positions need attention right now" and "All active positions are
      outside the management window and below their alert thresholds."; "All active wheels…" absent
  - Run `pnpm exec vitest run src/renderer/src/components/ManagementQueueRow.test.tsx src/renderer/src/components/ManagementQueue.test.tsx` — all new tests must fail
- [x] **[Green]** Implement — `ManagementQueueRow.tsx`, `ManagementQueue.tsx` _(depends on: Area 7 Red ✓)_
  - Replace `pmccBadgeLabel` with `PMCC_LEG_LABEL: Record<RuleLeg, string>` and
    `PMCC_LEG_LABEL[RULE_LEG[item.ruleCode]]` for `PMCC_OPEN` items; layout unchanged
    (`epic-09-pmcc-alerts.mdx` queue row)
  - Empty-state second line → "All active positions are outside the management window and
    below their alert thresholds."
  - Run the two files — all tests must pass
- [x] **[Refactor]** `/refactor` _(depends on: Area 7 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Drop the unused `RuleCode` import; `wb-*` tokens only
  - Run `pnpm test && pnpm lint && pnpm typecheck`

---

## Layer 4 — E2E Tests

**Requires:** All Green tasks from previous layers ✓

### E2E Tests

- [x] **[Red]** Write failing e2e tests — `e2e/pmcc-no-short-alert.spec.ts` _(depends on: all Green tasks ✓)_
  - Helpers and fixtures per `plan.md` Area 8 and `quickstart.md`; LEAPS $80 at `localDate(287)`;
    spec-local `createNoShortXyz`, `sellShort`, `activeCardTickers`
  - One `it()` per Linear scenario — names mirror the scenario titles:
    - S1 → `it('A PMCC with no open short call raises a Management Queue alert')`
    - S2 → `it('Selling a new short call resolves the alert')`
    - S3 → `it('Closing the PMCC resolves the alert')`
    - S4 → `it('A dismissed alert stays dismissed until a short is sold, then can fire again')`
    - S5 → `it('A PMCC with an open short call raises no NO_SHORT_OPEN alert')`
    - S6 → `it('A no-short PMCC sorts at the top of the positions list')`
    - S7 → `it("Sorting does not depend on the alert's state")`
    - S8 → `it('Leave classic wheels unaffected')`
  - Restate the existing specs (research § Existing tests):
    `e2e/pmcc-assignment-risk-alert.spec.ts` "A PMCC with no open short call is not evaluated"
    (short-leg rows resolved; `expectNoLeapsReference` ignores `NO_SHORT_OPEN`; positive control
    that `NO_SHORT_OPEN` is open) and `e2e/pmcc-leaps-roll-window-alert.spec.ts` S4 (open XYZ
    rows are the LEAPS row and `NO_SHORT_OPEN`)
  - `pnpm rebuild:electron`, then run `pnpm test:e2e e2e/pmcc-no-short-alert.spec.ts` — new tests must fail
    only if a Green task is missing; otherwise confirm each assertion against a deliberately
    broken expectation before restoring it
- [x] **[Green]** Make e2e tests pass _(depends on: E2E Red ✓)_
  - Fixture orchestration only: no hand-inserted alert rows, no clock or quote IPC, wait on
    locators, never sleep
  - Run `pnpm test:e2e` — all tests must pass (incl. the two restated specs and the regression
    list in `quickstart.md`)
- [x] **[Refactor]** `/refactor` e2e tests _(depends on: E2E Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Lift `createNoShortXyz` into `e2e/pmcc-alert-helpers.ts` only if the restated specs use it
  - Then `/update-spec us-123`

---

## Completion Checklist

- [x] All Red tasks complete (tests written and failing for right reason)
- [x] Core-engine areas have property tests, or a stated "no property" reason (Areas 1, 2, 3)
- [x] All Green tasks complete (all tests passing)
- [x] All Refactor tasks complete (lint + typecheck clean)
- [x] E2E tests cover every AC (8 scenarios → 8 named cases)
- [x] The five pre-existing "nothing open on a LEAPS-only PMCC" assertions restated (research § Existing tests)
- [x] Logging review: INFO `alert_opened` / `alert_resolved`, DEBUG `pmcc_alert_legs_selected`, no PII
- [x] `pnpm test && pnpm lint && pnpm typecheck` — all clean
