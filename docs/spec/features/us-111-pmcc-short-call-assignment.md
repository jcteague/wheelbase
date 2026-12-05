# US-111: Record a PMCC short call assignment (exercise, sell and cover, or cover and keep)

<!-- generated:from us-111 -->

## Summary

A PMCC whose short call has been assigned can now record how the trader settled it. The detail page
offers **`Record Assignment →`** (`record-pmcc-assignment-btn`) on a `PMCC_OPEN` position while a
short call is open, including a short past its expiration whose outcome is unrecorded. It opens a
460 px sheet with three cards and a result:

- the assigned short;
- the LEAPS, with its mid and its intrinsic · extrinsic;
- three settlements in a radio group:
  - **Exercise the LEAPS**;
  - **Sell the LEAPS and buy shares to deliver** (sell and cover);
  - **Buy shares to deliver, keep the LEAPS** (cover and keep);
- a live result card.

Confirming writes, in one transaction:

1. one `SHORT_CALL_ASSIGNED` leg on the open short, filled on the assignment date at the strike;
2. the settlement's own legs:
   - exercise: `LEAPS_EXERCISED`;
   - sell and cover: `LEAPS_CLOSE` and `ASSIGNMENT_COVER`;
   - cover and keep: `ASSIGNMENT_COVER`;
3. for the closing settlements only, the `positions` row moved to **`PMCC_CLOSED`**, with `status =
'CLOSED'` and `closed_date` as the closing date;
4. one snapshot, written last:
   - for a closing settlement, the terminal `PMCC_ASSIGNMENT_CLOSED` with `final_pnl`;
   - for cover and keep, `PMCC_SHORT_ASSIGNED` at the raised basis.

The trader sees this behaviour today:

- **Exercise and sell and cover end the position.** The realized P&L is the settlement cash less
  the cost basis. For XYZ, exercise gives +$2,645.00 (US-108's max if called) and sell and cover
  gives +$2,725.00 (+$80.00 of LEAPS extrinsic captured).
- **Cover and keep keeps the LEAPS.** The cover debit (share price − strike) goes on the assigned
  short leg as a short-side contribution, so the basis rises from $6.55 to $9.95 and cycle 9 nets
  −$1.45 / share. The position stays `PMCC_OPEN`, reads `LEAPS open · no short call`, and offers
  `Sell Short Call →` (US-115).
- **The preview and the saved figures are one function.** `settlePmccAssignment` gives every figure
  to both the service and the sheet.
- **An assignment at a loss is allowed and named.** When the short strike is below the effective
  share cost, the closing settlements show the loss in red with a note.
- **Recording the assignment clears the short.** `SHORT_CALL_ASSIGNED` closes it in the ledger
  replay, so US-106's `PMCC_ASSIGNMENT_RISK` alert resolves on the next evaluation. Two e2e tests
  cover this.
- **The wheel is unchanged.**

**No migration.** `instrument_type` already allows `STOCK`; `leg_role` and `trigger_event` have no
CHECK constraint.

Story: Linear OPT-19 / US-111 (there is no story file). Builds on US-101, US-103, US-106, US-108,
US-109, US-115, US-119 and US-120.

## Acceptance criteria

The scenarios come from Linear OPT-19. The fixture is US-109's XYZ Background: one LEAPS at $85
expiring 2028-01-21, and cycle 9's $118 call expiring 2027-08-20, sold 2027-07-23 at $1.95. The
basis is $6.55 (`655.0000`) and the effective share cost $91.55. The quote is XYZ $121.40, with the
LEAPS at $37.00 × $37.40 (mid $37.20). The valuation day is 2027-08-24.
`e2e/pmcc-assignment.spec.ts` has 23 tests, one per scenario or outline row.

1. **The sheet lays out the three settlements side by side.** This test runs at 2027-08-23.
   - The assigned card reads `$118.00`, `2027-08-20`, `sold 2027-07-23 at $1.95` and `100 shares
delivered at $118.00 = $11,800.00 received`.
   - The LEAPS card reads `2028-01-21 · 151 DTE`, `$37.20` and `intrinsic $36.40 · extrinsic
$0.80`.
   - Sell and cover is preselected with `better than exercising by $80.00 — the extrinsic value the
exercise would forfeit`.
2. **Exercise the LEAPS to deliver.**
   - The preview reads `Pay $8,500.00 for 100 shares at $85.00 · deliver at $118.00 for $11,800.00
· settlement cash +$3,300.00` and `Realized P&L +$2,645.00 — settlement cash $3,300.00 less
cost basis $655.00`, plus `Forfeits $80.00 of extrinsic value`.
   - The database gets `SHORT_CALL_ASSIGNED` `ASSIGN` and `LEAPS_EXERCISED` `EXERCISE` legs on
     2027-08-20, the position `PMCC_CLOSED` / `CLOSED` / `2027-08-20`, and `final_pnl
'2645.0000'`.
   - The timeline reads `Assigned` and `Exercised`. No `broker:` channel is invoked.
3. **Sell the LEAPS and buy shares to deliver.**
   - The preview reads `Sell LEAPS +$3,720.00 · buy 100 shares −$12,140.00 · deliver at $118.00
+$11,800.00 · settlement cash +$3,380.00` and `Realized P&L +$2,725.00`.
   - The legs are the assigned short, `LEAPS_CLOSE` `SELL` `37.2000` and `ASSIGNMENT_COVER` STOCK
     `BUY` `121.4000`. The position closes on 2027-08-23 with `final_pnl '2725.0000'`.
   - `+$2,645.00` never appears.
4. **Buy shares to deliver and keep the LEAPS.**
   - The preview reads `Buy 100 shares −$12,140.00 · deliver at $118.00 +$11,800.00 · cost to
cover −$340.00`, then `Cycle 9 net −$1.45 / share (−$145.00)` in red, then `Cost basis after:
$9.95 / share (from $6.55) · effective share cost $94.95 (from $91.55)`.
   - Afterwards the position is `PMCC_OPEN` / `ACTIVE` and reads `LEAPS open · no short call`.
     `Sell Short Call →` is offered. The assigned leg is `BUY` `3.4000`. The timeline reads `cover
debit $3.40` · `−$340.00`.
5. **The realized figures reconcile to the cost basis.** Two tests:
   - the exercise figure equals the list card's `Max if called`, `+$2,645.00`;
   - sell and cover beats exercise by the $80.00 extrinsic, and a sale at 37.50 moves only the sell
     and cover figure.
6. **An assignment at a loss is shown as one.** DGL: an $80 LEAPS and a $99 short, the stock at
   $99.40, no LEAPS quote.
   - Exercise is preselected and reads `Realized P&L −$65.00` in red, with `The short strike sat
below your effective share cost of $99.65 — this assignment locks in a loss on the diagonal`.
   - Confirm stays enabled.
7. **Early assignment is recorded on the day it happened.** An assignment on 2027-08-11 shows `19
days` held, is accepted, and closes on 2027-08-11.
8. **Outline: reject invalid settlement input.** Six rows, with confirm disabled on each:
   - assignment 2027-07-22 → `Assignment date cannot be before the short call was sold
(2027-07-23)`;
   - assignment 2027-08-21 → `Assignment date cannot be after the expiration (2027-08-20)`;
   - assignment 2027-08-25 → `Assignment date cannot be in the future`;
   - settlement 2027-08-19 → `Settlement date cannot be before the assignment date`;
   - sale $0.00 → `LEAPS sale price must be greater than zero`;
   - share $0.00 → `Share purchase price must be greater than zero`.
9. **Reject when no short call is open.** A LEAPS-only PMCC shows no button. A direct
   `window.api.assignPmccShort` returns `__root__` / `no_open_short_call` / `This PMCC has no open
short call to assign.`, and nothing is written.
10. **Reject exercise when the LEAPS cannot cover the short.** With 1 LEAPS and 2 short contracts,
    exercise shows `1 LEAPS contract cannot deliver 200 shares — sell and cover, or cover from the
market` and confirm is disabled. The other two settlements preview and confirm.
11. **A failed save leaves the position untouched.** One test per settlement. - The sheet shows `Could not record the assignment. Your entries are preserved. Try again.`. - No leg is written. The position is still `PMCC_OPEN`, the basis still $6.55, and `Record
Assignment →` is still offered.
12. **Success state matches the settlement.**
    - Closing: `PMCC closed`, `+$2,725.00`, and `Back to positions` lands on the list with XYZ
      closed.
    - Cover and keep: `Short call covered`, `$9.95 / share`, and `Sell the next short call →` opens
      the US-115 sheet.
13. **Record Assignment is offered while the short is open and after its expiration.** It shows
    beside `Roll Short Call →` on 2027-08-13 and beside `Record Expiration →` on 2027-08-24.
14. **The wheel is unchanged.** A `CC_OPEN` wheel shows `record-call-away-btn` and no PMCC button.
    The US-10 call-away writes no `LEAPS_EXERCISED` / `ASSIGNMENT_COVER` leg.
15. **From John's comment:** recording a cover and keep or an exercise resolves an open
    `PMCC_ASSIGNMENT_RISK` alert (`e2e/pmcc-assignment-risk-alert.spec.ts`).

Recorded deviations from the story text:

- Realized P&L settles against the recomputed ledger's `basisTotal`, not the latest snapshot.
- Money crosses IPC as numbers.
- Two rules are added that are not in the AC: the settlement date may not be in the future, and the
  closing date may not precede the last recorded trade.
- An exercise with more LEAPS contracts than short contracts is rejected
  (`exercise_leaves_leaps_open`).
- The AC's `151 DTE` holds only on 2027-08-23. The code counts DTE from the Eastern valuation day
  (research Open Question 6, still open).

## What was built

### Vocabulary

- **Settlement roles.** `LegRole` gains `LEAPS_EXERCISED` and `ASSIGNMENT_COVER`. With US-120's
  `LEAPS_CLOSE` they make up `PMCC_SETTLEMENT_ROLE_VALUES` in `src/main/core/types.ts`, now the only
  list of settlement roles. `PmccSettlementLegRole` is derived from it. `isPmccBasisLegRole` is
  set-based (`isPmccLegRole && !isPmccSettlementLegRole`), and `isPmccSettlementLegRole` is new.
  Settlement legs give the US-103 ledger no contribution.
- **Triggers.** `PmccTriggerEvent` gains `PMCC_ASSIGNMENT_CLOSED`, which is terminal and widens
  `PmccTerminalTriggerEvent`, and `PMCC_SHORT_ASSIGNED`, which is an ordinary basis snapshot.
- **Settlement map.** `PmccAssignmentSettlement` is `EXERCISE`, `SELL_AND_COVER` or
  `COVER_AND_KEEP`. **`PMCC_ASSIGNMENT_SETTLEMENT`** (`src/main/schemas.ts`, `as const satisfies
Record<…>`) pairs each one with `closes`, `phase`, `triggerEvent` and the LEAPS leg's role
  (`LEAPS_EXERCISED`, `LEAPS_CLOSE` or `null`).
- **Inputs read.** **`PMCC_ASSIGNMENT_READS`** (`src/main/core/pmcc-rules.ts`) says which optional
  inputs each settlement reads:
  - an exercise reads only the LEAPS fees;
  - cover and keep reads the settlement date, the share price and the share fees.

  A mapped type over the `AssignPmccShortPayload` union checks it, so a flag must match the
  payload member's fields. The rules, the form and the result card all read it.

- **Labels.** `LEG_ROLE_LABEL` gains `Short call assigned`, `LEAPS sold to close`, `LEAPS exercised`
  and `Shares bought to deliver`.

### The settlement rule

```text
exercise:        settlementCash = shortStrike × S − leapsStrike × S − fees            (S = 100 × short contracts)
sell and cover:  settlementCash = sale × L + shortStrike × S − sharePrice × S − fees  (L = 100 × LEAPS contracts)
closing:         realizedPnl    = settlementCash − ledger.basisTotal                  (recomputed from legs, before the insert)
                 extrinsicCaptured = (sale − (sharePrice − leapsStrike)) × L
cover and keep:  coverPerShare  = sharePrice − shortStrike       (+ debit, − credit)
                 contribution   = { side: SHORT, cashPerShare: coverPerShare, fees: shareFees }
```

`settlePmccAssignment` in `src/main/core/costbasis.ts` is pure (`decimal.js`, 4 dp). Its input and
result are both discriminated on `settlement`. It throws `RangeError` on bad contracts or non-finite
money. A private `realizedAgainstBasis` serves both closing branches. Cycle net and basis after are
the existing `extendCycleNet` and `projectPmccLedger` applied to the returned contribution.

| Case                  | Settlement cash / cover | Result                                                       |
| --------------------- | ----------------------- | ------------------------------------------------------------ |
| XYZ exercise          | `3300.0000`             | realized `2645.0000`; extrinsic forfeited `80.0000` (quoted) |
| XYZ sell and cover    | `3380.0000`             | realized `2725.0000`; extrinsic captured `80.0000`           |
| with fees 0.65 + 1.00 | `3378.3500`             | realized `2723.3500`                                         |
| XYZ cover and keep    | cover `340.0000` debit  | basis `9.9500`; cycle 9 net `−1.4500` / share                |
| cover at 117.50       | cover `−50.0000` credit | assigned leg `SELL` `0.5000`; basis `6.0500`                 |
| DGL exercise (loss)   | `1900.0000`             | realized `−65.0000`                                          |

### Engine and shared rules

`assignPmccShort` in `src/main/core/lifecycle.ts` is pure. It checks `requirePmccOpenPhase`, then
`requireOpenShort(…, NO_OPEN_SHORT_TO_ASSIGN)`, then throws the first issue from
`pmccAssignmentIssues`. If all pass, it returns `{ settlement, phase, closes, closingDate }` from
the map. `pmccClosingDate` is the assignment date for an exercise and the settlement date
otherwise.

`pmccAssignmentIssues` builds each date field as one ordered chain and reports only that field's
first broken rule:

- **Assignment date:** before the short's sale (`assignment_before_open`) → in the future
  (`cannot_be_future`) → after the expiration (`assignment_after_expiration`) → for an exercise,
  before the last recorded trade (`before_last_trade`).
- **Settlement date** (sell and cover, cover and keep only): before the assignment
  (`before_assignment`) → in the future → before the last recorded trade.

The future rule runs before the expiration rule because the AC's 2027-08-25 is past both. After the
dates come the prices that settlement reads (`must_be_positive`), then the fees
(`must_be_non_negative`, `Fees cannot be negative.`). Last comes the exercise's contract match on
`settlement`: `leaps_cannot_cover` or `exercise_leaves_leaps_open`. A price or fee left `undefined`
is not yet typed, and its rule is skipped. The renderer's `assignPmccShortSchema` runs the same
list in `superRefine`.

### Service

`assignPmccShortPosition(db, positionId, payload, { today, now? })` in
`src/main/services/assign-pmcc-short-position.ts`:

1. It runs `loadPmccRollContext`, which gives the not-found, phase and no-LEAPS guards. Everything
   runs inside `logPmccRollRejection` (`pmcc_assignment_rejected`).
2. `assignmentTerms` (`src/main/services/pmcc-assignment-legs.ts`) decides the terms:
   - the assignment date defaults to the short's expiration once it has passed, and to today
     otherwise;
   - the settlement date defaults to the assignment date;
   - every amount is money4'd, and fees default to 0.

   `AssignmentTerms` is derived from the payload union, so the engine checks exactly what the rows
   store.

3. `assignPmccShort` runs against the open short, the LEAPS contracts, `latestFillDate(legs)` and
   today.
4. `settleAssignment` runs against `detail.pmccLedger.basisTotal`, the ledger recomputed from the
   legs. The service has no quote, so a saved exercise's `extrinsicForfeited` is `null`.
5. One `db.transaction` does the writes in this order:
   - `insertLegRow` for `assignedShortLeg`. For cover and keep it carries the cover: the premium is
     |cover|, the action is `BUY`, `SELL` or `ASSIGN`, and the fees are the share fees.
   - The `settlementLegs`. `ASSIGNMENT_COVER` carries fees 0 for cover and keep and the share fees
     for sell and cover.
   - For a closing settlement only, `UPDATE positions SET phase, status = 'CLOSED', closed_date`.
   - `appendPmccSnapshot` last, with `finalPnl` for the terminal trigger.

### Timeline

- `LEAPS_EXERCISED` becomes a `LEAPS_CLOSE` event with `disposal: 'EXERCISED'`, filled at the
  strike. The `CLOSE` row reads `Exercised`, and `rowAmounts` shows it as cash paid.
- `ASSIGNMENT_COVER` is a silent leg (`isTimelineSilentLeg`), filtered out before the fold. It
  never becomes an `UNKNOWN` row.
- The assigned `END` row gets `cover: PmccNet | null`, derived in the fold (`endCash`) from the
  event's contribution through `rollNet`, with the fees set apart. It lives on the row type
  (`PmccEndCash`), not on the `SHORT_END` event.
  - A zero cover reads `— (assigned)` / `delivered at $118.00`.
  - A debit reads `cover debit $3.40` / `−$340.00`.
  - A credit reads `cover credit $0.50` / `+$50.00`.

### Renderer

- **Entry point.** `PositionDetailActions` renders `Record Assignment →` inside `openPmcc &&
hasOpenShortCall`, after `Close Short Early →`. A comment notes that US-118's `pmccActionsFor`
  absorbs it.
- **Sheet state.** `usePmccSheets.ts` adds the `pmccAssign` slot. `pmccAssignmentContext` holds the
  open short, the LEAPS, the ledger, the open cycle, the last trade date, and `today =
pmccTimeline.valuationDate`. It is captured at open, so the success view outlives the refetch.
- **Sheet.** `RecordPmccAssignmentSheet` uses `PmccRollSheetDialog` at `width={460}`. It contains:
  - `RecordPmccAssignmentForm`: React Hook Form with `zodResolver` (`useAssignPmccForm`), one flat
    value object so typed values survive a settlement switch, and `useWatch` to swap the inputs;
  - `RecordPmccAssignmentResultCard`;
  - `RecordPmccAssignmentSuccess`.

  The LEAPS quote comes from `useLeapsSnapshot`, extracted from `ClosePmccSheet`, which now imports
  it. Submit runs through `useAssignPmccShort`, which also invalidates the alert queue.

- **View helpers.** `src/renderer/src/lib/pmcc-assignment-view.ts` builds the cards, the option
  notes, `preselectedSettlement`, `sellAndCoverNote` and `assignmentResultView`. It does no
  arithmetic of its own beyond formatting. The DTE is counted from the context's Eastern valuation
  day. When the contracts rule out an exercise:
  - its note reads `not available for these contracts`, with no extrinsic;
  - the result card is `null`, and the contract error beside the radio group takes its place.

### Logging

- INFO `pmcc_assignment_recorded` with `positionId`, `ticker`, `settlement`, `assignmentDate`,
  `closingDate`, and then `realizedPnl` or `coverPerShare`.
- INFO `pmcc_assignment_rejected` with `positionId`, `field` and `code`.
- DEBUG `pmcc_assignment_payload`, `pmcc_assignment_settled`, `pmcc_assignment_legs_inserted`,
  `pmcc_assignment_position_closed` and `pmcc_assignment_snapshot_appended`.

### Deliberate limits

- **Out of scope:** partial assignment; partial exercise; a timeline row for the share purchase;
  broker auto-exercise detection; editing or reversing an assignment; US-118's action map.
- **Still open:** these shipped as assumptions pending John:
  - the role names and trigger names;
  - the timeline row copy;
  - the AC's `151 DTE` literal.

## Architecture decisions

Recorded in this story:

- **Two new settlement roles, `LEAPS_EXERCISED` and `ASSIGNMENT_COVER`; sell and cover reuses
  `LEAPS_CLOSE`.** See
  [pmcc-phase-and-leg-role-names](../architecture/02-adrs/pmcc-phase-and-leg-role-names.md) and
  [pmcc-contributions-by-role-and-action](../architecture/02-adrs/pmcc-contributions-by-role-and-action.md).
- **The short's terminal leg is `SHORT_CALL_ASSIGNED`, and cover and keep's debit rides on it.** The
  ledger signs by action, so the cover enters the basis with no ledger change. See
  [pmcc-contributions-by-role-and-action](../architecture/02-adrs/pmcc-contributions-by-role-and-action.md).
- **Two triggers, the terminal `PMCC_ASSIGNMENT_CLOSED` and `PMCC_SHORT_ASSIGNED`, paired with each
  settlement by `PMCC_ASSIGNMENT_SETTLEMENT`.** See
  [pmcc-snapshot-single-writer-in-caller-transaction](../architecture/02-adrs/pmcc-snapshot-single-writer-in-caller-transaction.md).
- **The closing settlements end in `PMCC_CLOSED`; cover and keep stays `PMCC_OPEN` with no short.**
  The same terminal phase as US-120, with the LEAPS-only state derived from the legs.
- **Realized P&L settles against the recomputed ledger's `basisTotal`.** See
  [pmcc-ledger-recomputed-from-legs](../architecture/02-adrs/pmcc-ledger-recomputed-from-legs.md).
- **One rule list, `pmccAssignmentIssues`, for the engine and the form, with `PMCC_ASSIGNMENT_READS`
  checked against the payload union.** Extends
  [pmcc-validation-pure-engine-mirrored-by-form-schema](../architecture/02-adrs/pmcc-validation-pure-engine-mirrored-by-form-schema.md).
- **A closing date cannot precede the last recorded trade.**
- **`settlePmccAssignment` serves the service and the preview.** See
  [client-side-pnl-preview](../architecture/02-adrs/client-side-pnl-preview.md).
- **The payload is a discriminated union, money crosses as numbers, and the engine owns every
  message.** See [zod-payload-validation](../architecture/02-adrs/zod-payload-validation.md).
- **One transaction: the legs first, the snapshot last.** See
  [storage-failure-e2e-via-sqlite-trigger](../architecture/02-adrs/storage-failure-e2e-via-sqlite-trigger.md).
- **The timeline shows an exercised LEAPS row and no share-cover row, and derives the assigned row's
  cover on the row.**
- **`Record Assignment →` goes through today's header mechanism, and US-118 folds it in.** See
  [action-buttons-phase-gated](../architecture/02-adrs/action-buttons-phase-gated.md).
- **The sheet reuses the PMCC sheet frame at 460 px, with its context captured at open.** See
  [sheet-component-pattern](../architecture/02-adrs/sheet-component-pattern.md) and
  [react-hook-form-zod](../architecture/02-adrs/react-hook-form-zod.md).

Existing decisions this story builds on:

- [pure-pmcc-ledger-engine](../architecture/02-adrs/pure-pmcc-ledger-engine.md).
- [decimal-money-math](../architecture/02-adrs/decimal-money-math.md).
- [standalone-service-per-operation](../architecture/02-adrs/standalone-service-per-operation.md).
- [pmcc-alerts-select-current-short-by-ledger-replay](../architecture/02-adrs/pmcc-alerts-select-current-short-by-ledger-replay.md):
  writing `SHORT_CALL_ASSIGNED` is what closes US-106's accepted gap for assigned shorts.

See [domain/wheel-lifecycle](../domain/wheel-lifecycle.md) and
[domain/cost-basis](../domain/cost-basis.md) for the rules in context.

## Contracts touched

- **`positions:assign-pmcc-short` (new).** The payload is `AssignPmccShortPayloadSchema`, a
  `z.discriminatedUnion('settlement', …)`. Every member has `positionId`, `assignmentDate?` and its
  `settlement`.
  - `EXERCISE` adds `leapsFees?`.
  - `SELL_AND_COVER` adds `settlementDate?`, `salePricePerShare`, `sharePricePerShare`,
    `leapsFees?` and `shareFees?`.
  - `COVER_AND_KEEP` adds `settlementDate?`, `sharePricePerShare` and `shareFees?`.

  Success returns `AssignPmccShortPositionResult`, discriminated on `settlement`:
  - A closing member has `position` (`PMCC_CLOSED` / `CLOSED` / `closedDate`), `assignedLeg`,
    `settlementLegs`, `costBasisSnapshot` (`PMCC_ASSIGNMENT_CLOSED`, with a `finalPnl` string),
    `figures` and `ledger`.
  - The cover-and-keep member has `position` (`PMCC_OPEN` / `ACTIVE` / `null`), the legs,
    `costBasisSnapshot` (`PMCC_SHORT_ASSIGNED`, `finalPnl null`), `figures`, `ledgerBefore` and
    `ledger`.

  Errors come in this order: Zod issues, then `not_found`, `invalid_phase`, `no_active_leg` and
  `no_open_short_call`, then the rules above, then `internal_error`. Every rejection leaves the
  database unchanged. The handler is registered through `registerParsedPositionHandler`, with today
  from the injected Eastern clock. It is exposed as `window.api.assignPmccShort`, with the adapter
  `assignPmccShort` and the hook `useAssignPmccShort`.

- **Schema.** No migration.
  - New `legs` conventions: three new role values; `ASSIGNMENT_COVER` is a STOCK leg on the short's
    strike and expiration; the first production writer of `SHORT_CALL_ASSIGNED`.
  - Two new `cost_basis_snapshots.trigger_event` values.
  - A second production path to `PMCC_CLOSED`.

  See [schema/tables](../schema/tables.md).

See [contracts/ipc-handlers](../contracts/ipc-handlers.md) and
[contracts/zod-schemas](../contracts/zod-schemas.md).

## Source files

- **Core:**
  - `src/main/core/types.ts` (settlement roles and their predicates)
  - `src/main/core/costbasis.ts` (`settlePmccAssignment`, `LeapsMark`)
  - `src/main/core/pmcc-rules.ts` (`pmccAssignmentIssues`, `pmccClosingDate`,
    `PMCC_ASSIGNMENT_READS`, `NO_OPEN_SHORT_TO_ASSIGN`, the message constants)
  - `src/main/core/lifecycle.ts` (`assignPmccShort`)
  - `src/main/core/pmcc-timeline-types.ts`, `src/main/core/pmcc-timeline.ts` (`disposal`, the
    assigned row's `cover`)
  - `src/main/core/test-fixtures/arbitraries.ts`,
    `src/main/core/test-fixtures/pmcc-timeline-events.ts`
- **Schemas and IPC:**
  - `src/main/schemas.ts` (the triggers, `PmccAssignmentSettlement`,
    `PMCC_ASSIGNMENT_SETTLEMENT`, `AssignPmccShortPayloadSchema`,
    `AssignPmccShortPositionResult`)
  - `src/main/ipc/positions.ts`
- **Services:**
  - `src/main/services/assign-pmcc-short-position.ts` (new)
  - `src/main/services/pmcc-assignment-legs.ts` (new: `assignmentTerms`, `settleAssignment`,
    `assignedShortLeg`, `settlementLegs`)
  - `src/main/services/pmcc-timeline.ts` (`leapsCloseEvent`, `isTimelineSilentLeg`)
  - `src/main/services/pmcc-ledger.ts` (comments only)
  - `src/main/services/test-fixtures/pmcc-legs.ts`
- **Preload:** `src/preload/index.ts`, `src/preload/index.d.ts`
- **Renderer:**
  - `src/renderer/src/api/positions.ts`
  - `src/renderer/src/components/RecordPmccAssignmentSheet.tsx`,
    `RecordPmccAssignmentForm.tsx`, `RecordPmccAssignmentResultCard.tsx`,
    `RecordPmccAssignmentSuccess.tsx`, `PositionDetailActions.tsx`, `ClosePmccSheet.tsx`
  - `src/renderer/src/hooks/useAssignPmccForm.ts`, `useAssignPmccShort.ts`, `useLeapsSnapshot.ts`
  - `src/renderer/src/lib/pmcc-assignment-view.ts`, `pmcc-timeline-rows.ts`, `phase.ts`
  - `src/renderer/src/schemas/assign-pmcc-short.ts`
  - `src/renderer/src/pages/usePmccSheets.ts`, `PositionDetailPage.tsx`
  - `src/renderer/src/test-fixtures/pmcc-assignment.ts`
- **E2E:**
  - `e2e/pmcc-assignment.spec.ts`: 23 tests covering every scenario and outline row
  - `e2e/pmcc-assignment-helpers.ts`, and `e2e/pmcc-timeline-helpers.ts` (the two-contract variant
    and the DGL seed)
  - `e2e/pmcc-assignment-risk-alert.spec.ts`: two alert-resolution tests
  - `e2e/pmcc-leg-timeline.spec.ts`: the assigned row reads `delivered at $118.00`

Sources: [extract: us-111](../.extracts/us-111.md), `plans/us-111/`,
`docs/us-111-implementation.md`.

Related stories:

- [us-101](./us-101-open-pmcc-position.md): the reserved `SHORT_CALL_ASSIGNED` role.
- [us-103](./us-103-pmcc-cost-basis.md): the ledger that signs the cover by action, and
  `appendPmccSnapshot`.
- [us-106](./us-106-pmcc-assignment-risk-alert.md): the alert this story resolves by writing the
  closing leg.
- [us-115](./us-115-sell-subsequent-pmcc-short-call.md): the next short after cover and keep.
- [us-119](./us-119-retire-pmcc-short-call.md): the cycle fold (`extendCycleNet`,
  `cycleDaysHeld`), the shared `FEES_NOT_NEGATIVE`, and the other two endings of a short.
- [us-120](./us-120-close-pmcc-position.md): `PMCC_CLOSED`, `LEAPS_CLOSE`, the terminal snapshot
  and the 460 px close sheet that this story mirrors.
- [us-10](./us-10-call-away.md): the wheel call-away, unchanged.
- US-108 (max if called, extrinsic), US-109 (timeline and seed) and US-118 (action map) have no
  feature page yet.

<!-- /generated -->

<!-- Hand-written notes below this line are preserved across regeneration. -->
