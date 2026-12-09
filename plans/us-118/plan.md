---
story: us-118
kind: feature
parent: null
topics: [pmcc, position-detail, cockpit, lane-status, header-actions, guardrails]
status: planned
---

# Implementation Plan: US-118 — PMCC detail cockpit: two-lane status, guardrails and header actions

## Summary

A PMCC's detail page gains a cockpit above its drawers.

- A **two-lane hero** shows the SHORT CALL and the LEAPS side by side. Each lane has its own
  status pill, facts and one-sentence reason, and the hero is tinted by the worse lane.
- A **Net P&L** line sits under the lanes. It reuses US-108's fold. A closed PMCC shows
  `Final P&L` from its terminal snapshot instead.
- A four-cell **guardrails strip** shows EFFECTIVE SHARE COST, COVERAGE, PREMIUM RECOVERED and
  CYCLES. Every cell is a ledger or calendar figure, so it renders with no quote.
- A **header action map** decides which buttons appear in each state, so the inline JSX
  becomes one tested function.

Two pure core engines do the work:

- `pmcc-cockpit.ts` holds two ordered lane registries. Every threshold is imported from its
  existing owner.
- `pmcc-actions.ts` holds `pmccActionsFor`.

The renderer folds `positions:get` (recomputed ledger, open legs, timeline, terminal snapshot)
plus the stock quote and per-leg snapshots into one view model. The wheel cockpit is untouched.

Done means:

- all 17 e2e scenarios pass, with the US-111 "Record Assignment →" clauses as named `it.todo`s;
- US-120's two `it.todo`s are converted to passing tests;
- the wheel cockpit is unchanged.

## Supporting Documents

Read these before starting implementation:

- **User Story & Acceptance Criteria:** Linear [OPT-24](https://linear.app/optionswheel/issue/OPT-24) (`US-118`). Linear is the source; there is no story file.
- **Mockup:** `mockups/epic-09-pmcc-position-detail.mdx`: `deriveCockpit`, `Hero`, `Lane`, `Guardrails`, `HeaderActions`; page presets `healthy`, `assignment-risk`, `in-the-money`, `below-breakeven`, `roll-window`, `delta-decaying`, `broken`, `leaps-only`, `no-marks`, `expire`, `closed`, `wheel`.
- **Research & Design Decisions:** `plans/us-118/research.md`
- **Data Model & Type Design:** `plans/us-118/data-model.md`
- **Contracts:** `plans/us-118/contracts/pmcc-actions-for.md` (module contract; no IPC)
- **Quickstart & Verification:** `plans/us-118/quickstart.md`

Decisions that differ from the story text. All are recorded in `research.md`; Linear was not
edited:

- **EXPIRING is ≤5 DTE.** That is main's `isExpirationImminent`. The story says ≤7.
- **The closed scenario is dated 2027-08-23 at +$2,725.00.** The story says 2027-08-20 for the
  same figure.
- **`MANAGEMENT WINDOW` is a short-lane status.** It matches US-108's card.
- **`pmccActionsFor` takes `{ phase, short }`.** `shortExpired` and `status` fold into `short`.
- **The header keeps US-115's coverage badge.** The `PMCC` pill lives in the hero.
- **No DEBUG log for the snapshot join.** The renderer has no logger.

## Prerequisites

Already on `main`:

- US-101 PMCC detail page and `PmccLegReference`.
- US-103 `pmccLedger`, recomputed from legs.
- US-108 `pmcc-card.ts`: `pmccBreakeven`, `pmccMaxIfCalled`, `LEAPS_DELTA_FLOOR`, the signal
  registry, `computePmccUnrealizedPnl` and `WIDE_PNL_TOOLTIP`.
- US-109 `pmccTimeline`, which includes `valuationDate` from main's injectable clock.
- US-104/105/115/119/120 handlers and sheets.
- US-120 `PMCC_CLOSED`, the closed banner and `e2e/pmcc-close-helpers.ts`.
- US-33 `isWideSpread`.
- US-106/107 `isPmccAssignmentRisk` and `isInLeapsRollWindow`.

Not blocking:

- **US-111 (OPT-19).** It supplies the `recordAssignment` handler. Until then its button is
  absent and its clauses are `it.todo`.
- **US-123 (OPT-29).** NO SHORT CALL is a live derivation, independent of US-123.
- **US-126 (OPT-31).** Not fixed here. This story reads the recomputed ledger, not
  `costBasisSnapshot`.

No migration, IPC channel or preload change.

## Implementation Areas

### 1. Shared money text

**Files to create or modify:**

- `src/shared/money-text.ts` (new): `fmtMoneyGrouped`, `signedMoneyGrouped`, `minusMoneyGrouped`, moved verbatim.
- `src/shared/money-text.test.ts` (new): the existing cases from `lib/format.test.ts` / `lib/money-format.test.ts` for these three functions move here.
- `src/renderer/src/lib/format.ts`, `src/renderer/src/lib/money-format.ts`: re-export from `src/shared/money-text.ts`.

**Red — tests to write:**

- `fmtMoneyGrouped('2645.0000')` → `'$2,645.00'`, and `fmtMoneyGrouped('-5')` → `'-$5.00'`.
- `signedMoneyGrouped('-65.0000')` → `'−$65.00'` (U+2212), and `signedMoneyGrouped('0')` → `'+$0.00'`.
- `minusMoneyGrouped('-0.61')` → `'−$0.61'`, and `minusMoneyGrouped('1')` → `'$1.00'`.
- The renderer re-exports are the same function objects as the shared ones (`toBe`).
- Properties: none. This is moved code with no new behaviour; the existing example tests move with it.

**Green — implementation:**

- Move the three functions and `GROUPED_MONEY`, then re-export them. No renderer import changes.

**Refactor — cleanup to consider:**

- Nothing beyond import tidying.

**Acceptance criteria covered:**

- Groundwork for the lane reasons with grouped money: scenario "A short strike below the effective share cost…" (`−$65.00`).

### 2. Exported predicates — one home each

**Files to create or modify:**

- `src/main/core/pmcc-card.ts`: export `isShortBelowBreakeven`, `isLeapsDeltaBelowFloor` and `shortCapturedPercent` (`data-model.md` § 1). `belowBreakevenMatch` and `deltaBelowFloor` call them.
- `src/main/core/profit-target.ts`: export `isProfitTargetReached`.
- `src/main/core/alerts.ts`: the `PROFIT_TARGET` rule calls `isProfitTargetReached`.
- `src/renderer/src/lib/pmcc-card-legs.ts`: `shortTrailing` calls `shortCapturedPercent` and `isProfitTargetReached`.
- Tests: `pmcc-card.test.ts`, `pmcc-card.property.test.ts`, `profit-target.test.ts`.

**Red — tests to write:**

- `isShortBelowBreakeven`:
  - `{ shortStrike: '99.0000', leapsStrike: '80.0000', basisPerShare: '19.6500' }` → `true`;
  - `'99.6500'` → `false` (at the breakeven is not below);
  - `'99.6499'` → `true`.
- `isLeapsDeltaBelowFloor`:
  - `'0.59'` → `true`;
  - `'0.60'` → `false`;
  - `null`, `'abc'` and `'NaN'` → `false`.
- `shortCapturedPercent`:
  - `{ entryPremium: '1.9500', mid: '0.2000', contracts: 1 }` → `89.7436` (4 dp);
  - mid `'3.6000'` → `-84.6154`;
  - mid `null` → `null`;
  - entry `'0'` → `null` (never throws).
- `isProfitTargetReached`:
  - `(new Decimal('50'), 50)` → `true`;
  - `('49.9', 50)` → `false`.
- Properties:
  - `isShortBelowBreakeven(i)` ⇔ `strike < leapsStrike + basis` for generated 4-dp strings;
  - `isProfitTargetReached` is monotonic in `captured`;
  - `shortCapturedPercent` is `null` exactly when the mid is non-numeric or the entry is ≤ 0, and never throws.
- The existing card, alert and `shortTrailing` tests must still pass unchanged.

**Green — implementation:**

- Lift each body out of its private helper and leave the private helper as a thin caller.

**Refactor — cleanup to consider:**

- Drop `alerts.ts`'s private comparison once the rule calls the export.

**Acceptance criteria covered:**

- "Approaching the short strike…": "referenced not redefined".
- Groundwork for every lane.

### 3. Core engine — lane registries `pmcc-cockpit.ts`

**Files to create or modify:**

- `src/main/core/pmcc-cockpit.ts` (new): the vocabulary, `LaneVerdict`, `defineLaneRule`, `SHORT_LANE_RULES`, `LEAPS_LANE_RULES`, `shortLaneStatus`, `leapsLaneStatus`, `isLeapsBroken`, `worseTone`, `CLOSED_LANE` and `currentUncoveredDays(timeline)` (`data-model.md` § 3).
- `src/main/core/pmcc-cockpit.test.ts`, `src/main/core/pmcc-cockpit.property.test.ts` (new).

**Red — tests to write.** Every expected value is a literal from `data-model.md` § 3–6.

Base fixture: the Background open short, with these fields:

| Field               | Value        |
| ------------------- | ------------ |
| strike              | `118.0000`   |
| expiration          | `2027-08-20` |
| dte                 | 7            |
| entryPremium        | `1.9500`     |
| contracts           | 1            |
| mid                 | `0.2000`     |
| price               | `104.20`     |
| leapsStrike         | `85.0000`    |
| basisPerShare       | `6.5500`     |
| profitTargetPercent | 50           |
| managementWindowDte | 21           |

- **Short lane, AC figures:**

  | Input change                                                              | Status, tone              | Reason                                                                                                              |
  | ------------------------------------------------------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------- |
  | none (base)                                                               | TAKE PROFIT, gold         | `89.7% of max captured · 11.7% below strike`                                                                        |
  | price `121.40`, mid `3.6000`                                              | ASSIGNMENT RISK, red      | `in the money by $3.40 · −84.6% of max · LEAPS would have to cover`                                                 |
  | price `116.10`, mid `1.2000`                                              | ASSIGNMENT RISK, gold     | `1.6% below strike · 38.5% of max captured`                                                                         |
  | strike `99`, entry `1.55`, leapsStrike `80`, basis `19.65`, price `99.40` | BELOW BREAKEVEN, red      | `strike $99.00 is $0.65 under your effective share cost · call-away locks in −$65.00 · stock is through the strike` |
  | dte −3, price `104.20`                                                    | EXPIRED · RECORD IT, gold | `expired 2027-08-20 below the strike · record the expiration`                                                       |
  | dte −3, price `118.00`                                                    | ASSIGNMENT RISK, red      | `expired 2027-08-20 at or above the strike · record the assignment`                                                 |
  | dte −3, price `null`                                                      | EXPIRED · RECORD IT, gold | `expired 2027-08-20 · record the expiration or the assignment`                                                      |
  | `{ kind: 'NONE', uncoveredDays: 3 }`                                      | NO SHORT CALL, gold       | `3 days uncovered · sell one to resume income`                                                                      |
  | `{ kind: 'NONE', uncoveredDays: 1 }`                                      | NO SHORT CALL, gold       | reason starts `1 day uncovered`                                                                                     |

- **Short lane, boundaries.** Each row pins every other input so only the named rule can fire:
  - Assignment band:
    - price `115.64` (2.0% below) → gold ASSIGNMENT RISK;
    - price `115.52` (2.1% below) → not ASSIGNMENT RISK;
    - price `118.00` (at the strike) → red, reason starts `at the $118.00 strike`.
  - Captured: mid `0.9750` (50.0%) → TAKE PROFIT; mid `0.9770` (49.9%) → not.
  - EXPIRING: dte 5 → EXPIRING `5d left · roll, close or let it expire`; dte 6 → not EXPIRING.
  - Management window: dte 21 → MANAGEMENT WINDOW `21d left · inside the 21-day management window`; dte 22 → HOLD.
  - Breakeven: strike equal to the breakeven (`91.5500`) → not BELOW BREAKEVEN; `91.5400` → BELOW BREAKEVEN.
  - Expiration day: dte 0 → never EXPIRED · RECORD IT.
- **Short lane, precedence.** Each case is a fixture where two rules match:
  - BELOW BREAKEVEN with the stock through the strike beats ASSIGNMENT RISK.
  - Red ASSIGNMENT RISK beats TAKE PROFIT when captured is ≥ 50.
  - Gold ASSIGNMENT RISK beats EXPIRING.
  - EXPIRED (below the strike) beats a stale captured ≥ 50.
  - Expired below the breakeven with the stock below the strike reads EXPIRED, not BELOW BREAKEVEN.
  - TAKE PROFIT beats EXPIRING at dte 5.
  - EXPIRING beats MANAGEMENT WINDOW.
- **HOLD copy:**
  - mid `1.5000`, price `104.20`, dte 30 → `23.1% of max captured · 11.7% below strike · let theta work`;
  - mid `null` → `11.7% below strike · let theta work`.

- **LEAPS lane** (`strike '85.0000'`):

  | dte | delta  | price    | Status, tone         | Reason                                                             |
  | --- | ------ | -------- | -------------------- | ------------------------------------------------------------------ |
  | 161 | `0.82` | `104.20` | HEALTHY, green       | `tracking as synthetic stock · 22.6% above strike`                 |
  | 161 | `null` | `104.20` | HEALTHY              | `22.6% above strike`                                               |
  | 161 | `null` | `null`   | HEALTHY              | `no quote this poll`                                               |
  | 35  | `0.85` | `104.00` | ROLL WINDOW, gold    | `35d · roll while it still has time value to sell`                 |
  | 161 | `0.54` | `86.50`  | DELTA DECAYING, gold | `Δ 0.54 below 0.60 · no longer tracking as synthetic stock`        |
  | 161 | `0.42` | `83.10`  | BROKEN, red          | `stock $1.90 below the $85.00 strike · the LEAPS is all extrinsic` |

  Boundaries:
  - price `85.00` → BROKEN `stock at the $85.00 strike · the LEAPS is all extrinsic`;
  - price `85.01` → not BROKEN;
  - dte 60 → ROLL WINDOW, dte 61 → not;
  - delta `0.60` → not DELTA DECAYING, `0.59` → DELTA DECAYING.

  Precedence: dte 35, delta `0.42`, price `83.10` → BROKEN; dte 35, delta `0.54`, price `86.50` → DELTA DECAYING.

- **Helpers:**
  - `worseTone('green', 'red')` → `'red'`;
  - `worseTone('gold', 'green')` → `'gold'`;
  - `worseTone('muted', 'green')` → `'green'`.
  - `currentUncoveredDays`:
    - a timeline whose last gap is `TRAILING` with 3 days → `3`;
    - `WHOLE_WINDOW` with 74 days → `74`;
    - a last gap that is `BETWEEN` → `0`.
- **Properties** (`fast-check`, 4-dp decimal-string arbitraries):
  - Totality: neither engine throws, and every reason is non-empty with no `NaN`/`undefined`, for any finite input including entry `0` and negative dte.
  - Status/tone pairing: each status comes out only with its allowed tones (`data-model.md` § 3.4/3.5).
  - Dominance: `!expired && isShortBelowBreakeven` ⇒ BELOW BREAKEVEN. Non-null price ≤ LEAPS strike ⇒ BROKEN.
  - Expired: `dte < 0` ⇒ the status is one of BELOW BREAKEVEN, ASSIGNMENT RISK (red) or EXPIRED · RECORD IT.
  - No quote: price `null` ⇒ never ASSIGNMENT RISK on an open short, never BROKEN.
  - `worseTone`: commutative, associative and idempotent, with red absorbing.
  - Registry order: for any input, the verdict equals the first rule in `SHORT_LANE_RULES` whose `match` is non-null.

**Green — implementation:**

- Build the registries with `defineLaneRule`, as US-108's `defineAction` does.
- Import every predicate and threshold from Area 2, `alerts.ts`, `profit-target.ts` and `src/shared/money-text.ts`.
- Percentages use `toFixed(1)` with ROUND_HALF_UP; negatives use U+2212.

**Refactor — cleanup to consider:**

- Keep each rule's match type minimal: `Pick<>` slices, as `pmcc-card.ts` does.
- Name copy helpers by status.

**Acceptance criteria covered:**

- Lane status and reason for scenarios 1, 3, 4, 5, 6, 7, 8, 10, 11 and 12, and the CLOSED verdict for 16.

### 4. Core engine — header action map `pmcc-actions.ts`

**Files to create or modify:**

- `src/main/core/pmcc-actions.ts` (new): `PMCC_ACTION_ORDER`, `PmccActionId`, `PmccShortState`, `pmccShortState` and `pmccActionsFor` (`contracts/pmcc-actions-for.md`).
- `src/main/core/pmcc-actions.test.ts`, `src/main/core/pmcc-actions.property.test.ts` (new).

**Red — tests to write:**

- `pmccActionsFor({ phase: 'PMCC_OPEN', short })`:

  | `short`   | Result                                                              |
  | --------- | ------------------------------------------------------------------- |
  | `OPEN`    | `['rollShort', 'closeShortEarly', 'recordAssignment', 'rollLeaps']` |
  | `EXPIRED` | `['recordExpiration', 'recordAssignment', 'rollLeaps']`             |
  | `NONE`    | `['sellShort', 'rollLeaps', 'closePosition']`                       |

- `pmccActionsFor` returns `[]` for:
  - `{ phase: 'PMCC_CLOSED', short: 'OPEN' }`;
  - `{ phase: 'PMCC_ASSIGNED', short: 'NONE' }`;
  - `{ phase: 'CC_OPEN', short: 'OPEN' }`.
- `pmccShortState`:
  - `(null, '2027-07-19')` → `'NONE'`;
  - `({ expiration: '2027-08-20' }, '2027-08-20')` → `'OPEN'`;
  - `(…, '2027-08-21')` → `'EXPIRED'`;
  - `(…, '2027-08-13')` → `'OPEN'`.
- Type-level: `expectTypeOf<PmccActionId>()` equals the seven literals.
- Properties: the contract's invariants (subsequence of the order, no duplicates, roll/close-early only when `OPEN`, sell/close-position only when `NONE`, record-expiration only when `EXPIRED`, `[]` for any phase ≠ `PMCC_OPEN`). Also: `pmccShortState` is `EXPIRED` ⇔ `daysBetween(valuation, expiration) < 0`, over generated date pairs.

**Green — implementation:**

- Filter `PMCC_ACTION_ORDER` through `Record<PmccShortState, ReadonlySet<PmccActionId>>`.
- `pmccShortState` uses `daysBetween` from `dte.ts`.

**Refactor — cleanup to consider:**

- Have `lib/pmcc-retire.ts` `isShortExpirationPassed` delegate to `pmccShortState`, if their semantics are identical (both are "valuation after expiration").

**Acceptance criteria covered:**

- "Header actions follow the position state". The action clauses of scenarios 3, 6, 10, 11 and 16.

### 5. Renderer — Net P&L extraction `lib/pmcc-net-pnl.ts`

**Files to create or modify:**

- `src/renderer/src/lib/pmcc-net-pnl.ts` (new): `derivePmccNetPnl({ legs, basisTotal, leapsSnapshot })` returns `{ kind: 'valued', amount, tone, percentLine, wide } | { kind: 'unavailable' }`. This is the body of `pmcc-card-display.ts`'s private `derivePnl`.
- `src/renderer/src/lib/pmcc-card-display.ts`: calls it, with no output change.
- `src/renderer/src/lib/pmcc-net-pnl.test.ts` (new).

**Red — tests to write:**

- Background legs (LEAPS mid `24.50`, short mid `0.20`, basis `655`) → `+$1,775.00`, tone green, `+271.0% of basis`, `wide: false`.
- Disagree (`37.20` / `3.60`) → `+$2,705.00`.
- LEAPS only (`24.10`, basis `850`) → `+$1,560.00`, `+183.5% of basis`.
- LEAPS mark missing → `{ kind: 'unavailable' }`.
- Basis `0` → `percentLine` `'basis not positive'`.
- LEAPS `23.00 × 26.00` → `wide: true`.
- The existing `pmcc-card-display` tests pass unchanged.
- Properties: none new. This is a pure extraction; `computePmccUnrealizedPnl` keeps its core properties.

**Green — implementation:**

- Move the code, then call it from the card.

**Refactor — cleanup to consider:**

- None.

**Acceptance criteria covered:**

- Net P&L in scenarios 1, 3, 10, 12 and 13.

### 6. Renderer — per-leg snapshots for the detail page

**Files to create or modify:**

- `src/renderer/src/lib/pmcc-detail-snapshots.ts` (new):
  - `pmccSnapshotLegs(detail)` returns one CALL `OccLegInput` per open PMCC leg: LEAPS first, then the short when present. A wheel returns `[]`.
  - `pmccLegSnapshots(detail, bySymbol)` returns `{ leaps, short }`, each through `usableSnapshot`.
- `src/renderer/src/lib/pmcc-detail-snapshots.test.ts` (new).

**Red — tests to write:**

- Background detail → two legs, `XYZ280121C00085000` and `XYZ270820C00118000`, both CALL.
- LEAPS-only → one leg.
- Wheel `CC_OPEN` → `[]`.
- A snapshot map missing the LEAPS → `{ leaps: null, short: … }`.
- A leg whose symbol fails to build → `null` for that leg, no throw.
- Properties: none. This is a mapping with no arithmetic.

**Green — implementation:**

- Use `occSymbolForLeg` / `buildOccSymbol` as US-108's `snapshot-legs.ts` does.

**Refactor — cleanup to consider:**

- Share the per-leg mapper with `snapshot-legs.ts` if the two are identical.

**Acceptance criteria covered:**

- Live marks for scenarios 1, 3, 4, 7, 8, 12 and 13.

### 7. Renderer — cockpit view model `lib/pmcc-cockpit-display.ts`

**Files to create or modify:**

- `src/renderer/src/lib/pmcc-cockpit-display.ts` (new): `derivePmccCockpit(input)` returns `PmccCockpitModel` (`data-model.md` § 5).
- `src/renderer/src/lib/pmcc-cockpit-display.test.ts` (new).

**Red — tests to write.** Inputs are built from `data-model.md` § 6.

- Background:
  - `kind: 'open'`;
  - short title `SHORT CALL · Cycle 9`, facts `Cycle 9 · $118.00 · 7d`;
  - LEAPS facts `$85.00 · 161d · Δ 0.82`;
  - `heroTone` `'gold'`;
  - pnl `+$1,775.00` / `+271.0% of basis · cost basis $6.55 / share`.
- Guardrails for the Background:
  - `$91.55` / `short $118.00 is +$26.45 above · call-away locks in +$2,645.00`, green;
  - `154 days slack` / `short 2027-08-20 · LEAPS 2028-01-21`;
  - `70.9%`, meter `0.709` green, `$15.95 of $22.50`;
  - `9 · 8 closed · 1 open` / `+$1.75 avg net · 44d uncovered`.
- Disagree: `heroTone` `'red'`; short red, LEAPS green.
- Below breakeven: ESC `$99.65` / `short $99.00 is −$0.65 below · call-away locks in −$65.00`, red.
- Outlasting (IMPT):
  - COVERAGE `−29 days`, red, `short outlasts the LEAPS · US-102 rejects new legs in this shape`;
  - LEAPS ROLL WINDOW.
- LEAPS only:
  - short title `SHORT CALL`, facts `no short call open`, NO SHORT CALL;
  - pnl `+$1,560.00`;
  - COVERAGE `—` / `LEAPS 2028-01-21 · nothing to cover`;
  - ESC sub `$85.00 strike + $8.50 basis · no short call open`.
- Expired: valuation `2027-08-23` → short facts `Cycle 9 · $118.00 · expired`; pnl unavailable (no short mark).
- No snapshots at all:
  - pnl `—` / `unavailable — a leg has no mark`;
  - LEAPS facts `$85.00 · 161d · Δ —`;
  - the guardrails equal the Background's, cell for cell (the "renders with no quote" clause).
- Wide LEAPS → `pnl.wide` is `true`.
- Closed:
  - phase `PMCC_CLOSED`, `terminalFinalPnl '2725.0000'` → `kind: 'closed'`;
  - both lanes `CLOSED` / muted;
  - pnl `{ kind: 'final', amount: '+$2,725.00' }`;
  - CYCLES `9 · 9 closed · 0 open`, `+$1.77 avg net`;
  - COVERAGE `—` / `position closed`;
  - ESC sub `… · at close`.
  - It reads no snapshot: passing live snapshots changes nothing.
- Unknown phase `PMCC_ASSIGNED` → `kind: 'neutral'`, `phaseLabel 'PMCC_ASSIGNED'`, guardrails frozen.
- Thresholds: a per-position profit target of 90 turns the Background short (89.7% captured, 7 DTE) from TAKE PROFIT into MANAGEMENT WINDOW `7d left · inside the 21-day management window`. This proves the override reaches the engine.
- Properties: none. This is a composition over tested engines; the arithmetic lives in Areas 2–5.

**Green — implementation:**

- Compose Areas 3–6, `findOpenCycle`, `pmccBreakeven`, `pmccMaxIfCalled` and `premiumRecoveredFraction`.
- DTE comes from `pmccTimeline.valuationDate` via `daysBetween`.
- Thresholds: `resolveProfitTarget` / `resolveManagementWindowDte` with the position overrides.

**Refactor — cleanup to consider:**

- Split the guardrail builders into `lib/pmcc-guardrails.ts` if the file passes ~200 lines.

**Acceptance criteria covered:**

- Scenarios 1–13, 16 and 17 at the model level.

### 8. Renderer — header action buttons

**Files to create or modify:**

- `src/renderer/src/lib/pmcc-action-buttons.ts` (new): `PMCC_ACTION_BUTTONS`, `PmccActionHandlers` and `pmccButtons`.
- `src/renderer/src/components/PositionDetailActions.tsx`:
  - the PMCC branch renders `pmccButtons(pmccActionsFor({ phase, short }), pmccHandlers)` after the badge;
  - the six individual `on*Pmcc*` props are replaced by `pmccShort: PmccShortState` and `pmccHandlers`;
  - the wheel branch is unchanged.
- Tests: `pmcc-action-buttons.test.ts` (new), `PositionDetailActions.test.tsx`.

**Red — tests to write:**

- `pmccButtons(['rollShort', 'recordAssignment', 'rollLeaps'], { rollShort, rollLeaps })` → two buttons, `Roll Short Call →` then `Roll LEAPS →`. `recordAssignment` is dropped because it has no handler.
- With all seven handlers, the component renders the three AC sequences by label, in order:
  - `OPEN`: `Roll Short Call →`, `Close Short Early →`, `Record Assignment →`, `Roll LEAPS →`;
  - `EXPIRED`: `Record Expiration →`, `Record Assignment →`, `Roll LEAPS →`;
  - `NONE`: `Sell Short Call →`, `Roll LEAPS →`, `Close Position →`.
- `EXPIRED` renders no `roll-pmcc-short-btn` and no `close-pmcc-short-early-btn`. This is the change from main.
- Phase `PMCC_CLOSED` or `PMCC_ASSIGNED`: the badge only, no button.
- A PMCC never renders `open-covered-call-btn`, `record-call-away-btn`, `roll-csp-btn` or `roll-cc-btn`.
- Each button keeps its main testid, and clicking it calls its handler.
- Wheel `CC_OPEN` and `CSP_OPEN` renders are unchanged: the existing tests pass.
- Properties: none. This is a lookup table; the logic is property-tested in Area 4.

**Green — implementation:**

- Every button uses the `ActionButton` / `wb-teal-button` treatment.

**Refactor — cleanup to consider:**

- Remove the now-unused `pmccShortExpired`, `hasOpenLeaps`, `pmccCoverage` and other branching props.

**Acceptance criteria covered:**

- "Header actions follow the position state", and the header clauses of scenarios 3, 6, 10 and 11.

### 9. Renderer — cockpit components

**Files to create or modify** (all under `src/renderer/src/components/position-cockpit/`):

- `PmccLane.tsx` + spec:
  - `role="region"`, with `aria-label` `Short call lane` / `LEAPS lane`;
  - title, facts, status pill (`data-testid="lane-status"`, `data-tone`, `text-wb-{tone}`) and reason (`data-testid="lane-reason"`).
- `PmccHero.tsx` + spec:
  - `role="region"` `aria-label="PMCC status"`, with a gradient tint from `heroTone` (the `VerdictBlock` footprint, 22px padding);
  - top line: the ticker plus a teal `PMCC` pill, and the phase label when neutral;
  - two lanes, or two `—` lanes when neutral;
  - Net P&L (`data-testid="pmcc-net-pnl"`, `pmcc-net-pnl-line`), with the ⚠ (`WIDE_PNL_TOOLTIP` title) when `wide`.
- `PmccGuardrails.tsx` + spec:
  - a `SectionCard`, `aria-label="PMCC guardrails"`, with four cells (`data-testid="guardrail-{slug}"`);
  - upper-case label text, value, sub, tone class and a meter (`role="meter"`, `aria-valuenow`).
- `PmccCockpit.tsx` + spec: renders `PmccHero` and `PmccGuardrails` from a `PmccCockpitModel`.
- `PositionCockpit.tsx` + spec: the PMCC branch renders `PmccCockpit` above the existing drawers. Props add `pmccCockpit?: PmccCockpitModel`. The wheel branch is untouched.

**Red — tests to write** (query by role and label):

- The Background model renders:
  - `Short call lane` with `TAKE PROFIT` (`data-tone="gold"`) and its reason;
  - `LEAPS lane` with `HEALTHY` (`data-tone="green"`);
  - `+$1,775.00` with `text-wb-green`.
- The PMCC hero shows no `pnl-summary` testid, no `Risk snapshot`, no `Context`, and no text matching `% of max profit`.
- Disagree: one lane `data-tone="red"` and the other `data-tone="green"` in the same render. The hero tint is red.
- Each `ShortLaneStatus` and `LeapsLaneStatus`, plus `CLOSED`, renders with its tone class. Iterate `SHORT_LANE_STATUSES` / `LEAPS_LANE_STATUSES`.
- Guardrails:
  - the four labels in order;
  - the meter has `aria-valuenow="70.9"` and is gold at ≥ 100;
  - a red sub-line carries `text-wb-red`.
- Wide P&L: the ⚠ has title `WIDE_PNL_TOOLTIP`. Unavailable P&L: `—` and `unavailable — a leg has no mark`.
- Closed: `Final P&L` and `+$2,725.00`; both pills read `CLOSED` muted.
- Neutral: `PMCC_ASSIGNED` beside the `PMCC` pill, both lanes `—`, no `pnl-summary`.
- `PositionCockpit`:
  - a PMCC detail with `pmccCockpit` renders `PMCC status` before `Leg reference`;
  - a wheel detail renders `VerdictBlock`, `RiskSnapshot` and `ContextStrip` exactly as the existing spec does;
  - a wheel never renders `PMCC status` or `PMCC guardrails`.
- Properties: none. These are presentational components.

**Green — implementation:**

- Tailwind and `wb-*` tokens only.
- Reuse `SectionCard`, `PnlFigure`'s ⚠ and `StatGrid` styling.

**Refactor — cleanup to consider:**

- Extract a `ToneClass` map shared by the lane pill and the guardrail sub-lines.

**Acceptance criteria covered:**

- Scenarios 1–13, 16 and 17, rendered.

### 10. Page wiring — `PositionDetailPage`

**Files to create or modify:**

- `src/renderer/src/pages/PositionDetailPage.tsx`:
  - for a PMCC, `legSummaries` comes from `pmccSnapshotLegs(data)`, and a wheel keeps `activeLegToSummary`;
  - build `pmccLegSnapshots`;
  - read thresholds from `useAlertDefaults()` plus the position overrides;
  - `terminalFinalPnl` is `data.allSnapshots.findLast(s => s.finalPnl !== null)?.finalPnl ?? null`;
  - call `derivePmccCockpit` and pass the model to `PositionCockpit`;
  - build `pmccHandlers` from the existing sheet openers (`usePositionDetailSheets`, `usePmccSheets`) and `pmccShort = pmccShortState(pmccOpenLegs?.short ?? null, pmccTimeline.valuationDate)`.
- `src/renderer/src/pages/PositionDetailPage.test.tsx` (or the existing page spec).

**Red — tests to write:**

- A mocked PMCC detail asks `useOptionSnapshots` for both CALL symbols. A wheel asks for its one `activeLeg` symbol, as before.
- The page renders `PMCC status` and `PMCC guardrails` for a PMCC, and neither for a wheel.
- Clicking `Roll LEAPS →` opens the US-105 sheet. `Close Position →` on a LEAPS-only PMCC opens the US-120 sheet. This proves the handler map is wired.
- `recordAssignment` has no handler, so `record-pmcc-assignment-btn` is absent.
- A closed PMCC whose `costBasisSnapshot` is a later non-terminal row still shows the terminal snapshot's `Final P&L`. This guards against US-126.
- Properties: none.

**Green — implementation:**

- As above. The wheel paths are unchanged.

**Refactor — cleanup to consider:**

- Move the PMCC derivation into a `usePmccCockpit(data, quotes)` hook if the page grows past its current size.

**Acceptance criteria covered:**

- Wiring for every scenario.

### 11. E2e Tests

**Files to create or modify:**

- `e2e/pmcc-cockpit.spec.ts` (new).
- `e2e/pmcc-cockpit-helpers.ts` (new):
  - `launchCockpit({ fakeNow, quotes })`, built on the `launchClose` env pattern;
  - quote presets `BACKGROUND_QUOTES`, `DISAGREE`, `GOLD`, `BELOW_BREAKEVEN_QUOTES`, `IMPT_QUOTES`, `DELTA_DECAYING`, `NO_LEAPS_MARK`, `WIDE_LEAPS`, `NO_QUOTES`;
  - the `BELOW_BREAKEVEN` seed payload;
  - readers: `lane(page, 'Short call lane')` returns `{ title, facts, status, tone, reason }`; also `netPnl(page)`, `guardrail(page, label)` and `headerActions(page)`, which reads the PMCC buttons' labels in DOM order.
- `e2e/pmcc-timeline-helpers.ts`: export `expire`, and add `VARIANTS.c9Expired = { append: [expire('118.0000', '2027-08-20')] }`.
- `e2e/pmcc-close-position.spec.ts`: convert the two `it.todo`s (see the end of this area).

Every test seeds through `_test:pmcc-seed-position` and pins main's clock with
`WHEELBASE_FAKE_NOW` (noon New York). Each asserts literals that no fallback can produce. The
tests are numbered in AC order.

**Red — tests to write** (one `it()` per scenario; names mirror the AC):

1. **The hero shows two lanes with their own status, never one verdict.** 2027-08-13, `BACKGROUND_QUOTES`:
   - `PMCC status` shows `XYZ` and `PMCC`.
   - The short lane reads facts `Cycle 9 · $118.00 · 7d`, status `TAKE PROFIT`, reason `89.7% of max captured · 11.7% below strike`.
   - The LEAPS lane reads `$85.00 · 161d · Δ 0.82`, `HEALTHY`, `tracking as synthetic stock · 22.6% above strike`.
   - Net P&L reads `+$1,775.00` with `text-wb-green`, and the line `+271.0% of basis · cost basis $6.55 / share`.
   - `pnl-summary`, `Risk snapshot` and `Context` all count 0, and the body has no `% of max profit`. Positive control: the `Leg reference` drawer is present.
2. **The guardrails strip carries the three PMCC-only numbers plus the cycle count.** Same launch:
   - EFFECTIVE SHARE COST reads `$91.55` and `short $118.00 is +$26.45 above · call-away locks in +$2,645.00` (`text-wb-green`).
   - COVERAGE reads `154 days slack` and `short 2027-08-20 · LEAPS 2028-01-21`.
   - PREMIUM RECOVERED reads `70.9%`, its meter has `aria-valuenow` `70.9`, and the sub reads `$15.95 of $22.50`.
   - CYCLES reads `9 · 8 closed · 1 open` and `+$1.75 avg net · 44d uncovered`.
   - Relaunch with `NO_QUOTES`: all four cells read the same values, and Net P&L reads `—` (the positive control that quotes really are absent).
3. **The two lanes disagree and the page says so plainly.** `DISAGREE`:
   - The short lane reads `ASSIGNMENT RISK`, `data-tone="red"`, with `in the money by $3.40 · −84.6% of max · LEAPS would have to cover`.
   - In the same page, the LEAPS lane reads `HEALTHY`, `data-tone="green"`.
   - Net P&L reads `+$2,705.00`, green.
   - The ESC sub still reads `short $118.00 is +$26.45 above` in green.
   - `it.todo('…the header offers "Record Assignment →" (US-111)')`.
4. **Approaching the short strike turns the lane gold before it turns red.** `GOLD`: `ASSIGNMENT RISK`, `data-tone="gold"`, with `1.6% below strike · 38.5% of max captured`.
5. **A short strike below the effective share cost is the structural error, and it wins the lane.** Seed `BELOW_BREAKEVEN` with `BELOW_BREAKEVEN_QUOTES` (XYZ 99.40):
   - The lane reads `BELOW BREAKEVEN`, red, with `strike $99.00 is $0.65 under your effective share cost · call-away locks in −$65.00 · stock is through the strike`.
   - ESC reads `$99.65` and `short $99.00 is −$0.65 below · call-away locks in −$65.00`, with `text-wb-red`.
   - The status is not `ASSIGNMENT RISK`.
6. **The LEAPS lane turns gold inside the roll window.** Seed `OUTLASTING_SHORT` (IMPT) with `IMPT_QUOTES`:
   - The LEAPS lane reads `ROLL WINDOW`, gold, `35d · roll while it still has time value to sell`.
   - `headerActions` contains `Roll LEAPS →`.
7. **The LEAPS lane turns gold when delta drops below the floor.** `DELTA_DECAYING` (XYZ 86.50, Δ 0.54): `DELTA DECAYING`, gold, `Δ 0.54 below 0.60 · no longer tracking as synthetic stock`.
8. **The LEAPS lane turns red when the stock is through the LEAPS strike.** Reuse `XYZ_BROKEN` (`pmcc-close-helpers.ts`):
   - The lane reads `BROKEN`, red, with `stock $1.90 below the $85.00 strike · the LEAPS is all extrinsic`.
   - Facts read `Δ 0.42`, which is also below the floor; BROKEN still wins.
9. **Coverage in the red when a short outlasts the LEAPS.** IMPT seed: COVERAGE reads `−29 days`, `text-wb-red`, with `short outlasts the LEAPS · US-102 rejects new legs in this shape`.
10. **LEAPS only — the short lane invites the next cycle.** 2027-07-19, `VARIANTS.withoutCycle9`, `XYZ_HEALTHY`:
    - The short lane reads `NO SHORT CALL`, gold, `3 days uncovered · sell one to resume income`.
    - The LEAPS lane reads `$85.00 · 186d · Δ 0.81`, `HEALTHY`.
    - Net P&L reads `+$1,560.00` and `+183.5% of basis · cost basis $8.50 / share`.
    - `headerActions` equals `['Sell Short Call →', 'Roll LEAPS →', 'Close Position →']`.
11. **An expired but unrecorded short call asks to be recorded.** 2027-08-23, Background:
    - With XYZ 104.20, the lane reads `EXPIRED · RECORD IT`, gold, `expired 2027-08-20 below the strike · record the expiration`.
    - `headerActions[0]` is `Record Expiration →`. `roll-pmcc-short-btn` and `close-pmcc-short-early-btn` count 0, and `Roll LEAPS →` is present.
    - Relaunch with XYZ 118.00: `ASSIGNMENT RISK`, red, `expired 2027-08-20 at or above the strike · record the assignment`.
    - `it.todo('…offers "Record Assignment →" second (US-111)')`.
12. **A missing LEAPS mark blanks the P&L and nothing else.** `NO_LEAPS_MARK` (stock and short quoted):
    - Net P&L reads `—` and `unavailable — a leg has no mark`.
    - LEAPS facts read `$85.00 · 161d · Δ —`, with `HEALTHY` and `22.6% above strike`.
    - The short lane is identical to test 1's, and every guardrail matches test 2's literals.
13. **A wide LEAPS spread flags the P&L.** `WIDE_LEAPS` (`23.00 × 26.00`):
    - Net P&L shows the ⚠ with title `Wide spread — the LEAPS spread makes this P&L unreliable`.
    - Positive control: test 1's page has no ⚠.
14. **Header actions follow the position state.** 2027-08-23, one app, four seeds:
    - IMPT `OUTLASTING_SHORT` is `OPEN`: `headerActions` equals `['Roll Short Call →', 'Close Short Early →', 'Roll LEAPS →']`.
    - The Background is `EXPIRED`: `['Record Expiration →', 'Roll LEAPS →']`.
    - `withoutCycle9` is `NONE`: `['Sell Short Call →', 'Roll LEAPS →', 'Close Position →']`.
    - `closedAssigned`, then `setPmccPhase(…, 'PMCC_CLOSED')`: `[]`.
    - On every one, none of `open-covered-call-btn`, `record-call-away-btn`, `roll-csp-btn` or `roll-cc-btn`.
    - The expected lists omit `Record Assignment →`. `it.todo('…includes "Record Assignment →" in the open and expired states (US-111)')`, and US-111 updates these two literals when it lands.
15. **A closed PMCC shows terminal lanes and frozen guardrails.** 2027-08-23, `VARIANTS.c9Expired`, LEAPS quoted `33.50 × 34.10`:
    - Close through US-120's sheet: sale `33.80`, fill `2027-08-23`. Then reopen the detail page.
    - Both lanes read `CLOSED` with `data-tone="muted"`.
    - The hero reads `Final P&L` and `+$2,725.00`. The banner reads `Closed on 2027-08-23 · Final P&L +$2,725.00`.
    - The guardrails read ESC `$91.55` with a sub ending `· at close`, COVERAGE `—` / `position closed`, PREMIUM RECOVERED `70.9%`, and CYCLES `9 · 9 closed · 0 open` with sub starting `+$1.77 avg net`.
    - `headerActions` is `[]`.
    - Change the mock LEAPS quote and reload: `+$2,725.00` is unchanged, so no live mark is used.
16. **A PMCC phase this story does not know renders a neutral hero.** Background, then `setPmccPhase(dbPath, id, 'PMCC_ASSIGNED')` and reload:
    - `PMCC status` shows `XYZ`, `PMCC` and `PMCC_ASSIGNED`.
    - Both lane statuses read `—`.
    - `pnl-summary` counts 0, and `headerActions` is `[]`.
17. **A classic wheel is unchanged.** `reachCcOpenState` (`e2e/helpers.ts`):
    - `pnl-summary`, `Risk snapshot` and `Context` are present, with the same assertions as `e2e/position-cockpit.spec.ts`'s CC_OPEN case.
    - `PMCC status`, `PMCC guardrails`, `Short call lane` and every PMCC testid count 0.

**US-120 conversions** (`e2e/pmcc-close-position.spec.ts`):

- `'A losing close is allowed and shown as one — the LEAPS lane reads BROKEN'`: on `XYZ_BROKEN` at 2027-07-19, before the sale is typed, the LEAPS lane reads `BROKEN`, red, with `stock $1.90 below the $85.00 strike · the LEAPS is all extrinsic`.
- `'The closed position renders from the terminal snapshot — both lanes read CLOSED and Cycles reads 0 open'`: after US-120's close, both lanes read `CLOSED` and the CYCLES guardrail reads `8 · 8 closed · 0 open`. The US-109 drawer stays `8 · 8 closed`, unchanged.

**Green — implementation:**

- Nothing new should be needed. A failing e2e test means an earlier area is incomplete; fix it there.

**Refactor — cleanup to consider:**

- Keep the variants as patches over US-109's Background literal. Do not add a second XYZ history.

**Acceptance criteria covered:**

- All 17 OPT-24 scenarios. See the audit below.

## AC Audit

| #   | Acceptance scenario (OPT-24)                                                                | E2e test                                   | Unit / component coverage |
| --- | ------------------------------------------------------------------------------------------- | ------------------------------------------ | ------------------------- |
| 1   | The hero shows two lanes with their own status, never one verdict                           | 1                                          | Areas 3, 5, 7, 9          |
| 2   | The guardrails strip carries the three PMCC-only numbers plus the cycle count               | 2                                          | 7, 9                      |
| 3   | The two lanes disagree and the page says so plainly                                         | 3 (Record Assignment: `it.todo`, US-111)   | 3, 7, 9                   |
| 4   | Approaching the short strike turns the lane gold before it turns red                        | 4                                          | 2, 3                      |
| 5   | A short strike below the effective share cost is the structural error, and it wins the lane | 5                                          | 2, 3, 7                   |
| 6   | The LEAPS lane turns gold inside the roll window                                            | 6                                          | 3, 8                      |
| 7   | The LEAPS lane turns gold when delta drops below the floor                                  | 7                                          | 2, 3                      |
| 8   | The LEAPS lane turns red when the stock is through the LEAPS strike                         | 8 (+ US-120 conversion)                    | 3                         |
| 9   | Coverage in the red when a short outlasts the LEAPS                                         | 9                                          | 7                         |
| 10  | LEAPS only — the short lane invites the next cycle                                          | 10                                         | 3, 4, 7, 8                |
| 11  | An expired but unrecorded short call asks to be recorded                                    | 11 (Record Assignment: `it.todo`)          | 3, 4, 8                   |
| 12  | A missing LEAPS mark blanks the P&L and nothing else                                        | 12                                         | 3, 5, 7                   |
| 13  | A wide LEAPS spread flags the P&L                                                           | 13                                         | 5, 9                      |
| 14  | Header actions follow the position state                                                    | 14 (Record Assignment: `it.todo`)          | 4, 8                      |
| 15  | A closed PMCC shows terminal lanes and frozen guardrails                                    | 15 (+ US-120 conversion), dated 2027-08-23 | 7, 9, 10                  |
| 16  | A PMCC phase this story does not know renders a neutral hero                                | 16                                         | 4, 7, 9                   |
| 17  | A classic wheel is unchanged                                                                | 17                                         | 8, 9, 10                  |

Every scenario has a passing e2e assertion. Three clauses wait on US-111's handler:

- "offers Record Assignment →" in scenario 3;
- the same clause in scenario 11;
- the same clause in scenario 14.

Each is a named `it.todo`. Two AC figures are corrected per research: EXPIRING is ≤5, and the
closed date is 2027-08-23. Neither changes an asserted literal, apart from the closed date.
