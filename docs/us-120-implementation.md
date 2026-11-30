# US-120 — Close a PMCC by selling the LEAPS

A PMCC that holds only its LEAPS can now be ended. **Close Position →** opens a 460 px sheet where
the trader records the LEAPS sale (price, fill date, fees) and sees the realized result reconciled
to the US-103 cost basis before confirming. Confirming writes one `LEAPS_CLOSE` `SELL` leg, moves
the position to the new terminal phase `PMCC_CLOSED` (`status = 'CLOSED'`, `closed_date`) and
appends a terminal cost-basis snapshot carrying `final_pnl`, all in one transaction, as the wheel's
US-4 / US-10 close paths do. Until this story a PMCC had no way to end: `WheelPhase` stopped at
`PMCC_OPEN`, and the ledger would have folded a LEAPS sale into the basis (−$15.60 for XYZ).

Story: Linear [OPT-26](https://linear.app/optionswheel/issue/OPT-26) · Plan:
`plans/us-120/plan.md` · Types and figures: `plans/us-120/data-model.md` · Decisions:
`plans/us-120/research.md` · IPC contract: `plans/us-120/contracts/positions-close-pmcc.md`

## Scope

- **In:** selling all of the held LEAPS' contracts at a price, fill date and fees; the preview's
  proceeds, fees, cost basis, final P&L, % of basis and the reconciliation line, from the same
  pure function the service saves with; the gold loss note on a losing close; a sheet that works
  with no LEAPS quote; the success state; the closed detail page (banner `Final P&L`, no header
  actions, "at close" basis labels); the closed list card.
- **Out:** closing under an open short call (refused — retire or roll it first, US-119 / US-104);
  partial LEAPS sales; editing or reversing a recorded close; the LEAPS expiring or being
  exercised; assignment settlements (US-111, which will reuse `PMCC_CLOSED` and `LEAPS_CLOSE`);
  US-118's CLOSED lanes, BROKEN lane and `0 open` guardrail (named `it.todo`s in the e2e spec);
  any broker order (journal only).

No migration: `positions.closed_date`, `cost_basis_snapshots.final_pnl`, the free-text
`trigger_event` and `legs.fees` already exist.

## Behaviour

The sale **settles against** the basis; it does not move it. `LEAPS_CLOSE` is a settlement leg
that the US-103 ledger skips, so the Cost basis drawer, the list card and the timeline summary all
still read $8.50 / share after the close without any closed-position branch (research ADR
"`LEAPS_CLOSE` is a settlement leg").

```
proceeds       = salePricePerShare × 100 × contracts
settlementCash = proceeds − fees
finalPnl       = settlementCash − ledger.basisTotal        (ledger read before the leg is written)
percentOfBasis = finalPnl ÷ basisTotal × 100, or null when basisTotal ≤ 0
```

XYZ (one contract, basis $850.00): sale $24.10 → proceeds `2410.0000`, final P&L `+$1,560.00`,
`+183.5% of basis`. Fees of $0.65 → `+$1,559.35`. Sale $6.40 → `−$210.00` in the loss colour,
confirm still enabled. Three contracts → `$7,230.00` against `$2,550.00`, `+$4,680.00`. The
`+$160.00` "LEAPS leg alone" figure never appears.

| Rule                                   | Where it is enforced                                     | Message                                                                                                             |
| -------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| PMCC is open                           | engine (`__phase__` / `invalid_phase`), header hides it  | `Position is not in PMCC_OPEN phase`                                                                                |
| No short call open                     | engine (`__root__` / `short_call_open`), header hides it | `This PMCC has an open short call — selling the LEAPS would leave it naked. Retire or roll the short call first.`   |
| Sale price greater than zero           | shared rules, `pmccLeapsCloseIssues`                     | `Sale price must be greater than zero`                                                                              |
| Fees not negative                      | shared rules                                             | `Fees cannot be negative.`                                                                                          |
| Fill not before the LEAPS was bought   | shared rules, when the LEAPS fill is the later bound     | `Fill date cannot be before the LEAPS was bought (YYYY-MM-DD)`                                                      |
| Fill not before the last short retired | shared rules, when the short is later **or ties**        | `Fill date cannot be before the last short call was retired (YYYY-MM-DD)`                                           |
| Fill not in the future                 | shared rules, against the Eastern `today`                | `Fill date cannot be in the future`                                                                                 |
| Losing close below the LEAPS cost      | advisory only (gold note), confirm stays on              | `The LEAPS is being sold $16.10 / share below its cost to date; short-call credits of $14.00 recover all but $2.10` |

The naked-call rule runs before the field rules, so a direct IPC call with an open short and a bad
price still gets `short_call_open`. The fill-date floor is US-115's `pmccFillDateFloor` over the
held LEAPS' fill and `lastShortRetiredOn` (through `PositionDetail.pmccShortRetiredOn`); a tie
binds on the short, as in US-115. The form runs the same rule list in `superRefine`, so it shows
the engine's text on the same field before the round-trip, and the service stays the authority.

The loss note shows only when the final P&L is negative, the sale is below the LEAPS cost per
share, net short-call credits are positive and they fall short of that gap; its figures are per
share and exclude fees. A loss from fees alone, a LEAPS-only position with no credits, or net
buyback debits shows the loss with no note.

After the close the detail page shows `Closed on 2027-07-19 · Final P&L +$1,560.00` (green, or red
by sign, from the latest snapshot's `finalPnl`), the header holds only the `PMCC Closed` badge, the
drawer reads `Cost basis at close / share $8.50`, and the leg timeline's last LEAPS row reads
`Sold to close`. The list card moves to the closed list and labels its footer `Cost basis at
close`.

## Key files

**Main process**

- `src/main/core/types.ts` — `PMCC_CLOSED` in `WheelPhase`; `PmccPhase` widened, plus
  `PmccOpenPhase`, `PmccClosedPhase`, `PmccSettlementLegRole`, `PmccBasisLegRole` and
  `isPmccBasisLegRole` (the one place that names the settlement roles).
- `src/main/core/costbasis.ts` — pure `settlePmccClose`, called by the service and by the sheet's
  preview; `RangeError` on bad contracts or non-finite money.
- `src/main/core/pmcc-rules.ts` — `pmccLeapsCloseIssues` and its rule constants
  (`SHORT_CALL_OPEN`, `SALE_PRICE_NOT_POSITIVE`, `beforeShortRetired`, `beforeLeapsBought`), and
  `CLOSE_FILL_DATE_IN_FUTURE`, now shared with US-119's close-early rules. Reuses US-115's
  `pmccFillDateFloor` and US-119's `FEES_NOT_NEGATIVE`.
- `src/main/core/lifecycle.ts` — pure `closePmccLeaps` (phase → naked-call → field rules →
  `{ phase: 'PMCC_CLOSED' }`); `requirePmccOpenPhase` now `asserts currentPhase is PmccOpenPhase`.
- `src/main/services/pmcc-ledger.ts` — `PMCC_LEG_SIDE` keyed by `PmccBasisLegRole`,
  `isPmccBasisLeg`, and `appendPmccSnapshot` taking a `finalPnl` exactly for a terminal trigger.
- `src/main/core/pmcc-timeline-types.ts`, `src/main/core/pmcc-timeline.ts`,
  `src/main/services/pmcc-timeline.ts` — the timeline's `LEAPS_CLOSE` event carries `fees` and no
  contribution; `applyLeapsClose` adds the `CLOSE` row and leaves the replay alone.
- `src/main/services/close-pmcc-position.ts` — `closePmccPosition`: guards, settlement, then one
  transaction writing the leg, the position and the snapshot (last).
- `src/main/schemas.ts` — `PMCC_LEAPS_CLOSED` in `PmccTriggerEvent`, `PmccTerminalTriggerEvent`,
  `ClosePmccPayloadSchema`, `ClosePmccPositionResult`.
- `src/main/pmcc-phase.ts` — `PMCC_CLOSED` is a known PMCC phase.
- `src/main/ipc/positions.ts`, `src/preload/index.ts`, `src/preload/index.d.ts` —
  `positions:close-pmcc` (one Zod parse, one service call, today from the injected clock) and
  `window.api.closePmcc`.

**Renderer**

- `api/positions.ts` — `PMCC_CLOSED` in the `WheelPhase` mirror; `closePmcc` adapter.
- `lib/phase.ts` — the four phase maps' `PMCC_CLOSED` entries (`PMCC Closed`, `Closed`,
  `text-muted`).
- `schemas/close-pmcc.ts`, `hooks/useClosePmccForm.ts`, `hooks/useClosePmccPosition.ts` — the
  RHF + Zod form, defaults (sale = LEAPS mid to the cent, fill = today, fees `0.00`), payload
  mapping and the mutation.
- `lib/pmcc-close-view.ts` — every figure and line of copy: `Your LEAPS` card, `This position`
  card, the result (cash line, P&L, % of basis, reconciliation, loss note) and the success
  summary.
- `components/ClosePmccSheet.tsx`, `ClosePmccForm.tsx`, `ClosePmccResultCard.tsx`,
  `ClosePmccSuccess.tsx` — the sheet in `PmccRollSheetDialog` at `width={460}`.
- `components/PositionDetailActions.tsx` — `Close Position →` (`close-pmcc-btn`) when LEAPS-only;
  every PMCC button now sits inside one `PMCC_OPEN` gate.
- `pages/usePmccSheets.ts`, `pages/PositionDetailPage.tsx` — the `pmccClosePosition` sheet slot
  and `pmccClosePositionContext`, captured at open so the success view outlives the refetch.
- `pages/PositionDetailContent.tsx` — the closed banner's `Final P&L`.
- `components/position-cockpit/PmccCostBasis.tsx`, `PositionCockpit.tsx`,
  `components/position-card/PmccCard.tsx`, `lib/pmcc-card-display.ts` — "at close" labels and the
  closed branch for `PMCC_CLOSED`.

**Tests:** example and property tests (fast-check) for `settlePmccClose` (reconciliation, scaling,
monotonicity, sign), the close rules and floor, `closePmccLeaps` (naked-call rule), and the
timeline's sale invariance; service tests through a real database including the storage-failure
rollback; `src/main/ipc/positions-close-pmcc.test.ts`; renderer tests for the schema, view
helpers, hooks, sheet, form, success state, header actions, page and closed surfaces; and
`e2e/pmcc-close-position.spec.ts` with `e2e/pmcc-close-helpers.ts` — 17 tests, one per scenario
and outline row, plus two named `it.todo`s for US-118.

## Flow

```mermaid
sequenceDiagram
    participant HDR as PositionDetailActions
    participant UI as ClosePmccSheet / ClosePmccForm
    participant IPC as positions:close-pmcc
    participant SVC as closePmccPosition
    participant ENG as closePmccLeaps + settlePmccClose (core)
    participant DB as SQLite

    HDR->>UI: Close Position → (PMCC_OPEN, LEAPS open, no short)
    UI->>UI: preview via settlePmccClose + closePmccResult (live, useWatch)
    UI->>UI: superRefine runs pmccLeapsCloseIssues (same messages as the engine)
    UI->>IPC: Confirm Close { positionId, salePricePerShare, fillDate, fees }
    IPC->>SVC: parsed payload, Eastern today
    SVC->>DB: read position, legs, ledger, last short retired
    SVC->>ENG: closePmccLeaps(phase, open short, sale, floor, today)
    alt a rule is broken
        ENG-->>SVC: ValidationError(field, code, message)
        SVC-->>UI: rejection on its field — nothing written
    else valid
        SVC->>ENG: settlePmccClose(sale, contracts, fees, ledger.basisTotal)
        ENG-->>SVC: proceeds, settlementCash, finalPnl, percentOfBasis
        SVC->>DB: BEGIN · insert LEAPS_CLOSE SELL leg
        SVC->>DB: UPDATE positions → PMCC_CLOSED / CLOSED / closed_date
        SVC->>DB: appendPmccSnapshot(PMCC_LEAPS_CLOSED, final_pnl) · COMMIT
        SVC-->>UI: position, leg, snapshot, settlement, ledger
        UI->>UI: success view (PMCC closed · +$1,560.00 · held 308 days · Back to positions)
    end
```

```mermaid
stateDiagram-v2
    direction LR
    state PMCC_OPEN {
        Covered: LEAPS + short call open
        LeapsOnly: LEAPS open · no short call
    }
    Covered --> LeapsOnly: expire / buy back short (US-119)
    LeapsOnly --> Covered: sell the next short (US-115)
    LeapsOnly --> PMCC_CLOSED: sell the LEAPS (US-120)
    PMCC_CLOSED --> [*]
```

## Deviations from the plan

- **Form field name.** The form field is `salePricePerShare`, the IPC payload's key, not
  `salePrice`; a server field error then lands on the input of the same name with no remapping.
  `closePmccDefaults` and `toClosePmccPayload` use the same key.
- **Snapshot typing.** `appendPmccSnapshot`'s per-trigger typing is a lookup table,
  `PmccFinalPnlByTrigger` (a mapped type over `PmccTriggerEvent`), indexed for the option and for
  the recorded `finalPnl`, plus an untyped-per-trigger implementation overload, instead of the two
  inline conditional types in data-model.md § 3.3. It gives the same guarantees (a terminal trigger
  needs `finalPnl`; any other forbids it; the result's `finalPnl` is `string` exactly when
  terminal) with no cast in the implementation.
- **Where the ledger skips the sale.** `orderedLedgerEvents` / `pmccLedgerFromLegs` are not
  filtered. The sale still appears as an event; `eventContribution` gives it no contribution
  through the new `isPmccBasisLeg` (which replaces the now-private `isKnownPmccLeg` at that call
  site), and `legContribution` accepts only `LegWithRole<PmccBasisLegRole>`.
- **Future-date constant.** The `Fill date cannot be in the future` rule (no full stop) is a named
  constant, `CLOSE_FILL_DATE_IN_FUTURE` in `pmcc-rules.ts`, shared by US-119's
  `pmccShortCloseIssues` and US-120's `pmccLeapsCloseIssues`, rather than the `lifecycle.ts`
  string the plan pointed at.
- **Sheet slot.** The sheet lives in US-119's `usePmccSheets.ts` as the `'pmccClosePosition'` slot
  (US-119 already used `'pmccClose'` for Close Short Early), with `handleClosePmcc` /
  `handleCloseClosePmcc` and a `PmccClosePositionContext` captured at open; the plan put a
  `closePmcc` kind in `usePositionDetailSheets.ts`.
- **Header gate.** Every PMCC header button, including US-104's `Roll Short Call →` and US-105's
  `Roll LEAPS →`, now sits inside one `PMCC_OPEN` fragment, so a closed PMCC (whose
  `pmccOpenLegs` still returns the sold LEAPS) shows no action.
- **"At close" labels.** The closed PMCC list card's footer reads `Cost basis at close` and the
  Cost basis drawer `Cost basis at close / share`; `derivePmccCardDisplay` and `PmccCard` also treat
  `phase === 'PMCC_CLOSED'` as closed. US-103's closed-card e2e (`e2e/pmcc-position-card.spec.ts`)
  now asserts the new label.
- **Loss note per share excludes fees.** data-model.md § 7 derives the note's "recover all but"
  figure as the loss ÷ shares (210 ÷ 100 = 2.10), which carries the fees. The code computes it as
  (LEAPS cost − sale) − credits per share, so every figure in the note is per share and free of
  fees, and the note is shown only when that remainder is positive. Both give $2.10 for the
  fee-free XYZ case; they differ once fees are entered (review fix 1).
- **Smaller ones.** The service reads the floor's last-short date and the ledger from the
  `PositionDetail` that `loadPmccRollContext` returns (`pmccShortRetiredOn`, `pmccLedger`), which
  are built from `lastShortRetiredOn` and `pmccLedgerFromLegs`; the IPC test is its own file,
  `src/main/ipc/positions-close-pmcc.test.ts`; the result card is a fourth component,
  `ClosePmccResultCard.tsx`; the closed banner also turns red for a loss.
