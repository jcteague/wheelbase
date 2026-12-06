# US-111 — Record a PMCC short call assignment

A PMCC whose short call has been assigned can now record how the trader settled it. **Record
Assignment →** opens a 460 px sheet that shows the assigned short, the LEAPS with its intrinsic
and extrinsic, and three settlements in a radio group:

- **exercise** the LEAPS to deliver the shares;
- **sell and cover**: sell the LEAPS and buy shares to deliver;
- **cover and keep**: buy shares to deliver and keep the LEAPS.

A live result card shows the cash and the realized P&L for the two closing settlements, or the
cycle net and the cost basis after for cover and keep. Confirming writes, in one transaction, a
`SHORT_CALL_ASSIGNED` leg and the settlement's own legs. Then one of two things happens. Exercise
and sell and cover close the position in `PMCC_CLOSED` with a terminal snapshot that carries
`final_pnl`. Cover and keep leaves it `PMCC_OPEN` with no short call and a basis raised by the
cover. Until this story nothing wrote `SHORT_CALL_ASSIGNED`. An assigned short stayed "current"
after its expiration, so US-106's assignment-risk alert kept firing. The US-109 timeline's
assigned row also read the placeholder `settlement recorded by US-111`.

Story: Linear [OPT-19](https://linear.app/optionswheel/issue/OPT-19) · Plan:
`plans/us-111/plan.md` · Types and figures: `plans/us-111/data-model.md` · Decisions:
`plans/us-111/research.md` · IPC contract: `plans/us-111/contracts/positions-assign-pmcc-short.md`

## Scope

- **In:**
  - the three settlements, with live previews computed by the same pure functions the service
    saves with;
  - early assignment, dated any day from the short's sale to its expiration;
  - an assignment recorded after the short's expiration while its outcome is unrecorded;
  - an assignment at a loss, with a note that names it;
  - the success views: `PMCC closed` with the final P&L, or `Short call covered` with the new basis
    and `Sell the next short call →`;
  - the timeline's settled assigned row and its `Exercised` LEAPS row;
  - US-106 alerts resolving after the assignment is recorded (two e2e tests).
- **Out:**
  - partial assignment;
  - exercising only some of the LEAPS contracts (rejected);
  - a timeline row for the share purchase;
  - broker auto-exercise detection;
  - editing or reversing a recorded assignment;
  - US-118's action map, which will absorb the header button;
  - any broker order (journal only).

No migration. `legs.instrument_type` already allows `STOCK`. `leg_role` and `trigger_event` have
no CHECK constraint.

## Behaviour

XYZ is US-109's Background: one LEAPS at $85 expiring 2028-01-21, and the $118 call expiring
2027-08-20, sold 2027-07-23 at $1.95. The basis is $6.55 / share ($655.00) and the effective share
cost $91.55. The quote is XYZ $121.40, with the LEAPS at $37.00 × $37.40 (mid $37.20, intrinsic
$36.40, extrinsic $0.80).

| Settlement     | What is written                                                                                                                       | Figures                                                                                                                                                                        |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Exercise       | `SHORT_CALL_ASSIGNED` `ASSIGN` 0 · `LEAPS_EXERCISED` `EXERCISE` at the LEAPS strike · closed on the assignment date                   | pay $8,500.00, deliver for $11,800.00, settlement cash +$3,300.00, **realized +$2,645.00**, which equals US-108's max if called, (118 − 91.55) × 100                           |
| Sell and cover | `SHORT_CALL_ASSIGNED` `ASSIGN` 0 · `LEAPS_CLOSE` `SELL` 37.20 · `ASSIGNMENT_COVER` STOCK `BUY` 121.40 · closed on the settlement date | sale +$3,720.00, shares −$12,140.00, delivery +$11,800.00, settlement cash +$3,380.00, **realized +$2,725.00**: $80.00 better than exercising, which is the extrinsic captured |
| Cover and keep | `SHORT_CALL_ASSIGNED` `BUY` 3.40 (the cover) · `ASSIGNMENT_COVER` STOCK `BUY` 121.40 · position stays open                            | cost to cover −$340.00, **cycle 9 net −$1.45 / share (−$145.00)**, **basis 6.55 → 9.95**, effective share cost 91.55 → 94.95                                                   |

```
exercise:        settlementCash = shortStrike × shares − leapsStrike × shares − fees
sell and cover:  settlementCash = sale × leapsShares + shortStrike × shares − sharePrice × shares − fees
closing:         realizedPnl    = settlementCash − ledger.basisTotal    (ledger recomputed from legs, before the insert)
cover and keep:  coverPerShare  = sharePrice − shortStrike   (+ debit, − credit), the short-side contribution
```

The loss case is DGL: an $80 LEAPS bought at $21.20 and a $99 short sold at $1.55, with the stock
at $99.40. Exercising realizes **−$65.00**, shown in the loss colour, with the note `The short
strike sat below your effective share cost of $99.65 — this assignment locks in a loss on the
diagonal`. Confirm stays enabled.

| Rule                                                 | Field / code                                                      | Message                                                                                                    |
| ---------------------------------------------------- | ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| PMCC is open                                         | `__phase__` / `invalid_phase`                                     | `Position is not in PMCC_OPEN phase`                                                                       |
| A short call is open                                 | `__root__` / `no_open_short_call`                                 | `This PMCC has no open short call to assign.`                                                              |
| Assignment not before the short's sale               | `assignmentDate` / `assignment_before_open`                       | `Assignment date cannot be before the short call was sold (2027-07-23)`                                    |
| Assignment not in the future (checked before expiry) | `assignmentDate` / `cannot_be_future`                             | `Assignment date cannot be in the future`                                                                  |
| Assignment not after the expiration                  | `assignmentDate` / `assignment_after_expiration`                  | `Assignment date cannot be after the expiration (2027-08-20)`                                              |
| Settlement not before the assignment                 | `settlementDate` / `before_assignment`                            | `Settlement date cannot be before the assignment date`                                                     |
| Settlement not in the future                         | `settlementDate` / `cannot_be_future`                             | `Settlement date cannot be in the future`                                                                  |
| Closing date not before the last recorded trade      | the closing date's field / `before_last_trade`                    | `Settlement date cannot be before the last recorded trade (YYYY-MM-DD)` (`Assignment date …` for exercise) |
| Prices positive                                      | `salePricePerShare`, `sharePricePerShare` / `must_be_positive`    | `LEAPS sale price must be greater than zero`, `Share purchase price must be greater than zero`             |
| Fees not negative                                    | `leapsFees`, `shareFees` / `must_be_non_negative`                 | `Fees cannot be negative.`                                                                                 |
| Exercise: LEAPS contracts = short contracts          | `settlement` / `leaps_cannot_cover`, `exercise_leaves_leaps_open` | `1 LEAPS contract cannot deliver 200 shares — sell and cover, or cover from the market`                    |

`assignPmccShort` checks the phase, then the open short, then the first issue from
`pmccAssignmentIssues`. The form's `superRefine` runs the same rule list, so the field shows the
engine's text before the round-trip. Each date field reports only its first broken rule, so it
never shows more than one message. The sheet preselects sell and cover when the quote shows
positive extrinsic. Otherwise it preselects exercise if the LEAPS can deliver, and sell and cover
if not.

## Design points

- **`PMCC_ASSIGNMENT_SETTLEMENT`** (`src/main/schemas.ts`) is the one place a settlement is paired
  with its outcome: `closes`, `phase`, the snapshot `triggerEvent` and the LEAPS leg's role.
  Exercise maps to `LEAPS_EXERCISED` and sell and cover to US-120's `LEAPS_CLOSE`, both with
  `PMCC_ASSIGNMENT_CLOSED` and `PMCC_CLOSED`. Cover and keep maps to `PMCC_SHORT_ASSIGNED`,
  `PMCC_OPEN` and no LEAPS leg. It is checked with `as const satisfies Record<…>`. The engine, the
  service and the leg builders all read from it.
- **`PMCC_ASSIGNMENT_READS`** (`src/main/core/pmcc-rules.ts`) says which optional inputs each
  settlement reads: settlement date, sale price, share price, LEAPS fees and share fees. An
  exercise reads only the LEAPS fees, because it settles on the assignment date. Cover and keep
  never reads a LEAPS input. The map `satisfies` a mapped type (`ReadsOf<S>`) built from the
  `AssignPmccShortPayload` union, so each flag must be `true` exactly when that payload member
  carries the field. The rules, the form's visible inputs and validation, and the result card all
  follow it.
- **Two new settlement roles.** `LEAPS_EXERCISED` and `ASSIGNMENT_COVER` join `LEAPS_CLOSE` in
  `PMCC_SETTLEMENT_ROLE_VALUES` (`src/main/core/types.ts`), now the only list of settlement roles.
  `isPmccBasisLegRole` became set-based, and `isPmccSettlementLegRole` is new. Settlement legs give
  the US-103 ledger no contribution, so `PMCC_LEG_SIDE`, keyed by `PmccBasisLegRole`, needs no
  entry for them.
- **Two new triggers.** `PMCC_ASSIGNMENT_CLOSED` is terminal and widens `PmccTerminalTriggerEvent`,
  so `appendPmccSnapshot` requires a `finalPnl` for it. `PMCC_SHORT_ASSIGNED` is an ordinary basis
  snapshot with `final_pnl NULL`.
- **The cover rides on the assigned leg.** For cover and keep, the `SHORT_CALL_ASSIGNED` leg
  carries the cover. The premium is |share price − strike|. The action is `BUY` for a debit, `SELL`
  for a credit, or `ASSIGN` when the cover is zero. The fees are the share fees. The ledger's sign
  by action and side then raises the basis with no ledger change. The `ASSIGNMENT_COVER` leg
  carries fees `0.0000`, so the fee counts once.
- **Basis from the recomputed ledger.** The closing settlements realize against
  `detail.pmccLedger.basisTotal`. `getPositionDetail` builds that with `pmccLedgerFromLegs` before
  any insert, not from the latest snapshot. This is US-120's rule, and it is immune to backdated
  snapshots.
- **The timeline cover is derived on the row.** The `SHORT_END` event for `ASSIGNED` stays as it
  was (`pricePerShare: null`). The fold's `endCash` derives `cover: PmccNet | null` from the event's
  contribution through `rollNet`, with the fees set apart, and puts it on the `END` row's type
  (`PmccEndCash`). A zero contribution gives `null`, which reads `— (assigned)` /
  `delivered at $118.00`. A debit reads `cover debit $3.40` / `−$340.00`.
  `LEAPS_EXERCISED` maps to the `LEAPS_CLOSE` event with `disposal: 'EXERCISED'`, labelled
  `Exercised`. `ASSIGNMENT_COVER` is filtered out as a silent leg (`isTimelineSilentLeg`), so it
  never shows as an `UNKNOWN` row.
- **Decided terms.** `assignmentTerms` (`src/main/services/pmcc-assignment-legs.ts`) defaults the
  dates and money4's every amount. Its type, `AssignmentTerms`, is derived from the payload union.
  The engine checks exactly the terms the leg rows store. The assignment date defaults to the
  short's expiration once it has passed, and to today otherwise. The settlement date defaults to
  the assignment date.

## Key files

`git diff --stat main...HEAD`: 72 files, +9,926 / −176.

**Main process**

- `src/main/core/types.ts`:
  - `LEAPS_EXERCISED` and `ASSIGNMENT_COVER` in `LegRole` and the PMCC role list;
  - `PMCC_SETTLEMENT_ROLE_VALUES` and `PmccSettlementLegRole`, derived from it;
  - `isPmccSettlementLegRole`, and the set-based `isPmccBasisLegRole`.
- `src/main/schemas.ts`:
  - the two triggers, and `PmccTerminalTriggerEvent` widened;
  - `PmccAssignmentSettlement` and `PMCC_ASSIGNMENT_SETTLEMENT`;
  - `AssignPmccShortPayloadSchema`, a `z.discriminatedUnion('settlement', …)`;
  - `AssignPmccShortPositionResult`.
- `src/main/core/costbasis.ts`: the pure `settlePmccAssignment`, whose input and result are both
  discriminated on `settlement`, plus `LeapsMark`. A private `realizedAgainstBasis` serves both
  closing branches.
- `src/main/core/pmcc-rules.ts`:
  - `pmccAssignmentIssues`, `pmccClosingDate` and `PMCC_ASSIGNMENT_READS`;
  - `NO_OPEN_SHORT_TO_ASSIGN` and the message constants;
  - per-field `firstBroken` chains.
- `src/main/core/lifecycle.ts`: `assignPmccShort` checks the phase, the open short and the rules,
  and returns `{ settlement, phase, closes, closingDate }`.
- `src/main/core/pmcc-timeline-types.ts`, `src/main/core/pmcc-timeline.ts`:
  - `PmccLeapsDisposal`;
  - `cover` on the assigned `END` row (`WithCover` on `PmccEndCash`);
  - `disposal` on the `LEAPS_CLOSE` event and the `CLOSE` row.
- `src/main/services/pmcc-timeline.ts`: `leapsCloseEvent` for `LEAPS_CLOSE` and `LEAPS_EXERCISED`,
  and the `isTimelineSilentLeg` filter.
- `src/main/services/pmcc-ledger.ts`: comments only. Settlement roles have no side.
- `src/main/services/assign-pmcc-short-position.ts`: `assignPmccShortPosition`. It loads the
  context, decides the terms, runs the engine and settles. One transaction then writes the legs,
  `UPDATE positions` (for a closing settlement) and `appendPmccSnapshot` last. It logs
  `pmcc_assignment_recorded` / `pmcc_assignment_rejected`.
- `src/main/services/pmcc-assignment-legs.ts`: the pure half. It holds `assignmentTerms`,
  `settleAssignment`, `assignedShortLeg` and `settlementLegs`.
- `src/main/ipc/positions.ts`, `src/preload/index.ts`, `src/preload/index.d.ts`:
  `positions:assign-pmcc-short`, with one Zod parse and today from the injected Eastern clock, and
  `window.api.assignPmccShort`.

**Renderer**

- `api/positions.ts`: the `LegRole` mirror and the `assignPmccShort` adapter.
- `lib/phase.ts`: the `LEG_ROLE_LABEL` entries `Short call assigned`, `LEAPS sold to close`,
  `LEAPS exercised` and `Shares bought to deliver`.
- `schemas/assign-pmcc-short.ts`, `hooks/useAssignPmccForm.ts`, `hooks/useAssignPmccShort.ts`:
  - one flat form object, which keeps typed values across settlement switches;
  - `superRefine` over `pmccAssignmentIssues`;
  - the payload mapping and the mutation, which also invalidates the alert queue.
- `hooks/useLeapsSnapshot.ts`: extracted from `ClosePmccSheet`, which now imports it.
- `lib/pmcc-assignment-view.ts`: every card, option note, the preselection and the result lines.
  The DTE is counted from the Eastern valuation day (`pmccTimeline.valuationDate`).
- `components/RecordPmccAssignmentSheet.tsx`, `RecordPmccAssignmentForm.tsx`,
  `RecordPmccAssignmentResultCard.tsx`, `RecordPmccAssignmentSuccess.tsx`: the sheet inside
  `PmccRollSheetDialog`, at `width={460}`.
- `components/PositionDetailActions.tsx`: `Record Assignment →` (`record-pmcc-assignment-btn`)
  inside `openPmcc && hasOpenShortCall`.
- `pages/usePmccSheets.ts` (`pmccAssign` slot, `pmccAssignmentContext` captured at open),
  `pages/PositionDetailPage.tsx`.
- `lib/pmcc-timeline-rows.ts`: `assignedAmounts`, and `leapsEventLabel` by disposal.

**Tests**

- Example and property tests for the settlement engine:
  - the max-if-called oracle;
  - extrinsic captured = sell and cover − exercise;
  - reconciliation;
  - scale invariance;
  - monotonicity;
  - contribution agreement.
- Example and property tests for the rules and `assignPmccShort`.
- Ledger and timeline tests: an exercise invariance property and no `UNKNOWN` row.
- Service tests through a real database, including the storage-failure rollback for each
  settlement, and `src/main/ipc/positions-assign-pmcc-short.test.ts`.
- Renderer tests for the schema, the view helpers, the hooks, the sheet, form, result card and
  success view, the header actions and the page.
- `e2e/pmcc-assignment.spec.ts` with `e2e/pmcc-assignment-helpers.ts`: 23 tests, one per scenario
  and outline row.
- Two alert-resolution tests in `e2e/pmcc-assignment-risk-alert.spec.ts`.
- `e2e/pmcc-leg-timeline.spec.ts`: the assigned row now reads `delivered at $118.00`.

## Flow

```mermaid
sequenceDiagram
    participant HDR as PositionDetailActions
    participant UI as RecordPmccAssignmentSheet / Form
    participant IPC as positions:assign-pmcc-short
    participant SVC as assignPmccShortPosition
    participant ENG as assignPmccShort + settlePmccAssignment (core)
    participant DB as SQLite

    HDR->>UI: Record Assignment → (PMCC_OPEN, short open or expired unrecorded)
    UI->>UI: preview via settlePmccAssignment (live, useWatch on settlement)
    UI->>UI: superRefine runs pmccAssignmentIssues (fields from PMCC_ASSIGNMENT_READS)
    UI->>IPC: Confirm Assignment { positionId, settlement, dates?, prices, fees? }
    IPC->>IPC: AssignPmccShortPayloadSchema (discriminated union), Eastern today
    IPC->>SVC: parsed payload
    SVC->>DB: read position, legs → pmccLedgerFromLegs, open legs
    SVC->>SVC: assignmentTerms (defaults, money4)
    SVC->>ENG: assignPmccShort(phase, open short, contracts, last trade, today, terms)
    alt a rule is broken
        ENG-->>SVC: ValidationError(field, code, message)
        SVC-->>UI: rejection on its field, nothing written
    else valid
        SVC->>ENG: settlePmccAssignment(terms, basisTotal from the recomputed ledger)
        ENG-->>SVC: figures (realizedPnl, or the cover contribution)
        SVC->>DB: BEGIN · insert SHORT_CALL_ASSIGNED (cover on it for cover and keep)
        SVC->>DB: insert LEAPS_EXERCISED, or LEAPS_CLOSE + ASSIGNMENT_COVER, or ASSIGNMENT_COVER
        opt closing settlement
            SVC->>DB: UPDATE positions → PMCC_CLOSED / CLOSED / closed_date
        end
        SVC->>DB: appendPmccSnapshot(PMCC_ASSIGNMENT_CLOSED + final_pnl, or PMCC_SHORT_ASSIGNED) · COMMIT
        SVC-->>UI: legs, position, snapshot, figures, ledger
        UI->>UI: success (PMCC closed · +$2,725.00, or Short call covered · $9.95 / share)
    end
```

```mermaid
stateDiagram-v2
    direction LR
    state PMCC_OPEN {
        Covered: LEAPS + short call open
        LeapsOnly: LEAPS open · no short call
    }
    Covered --> PMCC_CLOSED: assigned · exercise (closes on assignment date)
    Covered --> PMCC_CLOSED: assigned · sell and cover (closes on settlement date)
    Covered --> LeapsOnly: assigned · cover and keep (basis + cover)
    Covered --> LeapsOnly: expire / buy back (US-119)
    LeapsOnly --> Covered: sell the next short (US-115)
    LeapsOnly --> PMCC_CLOSED: sell the LEAPS (US-120)
    PMCC_CLOSED --> [*]
```

## Deviations from the plan

- **One issue per date field.** The rules build each date field as an ordered `firstBroken` chain,
  so a field never reports two issues. The assignment-date chain is before sale, future, after
  expiration, then (for exercise) before the last trade. The settlement-date chain is before the
  assignment, future, then before the last trade. The plan listed the last-trade rule as a separate
  step after both fields.
- **The timeline cover lives on the end row.** data-model.md put `cover: PmccNet | null` on the
  `PmccShortEnd` `ASSIGNED` member. The code leaves the event unchanged and adds `cover` on
  `PmccEndCash` (the `END` row), derived in the fold from the event's contribution. Storing it on
  the event as well would hold the same figure twice.
- **A blocked exercise prices nothing.** When the LEAPS contracts differ from the short contracts,
  the exercise option shows `not available for these contracts` and no extrinsic. The result card
  shows no preview; the contract error beside the radio group takes its place. The preselection
  and the sell-and-cover note also skip the exercise figure.
- **DTE from the Eastern valuation day.** The LEAPS card counts DTE from
  `pmccTimeline.valuationDate`, so 2027-08-24 reads `150 DTE`. The layout e2e relaunches at
  2027-08-23 to match the AC's `151 DTE` (research Open Question 6, still open).
- **`PMCC_ASSIGNMENT_READS`** is new. It is a map checked against the payload union, and it
  replaces per-settlement conditionals in the rules, the form schema and the view helpers.
- **The leg builders and decided terms** moved to `src/main/services/pmcc-assignment-legs.ts`, as
  the plan allowed. `AssignmentTerms` is derived from the payload type.
- **Smaller ones:**
  - the IPC tests are their own file, `src/main/ipc/positions-assign-pmcc-short.test.ts`;
  - the service has no LEAPS quote, so a saved exercise's `extrinsicForfeited` is `null`;
  - `rowAmounts` shows an exercised LEAPS `CLOSE` row as cash paid, not cash received.
