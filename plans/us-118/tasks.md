# US-118 — PMCC detail cockpit — Tasks

Plan: `plans/us-118/plan.md`; the area numbers below match it. Story: Linear
[OPT-24](https://linear.app/optionswheel/issue/OPT-24). Read `research.md`, `data-model.md` and
`contracts/pmcc-actions-for.md` before starting an area.

## How to Use

- Check off each task when it is complete: change `[ ]` to `[x]`.
- Within an area, tasks run **in sequence**: Red → Green → Refactor.
- Areas in the same layer run **in parallel**; dispatch a separate agent for each.
- Cross-area dependencies are noted inline. Do not start a task until its dependency is checked off.
- Every expected value in a test is a literal from `plan.md` or `data-model.md` § 6. It is never the output of the function under test.
- `better-sqlite3` ABI:
  - run `pnpm rebuild:node` before Vitest work;
  - run `pnpm rebuild:electron` before Layer 6;
  - never run a Vitest agent and an e2e agent at the same time.

Shared files to watch when areas run in parallel:

| File                                                                            | Areas                                                                       |
| ------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `src/main/core/pmcc-card.ts`, `pmcc-card.test.ts`, `pmcc-card.property.test.ts` | 2 only (Layer 1). Area 3 imports them.                                      |
| `src/renderer/src/lib/pmcc-card-legs.ts`                                        | 2 (`shortTrailing`)                                                         |
| `src/renderer/src/lib/pmcc-card-display.ts`                                     | 5 (extract `derivePnl`)                                                     |
| `src/renderer/src/lib/format.ts`, `money-format.ts`                             | 1 (re-exports). Areas 5, 7 and 9 import from them unchanged.                |
| `src/renderer/src/components/PositionDetailActions.tsx`                         | 8. Rebase onto US-111 if it landed first, and fold its button into the map. |
| `src/renderer/src/components/position-cockpit/PositionCockpit.tsx`              | 9                                                                           |
| `src/renderer/src/pages/PositionDetailPage.tsx`                                 | 10                                                                          |
| `e2e/pmcc-timeline-helpers.ts`                                                  | E2E only (`expire` export, `VARIANTS.c9Expired`)                            |

---

## Layer 1 — Foundation (no dependencies)

> Areas 1, 2, 4, 5 and 6 can start immediately and run in parallel.

### Area 1 — Shared money text

- [x] **[Red]** Write failing tests in `src/shared/money-text.test.ts`.
  - Test cases (full list in `plan.md` Area 1 Red):
    - `fmtMoneyGrouped('2645.0000')` → `'$2,645.00'`;
    - `signedMoneyGrouped('-65.0000')` → `'−$65.00'` and `signedMoneyGrouped('0')` → `'+$0.00'`;
    - `minusMoneyGrouped('-0.61')` → `'−$0.61'`;
    - the renderer re-exports are the same functions (`toBe`).
  - Property cases: none. The code is moved verbatim (stated in `plan.md` Area 1).
  - Run `pnpm test src/shared/money-text.test.ts`. Every new test must fail.
- [x] **[Green]** Implement in `src/shared/money-text.ts`; re-export from `lib/format.ts` and `lib/money-format.ts` _(depends on: Area 1 Red ✓)_.
  - Move the three functions and `GROUPED_MONEY`. No renderer import changes.
  - Run `pnpm test src/shared src/renderer/src/lib/format.test.ts src/renderer/src/lib/money-format.test.ts`; all must pass.
- [x] **[Refactor]** Run `/refactor` _(depends on: Area 1 Green ✓)_.
  - **Invoke the `/refactor` skill.** Do not skip it or treat it as a visual review.
  - Run `pnpm test && pnpm lint && pnpm typecheck`.

### Area 2 — Exported predicates

- [x] **[Red]** Write failing tests in `src/main/core/pmcc-card.test.ts`, `pmcc-card.property.test.ts` and `profit-target.test.ts`.
  - Test cases (full list in `plan.md` Area 2 Red):
    - `isShortBelowBreakeven`: `99 / 80 / 19.65` → `true`; strike `99.6500` → `false`; strike `99.6499` → `true`.
    - `isLeapsDeltaBelowFloor`: `'0.59'` → `true`; `'0.60'`, `null`, `'abc'` → `false`.
    - `shortCapturedPercent`:
      - entry `1.9500`, mid `0.2000` → `89.7436`;
      - mid `3.6000` → `-84.6154`;
      - mid `null` → `null`;
      - entry `0` → `null`, with no throw.
    - `isProfitTargetReached`: `(50, 50)` → `true`; `(49.9, 50)` → `false`.
  - Property cases:
    - `isShortBelowBreakeven` ⇔ `strike < leapsStrike + basis`;
    - `isProfitTargetReached` is monotonic;
    - `shortCapturedPercent` is null exactly when the mid is non-numeric or the entry is ≤ 0, and never throws.
  - Run `pnpm test src/main/core/pmcc-card.test.ts src/main/core/pmcc-card.property.test.ts src/main/core/profit-target.test.ts`. Every new test must fail.
- [x] **[Green]** Implement the exports in `pmcc-card.ts` and `profit-target.ts`. Switch `belowBreakevenMatch`, `deltaBelowFloor`, the `alerts.ts` `PROFIT_TARGET` rule and `lib/pmcc-card-legs.ts` `shortTrailing` to them _(depends on: Area 2 Red ✓)_.
  - Lift the bodies; leave each private helper as a thin caller.
  - Run `pnpm test src/main/core src/renderer/src/lib/pmcc-card-legs.test.ts src/renderer/src/lib/pmcc-card-display.test.ts`; all must pass, and the existing ones must pass unchanged.
- [x] **[Refactor]** Run `/refactor` _(depends on: Area 2 Green ✓)_.
  - **Invoke the `/refactor` skill.** Do not skip it or treat it as a visual review.
  - Consider: drop `alerts.ts`'s private comparison.
  - Run `pnpm test && pnpm lint && pnpm typecheck`.
  - Run `pnpm test:mutation --mutate src/main/core/pmcc-card.ts,src/main/core/profit-target.ts`. The new exports have no reproducible, non-equivalent survivor.

### Area 4 — Core engine: header action map `pmcc-actions.ts`

- [x] **[Red]** Write failing tests in `src/main/core/pmcc-actions.test.ts` and `pmcc-actions.property.test.ts`.
  - Test cases (full list in `plan.md` Area 4 Red):
    - `PMCC_OPEN`:
      - `OPEN` → `rollShort, closeShortEarly, recordAssignment, rollLeaps`;
      - `EXPIRED` → `recordExpiration, recordAssignment, rollLeaps`;
      - `NONE` → `sellShort, rollLeaps, closePosition`.
    - `PMCC_CLOSED`, `PMCC_ASSIGNED` and `CC_OPEN` → `[]`.
    - `pmccShortState`:
      - `null` → `NONE`;
      - the expiration day → `OPEN`;
      - the day after → `EXPIRED`.
    - `expectTypeOf<PmccActionId>()` is the seven literals.
  - Property cases: the contract's invariants (`contracts/pmcc-actions-for.md` § Behaviour), and `EXPIRED` ⇔ `daysBetween < 0`.
  - Run `pnpm test src/main/core/pmcc-actions.test.ts src/main/core/pmcc-actions.property.test.ts`. Every new test must fail.
- [x] **[Green]** Implement `src/main/core/pmcc-actions.ts` _(depends on: Area 4 Red ✓)_.
  - `PMCC_ACTION_ORDER` filtered through `Record<PmccShortState, ReadonlySet<PmccActionId>>`; `pmccShortState` via `daysBetween`.
  - No I/O and no logging.
  - Run the same tests; all must pass.
- [x] **[Refactor]** Run `/refactor` _(depends on: Area 4 Green ✓)_.
  - **Invoke the `/refactor` skill.** Do not skip it or treat it as a visual review.
  - Consider: `isShortExpirationPassed` (`lib/pmcc-retire.ts`) delegates to `pmccShortState`.
  - Run `pnpm test && pnpm lint && pnpm typecheck`.
  - Run `pnpm test:mutation --mutate src/main/core/pmcc-actions.ts`. No reproducible, non-equivalent survivor.

### Area 5 — Renderer: Net P&L extraction

- [x] **[Red]** Write failing tests in `src/renderer/src/lib/pmcc-net-pnl.test.ts`.
  - Test cases (full list in `plan.md` Area 5 Red):
    - Background → `+$1,775.00`, `+271.0% of basis`;
    - Disagree → `+$2,705.00`;
    - LEAPS only → `+$1,560.00`, `+183.5% of basis`;
    - LEAPS mark missing → unavailable;
    - basis `0` → `basis not positive`;
    - `23.00 × 26.00` → `wide: true`.
  - Property cases: none. This is a pure extraction (stated in `plan.md` Area 5).
  - Run `pnpm test src/renderer/src/lib/pmcc-net-pnl.test.ts`. Every new test must fail.
- [x] **[Green]** Move `derivePnl` into `lib/pmcc-net-pnl.ts` as `derivePmccNetPnl`, and call it from `pmcc-card-display.ts` _(depends on: Area 5 Red ✓)_.
  - Run `pnpm test src/renderer/src/lib/pmcc-net-pnl.test.ts src/renderer/src/lib/pmcc-card-display.test.ts`; all must pass.
- [x] **[Refactor]** Run `/refactor` _(depends on: Area 5 Green ✓)_.
  - **Invoke the `/refactor` skill.** Do not skip it or treat it as a visual review.
  - Run `pnpm test && pnpm lint && pnpm typecheck`.

### Area 6 — Renderer: per-leg snapshots for the detail page

- [x] **[Red]** Write failing tests in `src/renderer/src/lib/pmcc-detail-snapshots.test.ts`.
  - Test cases (full list in `plan.md` Area 6 Red):
    - Background → `XYZ280121C00085000`, `XYZ270820C00118000`;
    - LEAPS only → one leg;
    - wheel → `[]`;
    - a missing LEAPS snapshot → `leaps: null`;
    - a leg whose symbol fails to build → `null`, with no throw.
  - Property cases: none. This is a mapping with no arithmetic (stated in `plan.md` Area 6).
  - Run `pnpm test src/renderer/src/lib/pmcc-detail-snapshots.test.ts`. Every new test must fail.
- [x] **[Green]** Implement `pmccSnapshotLegs` and `pmccLegSnapshots` _(depends on: Area 6 Red ✓)_.
  - Use `occSymbolForLeg` and `usableSnapshot`.
  - Run the same tests; all must pass.
- [x] **[Refactor]** Run `/refactor` _(depends on: Area 6 Green ✓)_.
  - **Invoke the `/refactor` skill.** Do not skip it or treat it as a visual review.
  - Consider: share the per-leg mapper with `snapshot-legs.ts`.
  - Run `pnpm test && pnpm lint && pnpm typecheck`.

---

## Layer 2 — Lane engine and action buttons (depend on Layer 1)

> Areas 3 and 8 run in parallel.

### Area 3 — Core engine: lane registries `pmcc-cockpit.ts`

- [x] **[Red]** Write failing tests in `src/main/core/pmcc-cockpit.test.ts` and `pmcc-cockpit.property.test.ts` _(depends on: Area 1 Green ✓, Area 2 Green ✓)_.
  - Test cases (full list in `plan.md` Area 3 Red):
    - Short lane AC rows:
      - TAKE PROFIT `89.7% of max captured · 11.7% below strike`;
      - red `in the money by $3.40 · −84.6% of max · LEAPS would have to cover`;
      - gold `1.6% below strike · 38.5% of max captured`;
      - BELOW BREAKEVEN `strike $99.00 is $0.65 under your effective share cost · call-away locks in −$65.00 · stock is through the strike`;
      - the three expired rows;
      - NO SHORT CALL `3 days uncovered · sell one to resume income`.
    - Short boundaries:
      - 115.64 / 115.52 / 118.00;
      - mid 0.9750 / 0.9770;
      - dte 5 / 6 (EXPIRING is ≤5, research ADR);
      - dte 21 / 22;
      - breakeven 91.55 / 91.54;
      - dte 0 is not expired.
    - Short precedence: the seven pairs listed in `plan.md`.
    - HOLD copy, with and without a mid.
    - LEAPS lane rows:
      - HEALTHY;
      - HEALTHY with no delta;
      - HEALTHY with no quote;
      - ROLL WINDOW `35d · …`;
      - DELTA DECAYING `Δ 0.54 below 0.60 · …`;
      - BROKEN `stock $1.90 below the $85.00 strike · …`.
    - LEAPS boundaries: 85.00 / 85.01, 60 / 61, 0.60 / 0.59. Precedence: BROKEN › DELTA › ROLL WINDOW.
    - `worseTone`, and `currentUncoveredDays` (`TRAILING` 3, `WHOLE_WINDOW` 74, `BETWEEN` → 0).
  - Property cases:
    - totality: no throw, and non-empty reasons with no `NaN`/`undefined`;
    - each status pairs only with its allowed tones;
    - BELOW BREAKEVEN and BROKEN dominance;
    - `dte < 0` ⇒ BELOW BREAKEVEN, red ASSIGNMENT RISK or EXPIRED;
    - price `null` ⇒ no open-short ASSIGNMENT RISK and no BROKEN;
    - `worseTone` is commutative, associative and idempotent, with red absorbing;
    - the verdict is the first matching rule in registry order.
  - Run `pnpm test src/main/core/pmcc-cockpit.test.ts src/main/core/pmcc-cockpit.property.test.ts`. Every new test must fail.
- [x] **[Green]** Implement `src/main/core/pmcc-cockpit.ts` _(depends on: Area 3 Red ✓)_.
  - Use `defineLaneRule` registries, as `data-model.md` § 3 gives them.
  - Import every predicate and threshold: Area 2's exports, `isPmccAssignmentRisk`, `priceDirection`, `percentBelowStrike`, `isExpirationImminent`, `isInManagementWindow`, `isInLeapsRollWindow`, `pmccBreakeven`, `pmccMaxIfCalled`, and `src/shared/money-text.ts`.
  - `isLeapsBroken` is the only new predicate.
  - No I/O and no logging.
  - Run the same tests; all must pass.
- [x] **[Refactor]** Run `/refactor` _(depends on: Area 3 Green ✓)_.
  - **Invoke the `/refactor` skill.** Do not skip it or treat it as a visual review.
  - Consider: minimal `Pick<>` match inputs, and copy helpers named by status.
  - Run `pnpm test && pnpm lint && pnpm typecheck`.
  - Run `pnpm test:mutation --mutate src/main/core/pmcc-cockpit.ts`. No reproducible, non-equivalent survivor.

### Area 8 — Renderer: header action buttons

- [x] **[Red]** Write failing tests in `src/renderer/src/lib/pmcc-action-buttons.test.ts` and `src/renderer/src/components/PositionDetailActions.test.tsx` _(depends on: Area 4 Green ✓)_.
  - Test cases (full list in `plan.md` Area 8 Red):
    - a missing handler drops its button;
    - the three AC label sequences, in order;
    - `EXPIRED` has no `roll-pmcc-short-btn` and no `close-pmcc-short-early-btn`;
    - `PMCC_CLOSED` and `PMCC_ASSIGNED` show the badge only;
    - no wheel testid on a PMCC;
    - the existing testids are kept and clicks call the handlers;
    - the wheel renders are unchanged.
  - Property cases: none. This is a lookup table; the logic is property-tested in Area 4.
  - Run `pnpm test src/renderer/src/lib/pmcc-action-buttons.test.ts src/renderer/src/components/PositionDetailActions.test.tsx`. Every new test must fail.
- [x] **[Green]** Implement `PMCC_ACTION_BUTTONS` and `pmccButtons`. Replace `PositionDetailActions`' inline PMCC JSX and its six handler props with `pmccShort` and `pmccHandlers` _(depends on: Area 8 Red ✓)_.
  - Run the same tests; all must pass. `pnpm typecheck` flags `PositionDetailPage`; Area 10 wires it. Until then, pass the existing handlers through a temporary map so the page compiles.
- [x] **[Refactor]** Run `/refactor` _(depends on: Area 8 Green ✓)_.
  - **Invoke the `/refactor` skill.** Do not skip it or treat it as a visual review.
  - Consider: remove the now-unused props.
  - Run `pnpm test && pnpm lint && pnpm typecheck`.

---

## Layer 3 — Cockpit view model (depends on Areas 3 and 5)

### Area 7 — Renderer: `lib/pmcc-cockpit-display.ts`

- [x] **[Red]** Write failing tests in `src/renderer/src/lib/pmcc-cockpit-display.test.ts` _(depends on: Area 3 Green ✓, Area 5 Green ✓)_.
  - Test cases (full list in `plan.md` Area 7 Red):
    - Background lanes, facts `Cycle 9 · $118.00 · 7d` / `$85.00 · 161d · Δ 0.82`, `heroTone` gold, and the P&L line `+271.0% of basis · cost basis $6.55 / share`.
    - The four Background guardrails, exactly as `data-model.md` § 5.3 gives them.
    - Disagree hero is red.
    - Below-breakeven ESC is red.
    - IMPT COVERAGE is `−29 days`, red.
    - LEAPS-only: NO SHORT CALL, `+$1,560.00`, COVERAGE `—`.
    - Expired: facts end `expired`, P&L unavailable.
    - No snapshots: P&L `—`, `Δ —`, and guardrails equal to the Background's.
    - Wide: `pnl.wide` is `true`.
    - Closed: CLOSED lanes, `Final P&L +$2,725.00`, `9 · 9 closed · 0 open`, `+$1.77 avg net`, and live snapshots ignored.
    - Unknown phase: neutral, with `phaseLabel 'PMCC_ASSIGNED'`.
    - Profit-target override 90 → MANAGEMENT WINDOW.
  - Property cases: none. This is a composition over property-tested engines (stated in `plan.md` Area 7).
  - Run `pnpm test src/renderer/src/lib/pmcc-cockpit-display.test.ts`. Every new test must fail.
- [x] **[Green]** Implement `derivePmccCockpit` _(depends on: Area 7 Red ✓)_.
  - DTE comes from `pmccTimeline.valuationDate`. Live figures come from `pmccLedger` and `pmccTimeline`, never `costBasisSnapshot` (research ADR; US-126).
  - Run the same tests; all must pass.
- [x] **[Refactor]** Run `/refactor` _(depends on: Area 7 Green ✓)_.
  - **Invoke the `/refactor` skill.** Do not skip it or treat it as a visual review.
  - Consider: split the guardrail builders into `lib/pmcc-guardrails.ts`.
  - Run `pnpm test && pnpm lint && pnpm typecheck`.

---

## Layer 4 — Components (depends on Area 7)

### Area 9 — Renderer: cockpit components

- [x] **[Red]** Write failing specs for `PmccLane`, `PmccHero`, `PmccGuardrails`, `PmccCockpit` and `PositionCockpit` under `src/renderer/src/components/position-cockpit/` _(depends on: Area 7 Green ✓)_.
  - Test cases (full list in `plan.md` Area 9 Red):
    - Background regions and tones.
    - No `pnl-summary`, `Risk snapshot`, `Context` or `% of max profit` on a PMCC.
    - Disagree: red and green lanes in one render.
    - Every status renders its tone class.
    - Guardrail order and meter `aria-valuenow="70.9"`.
    - The wide ⚠ title.
    - Unavailable P&L.
    - Closed: `Final P&L`.
    - Neutral: `PMCC_ASSIGNED`, lanes `—`.
    - `PMCC status` sits before `Leg reference`.
    - The wheel branch is unchanged.
  - Property cases: none. These are presentational (stated in `plan.md` Area 9).
  - Run `pnpm test src/renderer/src/components/position-cockpit`. Every new test must fail.
- [x] **[Green]** Implement the four components and the `PositionCockpit` PMCC branch _(depends on: Area 9 Red ✓)_.
  - Tailwind and `wb-*` tokens only.
  - Labels are upper-case DOM text, with no region named `Coverage` (research ADR on e2e).
  - Run the same tests; all must pass.
- [x] **[Refactor]** Run `/refactor` _(depends on: Area 9 Green ✓)_.
  - **Invoke the `/refactor` skill.** Do not skip it or treat it as a visual review.
  - Consider: a shared `ToneClass` map.
  - Run `pnpm test && pnpm lint && pnpm typecheck`.

---

## Layer 5 — Page wiring (depends on Areas 6, 8 and 9)

### Area 10 — `PositionDetailPage`

- [x] **[Red]** Write failing tests in the page spec _(depends on: Area 6 Green ✓, Area 8 Green ✓, Area 9 Green ✓)_.
  - Test cases (full list in `plan.md` Area 10 Red):
    - a PMCC asks for both CALL symbols, and a wheel asks for one;
    - `PMCC status` and `PMCC guardrails` appear only on a PMCC;
    - `Roll LEAPS →` opens US-105's sheet, and `Close Position →` opens US-120's;
    - `record-pmcc-assignment-btn` is absent;
    - a later non-terminal `costBasisSnapshot` does not change `Final P&L`.
  - Property cases: none (stated in `plan.md` Area 10).
  - Run `pnpm test src/renderer/src/pages`. Every new test must fail.
- [x] **[Green]** Wire the page _(depends on: Area 10 Red ✓)_:
  - snapshots: `pmccSnapshotLegs` / `pmccLegSnapshots`;
  - thresholds: `useAlertDefaults` plus the overrides;
  - `terminalFinalPnl` via `allSnapshots.findLast`;
  - `derivePmccCockpit` → `PositionCockpit`;
  - `pmccHandlers` and `pmccShort`. Remove Area 8's temporary map.
  - Run `pnpm test`; all must pass.
- [x] **[Refactor]** Run `/refactor` _(depends on: Area 10 Green ✓)_.
  - **Invoke the `/refactor` skill.** Do not skip it or treat it as a visual review.
  - Consider: a `usePmccCockpit` hook.
  - Run `pnpm test && pnpm lint && pnpm typecheck`.

---

## Layer 6 — E2E Tests

> Run `pnpm rebuild:electron` first.

### Area 11 — E2E Tests

- [x] **[Red]** Write `e2e/pmcc-cockpit.spec.ts` and `e2e/pmcc-cockpit-helpers.ts`. In `e2e/pmcc-timeline-helpers.ts`, export `expire` and add `VARIANTS.c9Expired`. Convert US-120's two `it.todo`s in `e2e/pmcc-close-position.spec.ts` _(depends on: Area 10 Green ✓)_.
  - One `it()` per scenario (assertions in `plan.md` Area 11):
    - AC-1: The hero shows two lanes with their own status, never one verdict → `it('The hero shows two lanes with their own status, never one verdict')`
    - AC-2: The guardrails strip carries the three PMCC-only numbers plus the cycle count → `it('The guardrails strip carries the three PMCC-only numbers plus the cycle count')`. Includes the `NO_QUOTES` relaunch.
    - AC-3: The two lanes disagree and the page says so plainly → `it('The two lanes disagree and the page says so plainly')`. Red and green are asserted in one page; Record Assignment is an `it.todo` (US-111).
    - AC-4: Approaching the short strike turns the lane gold before it turns red → `it('Approaching the short strike turns the lane gold before it turns red')`
    - AC-5: A short strike below the effective share cost is the structural error, and it wins the lane → `it('A short strike below the effective share cost is the structural error, and it wins the lane')`. Seed `BELOW_BREAKEVEN`.
    - AC-6: The LEAPS lane turns gold inside the roll window → `it('The LEAPS lane turns gold inside the roll window')`. Seed IMPT `OUTLASTING_SHORT`.
    - AC-7: The LEAPS lane turns gold when delta drops below the floor → `it('The LEAPS lane turns gold when delta drops below the floor')`
    - AC-8: The LEAPS lane turns red when the stock is through the LEAPS strike → `it('The LEAPS lane turns red when the stock is through the LEAPS strike')`
    - AC-9: Coverage in the red when a short outlasts the LEAPS → `it('Coverage in the red when a short outlasts the LEAPS')`
    - AC-10: LEAPS only, the short lane invites the next cycle → `it('LEAPS only — the short lane invites the next cycle')`. Relaunch at 2027-07-19.
    - AC-11: An expired but unrecorded short call asks to be recorded → `it('An expired but unrecorded short call asks to be recorded')`. Relaunch at 2027-08-23 with XYZ 104.20, then 118.00; Record Assignment is an `it.todo`.
    - AC-12: A missing LEAPS mark blanks the P&L and nothing else → `it('A missing LEAPS mark blanks the P&L and nothing else')`
    - AC-13: A wide LEAPS spread flags the P&L → `it('A wide LEAPS spread flags the P&L')`
    - AC-14: Header actions follow the position state → `it('Header actions follow the position state')`. Four seeds at 2027-08-23; Record Assignment is an `it.todo`.
    - AC-15: A closed PMCC shows terminal lanes and frozen guardrails → `it('A closed PMCC shows terminal lanes and frozen guardrails')`. Close via US-120 at $33.80 on 2027-08-23 → `+$2,725.00` (research: AC date corrected).
    - AC-16: A PMCC phase this story does not know renders a neutral hero → `it('A PMCC phase this story does not know renders a neutral hero')`
    - AC-17: A classic wheel is unchanged → `it('A classic wheel is unchanged')`
  - US-120 conversions:
    - the BROKEN lane in the losing close;
    - CLOSED lanes and `8 · 8 closed · 0 open` in the closed render.
  - Run `pnpm test:e2e e2e/pmcc-cockpit.spec.ts e2e/pmcc-close-position.spec.ts`. Every new test must fail for the right reason. Because Layers 1–5 are complete, a test that already passes must be shown falsifiable: break its fixture or expected literal once and confirm it fails.
- [x] **[Green]** Make the e2e tests pass _(depends on: E2E Red ✓)_.
  - A failure means an earlier area is incomplete. Fix it there, not in the spec.
  - Run `pnpm test:e2e`. All tests must pass, including `pmcc-cost-basis`, `pmcc-leg-timeline`, `pmcc-short-call-roll`, `pmcc-leaps-roll`, `pmcc-retire-short-call`, `pmcc-sell-short`, `pmcc-close-position`, `pmcc-position-card`, `position-cockpit` and `open-pmcc-position`.
- [x] **[Refactor]** Run `/refactor` on the e2e tests _(depends on: E2E Green ✓)_. Done by hand; the `/refactor` skill was unavailable.
  - **Invoke the `/refactor` skill.** Do not skip it or treat it as a visual review.
  - Keep the variants as patches over US-109's Background literal.

---

## Completion Checklist

- [x] All Red tasks complete (tests written and failing for the right reason)
- [x] Core-engine areas have property tests, or a stated "no property" reason:
  - Areas 2, 3 and 4: properties named in `plan.md`;
  - Area 1: moved code;
  - Areas 5–10: renderer composition or presentation.
- [x] All Green tasks complete (all tests passing)
- [x] All Refactor tasks complete (lint and typecheck clean). Done by hand; the `/refactor` skill was unavailable.
- [x] No reproducible, non-equivalent surviving mutant in `pmcc-cockpit.ts`, `pmcc-actions.ts` or the Area 2 exports
- [x] E2E tests cover every AC: 17 of 17. The US-111 "Record Assignment →" clauses (scenarios 3, 11 and 14) are named `it.todo`s. As built: US-111 merged first, so those clauses are asserted, not `it.todo`s; the spec runs 17/17 green (plus one closed-by-assignment Final P&L test).
- [x] US-120's two `it.todo`s are converted and pass
- [ ] `pnpm test && pnpm lint && pnpm typecheck && pnpm format`, all clean
- [x] `/update-spec us-118` run before the plan directory is removed. It must cover:
  - the lane vocabulary and precedence;
  - `pmccActionsFor` as the PMCC header owner;
  - EXPIRING ≤5;
  - the closed-scenario date.
