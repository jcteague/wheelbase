# US-111 — Handle PMCC short call assignment — Tasks

Plan: `plans/us-111/plan.md`; the area numbers below match it. Story: Linear
[OPT-19](https://linear.app/optionswheel/issue/OPT-19). Read `research.md`, `data-model.md` and
`contracts/` before starting an area.

## How to Use

- Check off each task when it is complete: change `[ ]` to `[x]`.
- Within an area, tasks run **in sequence**: Red → Green → Refactor.
- Areas in the same layer run **in parallel**; dispatch a separate agent for each.
- Cross-area dependencies are noted inline. Do not start a task until its dependency is checked off.
- Every expected value in a test is a literal from `plan.md` or `data-model.md` § 7. It is never the output of the function under test.
- `better-sqlite3` ABI:
  - run `pnpm rebuild:node` before Vitest work;
  - run `pnpm rebuild:electron` before Layer 9;
  - never run a Vitest agent and an e2e agent at the same time.

Shared files to watch when areas run in parallel:

| File                                                                                                                  | Areas                                                                                                                     |
| --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `src/main/core/types.ts`, `src/main/schemas.ts`                                                                       | 1 (Layer 1), then 7 (Layer 4: payload and result schemas)                                                                 |
| `src/main/core/costbasis.ts`                                                                                          | 2 only; Areas 7 and 10 import it                                                                                          |
| `src/main/core/pmcc-rules.ts`                                                                                         | 3 only; Areas 4, 9 and 10 import it                                                                                       |
| `src/main/core/pmcc-timeline*.ts`, `src/main/services/pmcc-timeline.ts`, `src/renderer/src/lib/pmcc-timeline-rows.ts` | 6 only                                                                                                                    |
| `src/main/services/pmcc-ledger.test.ts`                                                                               | 5 only                                                                                                                    |
| `src/renderer/src/lib/phase.ts`                                                                                       | 1 only                                                                                                                    |
| `src/renderer/src/components/ClosePmccSheet.tsx`                                                                      | 9 (extracts `useLeapsSnapshot`); US-120's tests must stay green                                                           |
| `src/renderer/src/components/PositionDetailActions.tsx`                                                               | 12. US-118 and US-123 may edit it too; rebase onto whichever lands first and keep the `openPmcc && hasOpenShortCall` gate |
| `e2e/pmcc-leg-timeline.spec.ts`, `e2e/pmcc-assignment-risk-alert.spec.ts`, `e2e/pmcc-timeline-helpers.ts`             | 6 (one assertion), 13                                                                                                     |

---

## Layer 1 — Foundation (no dependencies)

> These areas can start immediately and run in parallel.

### Area 1 — Vocabulary: settlement roles, assignment triggers, settlement map, labels

- [x] **[Red]** Write failing tests in `src/main/core/types.test.ts`, `src/main/schemas.test.ts` and `src/renderer/src/lib/phase.test.ts`.
  - Test cases (full list in `plan.md` Area 1 Red):
    - `isPmccSettlementLegRole` is `true` for exactly `LEAPS_CLOSE`, `LEAPS_EXERCISED`, `ASSIGNMENT_COVER`; `isPmccBasisLegRole` is `false` for those and `true` for `LEAPS_OPEN` and the four `SHORT_CALL_*` roles.
    - `PmccTriggerEvent.options` has `PMCC_ASSIGNMENT_CLOSED` and `PMCC_SHORT_ASSIGNED` once each.
    - `PMCC_ASSIGNMENT_SETTLEMENT` rows for the three settlements.
    - `LEG_ROLE_LABEL` entries.
    - `expectTypeOf` on `PmccSettlementLegRole`, `PmccBasisLegRole`, `PmccTerminalTriggerEvent`.
  - Property cases: none. This area is vocabulary only (stated in `plan.md` Area 1).
  - Run `pnpm test src/main/core/types.test.ts src/main/schemas.test.ts src/renderer/src/lib/phase.test.ts`. Every new test must fail.
- [x] **[Green]** Implement in `src/main/core/types.ts`, `src/main/schemas.ts`, `src/renderer/src/lib/phase.ts` _(depends on: Area 1 Red ✓)_.
  - `PMCC_SETTLEMENT_ROLE_VALUES` as the one list; set-based `isPmccBasisLegRole`; `isPmccSettlementLegRole`.
  - Triggers, `PmccAssignmentSettlement`, `PMCC_ASSIGNMENT_SETTLEMENT` (`as const satisfies Record<…>`).
  - Fill anything `pnpm typecheck` reports.
  - Run the same tests; all must pass. Then `pnpm typecheck`.
- [x] **[Refactor]** Run `/refactor` _(depends on: Area 1 Green ✓)_.
  - **Invoke the `/refactor` skill.** Do not skip it or treat it as a visual review.
  - Consider: no other place names a settlement role literal.
  - Run `pnpm test && pnpm lint && pnpm typecheck`.

### Area 2 — Core engine: `settlePmccAssignment`

- [x] **[Red]** Write failing tests in `src/main/core/costbasis.test.ts` and `src/main/core/costbasis.property.test.ts`.
  - Test cases (full list in `plan.md` Area 2 Red):
    - Exercise XYZ → `8500.0000` / `11800.0000` / `3300.0000` / `2645.0000` / extrinsic `80.0000`; mark `null` → extrinsic `null`.
    - Sell and cover → `3720.0000` / `12140.0000` / `11800.0000` / `3380.0000` / `2725.0000` / captured `80.0000`; with fees 0.65 + 1.00 → `3378.3500` / `2723.3500`.
    - Cover and keep 121.40 → cover `340.0000`, `3.4000`, `debit`, contribution `{ SHORT, 3.4000, 1, 0.0000 }`; 117.50 → `-50.0000` / `-0.5000` / `credit`; 118.00 → `even`.
    - Loss case → `1900.0000` / `-65.0000`.
    - Rounding: share `118.0001` → `0.0001` / `0.0100` (`ROUND_HALF_UP` literal).
    - Bad contracts or price → `RangeError`.
  - Property cases: max-if-called oracle; extrinsic captured = SC − EX; reconciliation; scale invariance; monotonicity; contribution agreement.
  - Run `pnpm test src/main/core/costbasis.test.ts src/main/core/costbasis.property.test.ts`. Every new test must fail.
- [x] **[Green]** Implement `settlePmccAssignment` in `src/main/core/costbasis.ts` _(depends on: Area 2 Red ✓)_.
  - Per `data-model.md` § 2.3; generic `Extract` return; `sharesFromContracts`, `Decimal`, `money4`.
  - No I/O and no logging.
  - Run the same tests; all must pass.
- [x] **[Refactor]** Run `/refactor` on `src/main/core/costbasis.ts` _(depends on: Area 2 Green ✓)_.
  - **Invoke the `/refactor` skill.** Do not skip it or treat it as a visual review.
  - Consider: a private `realizedAgainstBasis` shared with `settlePmccClose`.
  - Run `pnpm test && pnpm lint && pnpm typecheck`.
  - Run `pnpm test:mutation --mutate src/main/core/costbasis.ts`. No surviving, reproducible, non-equivalent mutant in `settlePmccAssignment`.

---

## Layer 2 — Rules, ledger and timeline (depend on Area 1)

### Area 3 — Core engine: assignment rules

- [x] **[Red]** Write failing tests in `src/main/core/pmcc-rules.test.ts` and `src/main/core/pmcc-rules.property.test.ts` _(depends on: Area 1 Green ✓)_.
  - Test cases (full list in `plan.md` Area 3 Red):
    - The six outline rows, each the only issue, with the AC message.
    - `2027-08-25` gives the future message, not the expiration one.
    - Boundaries `2027-07-23`, `2027-08-20`, `2027-08-11` accepted; settlement = assignment and = today accepted.
    - Settlement in the future; `before_last_trade` for sell-and-cover and exercise.
    - Fees `-1`; `leaps_cannot_cover` (1/2 and 2/3, plural); `exercise_leaves_leaps_open` (2/1).
    - Untyped price gives no price issue; `pmccClosingDate`.
  - Property cases: guard (assignment window), at most one issue per date field, settlement independence of assignment-date issues, contract rule.
  - Run `pnpm test src/main/core/pmcc-rules.test.ts src/main/core/pmcc-rules.property.test.ts`. Every new test must fail.
- [x] **[Green]** Implement `pmccAssignmentIssues`, `pmccClosingDate`, `NO_OPEN_SHORT_TO_ASSIGN` and the message constants in `src/main/core/pmcc-rules.ts` _(depends on: Area 3 Red ✓)_.
  - Order per `data-model.md` § 5 (future before expiration).
  - Run the same tests; all must pass.
- [x] **[Refactor]** Run `/refactor` on `src/main/core/pmcc-rules.ts` _(depends on: Area 3 Green ✓)_.
  - **Invoke the `/refactor` skill.** Do not skip it or treat it as a visual review.
  - Consider: share message builders with `pmccShortCloseIssues` only where identical.
  - Run `pnpm test && pnpm lint && pnpm typecheck`.
  - Run `pnpm test:mutation --mutate src/main/core/pmcc-rules.ts`. No surviving, reproducible, non-equivalent mutant in `pmccAssignmentIssues` or `pmccClosingDate`.

### Area 5 — Ledger and snapshot writer

- [x] **[Red]** Write failing tests in `src/main/services/pmcc-ledger.test.ts` _(depends on: Area 1 Green ✓)_.
  - Test cases (full list in `plan.md` Area 5 Red):
    - `LEAPS_EXERCISED` and `ASSIGNMENT_COVER` contribute nothing (basis `6.5500`, no unknown-role warning).
    - `SHORT_CALL_ASSIGNED` `ASSIGN` 0 → `6.5500`; `BUY` 3.40 → `9.9500` / credits `12.5500` / effective `94.9500`; `SELL` 0.50 → `6.0500`.
    - Short cleared, `lastShortRetiredOn` = its date, `currentLeapsLeg` unchanged after `LEAPS_EXERCISED`.
    - `appendPmccSnapshot` with `PMCC_ASSIGNMENT_CLOSED` writes `final_pnl`; with `PMCC_SHORT_ASSIGNED` writes `NULL`; type-level checks.
  - Property cases: none here; Area 6's timeline oracle covers the ledger with assigned covers (stated in `plan.md` Area 5).
  - Run `pnpm test src/main/services/pmcc-ledger.test.ts`. New tests that already pass after Area 1 are fine; confirm each is falsifiable by breaking its literal once.
- [x] **[Green]** Fix whatever fails in `src/main/services/pmcc-ledger.ts` _(depends on: Area 5 Red ✓)_.
  - Run the same tests; all must pass.
- [x] **[Refactor]** Run `/refactor` _(depends on: Area 5 Green ✓)_.
  - **Invoke the `/refactor` skill.** Do not skip it or treat it as a visual review.
  - Run `pnpm test && pnpm lint && pnpm typecheck`.

### Area 6 — Timeline: settled assigned row, exercised LEAPS row, share cover filtered

- [x] **[Red]** Write failing tests in `src/main/core/pmcc-timeline.test.ts`, `src/main/core/pmcc-timeline.property.test.ts`, `src/main/services/pmcc-timeline.test.ts` and `src/renderer/src/lib/pmcc-timeline-rows.test.ts` _(depends on: Area 1 Green ✓)_.
  - Test cases (full list in `plan.md` Area 6 Red):
    - Assigned `END` row `cover: null` (closing) and `{ debit, 3.4000, 340.0000 }` (cover-and-keep); cycle 9 net `{ debit, 1.4500, 145.0000 }`.
    - `ASSIGNMENT_COVER` yields no event and no `UNKNOWN`; `LEAPS_EXERCISED` yields `CLOSE` with `disposal 'EXERCISED'`, price `85.0000`.
    - Early assignment `2027-08-11` → `daysHeld 19`.
    - `rowAmounts`: `— (assigned)` / `delivered at $118.00`; `cover debit $3.40` / `−$340.00`; `cover credit $0.50` / `+$50.00`. `leapsEventLabel`: `Exercised` / `Sold to close`.
  - Property cases: ledger oracle with assigned covers; exercise invariance; no `UNKNOWN` row for a PMCC role.
  - Run the four files. Every new test must fail.
- [x] **[Green]** Implement in `src/main/core/pmcc-timeline-types.ts`, `src/main/core/pmcc-timeline.ts`, `src/main/services/pmcc-timeline.ts`, `src/renderer/src/lib/pmcc-timeline-rows.ts`; update `e2e/pmcc-leg-timeline.spec.ts:286` to `['— (assigned)', 'delivered at $118.00']` _(depends on: Area 6 Red ✓)_.
  - Run the same tests; all must pass. `grep -r "settlement recorded by US-111" src e2e` returns nothing.
- [x] **[Refactor]** Run `/refactor` _(depends on: Area 6 Green ✓)_.
  - **Invoke the `/refactor` skill.** Do not skip it or treat it as a visual review.
  - Consider: name the silent-leg filter (`isTimelineSilentLeg`).
  - Run `pnpm test && pnpm lint && pnpm typecheck`.
  - Run `pnpm test:mutation --mutate src/main/core/pmcc-timeline.ts`. No surviving, reproducible, non-equivalent mutant in the `cover` / `disposal` code.

---

## Layer 3 — Lifecycle and view helpers (depend on Areas 2 and 3)

### Area 4 — Core engine: `assignPmccShort`

- [x] **[Red]** Write failing tests in `src/main/core/lifecycle.test.ts` and `src/main/core/lifecycle.property.test.ts` _(depends on: Area 3 Green ✓)_.
  - Test cases (full list in `plan.md` Area 4 Red):
    - Outcomes for the three settlements (`PMCC_CLOSED` / `2027-08-20`, `2027-08-23`; `PMCC_OPEN` / `2027-08-23`).
    - `openShort: null` → `__root__` / `no_open_short_call` / `This PMCC has no open short call to assign.`
    - `PMCC_CLOSED` and `CC_OPEN` → `invalid_phase`; guard order phase → short → rules.
    - Each rule surfaces as the thrown error.
  - Property cases: throws exactly when the rule list is non-empty, with its first issue; outcome equals the map and `pmccClosingDate`.
  - Run `pnpm test src/main/core/lifecycle.test.ts src/main/core/lifecycle.property.test.ts`. Every new test must fail.
- [x] **[Green]** Implement `assignPmccShort` in `src/main/core/lifecycle.ts` _(depends on: Area 4 Red ✓)_.
  - Run the same tests; all must pass.
- [x] **[Refactor]** Run `/refactor` on `src/main/core/lifecycle.ts` _(depends on: Area 4 Green ✓)_.
  - **Invoke the `/refactor` skill.** Do not skip it or treat it as a visual review.
  - Run `pnpm test && pnpm lint && pnpm typecheck`.
  - Run `pnpm test:mutation --mutate src/main/core/lifecycle.ts`. No surviving, reproducible, non-equivalent mutant in `assignPmccShort`.

### Area 10 — Renderer: assignment view helpers

- [x] **[Red]** Write failing tests in `src/renderer/src/lib/pmcc-assignment-view.test.ts` _(depends on: Areas 2 and 3 Green ✓)_.
  - Test cases (full list in `plan.md` Area 10 Red):
    - Assigned card (title, delivery line, sold, held `28 days` / `19 days`).
    - LEAPS card (`151 DTE` at 2027-08-23, `150 DTE` at 2027-08-24, mid with bid × ask, `intrinsic $36.40 · extrinsic $0.80`; no mark → `—`).
    - Option labels and notes, no-mark note, 1/2-contract `disabledReason`.
    - `preselectedSettlement` (four cases) and the `better than exercising by $80.00 — …` note.
    - The exercise, sell-and-cover, cover-and-keep and loss result strings exactly as the AC quotes them; fees line; `null` with a missing price.
  - Run `pnpm test src/renderer/src/lib/pmcc-assignment-view.test.ts`. Every new test must fail.
- [x] **[Green]** Implement `src/renderer/src/lib/pmcc-assignment-view.ts` _(depends on: Area 10 Red ✓)_.
  - Formatting only; every figure from the core functions.
  - Run the same tests; all must pass.
- [x] **[Refactor]** Run `/refactor` _(depends on: Area 10 Green ✓)_.
  - **Invoke the `/refactor` skill.** Do not skip it or treat it as a visual review.
  - Consider: share the LEAPS card builder with `closePmccLeapsCard`.
  - Run `pnpm test && pnpm lint && pnpm typecheck`.

---

## Layer 4 — Service (depends on Areas 2, 4 and 5)

### Area 7 — Service: `assignPmccShortPosition`

- [x] **[Red]** Write failing tests in `src/main/services/assign-pmcc-short-position.test.ts` _(depends on: Areas 2, 4 and 5 Green ✓)_.
  - Test cases (full list in `plan.md` Area 7 Red):
    - Exercise: two legs, closed `2027-08-20`, snapshot `PMCC_ASSIGNMENT_CLOSED` / `6.5500` / `2645.0000`.
    - Sell and cover: three legs, closed `2027-08-23`, `final_pnl '2725.0000'` and not `'2645.0000'`.
    - Cover and keep: two legs (`BUY 3.4000`, STOCK fees `0.0000`), positions row untouched, snapshot `PMCC_SHORT_ASSIGNED` / `9.9500` / `NULL`; short cleared.
    - Cover fee on the assigned leg (basis `9.9600`); `legContribution(assignedLeg)` = `figures.contribution`.
    - Defaults; early assignment; expired unrecorded short accepted.
    - Rejections write nothing and log `pmcc_assignment_rejected`.
    - Storage failure for each settlement rolls back everything; basis `6.5500`.
    - INFO `pmcc_assignment_recorded`.
  - Run `pnpm test src/main/services/assign-pmcc-short-position.test.ts`. Every new test must fail.
- [x] **[Green]** Implement `src/main/services/assign-pmcc-short-position.ts` and the schemas in `src/main/schemas.ts` _(depends on: Area 7 Red ✓)_.
  - Steps per `plan.md` Area 7 Green; one `db.transaction`, `appendPmccSnapshot` last.
  - Run the same tests; all must pass.
- [x] **[Refactor]** Run `/refactor` _(depends on: Area 7 Green ✓)_.
  - **Invoke the `/refactor` skill.** Do not skip it or treat it as a visual review.
  - Consider: move leg builders to `pmcc-assignment-legs.ts` if the service passes ~150 lines.
  - Run `pnpm test && pnpm lint && pnpm typecheck`.

---

## Layer 5 — IPC (depends on Area 7)

### Area 8 — IPC: `positions:assign-pmcc-short` and preload

- [x] **[Red]** Write failing tests in `src/main/ipc/positions.test.ts` _(depends on: Area 7 Green ✓)_.
  - Test cases (full list in `plan.md` Area 8 Red): success envelope; unknown settlement; missing sale price; engine rejection envelope with the AC message; `today` from the fake clock; `internal_error`.
  - Run `pnpm test src/main/ipc/positions.test.ts`. Every new test must fail.
- [x] **[Green]** Register the handler in `src/main/ipc/positions.ts`; add `assignPmccShort` to `src/preload/index.ts` and `src/preload/index.d.ts` _(depends on: Area 8 Red ✓)_.
  - Run the same tests; all must pass.
- [x] **[Refactor]** Run `/refactor` _(depends on: Area 8 Green ✓)_.
  - **Invoke the `/refactor` skill.** Do not skip it or treat it as a visual review.
  - Run `pnpm test && pnpm lint && pnpm typecheck`.

---

## Layer 6 — Renderer data (depends on Areas 3 and 8)

### Area 9 — Renderer: API adapter, mutation hook, form schema, LEAPS quote hook

- [x] **[Red]** Write failing tests in `src/renderer/src/schemas/assign-pmcc-short.test.ts`, `src/renderer/src/hooks/useAssignPmccShort.test.ts` and `src/renderer/src/hooks/useLeapsSnapshot.test.ts` _(depends on: Areas 3 and 8 Green ✓)_.
  - Test cases (full list in `plan.md` Area 9 Red): six outline messages on their fields; valid per settlement; payload per settlement as numbers; switching settlement drops the other's errors; untyped price keeps the form invalid without a message; hook invalidations and `ok: false` passthrough; `useLeapsSnapshot` symbol lookup.
  - Run the three files. Every new test must fail.
- [x] **[Green]** Implement `src/renderer/src/api/positions.ts` (adapter), `useAssignPmccShort.ts`, `useLeapsSnapshot.ts` (extracted from `ClosePmccSheet.tsx`, which now imports it), `schemas/assign-pmcc-short.ts` _(depends on: Area 9 Red ✓)_.
  - Run the same tests and `pnpm test src/renderer/src/components/ClosePmcc`; all must pass.
- [x] **[Refactor]** Run `/refactor` _(depends on: Area 9 Green ✓)_.
  - **Invoke the `/refactor` skill.** Do not skip it or treat it as a visual review.
  - Run `pnpm test && pnpm lint && pnpm typecheck`.

---

## Layer 7 — Sheet (depends on Areas 9 and 10)

### Area 11 — Renderer: Record Assignment sheet

- [x] **[Red]** Write failing tests in `src/renderer/src/components/RecordPmccAssignment*.test.tsx` _(depends on: Areas 9 and 10 Green ✓)_.
  - Test cases (full list in `plan.md` Area 11 Red): header copy; three radios with sell-and-cover checked; input swap by settlement; defaults (37.20, 121.40, settlement follows an untouched assignment date); outline messages disable confirm; 1/2 exercise error beside the group and re-enabled on switch; `Recording…`; save-failed message with entries preserved; both success views.
  - Run `pnpm test src/renderer/src/components/RecordPmccAssignment`. Every new test must fail.
- [x] **[Green]** Implement `RecordPmccAssignmentSheet.tsx`, `RecordPmccAssignmentForm.tsx`, `RecordPmccAssignmentResultCard.tsx`, `RecordPmccAssignmentSuccess.tsx` _(depends on: Area 11 Red ✓)_.
  - 460 px `PmccRollSheetDialog`; test ids and input ids per `plan.md` Area 11 Green.
  - Run the same tests; all must pass.
- [x] **[Refactor]** Run `/refactor` _(depends on: Area 11 Green ✓)_.
  - **Invoke the `/refactor` skill.** Do not skip it or treat it as a visual review.
  - Consider: keep each component under ~150 lines.
  - Run `pnpm test && pnpm lint && pnpm typecheck`.

---

## Layer 8 — Page wiring (depends on Area 11)

### Area 12 — Header action and page wiring

- [x] **[Red]** Write failing tests in `src/renderer/src/components/PositionDetailActions.test.tsx`, the `usePmccSheets` test and `src/renderer/src/pages/PositionDetailPage.test.tsx` _(depends on: Area 11 Green ✓)_.
  - Test cases (full list in `plan.md` Area 12 Red): button with an open short and with an expired unrecorded short; absent for LEAPS-only, closed PMCC and wheels; wheel `record-assignment-btn` unchanged; opens the sheet; context survives the refetch; `Sell the next short call →` opens the sell sheet.
  - Run the three files. Every new test must fail.
- [x] **[Green]** Implement in `PositionDetailActions.tsx`, `usePmccSheets.ts`, `PositionDetailPage.tsx` _(depends on: Area 12 Red ✓)_.
  - Comment that US-118's `pmccActionsFor` absorbs `record-pmcc-assignment-btn`.
  - Run the same tests; all must pass.
- [x] **[Refactor]** Run `/refactor` _(depends on: Area 12 Green ✓)_.
  - **Invoke the `/refactor` skill.** Do not skip it or treat it as a visual review.
  - Run `pnpm test && pnpm lint && pnpm typecheck`.

---

## Layer 9 — E2E Tests

**Requires:** every Green task in the earlier layers ✓

### Area 13 — E2E Tests

- [x] **[Red]** Write failing e2e tests in `e2e/pmcc-assignment.spec.ts`, `e2e/pmcc-assignment-helpers.ts`, `e2e/pmcc-timeline-helpers.ts` and `e2e/pmcc-assignment-risk-alert.spec.ts` _(depends on: all Green tasks ✓)_.
  - Run `pnpm rebuild:electron` first.
  - Helpers: `launchAssignment({ fakeNow, quotes })` (default `2027-08-24T16:00:00Z`); quote presets `XYZ_ASSIGNED` and `DGL_LOSS`; sheet locators and input helpers; `dbRows`. In `pmcc-timeline-helpers.ts`: `VARIANTS.twoShortContracts`, `DGL_LOSS_PMCC`.
  - One `it()` per scenario or outline row. Names mirror the AC; assertions are the literals in `plan.md` Area 13.
  - AC coverage:
    - AC-1: The sheet lays out the three settlements side by side → `it('The sheet lays out the three settlements side by side')`. Relaunch at `2027-08-23T16:00:00Z` for `151 DTE`.
    - AC-2: Exercise the LEAPS to deliver → `it('Exercise the LEAPS to deliver')`. Checks no `broker:` channel.
    - AC-3: Sell the LEAPS and buy shares to deliver → `it('Sell the LEAPS and buy shares to deliver')`. Asserts `+$2,725.00` and the absence of `+$2,645.00`.
    - AC-4: Buy shares to deliver and keep the LEAPS → `it('Buy shares to deliver and keep the LEAPS')`
    - AC-5: The realized figures reconcile to the cost basis → `it('The realized figures reconcile — exercise equals max if called')` and `it('The realized figures reconcile — sell and cover beats exercise by the extrinsic')`. If the list card hides tier-2 for an expired short, read `Max if called` from a second seed at `2027-08-13` and note it in the test.
    - AC-6: An assignment at a loss is shown as one → `it('An assignment at a loss is shown as one')`
    - AC-7: Early assignment is recorded on the day it happened → `it('Early assignment is recorded on the day it happened')`
    - AC-8 … AC-13: `it('Reject invalid settlement input — assignment date 2027-07-22')`, `— assignment date 2027-08-21`, `— assignment date 2027-08-25`, `— settlement date 2027-08-19`, `— LEAPS sale price $0.00`, `— share purchase price $0.00`
    - AC-14: Reject when no short call is open → `it('Reject when no short call is open')`
    - AC-15: Reject exercise when the LEAPS cannot cover the short → `it('Reject exercise when the LEAPS cannot cover the short')`
    - AC-16: A failed save leaves the position untouched → three `it()`s, one per settlement. Use the `RAISE(ABORT)` trigger on `cost_basis_snapshots`.
    - AC-17: Success state matches the settlement → `it('Success state matches the settlement — closing')`, `it('… — cover and keep')`
    - Header placement → `it('Record Assignment is offered while the short is open and after its expiration')`
    - AC-18: The wheel is unchanged → `it('The wheel is unchanged')`
    - John's comment → in `pmcc-assignment-risk-alert.spec.ts`: `it('Alert resolves when the assignment is recorded and the LEAPS is kept')`, `it('Alert resolves when the assignment closes the position')`.
  - Run `pnpm test:e2e e2e/pmcc-assignment.spec.ts e2e/pmcc-assignment-risk-alert.spec.ts`. Every new test must fail for the right reason. Because Layers 1–8 are complete, a test that already passes must be shown falsifiable: break its fixture or expected literal once and confirm it fails.
- [x] **[Green]** Make the e2e tests pass _(depends on: E2E Red ✓)_.
  - A failure means an earlier area is incomplete. Fix it there, not in the spec.
  - Run `pnpm test:e2e`. All tests must pass, including `pmcc-leg-timeline` (updated assigned row), `pmcc-cost-basis`, `pmcc-close-position`, `pmcc-retire-short-call`, `pmcc-sell-short`, `pmcc-position-card`, `csp-flow` and `call-away`.
- [x] **[Refactor]** Run `/refactor` on the e2e tests _(depends on: E2E Green ✓)_.
  - **Invoke the `/refactor` skill.** Do not skip it or treat it as a visual review.
  - Keep the variants as patches over US-109's Background literal.

---

## Completion Checklist

- [x] All Red tasks complete (tests written and failing for the right reason)
- [x] Core-engine areas have property tests, or a stated "no property" reason:
  - Area 1: vocabulary only;
  - Area 5: covered by Area 6's timeline oracle;
  - Areas 2, 3, 4 and 6: properties named in `plan.md`.
- [x] All Green tasks complete (all tests passing)
- [x] All Refactor tasks complete (lint and typecheck clean)
- [x] No reproducible, non-equivalent surviving mutant in `settlePmccAssignment`, `pmccAssignmentIssues`, `pmccClosingDate`, `assignPmccShort` or the timeline's `cover` / `disposal` code
- [x] E2E tests cover every AC: 23 tests for 13 scenarios (the outline as 6, failed save as 3, reconciliation and success as 2 each, plus the header-placement test), and the two alert-resolution tests from John's comment
- [x] `pnpm test && pnpm lint && pnpm typecheck && pnpm format`, all clean
- [x] `/update-spec us-111` run before the plan directory is removed. It must cover:
  - the two settlement roles in `pmcc-contributions-by-role-and-action` and `pmcc-phase-and-leg-role-names`;
  - the assignment triggers and the cover-on-the-assigned-leg rule in `docs/spec/domain/wheel-lifecycle.md`;
  - the answers to research Open Questions 1, 2, 6 and 13 once John decides (not yet: the build took the defaults the PR lists).
