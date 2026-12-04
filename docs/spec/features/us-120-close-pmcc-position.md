# US-120: Close a PMCC by selling the LEAPS

<!-- generated:from us-120 -->

## Summary

A PMCC that holds only its LEAPS can now be ended. The detail page offers **`Close Position →`**
(`close-pmcc-btn`) when the position is `PMCC_OPEN`, a LEAPS is held and no short call is open. It
opens a 460 px sheet where the trader records the LEAPS sale (price per share, fill date, fees) and
sees the realized result reconciled to the US-103 cost basis before confirming.

Confirming writes, in one transaction:

1. one `LEAPS_CLOSE` / `SELL` leg on the LEAPS held now;
2. the `positions` row moved to the new terminal phase **`PMCC_CLOSED`**, `status = 'CLOSED'`,
   `closed_date` = the fill date;
3. a terminal cost-basis snapshot, trigger `PMCC_LEAPS_CLOSED`, carrying `final_pnl` — written
   last.

This mirrors the wheel's US-4 / US-10 close paths. Journal only: no broker order is placed.

The trader sees this behaviour today:

- **The sale settles against the basis; it does not move it.** `LEAPS_CLOSE` is a settlement leg
  the US-103 ledger skips, so the Cost basis drawer, the list card and the timeline summary all
  still read XYZ's $8.50 / share after the close. Closed surfaces label it the basis **at close**.
- **The preview and the saved figure are one function.** `settlePmccClose` computes proceeds,
  settlement cash, final P&L and % of basis for both the service and the sheet's live preview.
- **A losing close is allowed.** The final P&L shows in the loss colour, with a gold note when the
  sale is below the LEAPS cost and the short-call credits do not cover the gap; confirm stays
  enabled.
- **Selling under an open short call is refused.** The button is absent, and a direct IPC call is
  rejected with `short_call_open` — selling the LEAPS would leave the short naked.
- **A closed PMCC offers no actions.** The header shows only the `PMCC Closed` badge; the closed
  banner reads `Closed on 2027-07-19 · Final P&L +$1,560.00`.
- **A classic wheel is unchanged.**

**No migration.** `closed_date`, `final_pnl`, the free-text `trigger_event` and `legs.fees`
already existed.

Story: Linear OPT-26 / US-120 (there is no story file). Builds on US-101, US-103, US-104, US-105,
US-109, US-115 and US-119.

## Acceptance criteria

The scenarios come from Linear OPT-26. The fixture is US-109's XYZ Background with cycle 9 dropped
(LEAPS $85.00 · 2028-01-21 bought 2027-07-09 at $23.50; 8 cycles; basis $8.50, effective share
cost $93.50, 62.2% of LEAPS cost recovered), valued 2027-07-19. `e2e/pmcc-close-position.spec.ts`
has one test per scenario and outline row: 17 tests, plus two named `it.todo`s for US-118.

1. **Close the position by selling the LEAPS.** Sale $24.10 on 2027-07-19: one `LEAPS_CLOSE` /
   `SELL` leg at `24.1000`; the position reads `PMCC_CLOSED` / `CLOSED` / `2027-07-19`; the
   latest snapshot holds `final_pnl '1560.0000'` and `basis_per_share '8.5000'`; the success state
   reads `+$1,560.00` and never `+$160.00` (the LEAPS-leg-alone trap); the drawer reads `$8.50`; no
   `broker:` channel is invoked.
2. **The sheet shows what is being sold and what it settles against.** `Your LEAPS` reads `$85.00`,
   `2028-01-21 · 186 DTE`, `2027-07-09 at $23.50`, `1`, `$24.10 ($23.80 × $24.40)` and `$18.10 ·
$6.00`. The position line reads `8 cycles · $14.00 / share credits realized · 62.2% of LEAPS
cost recovered · held since 2026-09-14`. The sale defaults to the mid (`24.10`, editable), with
   the hint `defaults to the mid · bid $23.80 · ask $24.40`; fill date `2027-07-19`; fees `0.00`.
3. **The preview reconciles proceeds to the cost basis before confirming.** `Proceeds $2,410.00 ·
fees $0.00 · cost basis $850.00`, `Final P&L +$1,560.00` in green with `+183.5% of basis`, and
   `LEAPS cost $22.50 − credits $14.00 = cost basis $8.50 / share`.
4. **Fees reduce the realized figure and are counted once.** Fees $0.65 → `+$1,559.35`; the new leg
   carries `fees '0.6500'`; the snapshot's basis stays `8.5000`, its `final_pnl` is `1559.3500`.
5. **A losing close is allowed and shown as one.** Sale $6.40 → `−$210.00` in red and the note `The
LEAPS is being sold $16.10 / share below its cost to date; short-call credits of $14.00 recover
all but $2.10`; confirm succeeds with `final_pnl '-210.0000'`.
6. **Proceeds scale with contracts, per-share figures do not.** Three contracts → `Proceeds
$7,230.00`, `cost basis $2,550.00`, `+$4,680.00`, `$8.50 / share ($2,550.00)`.
7. **A LEAPS that never had a short call closes against its own cost.** LEAPS only, valued
   2027-08-13, sale $21.00 → `Proceeds $2,100.00`, `cost basis $1,980.00`, `+$120.00`; the line
   starts `0 cycles · no short call was ever sold`; a 2027-05-31 fill shows `Fill date cannot be
before the LEAPS was bought (2027-06-01)`.
8. **Selling the LEAPS under an open short call is refused.** No `close-pmcc-btn`; a direct
   `window.api.closePmcc` returns `__root__` / `short_call_open`; nothing is written.
9. **Outline: Reject invalid close input.** Four rows, confirm disabled on each:
   - sale $0.00 → `Sale price must be greater than zero`
   - fill 2027-07-15 → `Fill date cannot be before the last short call was retired (2027-07-16)`
   - fill 2027-07-20 → `Fill date cannot be in the future`
   - fees −$1.00 → `Fees cannot be negative.`
10. **The sheet works with no quote.** Mid, Δ and intrinsic · extrinsic read `—`; the sale is empty
    and the result card reads `Enter the sale price to preview the result.`; typing 24.10 shows the
    figures and the close succeeds.
11. **A failed save leaves the position open.** A storage failure shows `Could not close the
position. Your entries are preserved. Try again.`; no leg is written, the position is still
    `PMCC_OPEN` / `ACTIVE`, the basis still $8.50, and `Close Position →` is still offered.
12. **Success state closes the loop.** `PMCC closed`, `+$1,560.00`, `held 308 days · 8 cycles ·
62.2% of LEAPS cost recovered by credits`; no annualized figure; `Back to positions` lands on the
    list.
13. **The closed position renders from the terminal snapshot.** The banner reads `Closed on
2027-07-19 · Final P&L +$1,560.00`; the header holds only `PMCC Closed`; the drawer reads `Cost
basis at close / share` `$8.50`, `$93.50`, `62.2%`; the timeline summary reads `8 · 8 closed`;
    the last LEAPS row reads `Sold to close` `$24.10` `2027-07-19`; the list shows XYZ as closed with
    `Cost basis at close` `$850.00`.
14. **The wheel is unchanged.** A `CSP_OPEN` wheel shows US-4's close form and no PMCC text or
    button.

US-118's BROKEN lane (scenario 5) and "both lanes read CLOSED" / `0 open` (scenario 13) are named
`it.todo`s until US-118 lands.

Recorded deviations from the story text:

- **The final P&L settles against the recomputed ledger's `basisTotal`**, not `basis_per_share ×
100 × contracts` from the latest snapshot (drift on rounding; no snapshot on a seeded position).
- **Money crosses IPC as numbers**, not 4-dp strings, like every sibling PMCC payload.
- **`settlePmccClose` also returns `percentOfBasis`**, so the `+183.5% of basis` figure is
  engine-tested.
- **`LEAPS_CLOSE` leaves the US-103 ledger.**

## What was built

### Vocabulary

- `WheelPhase` gains **`PMCC_CLOSED`**. `PmccPhase = Extract<WheelPhase, 'PMCC_OPEN' |
'PMCC_CLOSED'>`, with `PmccOpenPhase` (what every PMCC write guard accepts) and `PmccClosedPhase`
  (what `closePmccLeaps` returns). `requirePmccOpenPhase` now asserts `PmccOpenPhase`.
  `KNOWN_PMCC_PHASES` and the renderer's four phase maps name it (`PMCC Closed`, `Closed`,
  `text-muted`). No `PMCC_LEAPS_ONLY` is added.
- `PmccSettlementLegRole = Extract<PmccLegRole, 'LEAPS_CLOSE'>` and `PmccBasisLegRole =
Exclude<PmccLegRole, PmccSettlementLegRole>`; `isPmccBasisLegRole` in `src/main/core/types.ts`
  is the one place that names the settlement roles (US-111 adds its own there).
- `PmccTriggerEvent` gains `PMCC_LEAPS_CLOSED`; `PmccTerminalTriggerEvent` names the triggers
  that close a PMCC.

### The settlement rule

```text
proceeds       = salePricePerShare × 100 × contracts
settlementCash = proceeds − fees
finalPnl       = settlementCash − ledger.basisTotal        (ledger read before the leg is written)
percentOfBasis = finalPnl ÷ basisTotal × 100              (4 dp; null when basisTotal ≤ 0)
```

`settlePmccClose` in `src/main/core/costbasis.ts` is pure (`decimal.js`, `ROUND_HALF_UP`, 4 dp)
and throws `RangeError` for non-positive-integer contracts or non-finite money. The +$1,560 is
campaign accounting: it equals the sum of every cash flow, not a tax-lot P&L.

The ledger skips the sale: `PMCC_LEG_SIDE` is keyed by `PmccBasisLegRole`, `legContribution` takes
only basis legs, and `eventContribution` gives a `LEAPS_CLOSE` event no contribution through
`isPmccBasisLeg` (the event list itself is not filtered). In US-109's timeline the `LEAPS_CLOSE`
event carries `fees` and no contribution, and `applyLeapsClose` appends its `CLOSE` row without
touching the replay, so every `basisAfter` and summary figure is unchanged by the sale (a property
test).

| Case               | Proceeds    | Fees     | Basis       | Final P&L   | % of basis |
| ------------------ | ----------- | -------- | ----------- | ----------- | ---------- |
| XYZ 24.10 × 1      | `2410.0000` | `0.0000` | `850.0000`  | `1560.0000` | `183.5294` |
| XYZ with fees 0.65 | `2410.0000` | `0.6500` | `850.0000`  | `1559.3500` | `183.4529` |
| XYZ 6.40 (losing)  | `640.0000`  | `0.0000` | `850.0000`  | `-210.0000` | `-24.7059` |
| XYZ 24.10 × 3      | `7230.0000` | `0.0000` | `2550.0000` | `4680.0000` | `183.5294` |
| LEAPS only 21.00   | `2100.0000` | `0.0000` | `1980.0000` | `120.0000`  | `6.0606`   |

### Engine and shared rules

`closePmccLeaps` in `src/main/core/lifecycle.ts` is pure. It runs, first failure throws:

| #   | Rule                                     | field               | code                   |
| --- | ---------------------------------------- | ------------------- | ---------------------- |
| 1   | phase is not `PMCC_OPEN`                 | `__phase__`         | `invalid_phase`        |
| 2   | a short call is open                     | `__root__`          | `short_call_open`      |
| 3   | sale price ≤ 0                           | `salePricePerShare` | `must_be_positive`     |
| 4   | fees < 0                                 | `fees`              | `must_be_non_negative` |
| 5a  | fill before the LEAPS fill (LEAPS later) | `fillDate`          | `before_leaps_open`    |
| 5b  | fill before the last short retired       | `fillDate`          | `before_short_retired` |
| 6   | fill after today (New York)              | `fillDate`          | `cannot_be_future`     |

Rules 3–6 are `pmccLeapsCloseIssues` in `src/main/core/pmcc-rules.ts`, run by both the engine and
the renderer's `closePmccSchema` `superRefine`, so the form shows the engine's text on the same
field before the round-trip. The floor is US-115's `pmccFillDateFloor({ previousShortRetiredOn,
leapsFillDate })`, so a tie binds on the short as in US-115; the message names the ISO date. The
same file adds `SHORT_CALL_OPEN`, `SALE_PRICE_NOT_POSITIVE`, `beforeShortRetired`,
`beforeLeapsBought` and `CLOSE_FILL_DATE_IN_FUTURE` (`Fill date cannot be in the future`, no full
stop), now shared with US-119's close-early rules; it reuses US-119's `FEES_NOT_NEGATIVE`. The
naked-call rule runs first, so a bad price under an open short still reports `short_call_open`.

### Service

`closePmccPosition(db, positionId, payload, { today })` in
`src/main/services/close-pmcc-position.ts`:

1. `loadPmccRollContext` (not found, no LEAPS) and the engine run inside `logPmccRollRejection`
   (`pmcc_close_rejected`).
2. The sale is `money4`'d once (price, fees; `fillDate ?? today`), so what the engine checks is
   what the row stores.
3. The floor reads `PositionDetail.pmccShortRetiredOn` (from `lastShortRetiredOn`) and the held
   LEAPS' fill; the settlement reads `PositionDetail.pmccLedger.basisTotal`.
4. One `db.transaction`: `insertLegRow` (the `LEAPS_CLOSE` leg) → `UPDATE positions SET phase,
status = 'CLOSED', closed_date, updated_at` → `appendPmccSnapshot` with `triggerEvent:
'PMCC_LEAPS_CLOSED'` and `finalPnl`, last. A failed snapshot rolls back the leg and the position.

`appendPmccSnapshot` stays the one PMCC snapshot writer. Its options and result are typed per
trigger through a lookup table, `PmccFinalPnlByTrigger`: a terminal trigger requires `finalPnl`
and returns it as `string`; every other trigger forbids it and returns `null`. Existing callers
compile unchanged.

### Renderer

- **Entry point.** `PositionDetailActions` puts every PMCC button inside one `PMCC_OPEN` fragment;
  `Close Position →` shows when `hasOpenLeaps && !hasOpenShortCall`. `pmccOpenLegs` is not
  cleared after a close (the list would drop the closed card), so the phase gate is what hides
  `Roll LEAPS →` on a closed PMCC.
- **Sheet state.** `usePmccSheets.ts` adds the `pmccClosePosition` slot and
  `pmccClosePositionContext` (held LEAPS, ledger, timeline, `pmccShortRetiredOn`, `today =
pmccTimeline.valuationDate`), captured at open so the success view outlives the refetch.
- **Sheet.** `ClosePmccSheet` in `PmccRollSheetDialog` at `width={460}`, `label="Close
Position"`; `ClosePmccForm` (RHF + `zodResolver(closePmccSchema(ctx))`, field names equal to the
  IPC keys), `ClosePmccResultCard` (cash line, `Proceeds · $24.10 × 100 sh`, fees, cost basis,
  final P&L, % of basis, reconciliation, loss note), `ClosePmccSuccess`. The LEAPS quote comes from
  `useOptionSnapshots`; the sale defaults to its mid to the cent, or empty with `no quote — type
your fill`. Submit runs through `useRollSheetSubmit` (single flight, server field errors to the
  same input).
- **View helpers.** `src/renderer/src/lib/pmcc-close-view.ts` builds every figure and line:
  `closePmccLeapsCard`, `closePmccPositionCard`, `closePmccResult` (calls `settlePmccClose`; no
  renderer arithmetic for the P&L) and `closePmccSuccess`. The loss note shows only when the final
  P&L is negative, the sale is below the LEAPS cost per share, the net short-call credits are
  positive and they fall short of the gap; its figures are per share and exclude fees.
- **Closed surfaces.** `PositionDetailContent`'s closed banner adds `· Final P&L` from the latest
  snapshot's `finalPnl` for a PMCC (green or red by sign). `PmccCostBasis` takes `closed` and
  labels `Cost basis at close / share`; `PmccCard` / `derivePmccCardDisplay` treat
  `PMCC_CLOSED` as closed and label the footer `Cost basis at close`.

### Logging

- INFO `pmcc_position_closed` with `positionId`, `ticker`, `fillDate`, `finalPnl`.
- INFO `pmcc_close_rejected` with `positionId`, `field`, `code`.
- DEBUG `pmcc_close_payload`, `pmcc_close_settled`, `pmcc_close_leg_inserted`,
  `pmcc_close_position_closed`, `pmcc_close_snapshot_appended`.

### Deliberate limits

- **Out of scope:** partial LEAPS sales; editing or reversing a close; the LEAPS expiring or being
  exercised (no story; it would join `PmccSettlementLegRole` / `PmccTerminalTriggerEvent`);
  assignment settlements (US-111, which shares `PMCC_CLOSED` and `LEAPS_CLOSE`); US-118's action
  map and CLOSED lanes.
- **Still open:** the trigger name `PMCC_LEAPS_CLOSED`, the result card layout and the empty
  sale-price message (`Enter a sale price`) shipped as assumptions pending product-owner
  confirmation.

## Architecture decisions

Recorded in this story:

- **Terminal phase `PMCC_CLOSED`; the LEAPS-only state stays `PMCC_OPEN`.** The name US-101
  reserved; the `PMCC_` prefix keeps wheel filters and the alert engine's `phase = 'PMCC_OPEN'`
  filter correct by construction. How the PMCC closed is the terminal leg's role and the snapshot's
  `trigger_event`, not a second phase. See
  [pmcc-phase-and-leg-role-names](../architecture/02-adrs/pmcc-phase-and-leg-role-names.md).
- **The terminal leg is the existing `LEAPS_CLOSE` role, `SELL`.** A new `LEAPS_SOLD` role was
  rejected as a duplicate.
- **`LEAPS_CLOSE` is a settlement leg the ledger excludes.** Every recomputed surface stays frozen
  at the close with no closed-position branch; reading the terminal snapshot instead was rejected.
  This changes a US-103 rule — see
  [pmcc-contributions-by-role-and-action](../architecture/02-adrs/pmcc-contributions-by-role-and-action.md)
  and [pmcc-ledger-recomputed-from-legs](../architecture/02-adrs/pmcc-ledger-recomputed-from-legs.md).
- **Final P&L settles against the recomputed ledger's `basisTotal`.** A rounded per-share basis
  drifts when multiplied back up; see
  [shared-pure-pmcc-opening-debit](../architecture/02-adrs/shared-pure-pmcc-opening-debit.md).
- **The terminal snapshot is `appendPmccSnapshot` with `finalPnl`, written last.** See
  [pmcc-snapshot-single-writer-in-caller-transaction](../architecture/02-adrs/pmcc-snapshot-single-writer-in-caller-transaction.md),
  [append-only-cost-basis-snapshots](../architecture/02-adrs/append-only-cost-basis-snapshots.md)
  and [storage-failure-e2e-via-sqlite-trigger](../architecture/02-adrs/storage-failure-e2e-via-sqlite-trigger.md).
- **One rule list for the engine and the form.** Extends
  [pmcc-validation-pure-engine-mirrored-by-form-schema](../architecture/02-adrs/pmcc-validation-pure-engine-mirrored-by-form-schema.md).
- **The fill-date floor is the later of the LEAPS fill and the last short's retirement, ties on
  the short**, through US-115's shared `pmccFillDateFloor`.
- **"Today" is the New York day of the injected clock** in the handler, and
  `pmccTimeline.valuationDate` in the sheet.
- **`settlePmccClose` serves the service and the preview.** See
  [client-side-pnl-preview](../architecture/02-adrs/client-side-pnl-preview.md).
- **Payload money as numbers; the engine owns every message.** See
  [zod-payload-validation](../architecture/02-adrs/zod-payload-validation.md).
- **Header actions gate on `PMCC_OPEN`; `pmccOpenLegs` is unchanged after a close.** See
  [action-buttons-phase-gated](../architecture/02-adrs/action-buttons-phase-gated.md).
- **The sheet reuses the PMCC sheet frame at 460 px.** See
  [sheet-component-pattern](../architecture/02-adrs/sheet-component-pattern.md) and
  [react-hook-form-zod](../architecture/02-adrs/react-hook-form-zod.md).
- **Before US-118, `Final P&L` goes in the closed banner.**
- **E2e seeds the LEAPS-only state directly** through `_test:pmcc-seed-position`.

Existing decisions this story builds on:

- [pure-pmcc-ledger-engine](../architecture/02-adrs/pure-pmcc-ledger-engine.md).
- [decimal-money-math](../architecture/02-adrs/decimal-money-math.md).
- [standalone-service-per-operation](../architecture/02-adrs/standalone-service-per-operation.md).
- [tanstack-query-mutation-hooks](../architecture/02-adrs/tanstack-query-mutation-hooks.md).
- [ipc-envelope-contract](../architecture/02-adrs/ipc-envelope-contract.md).
- [pmcc-list-item-discriminated-union](../architecture/02-adrs/pmcc-list-item-discriminated-union.md).

See [domain/wheel-lifecycle](../domain/wheel-lifecycle.md) and
[domain/cost-basis](../domain/cost-basis.md) for the rules in context.

## Contracts touched

- **`positions:close-pmcc` (new).** The payload is `ClosePmccPayloadSchema`: `positionId`,
  `salePricePerShare` (a number), `fillDate?` (defaults to the Eastern `today`) and `fees?`
  (defaults to 0). Success returns `ClosePmccPositionResult`:
  - `position`, with phase `PMCC_CLOSED`, status `CLOSED` and `closedDate`;
  - `leg`, the `LEAPS_CLOSE` / `SELL` row;
  - `costBasisSnapshot`, the `PMCC_LEAPS_CLOSED` row with a non-null `finalPnl`;
  - `settlement`, a `PmccCloseSettlement`;
  - `ledger`, the basis the sale settled against (unchanged by it).

  Errors are Zod issues, then `not_found`, `invalid_phase` (a wheel, or a PMCC already closed),
  `no_active_leg`, `short_call_open`, engine rules 3–6 above, then `internal_error`. Every
  rejection leaves the database unchanged. Registered through `registerParsedPositionHandler`;
  exposed as `window.api.closePmcc`, with the adapter `closePmcc` in `api/positions.ts` and the
  hook `useClosePmccPosition`.

- **Schema.** No migration. A new enum value (`PMCC_CLOSED`) and trigger (`PMCC_LEAPS_CLOSED`);
  new row conventions on `legs` (the first production `LEAPS_CLOSE` writer), `positions` (the first
  PMCC close) and `cost_basis_snapshots` (the first PMCC row with `final_pnl`). See
  [schema/tables](../schema/tables.md).

See [contracts/ipc-handlers](../contracts/ipc-handlers.md) and
[contracts/zod-schemas](../contracts/zod-schemas.md).

## Source files

- **Core:**
  - `src/main/core/types.ts` (`PMCC_CLOSED`, phase and settlement-role types)
  - `src/main/core/costbasis.ts` (`settlePmccClose`)
  - `src/main/core/pmcc-rules.ts` (`pmccLeapsCloseIssues`, close rule constants,
    `CLOSE_FILL_DATE_IN_FUTURE`)
  - `src/main/core/lifecycle.ts` (`closePmccLeaps`)
  - `src/main/core/pmcc-timeline-types.ts`, `src/main/core/pmcc-timeline.ts` (`LEAPS_CLOSE` as
    settlement)
  - `src/main/core/test-fixtures/arbitraries.ts`, `src/main/core/test-fixtures/pmcc-timeline-events.ts`
- **Schemas and IPC:** `src/main/schemas.ts` (`PMCC_LEAPS_CLOSED`, `PmccTerminalTriggerEvent`,
  `ClosePmccPayloadSchema`, `ClosePmccPositionResult`), `src/main/pmcc-phase.ts`,
  `src/main/ipc/positions.ts`
- **Services:**
  - `src/main/services/close-pmcc-position.ts` (new)
  - `src/main/services/pmcc-ledger.ts` (`PMCC_LEG_SIDE` by basis role, `isPmccBasisLeg`, terminal
    `appendPmccSnapshot`)
  - `src/main/services/pmcc-timeline.ts` (`LEAPS_CLOSE` event with fees)
  - Reused unchanged: `src/main/services/pmcc-roll-record.ts`, `src/main/services/leg-rows.ts`,
    `src/main/services/get-position.ts`
- **Preload:** `src/preload/index.ts`, `src/preload/index.d.ts`
- **Renderer:**
  - `src/renderer/src/api/positions.ts`
  - `src/renderer/src/components/ClosePmccSheet.tsx`, `ClosePmccForm.tsx`,
    `ClosePmccResultCard.tsx`, `ClosePmccSuccess.tsx`, `PositionDetailActions.tsx`,
    `position-card/PmccCard.tsx`, `position-cockpit/PmccCostBasis.tsx`,
    `position-cockpit/PositionCockpit.tsx`
  - `src/renderer/src/hooks/useClosePmccForm.ts`, `useClosePmccPosition.ts`
  - `src/renderer/src/lib/pmcc-close-view.ts`, `phase.ts`, `pmcc-card-display.ts`
  - `src/renderer/src/schemas/close-pmcc.ts`
  - `src/renderer/src/pages/usePmccSheets.ts`, `PositionDetailPage.tsx`,
    `PositionDetailContent.tsx`
  - `src/renderer/src/test-fixtures/pmcc-close.ts`
- **E2E:**
  - `e2e/pmcc-close-position.spec.ts`, which covers all 14 scenarios in 17 tests
  - `e2e/pmcc-close-helpers.ts`, `e2e/pmcc-timeline-helpers.ts` (`seedPmcc` exported)
  - `e2e/pmcc-position-card.spec.ts` (closed card's `Cost basis at close`)

Sources: [extract: us-120](../.extracts/us-120.md), `plans/us-120/`, `docs/us-120-implementation.md`.

Related stories:

- [us-101](./us-101-open-pmcc-position.md): the reserved `PMCC_CLOSED` / `LEAPS_CLOSE` names and
  the engine-mirrored-by-form pattern.
- [us-103](./us-103-pmcc-cost-basis.md): the ledger whose `LEAPS_CLOSE` rule this story changes,
  and `appendPmccSnapshot`.
- [us-105](./us-105-roll-pmcc-leaps.md): the LEAPS roll; the held LEAPS after a roll is the one
  sold.
- [us-115](./us-115-sell-subsequent-pmcc-short-call.md): the shared `pmccFillDateFloor`,
  `lastShortRetiredOn` and `pmccCoverageLabel`.
- [us-119](./us-119-retire-pmcc-short-call.md): the production path to the LEAPS-only state, the
  `usePmccSheets` slots and the shared `FEES_NOT_NEGATIVE` / `CLOSE_FILL_DATE_IN_FUTURE`.
- [us-4](./us-4-close-csp.md) and [us-10](./us-10-call-away.md): the wheel close paths mirrored,
  unchanged.
- US-109 (timeline and seed), US-111 (assignment settlements, sharing `PMCC_CLOSED`) and US-118
  (action map, CLOSED lanes) have no feature page yet.

<!-- /generated -->

<!-- Hand-written notes below this line are preserved across regeneration. -->
