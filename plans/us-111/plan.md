---
story: us-111
kind: feature
parent: null
topics: [pmcc, cost-basis, lifecycle, ipc-handlers, sheets, timeline]
status: planned
---

# Implementation Plan: US-111 — Handle PMCC short call assignment

## Summary

A PMCC with an open short call (or one past its expiration with no outcome recorded) gains a
`Record Assignment →` header action. It opens a 460 px sheet that lays out the assigned short,
the LEAPS with its intrinsic and extrinsic, and three settlements as a radio group: exercise the
LEAPS, sell the LEAPS and buy shares to deliver, or buy shares to deliver and keep the LEAPS. A
live result card shows the cash and the realized P&L (closing settlements) or the cycle net and
the cost basis after (cover-and-keep) before the trader confirms. Confirming writes, in one
transaction, a `SHORT_CALL_ASSIGNED` leg plus the settlement's legs (two new settlement roles,
`LEAPS_EXERCISED` and `ASSIGNMENT_COVER`, beside US-120's `LEAPS_CLOSE`), then either closes the
position in `PMCC_CLOSED` with a terminal snapshot carrying `final_pnl`, or keeps it `PMCC_OPEN`
with no short and a basis raised by the cover debit. Two pure engines do the work:
`assignPmccShort` (guards and rules) and `settlePmccAssignment` (every figure); the sheet's
preview calls the same functions. The US-109 timeline's assigned row loses its "settlement
recorded by US-111" placeholder. Done means the 23 e2e tests in `e2e/pmcc-assignment.spec.ts`
and the two alert-resolution tests pass, and the wheel call-away is unchanged.

## Supporting Documents

Read these before starting implementation:

- **User Story & Acceptance Criteria:** Linear [OPT-19](https://linear.app/optionswheel/issue/OPT-19) (`US-111`), including John's comment (the US-106 dependency note). Linear is the source; there is no story file.
- **Mockup:** `mockups/epic-09-pmcc-position-detail.mdx`: `AssignmentSheet` (line ~1685); presets `assignment` and `closed`.
- **Research & Design Decisions:** `plans/us-111/research.md`
- **Data Model & Type Design:** `plans/us-111/data-model.md`
- **API Contracts:** `plans/us-111/contracts/positions-assign-pmcc-short.md`
- **Quickstart & Verification:** `plans/us-111/quickstart.md`

Decisions that differ from or add to the story's Technical Notes (all in `research.md`; Linear was not edited):

- Realized P&L settles against the recomputed ledger's `basisTotal`, not the latest snapshot (US-126 exposure).
- Money crosses IPC as numbers.
- Cover-and-keep's debit and fee ride on the `SHORT_CALL_ASSIGNED` leg; the STOCK leg is a settlement leg.
- Two rules not in the AC: settlement date not in the future; the closing date not before the last recorded trade. Exercise with more LEAPS than shorts is rejected.
- The `Assignment date` future rule is checked before the expiration rule (the AC's `2027-08-25` row).

## Prerequisites

Already on `main`:

- US-101 PMCC positions and `SHORT_CALL_ASSIGNED`; US-103 `pmccLedgerFromLegs`, `projectPmccLedger`, `appendPmccSnapshot`, `currentShortCallLeg` (clears on `SHORT_CALL_ASSIGNED`).
- US-120 `PMCC_CLOSED`, `PmccSettlementLegRole`, `PmccTerminalTriggerEvent`, `settlePmccClose`, `closePmccPosition`, `ClosePmccSheet` (and its local `useLeapsSnapshot`), `ClosePmccSuccess`.
- US-119 `findOpenCycle`, `extendCycleNet`, `cycleDaysHeld`, `pmccShortCloseIssues`, `PmccRetireSuccess`, `pmccRetireContext`.
- US-115 `handleSellNextPmccShort`, `lastShortRetiredOn`.
- US-108 `pmccMaxIfCalled`, `shortExtrinsic`; US-109 `pmccTimeline`, `_test:pmcc-seed-position`, `e2e/pmcc-timeline-helpers.ts`; US-106 `e2e/pmcc-assignment-risk-alert.spec.ts`.
- US-6 STOCK legs and US-10 call-away (the wheel path that must stay unchanged).

Not blocking:

- **US-118.** Owns `pmccActionsFor`. Until it lands, `Record Assignment →` goes in `PositionDetailActions`; US-118 folds `record-pmcc-assignment-btn` into its map.
- **US-123.** Its "LEAPS open · no short call" alert fires after cover-and-keep; nothing here depends on it.
- **US-126 (OPT-31).** Not fixed here; see research.

No migration.

## Implementation Areas

### 1. Vocabulary — settlement roles, assignment triggers, settlement map, labels

**Files to create or modify:**

- `src/main/core/types.ts`: add `LEAPS_EXERCISED`, `ASSIGNMENT_COVER` to `LegRole` and `PMCC_LEG_ROLE_VALUES`; add `PMCC_SETTLEMENT_ROLE_VALUES`; derive `PmccSettlementLegRole` from it; rewrite `isPmccBasisLegRole` set-based; add `isPmccSettlementLegRole`.
- `src/main/core/types.test.ts`
- `src/main/schemas.ts`: add `PMCC_ASSIGNMENT_CLOSED`, `PMCC_SHORT_ASSIGNED` to `PmccTriggerEvent`; widen `PmccTerminalTriggerEvent`; add `PmccAssignmentSettlement` and `PMCC_ASSIGNMENT_SETTLEMENT`.
- `src/main/schemas.test.ts`
- `src/renderer/src/lib/phase.ts` and `phase.test.ts`: `LEG_ROLE_LABEL` entries (data-model § 1).
- `src/renderer/src/api/positions.ts`: mirror any renderer `LegRole` union.

**Red — tests to write:**

- `isPmccLegRole` is `true` and `isPmccBasisLegRole` is `false` for each of `LEAPS_CLOSE`, `LEAPS_EXERCISED`, `ASSIGNMENT_COVER`; `isPmccSettlementLegRole` is `true` for exactly those three.
- `isPmccBasisLegRole` stays `true` for `LEAPS_OPEN` and the four `SHORT_CALL_*` roles, and `false` for wheel roles (`ASSIGN`, `CALLED_AWAY`).
- `PmccTriggerEvent.options` contains both new triggers once each.
- `PMCC_ASSIGNMENT_SETTLEMENT.EXERCISE` is `{ closes: true, phase: 'PMCC_CLOSED', triggerEvent: 'PMCC_ASSIGNMENT_CLOSED', leapsRole: 'LEAPS_EXERCISED' }`; `SELL_AND_COVER` has `leapsRole: 'LEAPS_CLOSE'`; `COVER_AND_KEEP` is `{ closes: false, phase: 'PMCC_OPEN', triggerEvent: 'PMCC_SHORT_ASSIGNED', leapsRole: null }`.
- `LEG_ROLE_LABEL.LEAPS_EXERCISED` is `'LEAPS exercised'`, `.ASSIGNMENT_COVER` `'Shares bought to deliver'`, `.SHORT_CALL_ASSIGNED` `'Short call assigned'`.
- Type-level (`expectTypeOf`): `PmccSettlementLegRole` is the three-role union; `PmccBasisLegRole` excludes all three; `PmccTerminalTriggerEvent` is `'PMCC_LEAPS_CLOSED' | 'PMCC_ASSIGNMENT_CLOSED'`.
- Properties: none — vocabulary only.

**Green — implementation:**

- Types per data-model § Type Design. `PMCC_LEG_SIDE` keeps `Record<PmccBasisLegRole, …>` and needs no entry for the new roles; `pnpm typecheck` finds any other exhaustive map over `LegRole` / `PmccLegRole`.

**Refactor — cleanup to consider:**

- Make `PMCC_SETTLEMENT_ROLES` the only place the settlement roles are named; remove the `!== 'LEAPS_CLOSE'` literal.

**Acceptance criteria covered:**

- Groundwork for "Exercise the LEAPS to deliver", "Sell the LEAPS and buy shares to deliver", "Buy shares to deliver and keep the LEAPS".

### 2. Core engine — `settlePmccAssignment`

**Files to create or modify:**

- `src/main/core/costbasis.ts`: add `settlePmccAssignment`, `PmccAssignmentSettlementInput`, `PmccAssignmentSettlementResult`, `LeapsMark`.
- `src/main/core/costbasis.test.ts`
- `src/main/core/costbasis.property.test.ts`

**Red — tests to write.** Every expected value is a literal from `data-model.md` § 7.

- Exercise, XYZ (fees 0, mark 37.20 / 121.40): `exerciseCost '8500.0000'`, `deliveryCash '11800.0000'`, `settlementCash '3300.0000'`, `realizedPnl '2645.0000'`, `extrinsicForfeited '80.0000'`; with `leapsMark: null`, `extrinsicForfeited` is `null` and the rest is unchanged.
- Sell and cover (37.20 / 121.40): `saleProceeds '3720.0000'`, `shareCost '12140.0000'`, `deliveryCash '11800.0000'`, `settlementCash '3380.0000'`, `realizedPnl '2725.0000'`, `extrinsicCaptured '80.0000'`.
- Sell and cover with LEAPS fee 0.65 and share fee 1.00: `fees '1.6500'`, `settlementCash '3378.3500'`, `realizedPnl '2723.3500'`.
- Cover and keep (121.40): `shareCost '12140.0000'`, `deliveryCash '11800.0000'`, `coverCost '340.0000'`, `coverPerShare '3.4000'`, `coverDirection 'debit'`, `contribution { side: 'SHORT', cashPerShare: '3.4000', contracts: 1, fees: '0.0000' }`.
- Cover below strike (117.50): `coverCost '-50.0000'`, `coverPerShare '-0.5000'`, `coverDirection 'credit'`.
- Cover at the strike (118.00): `coverPerShare '0.0000'`, `coverDirection 'even'`.
- Loss case (exercise, $80 LEAPS, $99 short, basis 1965): `settlementCash '1900.0000'`, `realizedPnl '-65.0000'`.
- Rounding: cover-and-keep share `118.0001` (the money4 of 118.00005 under `ROUND_HALF_UP`): `coverPerShare '0.0001'`, `coverCost '0.0100'`.
- `shortContracts` `0`, `1.5`, `-1` and a non-numeric price each throw `RangeError`.

**Property** (`costbasis.property.test.ts`; 4-dp decimal arbitraries, contracts 1–50):

- **Oracle (max if called).** For `EXERCISE` with fees 0, `realizedPnl` equals `pmccMaxIfCalled({ shortStrike, leapsStrike, basisPerShare: basisTotal ÷ (100 × S), shortContracts: S })`'s total.
- **Extrinsic captured.** With `leapsContracts = shortContracts` and all fees 0, `realizedPnl(SELL_AND_COVER) − realizedPnl(EXERCISE)` equals `extrinsicCaptured` exactly.
- **Reconciliation.** For both closing settlements, `realizedPnl = settlementCash − basisTotal` and `settlementCash` equals the signed sum of its cash lines minus fees.
- **Scale invariance.** Multiplying every contract count and the basis by k multiplies every dollar figure by k and leaves `coverPerShare` unchanged.
- **Monotonicity.** Closing `realizedPnl` is non-increasing in every fee and in the share price, non-decreasing in the sale price; `coverPerShare` is strictly increasing in the share price.
- **Contribution agreement.** For `COVER_AND_KEEP`, `contributionDollars(result.contribution) = coverCost + shareFees`.

**Green — implementation:**

- One function switching on `settlement`, with a generic `Extract` return type (data-model § 2.3). Shares via `sharesFromContracts`; `Decimal`; every output through `money4`. `extrinsicForfeited` reuses `shortExtrinsic`'s formula (`mid − max(0, underlying − strike)`) times shares.
- No I/O, no logging.

**Refactor — cleanup to consider:**

- If `settlePmccClose` and the sell-and-cover branch both compute `proceeds − fees − basisTotal`, extract a private `realizedAgainstBasis(cash, basisTotal)`.

**Acceptance criteria covered:**

- Engine half of the three settlement scenarios, "The realized figures reconcile to the cost basis", "An assignment at a loss is shown as one".

### 3. Core engine — assignment rules

**Files to create or modify:**

- `src/main/core/pmcc-rules.ts`: add `PmccAssignmentField`, `PmccAssignmentValues`, `pmccAssignmentIssues`, `pmccClosingDate`, `NO_OPEN_SHORT_TO_ASSIGN` and the message constants (`ASSIGNMENT_DATE_IN_FUTURE`, `SETTLEMENT_DATE_IN_FUTURE`, `LEAPS_SALE_PRICE_NOT_POSITIVE`, `SHARE_PRICE_NOT_POSITIVE`).
- `src/main/core/pmcc-rules.test.ts`
- `src/main/core/pmcc-rules.property.test.ts`

**Red — tests to write.** Fixture: XYZ open short (118 · 2027-08-20 · 1 · sold 2027-07-23), 1 LEAPS, last trade 2027-07-23, today 2027-08-24.

- Valid inputs for each settlement give `[]`.
- Outline rows, each the first and only issue:
  - assignment `2027-07-22` → `assignmentDate` / `assignment_before_open` / `Assignment date cannot be before the short call was sold (2027-07-23)`;
  - `2027-08-21` → `assignment_after_expiration` / `Assignment date cannot be after the expiration (2027-08-20)`;
  - `2027-08-25` → `cannot_be_future` / `Assignment date cannot be in the future` (also past the expiration: the future issue comes first);
  - settlement `2027-08-19` (assignment `2027-08-20`) → `settlementDate` / `before_assignment` / `Settlement date cannot be before the assignment date`;
  - sale `0.0000` → `salePricePerShare` / `must_be_positive` / `LEAPS sale price must be greater than zero`;
  - share `0.0000` → `sharePricePerShare` / `must_be_positive` / `Share purchase price must be greater than zero`.
- Boundaries accepted: assignment `2027-07-23`, `2027-08-20`, `2027-08-11`; settlement = assignment; settlement = today.
- Settlement `2027-08-25` → `cannot_be_future` / `Settlement date cannot be in the future`.
- Last trade `2027-08-01`, sell-and-cover settled `2027-07-30` → `settlementDate` / `before_last_trade` / `Settlement date cannot be before the last recorded trade (2027-08-01)`; exercise on `2027-07-30` → the same on `assignmentDate` with `Assignment date …`.
- Fees `-1` on either fee → `must_be_non_negative` / `Fees cannot be negative.`.
- Exercise with 1 LEAPS / 2 short → `settlement` / `leaps_cannot_cover` / `1 LEAPS contract cannot deliver 200 shares — sell and cover, or cover from the market`; 2 / 3 → `2 LEAPS contracts cannot deliver 300 shares — …`; sell-and-cover and cover-and-keep with 1 / 2 give `[]`.
- Exercise with 2 LEAPS / 1 short → `exercise_leaves_leaps_open` / `Exercising 1 of 2 LEAPS contracts would leave 1 open — sell and cover, or cover from the market`.
- A price left `undefined` (not yet typed) gives no price issue; the exercise ignores the sale and share prices and the settlement date.
- `pmccClosingDate` returns the assignment date for `EXERCISE`, the settlement date otherwise.

**Property:**

- **Guard.** For any dates in a 120-day window, the assignment issue set is non-empty exactly when the assignment date is outside `[short fill, min(expiration, today)]`.
- **Order.** Every issue's field is in `PmccAssignmentField`, and at most one issue per field is produced for the date fields.
- **Settlement independence.** The assignment-date issues are the same for all three settlements.
- **Contract rule.** For `EXERCISE`, a contract issue exists exactly when `leapsContracts ≠ shortContracts`; for the other two, never.

**Green — implementation:**

- `issueIf` chain in the order of data-model § 5; ISO dates compare as strings; prices via `Decimal`.

**Refactor — cleanup to consider:**

- Share the before-sale / after-expiration message builder with `pmccShortCloseIssues` if the shapes match exactly; keep the different ordering explicit.

**Acceptance criteria covered:**

- "Reject invalid settlement input" (all six rows), "Reject exercise when the LEAPS cannot cover the short", "Early assignment is recorded on the day it happened" (accepted bound).

### 4. Core engine — `assignPmccShort`

**Files to create or modify:**

- `src/main/core/lifecycle.ts`: add `AssignPmccShortInput`, `AssignPmccShortAccepted`, `assignPmccShort`.
- `src/main/core/lifecycle.test.ts`
- `src/main/core/lifecycle.property.test.ts`

**Red — tests to write:**

- XYZ exercise on `2027-08-20` → `{ settlement: 'EXERCISE', phase: 'PMCC_CLOSED', closes: true, closingDate: '2027-08-20' }`; sell-and-cover settled `2027-08-23` → `closingDate '2027-08-23'`; cover-and-keep → `{ phase: 'PMCC_OPEN', closes: false, closingDate: '2027-08-23' }`.
- `openShort: null` → throws `ValidationError('__root__', 'no_open_short_call', 'This PMCC has no open short call to assign.')`.
- `currentPhase: 'PMCC_CLOSED'` and `'CC_OPEN'` → `__phase__` / `invalid_phase`.
- Phase is checked before the short, the short before the rules (a closed PMCC with no short and a bad date throws `invalid_phase`).
- Each rule from Area 3 surfaces as the thrown `ValidationError` with the same field, code and message.

**Property:**

- **Agreement with the rule list.** `assignPmccShort` throws exactly when `pmccAssignmentIssues` is non-empty (open phase, short present), and the thrown error is the list's first issue.
- **Outcome.** When accepted, `closes` and `phase` equal `PMCC_ASSIGNMENT_SETTLEMENT[settlement]`, and `closingDate` equals `pmccClosingDate`.

**Green — implementation:**

- `requirePmccOpenPhase` → `requireOpenShort(openShort, NO_OPEN_SHORT_TO_ASSIGN)` → `throwIssue(first)` → map lookup.

**Refactor — cleanup to consider:**

- None expected; keep it beside `closePmccLeaps`.

**Acceptance criteria covered:**

- "Reject when no short call is open"; the phase half of the three settlement scenarios.

### 5. Ledger and snapshot writer — settlement legs, cover on the assigned leg, assignment triggers

**Files to create or modify:**

- `src/main/services/pmcc-ledger.ts`: no logic change expected beyond the types; `appendPmccSnapshot`'s terminal typing widens through `PmccTerminalTriggerEvent`.
- `src/main/services/pmcc-ledger.test.ts`

**Red — tests to write:**

- A `LEAPS_EXERCISED` leg and an `ASSIGNMENT_COVER` leg each contribute nothing: `pmccLedgerFromLegs` of the XYZ Background plus either reads basis `6.5500`, and no `warn` for an unknown role is logged.
- XYZ Background + `SHORT_CALL_ASSIGNED` `ASSIGN` premium 0 → basis `6.5500`; + `SHORT_CALL_ASSIGNED` `BUY` 3.40 → basis `9.9500`, credits `12.5500`, effective `94.9500`; + `SELL` 0.50 → basis `6.0500`.
- After any `SHORT_CALL_ASSIGNED`, `currentShortCallLeg` is `null`, `pmccOpenLegs(...).short` is `null`, `lastShortRetiredOn` is its fill date; `currentLeapsLeg` is unchanged after `LEAPS_EXERCISED` (US-120's rule: open legs unchanged after close).
- `appendPmccSnapshot(db, id, { triggerEvent: 'PMCC_ASSIGNMENT_CLOSED', eventDate: '2027-08-23', now, finalPnl: '2725.0000' })` writes `final_pnl '2725.0000'`; `'PMCC_SHORT_ASSIGNED'` writes `final_pnl NULL`. Type-level: `finalPnl` is required for the first and rejected for the second.

**Property:** covered by Area 6's timeline oracle (ledger short credits = cycle nets), which now generates assigned legs with covers.

**Green — implementation:**

- Area 1's set-based `isPmccBasisLegRole` should make these pass; fix only what fails.

**Refactor — cleanup to consider:**

- None.

**Acceptance criteria covered:**

- "Buy shares to deliver and keep the LEAPS" (basis after, `LEAPS open · no short call`), "A failed save leaves the position untouched" (basis read from legs).

### 6. Timeline — settled assigned row, exercised LEAPS row, share cover filtered

**Files to create or modify:**

- `src/main/core/pmcc-timeline-types.ts`: `PmccShortEnd` `ASSIGNED` gains `cover: PmccNet | null`; `LEAPS_CLOSE` event and `PmccLeapsRow` `CLOSE` gain `disposal: 'SOLD' | 'EXERCISED'`.
- `src/main/core/pmcc-timeline.ts`: `endCash` passes `cover` through for `ASSIGNED`; `applyLeapsClose` carries `disposal`.
- `src/main/core/pmcc-timeline.test.ts`, `src/main/core/pmcc-timeline.property.test.ts` (arbitraries generate `ASSIGNED` ends with covers and `EXERCISED` closes).
- `src/main/services/pmcc-timeline.ts`: `SHORT_CALL_ASSIGNED` → `SHORT_END ASSIGNED` with `cover = isZero(contribution) ? null : rollNet(contribution, …)`; `LEAPS_EXERCISED` → `LEAPS_CLOSE` with `disposal 'EXERCISED'`, price from `fill_price`; `ASSIGNMENT_COVER` → no event (never `UNKNOWN`).
- `src/main/services/pmcc-timeline.test.ts`
- `src/renderer/src/lib/pmcc-timeline-rows.ts` and `.test.ts`: `terminalAmounts` `ASSIGNED`; `leapsEventLabel` `CLOSE` by disposal.
- `e2e/pmcc-leg-timeline.spec.ts:286`: update the asserted placeholder.

**Red — tests to write:**

- Service: XYZ + closing `SHORT_CALL_ASSIGNED` → cycle 9 `END` row `{ outcome: 'ASSIGNED', cover: null }`; + `BUY 3.40` → `cover { direction: 'debit', perShare: '3.4000', total: '340.0000' }` and cycle 9 net `{ direction: 'debit', perShare: '1.4500', total: '145.0000' }`.
- Service: an `ASSIGNMENT_COVER` leg yields no event and no `UNKNOWN` row; a `LEAPS_EXERCISED` leg yields a LEAPS `CLOSE` row with `disposal 'EXERCISED'`, price `85.0000`.
- Core: early assignment dated `2027-08-11` → cycle 9 `daysHeld 19`.
- Renderer: `rowAmounts` of `ASSIGNED` with `cover: null` → `{ price: '— (assigned)', total: 'delivered at $118.00' }`; with a debit → `{ price: 'cover debit $3.40', total: '−$340.00' }`; with a credit → `{ price: 'cover credit $0.50', total: '+$50.00' }`; `leapsEventLabel` → `Exercised` / `Sold to close`. The string `settlement recorded by US-111` no longer appears anywhere in `src/`.

**Property** (extend the existing `pmcc-timeline.property.test.ts`):

- **Oracle (still).** Realized, open and unattributed short nets equal the ledger's short credits with assigned covers in the history.
- **Exercise invariance.** Ending the history with a `LEAPS_EXERCISED` close (as with the existing sale invariance) adds one `CLOSE` row and moves nothing else.
- **Guard.** No generated history yields an `UNKNOWN` row for a PMCC role.

**Green — implementation:**

- Per the research ADR "Timeline". `rollNet` already gives the signed net from a contribution.

**Refactor — cleanup to consider:**

- Name the `ASSIGNMENT_COVER` filter after the settlement-detail concept (`isTimelineSilentLeg`) so a later role can join it.

**Acceptance criteria covered:**

- "Early assignment is recorded on the day it happened" (days held 19); the timeline half of the exercise and cover-and-keep scenarios.

### 7. Service — `assignPmccShortPosition`

**Files to create or modify:**

- `src/main/services/assign-pmcc-short-position.ts`: new.
- `src/main/services/assign-pmcc-short-position.test.ts`: new; in-memory DB through the migrations, XYZ seeded with `seedPmccPosition` (`src/main/services/test-pmcc-seed.ts`), today `2027-08-24`.
- `src/main/schemas.ts`: `AssignPmccShortPayloadSchema` (discriminated union), `AssignPmccShortPayload`, `AssignPmccShortPositionResult`.

**Red — tests to write:**

- **Exercise** `{ settlement: 'EXERCISE', assignmentDate: '2027-08-20' }`: exactly two new legs — `SHORT_CALL_ASSIGNED` / `ASSIGN` / `CALL` / `118.0000` / `2027-08-20` / 1 / premium `0.0000` / `fill_price 118.0000` / fill `2027-08-20` / fees `0.0000`, and `LEAPS_EXERCISED` / `EXERCISE` / `CALL` / `85.0000` / `2028-01-21` / 1 / `0.0000` / `fill_price 85.0000` / `2027-08-20`; the position `PMCC_CLOSED` / `CLOSED` / `2027-08-20`; one snapshot `PMCC_ASSIGNMENT_CLOSED`, `basis_per_share '6.5500'`, `final_pnl '2645.0000'`.
- **Sell and cover** (37.2, 121.4, `2027-08-23`): three legs — the assigned short (fill `2027-08-20`), `LEAPS_CLOSE` / `SELL` / `37.2000` / `2027-08-23`, `ASSIGNMENT_COVER` / `BUY` / `STOCK` / strike `118.0000` / exp `2027-08-20` / 1 / premium `0.0000` / `fill_price 121.4000` / `2027-08-23`; position closed `2027-08-23`; `final_pnl '2725.0000'`. Assert explicitly that `final_pnl` is not `'2645.0000'`.
- **Cover and keep** (121.4, `2027-08-23`): two legs — `SHORT_CALL_ASSIGNED` / `BUY` / premium `3.4000`, `ASSIGNMENT_COVER` fees `0.0000`; positions row unchanged (`PMCC_OPEN`, `ACTIVE`, `closed_date NULL`); one snapshot `PMCC_SHORT_ASSIGNED`, `basis_per_share '9.9500'`, `final_pnl NULL`; `pmccOpenLegs(...).short` is `null`; result `ledger.basisPerShare '9.9500'`, `ledgerBefore.basisPerShare '6.5500'`.
- **Cover fee** (share fee 1.00): the assigned leg's `fees '1.0000'`, the STOCK leg's `'0.0000'`, basis `9.9600`.
- **Agreement.** `legContribution(assignedLeg)` deep-equals `figures.contribution` (cover-and-keep).
- **Defaults.** With no dates and today `2027-08-24`, assignment = `2027-08-20` (the expiration) and settlement = assignment; with today `2027-08-15` (short not yet expired) the default is `2027-08-15`. Fees default `0.0000`.
- **Early assignment** `2027-08-11`, exercise: accepted, closes `2027-08-11`.
- **Rejections**, each leaving leg count, snapshot count and the position row unchanged, with INFO `pmcc_assignment_rejected { positionId, field, code }`: no open short (`LEAPS_ONLY`-style seed) → `no_open_short_call`; closed PMCC → `invalid_phase`; wheel → `invalid_phase`; unknown id → `not_found`; 1 LEAPS / 2 short exercise → `leaps_cannot_cover`.
- **Expired, unrecorded short** (today `2027-08-24`, short expired `2027-08-20`): accepted.
- **Storage failure.** A `BEFORE INSERT ON cost_basis_snapshots … RAISE(ABORT)` trigger: for each settlement the call throws; afterwards no new legs, phase `PMCC_OPEN` / `ACTIVE`, `closed_date NULL`, `currentShortCallLeg` non-null, basis `6.5500`.
- **Logging.** INFO `pmcc_assignment_recorded` with `{ positionId, ticker: 'XYZ', settlement, assignmentDate, closingDate, realizedPnl: '2725.0000' }` (sell-and-cover) and `coverPerShare: '3.4000'` (cover-and-keep).

**Green — implementation:**

- Signature: `assignPmccShortPosition(db, positionId, payload, { today, now = new Date().toISOString() })`.
- Steps:
  1. `loadPmccRollContext(db, positionId)` → `{ detail, openLegs }`.
  2. Defaults and money4 of every number.
  3. Inside `logPmccRollRejection(positionId, 'pmcc_assignment_rejected', …)`: `assignPmccShort({ currentPhase, openShort: openLegs.short, leapsContracts: openLegs.long.contracts, lastTradeDate: latestFillDate(detail.legs), today, … })`.
  4. `ledger = detail.pmccLedger` (recomputed from legs); `figures = settlePmccAssignment(...)` with `basisTotal: ledger.basisTotal` and `leapsMark: null`.
  5. One `db.transaction`: `insertLegRow` for the assigned leg (data-model § 3.1), then each settlement leg (§ 3.2); if `accepted.closes`, `UPDATE positions …`; `appendPmccSnapshot` last with the trigger from `PMCC_ASSIGNMENT_SETTLEMENT` and `finalPnl: figures.realizedPnl` when terminal.
  6. INFO log; DEBUG checkpoints.
- Leg builders as small pure functions in the service file (`assignedShortLeg`, `settlementLegs`), fed by the map's `leapsRole`.

**Refactor — cleanup to consider:**

- Keep the service under ~150 lines; move the leg builders to `src/main/services/pmcc-assignment-legs.ts` if it grows.

**Acceptance criteria covered:**

- Service half of the three settlement scenarios, "Reject when no short call is open", "Reject exercise when the LEAPS cannot cover the short", "A failed save leaves the position untouched", "Early assignment …".

### 8. IPC — `positions:assign-pmcc-short` and preload

**Files to create or modify:**

- `src/main/ipc/positions.ts`: register the handler (contract file).
- `src/main/ipc/positions.test.ts`
- `src/preload/index.ts`, `src/preload/index.d.ts`: `assignPmccShort`.

**Red — tests to write:**

- A valid sell-and-cover payload returns `{ ok: true, settlement: 'SELL_AND_COVER', … }` with `costBasisSnapshot.finalPnl '2725.0000'`.
- An unknown `settlement` returns `{ ok: false, errors: [{ field: 'settlement', … }] }` and calls no service.
- A sell-and-cover payload without `salePricePerShare` fails Zod on that field.
- An engine rejection (sale 0) returns `{ ok: false, errors: [{ field: 'salePricePerShare', code: 'must_be_positive', message: 'LEAPS sale price must be greater than zero' }] }`.
- `today` passed to the service is `etDateOf(getCurrentDate())` (fake clock 2027-08-24T16:00Z → `2027-08-24`).
- A thrown non-validation error returns `__root__` / `internal_error`.

**Green — implementation:**

- `registerParsedPositionHandler(db, 'positions:assign-pmcc-short', 'positions_assign_pmcc_short_unhandled_error', AssignPmccShortPayloadSchema, …)`.

**Refactor — cleanup to consider:**

- None.

**Acceptance criteria covered:**

- IPC half of every scenario that confirms; "Reject when no short call is open" (request path).

### 9. Renderer data — API adapter, mutation hook, form schema, LEAPS quote hook

**Files to create or modify:**

- `src/renderer/src/api/positions.ts`: `assignPmccShort` adapter, `IpcPayload<'assignPmccShort'>` / `IpcSuccess<…>` types.
- `src/renderer/src/hooks/useAssignPmccShort.ts` and `.test.ts`: `usePositionMutation`, `alsoInvalidates: [alertQueryKeys.queue]`.
- `src/renderer/src/hooks/useLeapsSnapshot.ts` and `.test.ts`: extracted from `ClosePmccSheet`'s local hook (US-120 keeps using it).
- `src/renderer/src/schemas/assign-pmcc-short.ts` and `.test.ts`: `AssignPmccFormValues`, defaults, `superRefine` running `pmccAssignmentIssues`, `toAssignPmccShortPayload`.

**Red — tests to write:**

- Schema: each of the six outline values produces its AC message on its field; a valid value for each settlement passes; `toAssignPmccShortPayload` sends only the selected settlement's fields, as numbers (`37.2`, `121.4`), and omits `settlementDate` for exercise.
- Schema: switching settlement drops the other settlement's errors (an empty sale price does not block cover-and-keep).
- Schema: an empty, untouched price is "not yet typed" (no positivity message) but keeps the form invalid.
- Hook: success invalidates the position detail, positions list and alert queue keys; `ok: false` is returned to the caller, not thrown.
- `useLeapsSnapshot`: returns the usable snapshot for the LEAPS' OCC symbol, `null` without one.
- `ClosePmccSheet` tests still pass after the extraction.

**Green — implementation:**

- Mirror `close-pmcc.ts` (`moneySchema`, `isoDateSchema`, `inputToNumber`, `parseInputDecimal`). The form keeps one flat value object with all inputs (so switching settlement preserves typed values) and validates only the selected settlement's fields.

**Refactor — cleanup to consider:**

- None.

**Acceptance criteria covered:**

- "Reject invalid settlement input" (form half), "A failed save …" (entries preserved).

### 10. Renderer — assignment view helpers

**Files to create or modify:**

- `src/renderer/src/lib/pmcc-assignment-view.ts` and `.test.ts` (data-model § 6).

**Red — tests to write** (XYZ context, today `2027-08-23` for DTE 151, `2027-08-24` for 150):

- `assignedShortCard`: title `XYZ $118.00 call · assigned`; delivery line `100 shares delivered at $118.00 = $11,800.00 received`; sold `2027-07-23 at $1.95`; held `28 days` at `2027-08-20`, `19 days` at `2027-08-11`.
- `assignmentLeapsCard`: `$85.00`, `2028-01-21 · 151 DTE`, mid `$37.20 ($37.00 × $37.40)`, value line `intrinsic $36.40 · extrinsic $0.80`; no mark → mid `—`, value line `null`.
- `settlementOptions`: labels `Exercise the LEAPS`, `Sell the LEAPS and buy shares to deliver`, `Buy shares to deliver, keep the LEAPS`; notes `forfeits $80.00 extrinsic · position closes`, `captures the extrinsic · position closes`, `cycle nets a loss · position continues LEAPS-only`; with no mark, exercise's note reads `extrinsic unknown (no LEAPS quote) · position closes`; with 1 LEAPS / 2 short, exercise's `disabledReason` is the AC message and the other two are `null`.
- `preselectedSettlement`: XYZ with mark → `SELL_AND_COVER`; no mark → `EXERCISE`; no mark and 1 / 2 contracts → `SELL_AND_COVER`; mark with extrinsic ≤ 0 → `EXERCISE`.
- `sellAndCoverNote`: `better than exercising by $80.00 — the extrinsic value the exercise would forfeit`; `null` when the quoted extrinsic ≤ 0 or unknown.
- `assignmentResultView`:
  - exercise → cash line `Pay $8,500.00 for 100 shares at $85.00 · deliver at $118.00 for $11,800.00 · settlement cash +$3,300.00`; realized line `Realized P&L +$2,645.00 — settlement cash $3,300.00 less cost basis $655.00`, tone `gain`; forfeit note `Forfeits $80.00 of extrinsic value`;
  - sell and cover → `Sell LEAPS +$3,720.00 · buy 100 shares −$12,140.00 · deliver at $118.00 +$11,800.00 · settlement cash +$3,380.00`; `Realized P&L +$2,725.00 — settlement cash $3,380.00 less cost basis $655.00`;
  - cover and keep → `Buy 100 shares −$12,140.00 · deliver at $118.00 +$11,800.00 · cost to cover −$340.00`; `Cycle 9 net −$1.45 / share (−$145.00)`, tone `loss`; `Cost basis after: $9.95 / share (from $6.55) · effective share cost $94.95 (from $91.55)`;
  - loss case exercise → `Realized P&L −$65.00 — …`, tone `loss`, below-cost note `The short strike sat below your effective share cost of $99.65 — this assignment locks in a loss on the diagonal`; no below-cost note for cover-and-keep;
  - fees > 0 add `· fees −$1.65` before `settlement cash`;
  - a missing required price → `null`.
- Every figure in these strings is a literal; minus signs are U+2212.

**Green — implementation:**

- Format the outputs of `settlePmccAssignment`, `extendCycleNet`, `projectPmccLedger`, `shortExtrinsic`, `cycleDaysHeld`; no arithmetic of its own beyond formatting.

**Refactor — cleanup to consider:**

- Share the LEAPS card builder with `closePmccLeapsCard` if the stats match.

**Acceptance criteria covered:**

- "The sheet lays out the three settlements side by side", the three preview scenarios, "The realized figures reconcile", "An assignment at a loss is shown as one", "Reject exercise when the LEAPS cannot cover the short" (option state).

### 11. Renderer — Record Assignment sheet

**Files to create or modify:**

- `src/renderer/src/components/RecordPmccAssignmentSheet.tsx` (frame, quotes, submit), `RecordPmccAssignmentForm.tsx` (date, radio group, settlement inputs), `RecordPmccAssignmentResultCard.tsx`, `RecordPmccAssignmentSuccess.tsx`, each with a `.test.tsx`.

**Red — tests to write** (React Testing Library, mocked hook and quotes):

- Header: eyebrow `RECORD ASSIGNMENT`, title `XYZ $118.00 call · assigned`, subtitle `assigned 2027-08-20`.
- The radio group has three options, `Sell the LEAPS and buy shares to deliver` checked by default with its note.
- Selecting exercise hides the price inputs and shows the exercise preview; selecting cover-and-keep shows only share price, settlement date and fee (`useWatch` swap).
- Sale price defaults to `37.20`, share price to `121.40`, settlement date to the assignment date; changing the assignment date moves an untouched settlement date with it.
- Each outline value shows its message beside its field and disables `Confirm Assignment`.
- 1 LEAPS / 2 short: selecting exercise shows the AC message beside the radio group, confirm disabled; switching to sell-and-cover re-enables it.
- Confirm shows `Recording…` and disables the button while pending (single-flight via `useRollSheetSubmit`).
- `internal_error` shows `Could not record the assignment. Your entries are preserved. Try again.` and keeps every typed value; a field error routes to its field via `fieldTargetFrom`.
- Success (closing): `PMCC closed`, `Final P&L +$2,725.00`, `Back to positions` navigates to `/`.
- Success (cover-and-keep): `Short call covered`, `Cost basis $9.95 / share (from $6.55)`, `Sell the next short call →` calls `onSellNextShort`.

**Green — implementation:**

- `PmccRollSheetDialog label width={460}`; `SectionCard` / `StatGrid` / `SummaryRow` / `AlertBox` / `DatePicker` / `NumberInput`; result card `emphasized`; loss tone `text-wb-red`, gain `text-wb-green`. Test ids: `pmcc-assignment-sheet`, `pmcc-assignment-cash-line`, `pmcc-assignment-realized`, `pmcc-assignment-cycle-net`, `pmcc-assignment-basis-after`; inputs `#pmcc-assignment-date`, `#pmcc-assignment-settlement-date`, `#pmcc-assignment-sale-price`, `#pmcc-assignment-share-price`, `#pmcc-assignment-leaps-fees`, `#pmcc-assignment-share-fees`.

**Refactor — cleanup to consider:**

- Keep each component under ~150 lines; the result card takes only an `AssignmentResultView`.

**Acceptance criteria covered:**

- UI half of every sheet scenario; "Success state matches the settlement"; "A failed save leaves the position untouched" (message, entries preserved).

### 12. Header action and page wiring

**Files to create or modify:**

- `src/renderer/src/components/PositionDetailActions.tsx` and `.test.tsx`: `onRecordPmccAssignment`; `Record Assignment →` (`record-pmcc-assignment-btn`) inside `openPmcc && hasOpenShortCall`, after `Close Short Early →`.
- `src/renderer/src/pages/usePmccSheets.ts` and its test: slot `pmccAssign`, `pmccAssignmentContext(data)` captured at open, `handleRecordPmccAssignment`.
- `src/renderer/src/pages/PositionDetailPage.tsx` and its test: render `RecordPmccAssignmentSheet` from the captured context with `underlyingPrice` from `useStockQuotes`; wire cover-and-keep's success to `handleSellNextPmccShort`.

**Red — tests to write:**

- The button shows with an open short, shows with an expired unrecorded short (beside `Record Expiration →`), is absent for a LEAPS-only PMCC, a closed PMCC and every wheel phase; the wheel's `record-assignment-btn` is unchanged.
- Clicking it opens the sheet; the context survives the post-success refetch (success view still shows after the position becomes `PMCC_CLOSED`).
- `Sell the next short call →` closes this sheet and opens the US-115 sell sheet.

**Green — implementation:**

- As US-120's Area 11. Add a comment that US-118's `pmccActionsFor` absorbs this button.

**Refactor — cleanup to consider:**

- None.

**Acceptance criteria covered:**

- Entry point of every sheet scenario; "Buy shares to deliver and keep the LEAPS" (`Sell Short Call →` offered); "The wheel is unchanged" (header).

### 13. E2e Tests

**Files to create or modify:**

- `e2e/pmcc-assignment.spec.ts`: new.
- `e2e/pmcc-assignment-helpers.ts`: new — `launchAssignment({ fakeNow, quotes })` (reusing `launchClose`'s env pattern), quote presets `XYZ_ASSIGNED` (`flatStockQuote('121.40')`; `XYZ280121C00085000` → `optionSnapshot('37.00', '37.40', '37.20')`), `DGL_LOSS` (stock `99.40`, no LEAPS quote); `openAssignmentSheet`, `assignmentSheet`, `pickSettlement(label)`, `typeSalePrice`, `typeSharePrice`, `pickAssignmentDate`, `pickSettlementDate`, `confirmAssignment`; `dbRows(dbPath)`.
- `e2e/pmcc-timeline-helpers.ts`: `VARIANTS.twoShortContracts = { patch: { c9Sell: { contracts: 2 } } }`; export a `DGL_LOSS_PMCC` seed payload ($80 · 2028-01-21 LEAPS bought `2027-01-04` at `21.20`; $99 · 2027-08-20 short sold `2027-07-23` at `1.55`).
- `e2e/pmcc-assignment-risk-alert.spec.ts`: two tests (below).
- `e2e/pmcc-leg-timeline.spec.ts:286`: assigned row now `['— (assigned)', 'delivered at $118.00']`.

Every test seeds through `_test:pmcc-seed-position`, launches at `WHEELBASE_FAKE_NOW=2027-08-24T16:00:00Z` with `XYZ_ASSIGNED` unless stated, opens the detail page and reads figures as literals.

**Red — tests to write** (one `it()` per scenario or outline row; names mirror the AC):

1. **The sheet lays out the three settlements side by side.** Relaunch at `2027-08-23T16:00:00Z` (research Open Question 6). Click `Record Assignment →`. The assigned card reads `$118.00`, `2027-08-20`, `sold 2027-07-23 at $1.95` and `100 shares delivered at $118.00 = $11,800.00 received`; the LEAPS card reads `$85.00`, `2028-01-21 · 151 DTE`, `$37.20`, `intrinsic $36.40 · extrinsic $0.80`; the radio group has the three labels; `Sell the LEAPS and buy shares to deliver` is checked with `better than exercising by $80.00 — the extrinsic value the exercise would forfeit`.
2. **Exercise the LEAPS to deliver.** Pick exercise (assignment date default `2027-08-20`). The cash line reads `Pay $8,500.00 for 100 shares at $85.00 · deliver at $118.00 for $11,800.00 · settlement cash +$3,300.00`; `Realized P&L +$2,645.00 — settlement cash $3,300.00 less cost basis $655.00`; `Forfeits $80.00 of extrinsic value`. Confirm. DB: `SHORT_CALL_ASSIGNED` `ASSIGN` and `LEAPS_EXERCISED` `EXERCISE` legs dated `2027-08-20`; position `PMCC_CLOSED` / `CLOSED` / `2027-08-20`; snapshot `final_pnl '2645.0000'`. Reopen: banner `Closed on 2027-08-20 · Final P&L +$2,645.00`; timeline cycle 9 reads `Assigned` and the LEAPS track's last row `Exercised`. `invokedIpcChannels` holds `positions:assign-pmcc-short` and no `broker:` channel.
3. **Sell the LEAPS and buy shares to deliver.** Sale `37.20`, share `121.40`, settlement `2027-08-23`. Cash line `Sell LEAPS +$3,720.00 · buy 100 shares −$12,140.00 · deliver at $118.00 +$11,800.00 · settlement cash +$3,380.00`; `Realized P&L +$2,725.00`. Confirm. DB: assigned short, `LEAPS_CLOSE` `SELL` `37.2000`, `ASSIGNMENT_COVER` STOCK `BUY` 1 × `121.4000`; closed `2027-08-23`; `final_pnl '2725.0000'`. The sheet and the reopened banner read `+$2,725.00` and contain no `+$2,645.00` (the story's trap).
4. **Buy shares to deliver and keep the LEAPS.** Pick cover-and-keep, share `121.40`, settlement `2027-08-23`. Cash line `Buy 100 shares −$12,140.00 · deliver at $118.00 +$11,800.00 · cost to cover −$340.00`; `Cycle 9 net −$1.45 / share (−$145.00)` with class `text-wb-red`; `Cost basis after: $9.95 / share (from $6.55) · effective share cost $94.95 (from $91.55)`. Confirm and close the sheet: the position is `PMCC_OPEN` / `ACTIVE`; the badge reads `LEAPS open · no short call`; `sell-pmcc-short-btn` (`Sell Short Call →`) is present and `record-pmcc-assignment-btn` absent; DB assigned leg `BUY` `3.4000`; the `Cost basis` drawer reads `$9.95`; timeline cycle 9 row reads `cover debit $3.40` · `−$340.00`.
5. **Reconciliation — exercise equals max if called.** Before opening the sheet, the positions list card's tier-2 `Max if called` reads `+$2,645.00`; the exercise preview's realized figure equals it, and `$3,300.00 − $655.00` is stated in the realized line.
6. **Reconciliation — sell and cover beats exercise by the extrinsic.** With sale `37.20` / share `121.40`: sell-and-cover realized `+$2,725.00` minus exercise realized `+$2,645.00` (both read from the sheet by switching options) equals the `$80.00` in the sell-and-cover note; retyping sale `37.50` moves both the realized figure to `+$2,755.00` and nothing in the exercise preview.
7. **An assignment at a loss is shown as one.** Relaunch with `DGL_LOSS`, seed `DGL_LOSS_PMCC`. Open the sheet: exercise is preselected (no LEAPS quote, research Open Question 7); `Realized P&L −$65.00` with class `text-wb-red`; the note `The short strike sat below your effective share cost of $99.65 — this assignment locks in a loss on the diagonal`; `Confirm Assignment` is enabled.
8. **Early assignment is recorded on the day it happened.** Pick assignment `2027-08-11`; the assigned card's held stat reads `19 days`; choose exercise and confirm: accepted, closed `2027-08-11`; the reopened timeline's cycle 9 days held read `19`.
9. **Reject invalid settlement input — assignment date 2027-07-22.** `Assignment date cannot be before the short call was sold (2027-07-23)` beside `Assignment date`; confirm disabled.
10. **Reject invalid settlement input — assignment date 2027-08-21.** `Assignment date cannot be after the expiration (2027-08-20)`; disabled.
11. **Reject invalid settlement input — assignment date 2027-08-25.** `Assignment date cannot be in the future`; disabled.
12. **Reject invalid settlement input — settlement date 2027-08-19.** `Settlement date cannot be before the assignment date` beside `Settlement date`; disabled.
13. **Reject invalid settlement input — LEAPS sale price $0.00.** `LEAPS sale price must be greater than zero`; disabled.
14. **Reject invalid settlement input — share purchase price $0.00.** `Share purchase price must be greater than zero`; disabled.
15. **Reject when no short call is open.** Seed `LEAPS_ONLY` (relaunch at `2027-08-13`): `record-pmcc-assignment-btn` absent, `roll-pmcc-leaps-btn` present as a control; `window.api.assignPmccShort({ positionId, settlement: 'EXERCISE' })` returns `ok: false` with `__root__` / `no_open_short_call` / `This PMCC has no open short call to assign.`; leg and snapshot counts unchanged.
16. **Reject exercise when the LEAPS cannot cover the short.** Seed `VARIANTS.twoShortContracts`. Pick exercise: `1 LEAPS contract cannot deliver 200 shares — sell and cover, or cover from the market` beside the settlement group, confirm disabled; pick sell-and-cover and cover-and-keep in turn: each previews and confirm is enabled.
17. **A failed save leaves the position untouched — exercise.** Install the `BEFORE INSERT ON cost_basis_snapshots … RAISE(ABORT)` trigger, pick exercise, confirm: `Could not record the assignment. Your entries are preserved. Try again.`; the selection is still exercise; DB has no new legs, phase `PMCC_OPEN`, snapshot count unchanged; close the sheet: `record-pmcc-assignment-btn` still present, the `Cost basis` drawer reads `$6.55`.
18. **A failed save leaves the position untouched — sell and cover.** Same, with sale `37.20` and share `121.40` still in their inputs after the failure.
19. **A failed save leaves the position untouched — cover and keep.** Same, with share `121.40` preserved; no `SHORT_CALL_ASSIGNED` leg; basis `$6.55`.
20. **Success state matches the settlement — closing.** After test 3's confirm, the sheet reads `PMCC closed` and `+$2,725.00`; `Back to positions` lands on the list, where XYZ shows under `position-card-closed`.
21. **Success state matches the settlement — cover and keep.** After test 4's confirm, the sheet reads `Short call covered` and `$9.95 / share`; `Sell the next short call →` opens the US-115 sell sheet.
22. **Record Assignment is offered while the short is open and after its expiration.** At `2027-08-13` (short open) the button is present beside `Roll Short Call →`; at `2027-08-24` (expired, unrecorded) it is present beside `Record Expiration →`.
23. **The wheel is unchanged.** Open a wheel in `CC_OPEN` (existing `e2e/helpers.ts`): `record-call-away-btn` present, no `record-pmcc-assignment-btn`, no `LEAPS` text; record the call-away the US-10 way: the position completes as before and no `LEAPS_EXERCISED` / `ASSIGNMENT_COVER` leg exists.

In `e2e/pmcc-assignment-risk-alert.spec.ts` (John's comment; real clock, as that spec):

- **Alert resolves when the assignment is recorded and the LEAPS is kept.** Fire `PMCC_ASSIGNMENT_RISK` at XYZ `112.53`; record a cover-and-keep through the real sheet (share `112.53`, dates = sale day); evaluate: the fired alert is `resolved`, none open for the position.
- **Alert resolves when the assignment closes the position.** Same, settled by exercise: the alert is `resolved` and the position is `PMCC_CLOSED`.

**Green — implementation:**

- Nothing new should be needed. A failing e2e test means an earlier area is incomplete; fix it there.

**Refactor — cleanup to consider:**

- Keep the XYZ variants as patches over US-109's Background literal.

**Acceptance criteria covered:**

- All 13 scenarios in OPT-19 (the outline as six tests): 23 tests, plus the two alert-resolution tests from John's comment. See the AC audit.

## AC Audit

| #   | Acceptance scenario (OPT-19)                                                           | E2e test                                          |
| --- | -------------------------------------------------------------------------------------- | ------------------------------------------------- |
| 1   | The sheet lays out the three settlements side by side                                  | 1 (and 22 for the header placement)               |
| 2   | Exercise the LEAPS to deliver                                                          | 2                                                 |
| 3   | Sell the LEAPS and buy shares to deliver                                               | 3                                                 |
| 4   | Buy shares to deliver and keep the LEAPS                                               | 4                                                 |
| 5   | The realized figures reconcile to the cost basis                                       | 5, 6                                              |
| 6   | An assignment at a loss is shown as one                                                | 7                                                 |
| 7   | Early assignment is recorded on the day it happened                                    | 8                                                 |
| 8   | Reject invalid settlement input — assignment date 2027-07-22                           | 9                                                 |
| 9   | Reject invalid settlement input — assignment date 2027-08-21                           | 10                                                |
| 10  | Reject invalid settlement input — assignment date 2027-08-25                           | 11                                                |
| 11  | Reject invalid settlement input — settlement date 2027-08-19                           | 12                                                |
| 12  | Reject invalid settlement input — LEAPS sale price $0.00                               | 13                                                |
| 13  | Reject invalid settlement input — share purchase price $0.00                           | 14                                                |
| 14  | Reject when no short call is open                                                      | 15                                                |
| 15  | Reject exercise when the LEAPS cannot cover the short                                  | 16                                                |
| 16  | A failed save leaves the position untouched                                            | 17, 18, 19                                        |
| 17  | Success state matches the settlement                                                   | 20, 21                                            |
| 18  | The wheel is unchanged                                                                 | 23                                                |
| —   | John's comment: the real assignment flow resolves an open `PMCC_ASSIGNMENT_RISK` alert | two tests in `pmcc-assignment-risk-alert.spec.ts` |

Every clause has a passing assertion. The one literal that depends on an open question is the
layout test's `151 DTE` (pinned at 2027-08-23; research Open Question 6).
