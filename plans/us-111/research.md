# Research: US-111 — Handle PMCC short call assignment (exercise, sell and cover, or cover and keep)

Story: Linear [OPT-19](https://linear.app/optionswheel/issue/OPT-19) (`US-111`). Linear is the
source; there is no story file. One comment from John (the US-106 dependency note, read
2026-12-04): write a `SHORT_CALL_ASSIGNED` leg so `currentShortCallLeg` clears the short and the
US-106 alerts resolve; add an e2e assertion that the real assignment flow resolves an open
`PMCC_ASSIGNMENT_RISK` alert; keep closure ledger-driven. Mockup:
`mockups/epic-09-pmcc-position-detail.mdx` — `AssignmentSheet` (line ~1685), the `assignment`
preset (today 2027-08-24, XYZ $121.40, LEAPS $37.00 × $37.40) and the `closed` page preset (the
state sell-and-cover leaves behind).

## What the code already provides

| Need | Where it is | Notes |
| ---- | ----------- | ----- |
| The short's terminal role | `LegRole.SHORT_CALL_ASSIGNED` (`src/main/core/types.ts`), in `PMCC_LEG_ROLE_VALUES`; `PMCC_LEG_SIDE.SHORT_CALL_ASSIGNED = 'SHORT'` (`src/main/services/pmcc-ledger.ts`) | Reserved by US-101, never written by a service. `currentShortCallLeg` treats it as closing (`SHORT_CALL_CLOSING_ROLES`), `lastShortRetiredOn` includes it, so US-115's fill-date floor and US-106's alert resolution follow for free. |
| Signed contribution by action | `signedCashPerShare` in `pmcc-ledger.ts`: `BUY` +premium, `SELL` −premium, `EXPIRE` / `ASSIGN` / `EXERCISE` 0 (spec ADR `pmcc-contributions-by-role-and-action`) | A `SHORT_CALL_ASSIGNED` `ASSIGN` leg with premium 0 moves nothing; the same role with `BUY` 3.40 is a +$3.40 short-side debit. No ledger code change for the cover. |
| Settlement roles excluded from the ledger | `PmccSettlementLegRole = Extract<PmccLegRole, 'LEAPS_CLOSE'>`, `PmccBasisLegRole`, `isPmccBasisLegRole` (`types.ts`, US-120) | `isPmccBasisLegRole` hard-codes `role !== 'LEAPS_CLOSE'`; it must become set-based to take two more settlement roles. |
| Terminal phase, closed status, terminal snapshot | `PMCC_CLOSED` (US-120); `appendPmccSnapshot(db, id, { triggerEvent, eventDate, now, finalPnl? })` with `finalPnl` typed to `PmccTerminalTriggerEvent = Extract<PmccTriggerEvent, 'PMCC_LEAPS_CLOSED'>` (`src/main/schemas.ts`) | Closing settlements reuse all of it; only the trigger union grows. |
| Closing service to mirror | `closePmccPosition` (`src/main/services/close-pmcc-position.ts`, US-120): `loadPmccRollContext` → engine → `settlePmccClose` against `detail.pmccLedger.basisTotal` → one transaction: `insertLegRow` → `UPDATE positions` → `appendPmccSnapshot` last; `logPmccRollRejection` | The new service follows the same shape and order. |
| Settlement engine to mirror | `settlePmccClose({ salePricePerShare, contracts, fees, basisTotal })` (`src/main/core/costbasis.ts`) | Same file, same `parseFinite` / `assertPositiveContracts` / `sharesFromContracts` helpers. |
| Basis after a contribution | `projectPmccLedger({ leapsContracts, longStrike, ledger, contributions })` (`costbasis.ts`) | Gives cover-and-keep's "cost basis after $9.95 · effective share cost $94.95". |
| Cycle net and days held | `extendCycleNet`, `cycleDaysHeld`, `findOpenCycle(timeline, openShort)` (`src/main/core/pmcc-cycle.ts`, US-119) | Cycle 9 net −$1.45; days held 19 for the early assignment. |
| Max if called (the exercise oracle) | `pmccMaxIfCalled({ shortStrike, leapsStrike, basisPerShare, shortContracts })` (`src/main/core/pmcc-card.ts`, US-108) | The AC says the exercise figure equals it; it is the property-test oracle and the list card's tier-2 cross-check in e2e. |
| Intrinsic / extrinsic | `shortExtrinsic({ mid, price, strike })` (`pmcc-card.ts`); `closePmccLeapsCard` (`src/renderer/src/lib/pmcc-close-view.ts`) | Any call's formula; US-120 already renders the LEAPS card's `intrinsic · extrinsic` from it. |
| Fill-date rules | `pmccShortCloseIssues` (before sale / after expiration / future, `pmcc-rules.ts`, US-119), `latestFillDate(legs)`, `FEES_NOT_NEGATIVE`, `issueIf`, `PmccIssue<F>` | The assignment-date rules use the same three bounds and the same message shape (ISO date in brackets). |
| STOCK legs | `assign-csp-position.ts` (US-6): `instrument_type 'STOCK'`, option strike / expiration reused (both NOT NULL), `premium_per_contract '0.0000'`, `fill_price` = the share price | `instrument_type` has CHECK IN ('PUT','CALL','STOCK'); `leg_role` and `trigger_event` have no CHECK. **No migration.** |
| Write shell | `loadPmccRollContext`, `requirePmccOpenLegs`, `logPmccRollRejection` (`pmcc-roll-record.ts`); `insertLegRow` (`leg-rows.ts`) | Not-found, phase and no-LEAPS guards. |
| Clock | `registerPositionsHandlers(db, { getCurrentDate })` + `etDateOf` in the handler; `pmccTimeline.valuationDate` in the renderer; `WHEELBASE_FAKE_NOW` in e2e | |
| Sheet parts | `PmccRollSheetDialog` (width prop, 460 used by US-120), `useRollSheetSubmit` + `fieldTargetFrom`, `SectionCard`, `StatGrid`, `SummaryRow`, `AlertBox`, `DatePicker`, `NumberInput`; US-120's `ClosePmccSheet` local `useLeapsSnapshot` / `useSeedSalePrice` | |
| Success views | `ClosePmccSuccess` ("PMCC closed", `Back to positions` → `navigate('/')`), `PmccRetireSuccess` (`onSellNextShort`) | Reused patterns, new copy. |
| Header actions | `PositionDetailActions.tsx`: PMCC buttons inside `openPmcc` (`strategyType === 'PMCC' && phase === 'PMCC_OPEN'`), short actions inside `hasOpenShortCall` (from `pmccCoverage.shortContracts`, still true after expiration while unrecorded) | The wheel's CSP button is already `record-assignment-btn` / `Record Assignment →`; the PMCC one needs its own test id. |
| E2e seed and fixtures | `seedXyz(page, variant)`, `VARIANTS.assigned` / `closedAssigned` (`C9_ASSIGNED`), `seedPmcc`, `openDetail` (`e2e/pmcc-timeline-helpers.ts`); `launchClose({ fakeNow, quotes })`, `optionSnapshot`, `flatStockQuote`, `LEAPS_SYMBOL 'XYZ280121C00085000'` (`e2e/pmcc-close-helpers.ts`); `runAlertEvaluation` (`e2e/pmcc-alert-helpers.ts`); `sqlite`, `spyOnIpcChannels` (`e2e/pmcc-helpers.ts`) | The US-109 Background's credits sum to $15.95 and basis to $6.55 (checked). |

## What does not exist

- **A writer for any assignment.** Nothing writes `SHORT_CALL_ASSIGNED`; no `assignPmccShort` engine, `settlePmccAssignment` engine, service, channel, preload entry, renderer API, hook, schema or sheet.
- **Roles for the LEAPS exercise and the share purchase that covers delivery.** `LegRole` has neither.
- **Assignment triggers.** `PmccTriggerEvent` has no assignment value; `PmccTerminalTriggerEvent` holds only `PMCC_LEAPS_CLOSED`.
- **A discriminated payload.** No `z.discriminatedUnion` exists in `schemas.ts` yet (Zod v4 supports it).
- **Timeline rendering of a settled assignment.** `basisLegEvent` maps `SHORT_CALL_ASSIGNED` to `SHORT_END ASSIGNED` with no price; `terminalAmounts` prints the placeholder `— (assigned)` / `settlement recorded by US-111` (asserted by `e2e/pmcc-leg-timeline.spec.ts:286`). A non-basis role other than `LEAPS_CLOSE` becomes an `UNKNOWN` row, so the new roles would show as `UNKNOWN` unless handled.
- **Labels.** `LEG_ROLE_LABEL` (`src/renderer/src/lib/phase.ts`) lacks every PMCC terminal role.
- **US-118's `pmccActionsFor`.** Unbuilt; header actions are inline JSX.

## Domain review (options-expert, applied by hand)

- **Assignment leaves the trader short 100 shares per contract against a long call.** There are no shares to deliver. Every settlement is one of: exercise the long call, sell it and buy shares, or buy shares and keep it. Brokers may auto-exercise or auto-liquidate; the journal records whatever happened, so all three must be recordable after the fact.
- **Exercise forfeits the LEAPS' extrinsic.** Sell-and-cover beats exercise by the LEAPS sale's premium over exercise parity: `(sale − (share price − LEAPS strike)) × 100 × contracts`. With the LEAPS in the money that is its extrinsic ($0.80 → $80.00 for XYZ). Preselecting sell-and-cover whenever the quoted extrinsic is positive is right; exercise wins only when extrinsic ≈ 0 or the spread costs more than the extrinsic, both visible on the sheet.
- **The exercise figure is `(short strike − effective share cost) × 100 × contracts`** — US-108's max if called. For XYZ (118 − 91.55) × 100 = +$2,645.00. That is the property oracle and the reconciliation AC.
- **Cover-and-keep is a losing cycle by construction.** The trader pays intrinsic (share price − short strike) to keep the LEAPS. It is a debit on the short side of the US-103 ledger, recorded on the assigned leg: basis $6.55 → $9.95, cycle 9 net $1.95 − $3.40 = −$1.45. If the shares are bought **below** the strike (the stock fell between an early assignment and the cover), the cover is a credit; the same leg carries it as `SELL`.
- **Early assignment is real** (deep ITM short before ex-dividend). The assignment date must float between the short's sale and its expiration; days held count from the sale (2027-07-23 → 2027-08-11 = 19).
- **The exercise needs `leapsContracts ≥ shortContracts`.** Fewer LEAPS cannot deliver; more LEAPS would leave some long calls open after the exercise, which is a different position (a LEAPS-only PMCC with fewer contracts). The expert view: reject the over-covered exercise for now; partial settlement is out of scope like partial assignment.
- **A loss is not an error.** With the short strike under the effective share cost, every closing settlement locks in a loss; the sheet names it. The note belongs to the closing settlements (cover-and-keep's loss is the cover debit, already shown as the cycle net).
- **Settlement after assignment.** Shares are delivered on assignment; the cover (shares bought, LEAPS sold) can happen on the next session. The position closes on the settlement day for sell-and-cover and on the assignment day for exercise (exercise and assignment settle together).

## Architecture Decisions

### ADR: Two new settlement roles — `LEAPS_EXERCISED` and `ASSIGNMENT_COVER`

- **Decision:** Add to `LegRole` and `PMCC_LEG_ROLE_VALUES`:
  - `LEAPS_EXERCISED` — the LEAPS exercised to deliver: `CALL`, action `EXERCISE`, `premium_per_contract '0.0000'`, `fill_price` = the LEAPS strike, `contracts` = the short contracts, `fill_date` = the assignment date.
  - `ASSIGNMENT_COVER` — the shares bought to deliver: `STOCK`, action `BUY`, `premium_per_contract '0.0000'`, `fill_price` = the share price, `contracts` = the short contracts (lots of 100), `strike` / `expiration` = the short's (US-6's NOT NULL precedent), `fill_date` = the settlement date.

  Both join `PmccSettlementLegRole` (`Extract<PmccLegRole, 'LEAPS_CLOSE' | 'LEAPS_EXERCISED' | 'ASSIGNMENT_COVER'>`) and leave the ledger. `isPmccBasisLegRole` becomes `isPmccLegRole(role) && !PMCC_SETTLEMENT_ROLES.has(role)` over one `PMCC_SETTLEMENT_ROLE_VALUES` list. Sell-and-cover's LEAPS sale reuses `LEAPS_CLOSE` `SELL` (US-120 ADR: one role for "LEAPS sold to close").
- **Why:** The story's Technical Notes leave role names to planning "with US-101's PMCC roles", and both US-101 ADRs (`pmcc-phase-and-leg-role-names`, `pmcc-contributions-by-role-and-action`) say US-111's settlement roles join `PmccSettlementLegRole`. The `STOCK` / `premium 0` / `fill_price = price` shape is US-6's. Settlement legs never move the basis: realized P&L is cash against the basis, not folded into it (US-120's rule).
- **Alternatives considered:** Reusing wheel roles `ASSIGN` / `CALLED_AWAY` (they mean shares received / delivered on a wheel; `isPmccLegRole` would reject them and the ledger would warn). A single `LEAPS_CLOSE` with action `EXERCISE` for the exercise (overloads "sold to close"; every reader would branch on action). One combined settlement leg (loses the per-leg fees and the share fill the AC asks to see).

### ADR: The short's terminal leg is `SHORT_CALL_ASSIGNED`; cover-and-keep's debit rides on it

- **Decision:** Every settlement writes one `SHORT_CALL_ASSIGNED` leg (`CALL`, the open short's strike / expiration / contracts, `fill_date` = the assignment date, `fill_price` = the short strike):
  - **Closing settlements:** action `ASSIGN`, premium `'0.0000'`, fees `'0.0000'` → contribution 0, basis unchanged.
  - **Cover-and-keep:** the net cover per share `share price − short strike` as the premium: action `BUY` when positive (3.40 → +$340 short debit), `SELL` when negative (a credit), `ASSIGN` with 0 when equal; `fees` = the share fees. The paired `ASSIGNMENT_COVER` leg carries `fees '0.0000'`, so the fee is counted once.
- **Why:** The AC: "the short leg is recorded as assigned with a $3.40 per share cover debit", and the Technical Notes: "US-103 records the cover as a short-leg debit line". The ledger already signs by action, `PMCC_LEG_SIDE` already sides the role, and the timeline's cycle already folds the event's contribution, so cycle 9 reads −$1.45 and basis $9.95 with no ledger change. John's comment: the role is what clears the short and resolves the alerts.
- **Alternatives considered:** Putting the debit on the `ASSIGNMENT_COVER` leg and making it a basis role (a STOCK leg in a call-only ledger; the closing settlements would then have to exclude the same role). Writing the cover as a separate `SHORT_CALL_CLOSE` (that role means "bought back", and the cycle would show two terminal rows).

### ADR: Two new triggers — terminal `PMCC_ASSIGNMENT_CLOSED`, non-terminal `PMCC_SHORT_ASSIGNED`

- **Decision:** `PmccTriggerEvent` gains both. `PmccTerminalTriggerEvent = Extract<PmccTriggerEvent, 'PMCC_LEAPS_CLOSED' | 'PMCC_ASSIGNMENT_CLOSED'>`. One map in `schemas.ts`, `PMCC_ASSIGNMENT_SETTLEMENT: Record<PmccAssignmentSettlement, { phase, triggerEvent, leapsRole: PmccSettlementLegRole | null, closes: boolean }>`, after `PMCC_SHORT_RETIREMENT`'s pattern, is the one place that pairs a settlement with its outcome.
- **Why:** The two closing settlements end the same way (terminal snapshot with `final_pnl`); the settlement itself is queryable from the legs written. Cover-and-keep's snapshot is an ordinary basis change, like `PMCC_SHORT_CLOSED`.
- **Alternatives considered:** One trigger per settlement (`PMCC_LEAPS_EXERCISED`, `PMCC_SOLD_AND_COVERED`, …: three names for information the legs already carry). Reusing `PMCC_LEAPS_CLOSED` for sell-and-cover (hides that the close came from an assignment).

### ADR: Closing settlements end in `PMCC_CLOSED`; cover-and-keep stays `PMCC_OPEN` with no short

- **Decision:** `EXERCISE` and `SELL_AND_COVER` → `phase 'PMCC_CLOSED'`, `status 'CLOSED'`, `closed_date` = the closing date (the assignment date for exercise, the settlement date for sell-and-cover), terminal snapshot with `final_pnl`. `COVER_AND_KEEP` → the positions row is not touched; the short is cleared by the assigned leg (`pmccOpenLegs(legs).short === null`), the header offers `Sell Short Call →` (US-115), and US-123's "no short call" alert fires on its next evaluation.
- **Why:** The shared cross-story convention (US-120 ADR: one terminal phase; the LEAPS-only state is `PMCC_OPEN` derived from legs). The AC: "the position stays open and reads `LEAPS open · no short call`".
- **Alternatives considered:** A `PMCC_LEAPS_ONLY` phase (rejected by US-120's ADR and John, 2026-11-22).

### ADR: Realized P&L settles against the recomputed ledger's `basisTotal`, not the latest snapshot

- **Decision:** `realizedPnl = settlementCash − basisTotal`, with `basisTotal` from `detail.pmccLedger` (recomputed from legs before any insert), and `settlementCash` net of the settlement's fees. The engine takes `basisTotal` as an input; it computes no basis.
- **Why:** The same decision as US-120 (approved 2026-11-22): equal to the latest snapshot by construction, and immune to **US-126 (OPT-31)** — `getPosition` reads the latest snapshot `ORDER BY snapshot_at DESC, rowid DESC`, and `snapshot_at` comes from the event date, so a backdated snapshot (an early assignment recorded after a later-dated snapshot) can sort first and read a stale basis. This plan does not fix US-126; it avoids depending on that read.
- **Alternatives considered:** The latest snapshot's `basis_per_share × 100 × contracts`, as the Technical Notes say (exposed to US-126; Linear not updated here, read-only). **Exposure that remains:** cover-and-keep writes a non-terminal snapshot dated the settlement date; if some snapshot is dated later, the detail page's snapshot-based reads could show the pre-cover basis until US-126 lands. The `before_last_trade` rule below blocks the case where that later date comes from a later leg.

### ADR: One rule list, `pmccAssignmentIssues`, for the engine and the form

- **Decision:** `pmccAssignmentIssues(values)` in `pmcc-rules.ts` returns `PmccIssue<PmccAssignmentField>[]` in this order: assignment date before the short's sale → in the future → after its expiration (the AC's `2027-08-25` row is past both and expects the future message, so this differs from US-119's close-early order); settlement date before the assignment date → in the future; closing date before the last recorded trade; LEAPS sale price ≤ 0; share price ≤ 0; any fee < 0; exercise with fewer LEAPS than short contracts; exercise with more. `assignPmccShort` throws the first; the renderer's `superRefine` adds every issue to its field (spec ADR `pmcc-validation-pure-engine-mirrored-by-form-schema`). Messages name ISO dates, as US-119 / US-120 do and as the AC quotes.
- **Why:** The six outline rows are field errors with confirm disabled; the same text must come back from the IPC envelope.
- **Alternatives considered:** Zod-only rules in the payload schema (a second copy of every message).

### ADR: A closing date cannot precede the last recorded trade

- **Decision:** For every settlement, the date the snapshot is written for (the assignment date for exercise, the settlement date otherwise) must be ≥ `latestFillDate(legs)`; field = that date's field; code `before_last_trade`; message `Settlement date cannot be before the last recorded trade (2027-08-01)` (or `Assignment date …` for exercise).
- **Why:** The assignment date is already ≥ the short's sale, so this fires only when another leg is dated later (a LEAPS roll during the cycle). Without it an exercise could "exercise" a LEAPS bought after the assignment, and a terminal snapshot could be backdated before an existing one (US-126). It is not in the AC; see Open Questions.
- **Alternatives considered:** No floor (silently writes an incoherent history).

### ADR: `settlePmccAssignment` in `costbasis.ts` returns a result discriminated on `settlement`

- **Decision:** One pure function, input and output both discriminated on `settlement` (Type Design, data-model § 2). It owns every figure on the result card: exercise cost, delivery cash, sale proceeds, share cost, fees, settlement cash, realized P&L, extrinsic forfeited / captured, cover per share and the cover's `PmccContribution`. Cycle net and basis-after are the existing `extendCycleNet` and `projectPmccLedger` applied to that contribution, in the service and the renderer alike.
- **Why:** The Technical Notes place it there; the preview and the service must agree to the cent. Returning the contribution means the leg's premium and the preview's basis-after come from one number.
- **Alternatives considered:** Three functions (three call sites switch on settlement anyway). Computing basis-after inside it (duplicates `projectPmccLedger`).

### ADR: `assignPmccShort` in `lifecycle.ts` guards phase, open short and rules, and returns the outcome

- **Decision:** `assignPmccShort(input)`: `requirePmccOpenPhase` → `requireOpenShort(openShort, NO_OPEN_SHORT_TO_ASSIGN)` (`__root__` / `no_open_short_call` / `This PMCC has no open short call to assign.`) → first `pmccAssignmentIssues` issue → `{ phase, closes, closingDate }` from `PMCC_ASSIGNMENT_SETTLEMENT`.
- **Why:** Matches `closePmccLeaps` / `closePmccShortEarly`; the AC's no-short message uses the existing `requireOpenShort` shape.

### ADR: Payload is a `z.discriminatedUnion('settlement', …)`; money as numbers; the engine owns every message

- **Decision:** `AssignPmccShortPayloadSchema` with three members (contract file). `assignmentDate` defaults to `min(short expiration, today)`, `settlementDate` to the assignment date, every fee to 0. Prices and fees are numbers, money4'd in the service; positivity, non-negativity and date rules are the engine's.
- **Why:** The Technical Notes ask for the discriminated union; US-115 / US-119 / US-120 all send money as numbers and let the engine word the errors.

### ADR: One transaction, legs first, snapshot last

- **Decision:** `assignPmccShortPosition(db, positionId, payload, { today, now? })` in `src/main/services/assign-pmcc-short-position.ts`: load context → engine → settle → `db.transaction`: insert `SHORT_CALL_ASSIGNED`, then the settlement legs (`LEAPS_EXERCISED`, or `LEAPS_CLOSE` + `ASSIGNMENT_COVER`, or `ASSIGNMENT_COVER`) → `UPDATE positions` (closing only) → `appendPmccSnapshot` last (terminal with `finalPnl`, or `PMCC_SHORT_ASSIGNED`). INFO `pmcc_assignment_recorded` / `pmcc_assignment_rejected`.
- **Why:** US-120's order; the snapshot last means the storage-failure e2e (`BEFORE INSERT ON cost_basis_snapshots … RAISE(ABORT)`) proves every leg and the position update rolled back.

### ADR: Timeline — exercised LEAPS row, no row for the share cover, settled assigned row

- **Decision:**
  - The `LEAPS_CLOSE` event and `CLOSE` row gain `disposal: 'SOLD' | 'EXERCISED'`; `LEAPS_EXERCISED` maps to it with `disposal 'EXERCISED'` (price = strike from `fill_price`); `leapsEventLabel` reads `Exercised`.
  - `ASSIGNMENT_COVER` produces no timeline event (the service filters it like a settlement detail; never `UNKNOWN`).
  - `SHORT_END ASSIGNED` gains `cover: PmccNet | null` (from the leg's contribution via `rollNet`); `terminalAmounts` reads `— (assigned)` / `delivered at $118.00` when `cover` is null, and `cover debit $3.40` / `−$340.00` (or `cover credit …`) otherwise. The US-109 placeholder `settlement recorded by US-111` goes, and `e2e/pmcc-leg-timeline.spec.ts:286` is updated with it.
- **Why:** The new roles must not render as `UNKNOWN`; the assigned row's placeholder names this story. The share purchase is the delivery mechanism; its cash is in the cycle (cover-and-keep) or in the closed banner's final P&L (closing), so a separate row would double-show it.
- **Alternatives considered:** A LEAPS-track `SHARE_COVER` row (new event kind and property-test domain for no new figure; recorded as a follow-up).

### ADR: `Record Assignment →` through today's header mechanism; US-118 folds it in

- **Decision:** `PositionDetailActions.tsx` renders `Record Assignment →` (`record-pmcc-assignment-btn`) inside `openPmcc && hasOpenShortCall`, after `Close Short Early →`, so it shows while the short is open and after its expiration while unrecorded. US-118's `pmccActionsFor` later absorbs it.
- **Why:** Cross-story convention; the mockup lists it in both the open and the expired action sets.

### ADR: Sheet = `RecordPmccAssignmentSheet` / `Form` / `ResultCard` / `Success` at 460 px, context captured at open

- **Decision:** New sheet slot `pmccAssign` in `usePmccSheets.ts` with `PmccAssignmentContext` (open short, LEAPS, ledger, open cycle, last trade date, today, ticker) captured when the sheet opens, so the success view outlives the refetch. React Hook Form + `zodResolver` on a discriminated form schema; `useWatch('settlement')` swaps inputs and the result card. LEAPS quote via a `useLeapsSnapshot` hook extracted from `ClosePmccSheet`; share price default from `useStockQuotes`. Preselect: `SELL_AND_COVER` when the quoted extrinsic is > 0, otherwise `EXERCISE` when the LEAPS can cover, otherwise `SELL_AND_COVER`.
- **Why:** US-120's pattern; the AC's preselection rule.

### ADR: E2e seeds the assigned state with the US-109 Background and mock quotes

- **Decision:** `e2e/pmcc-assignment.spec.ts` seeds XYZ with `seedXyz` (cycle 9 open) at `WHEELBASE_FAKE_NOW=2027-08-24T16:00:00Z`, quotes XYZ $121.40 and the LEAPS $37.00 × $37.40 (mid $37.20); the loss case seeds its own PMCC; the 1/2-contract case patches `c9Sell.contracts = 2`; storage failure uses the SQLite trigger; the alert-resolution test joins `e2e/pmcc-assignment-risk-alert.spec.ts` per John's comment.

## Open Questions

Each has a default so the plan is complete. None blocks implementation.

1. **Role names.** `LEAPS_EXERCISED` and `ASSIGNMENT_COVER`, both settlement roles. — Assumption (pending John).
2. **Trigger names.** `PMCC_ASSIGNMENT_CLOSED` (terminal, both closing settlements) and `PMCC_SHORT_ASSIGNED` (cover-and-keep). — Assumption (pending John).
3. **Exercise with more LEAPS than short contracts.** Rejected: field `settlement`, `exercise_leaves_leaps_open`, `Exercising 1 of 2 LEAPS contracts would leave 1 open — sell and cover, or cover from the market`. Sell-and-cover with more LEAPS sells them all. — Default; partial settlement is out of scope.
4. **Last-recorded-trade floor** (not in the AC) for the date the snapshot is written for. — Default: on, as above.
5. **Settlement date in the future** (not in the AC). — Default: rejected, `cannot_be_future`, `Settlement date cannot be in the future`.
6. **LEAPS DTE: 150 or 151.** The AC's Background values 2027-08-24 but shows `151 DTE`, which is 2027-08-23 (the quote day). The code and mockup count from the valuation date (150 on 2027-08-24). Default: keep DTE from the valuation date; the layout e2e pins `WHEELBASE_FAKE_NOW` to 2027-08-23 so the AC literal `151 DTE` holds. Recommend John amend the AC to 150 or confirm.
7. **Preselection with no LEAPS quote.** Default: `EXERCISE` when the LEAPS can cover, else `SELL_AND_COVER`; option notes read `extrinsic unknown (no LEAPS quote)`. The loss-case e2e relies on this (opens with exercise selected, −$65.00).
8. **Below-effective-cost note scope.** The mockup shows it always; default: only for the closing settlements, when the short strike < effective share cost (cover-and-keep's loss shows as the cycle net).
9. **Cover below the strike.** Cover-and-keep with the share price under the strike records a credit (`SELL`) on the assigned leg; the preview reads `cover credit +$…`. — Default.
10. **Basis source.** Recomputed ledger `basisTotal`, not the latest snapshot as the Technical Notes say (US-126). — Default, same as US-120's approved decision.
11. **Cover fees** ride on the `SHORT_CALL_ASSIGNED` leg (so they enter the basis once); the STOCK leg carries 0. Closing settlements put the LEAPS fee on the LEAPS leg and the share fee on the STOCK leg (both settlement legs; fees reduce settlement cash). No separate assignment-fee input. — Default.
12. **Exercise settles on the assignment date** (no settlement-date input; the position closes that day, as the AC's 2027-08-20). — Default.
13. **Timeline rows.** Assigned row `delivered at $118.00` / `cover debit $3.40 · −$340.00`; exercised LEAPS row `Exercised`; no row for the share purchase. — Assumption (pending John).
14. **`better than exercising by` and the option notes** come from the quote (the LEAPS mid and the stock last), not from typed prices; the result card is live from the inputs. — Default.

## Follow-up edge cases

Not covered by US-111 or any story yet:

- **Partial assignment** (some short contracts assigned) — out of scope per the story.
- **Exercising only part of the LEAPS** (more LEAPS than shorts) — rejected here (Open Question 3).
- **A share-purchase row in the timeline** for the cover, and the closed cockpit's settlement breakdown (US-118).
- **US-126** — backdated snapshots sorting early; this story avoids depending on the read but cover-and-keep's snapshot is still exposed.
- **Auto-exercise / auto-liquidation detection** from broker activity (a PMCC US-35).
