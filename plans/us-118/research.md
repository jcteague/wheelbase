# Research: US-118 — PMCC detail cockpit: two-lane status, guardrails and header actions

Story: Linear [OPT-24](https://linear.app/optionswheel/issue/OPT-24) (`US-118`). Linear is the
source; there is no story file. Read 2026-12-04. Mockup: `mockups/epic-09-pmcc-position-detail.mdx`
(`deriveCockpit`, `Hero`, `Lane`, `Guardrails`, `HeaderActions`; page presets `healthy`,
`assignment-risk`, `in-the-money`, `below-breakeven`, `roll-window`, `delta-decaying`, `broken`,
`leaps-only`, `no-marks`, `expire`, `closed`, `wheel`). Related stories read for conventions:
OPT-19 (US-111, Backlog), OPT-29 (US-123, Backlog) and OPT-31 (US-126, Backlog).

## What the code already provides

| Need                          | Where it is                                                                                                                                                                                                                                                                                                                                                                          | Notes                                                                                                                             |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| Effective share cost          | `pmccBreakeven(leapsStrike, basisPerShare)` in `src/main/core/pmcc-card.ts` (US-108)                                                                                                                                                                                                                                                                                                 | `leapsStrike + basis`. $85.00 + $6.55 = $91.55.                                                                                   |
| Call-away lock-in             | `pmccMaxIfCalled({ shortStrike, leapsStrike, basisPerShare, shortContracts })` (US-108)                                                                                                                                                                                                                                                                                              | `(short − leaps − basis) × 100 × contracts`: +$2,645.00, −$65.00.                                                                 |
| Below-breakeven test          | private `belowBreakevenMatch` in `pmcc-card.ts` (`strike < breakeven`)                                                                                                                                                                                                                                                                                                               | **Not exported.** Area 2 exports it as a named predicate.                                                                         |
| 0.60 delta floor              | `LEAPS_DELTA_FLOOR = 0.6` exported; the test `delta < floor` is private `deltaBelowFloor`                                                                                                                                                                                                                                                                                            | Area 2 exports the predicate.                                                                                                     |
| 2% assignment band            | `isPmccAssignmentRisk` (`percentBelowStrike <= 2`), `priceDirection` (`'above'` when price ≥ strike), `percentBelowStrike`, `formatStrike` in `src/main/core/alerts.ts` (US-106)                                                                                                                                                                                                     | The constant itself is private; the predicate is the reference. Red at or above the strike, gold below, exactly as US-108's card. |
| 60-day roll window            | `PMCC_LEAPS_ROLL_WINDOW_MAX_DTE = 60`, `isInLeapsRollWindow(dte)` (0..60) in `alerts.ts` (US-107)                                                                                                                                                                                                                                                                                    |                                                                                                                                   |
| Expiring                      | `isExpirationImminent(dte)` (0..5; `EXPIRATION_IMMINENT_MAX_DTE = 5`, private)                                                                                                                                                                                                                                                                                                       | **The story says ≤7.** See ADR "EXPIRING is main's ≤5".                                                                           |
| Management window             | `isInManagementWindow(dte, window)` (6..window), `DEFAULT_MANAGEMENT_WINDOW_DTE = 21`, `resolveManagementWindowDte`                                                                                                                                                                                                                                                                  | US-108's card already shows `MANAGEMENT WINDOW`.                                                                                  |
| Profit target                 | `DEFAULT_PROFIT_TARGET_PERCENT = 50`, `resolveProfitTarget` (`src/main/core/profit-target.ts`); the test `capturedPercent >= target` is private in `alerts.ts` and repeated as `percent.gte(targetPercent)` in `lib/pmcc-card-legs.ts` `shortTrailing`                                                                                                                               | Two copies of one comparison. Area 2 gives it one exported home.                                                                  |
| Captured percent of the short | `computeUnrealizedPnl({ entryPremium, currentMid, contracts })` → `pnlPercent` (`src/main/core/costbasis.ts`)                                                                                                                                                                                                                                                                        | Throws when `entryPremium <= 0`; the lane guards it.                                                                              |
| Net P&L fold                  | `computePmccUnrealizedPnl({ legs, basisTotal })` → `{ gross, pnl, pnlPercentOfBasis \| null }` (US-108)                                                                                                                                                                                                                                                                              | The renderer's private `derivePnl` in `lib/pmcc-card-display.ts` turns it into `amount` / `percentLine` / `wide`.                 |
| Wide spread                   | `isWideSpread`, `spreadPercentOfMid` (`src/shared/option-spread.ts`, US-33); `WIDE_PNL_TOOLTIP` in `components/PnlFigure.tsx`                                                                                                                                                                                                                                                        | `(ask − bid) / mid > 10%`. $23.00 × $26.00 is 12.2%.                                                                              |
| Running ledger                | `pmccLedger` on `positions:get` (recomputed from legs by `calculatePmccLedger`): `basisPerShare`, `basisTotal`, `leapsCostPerShare`, `shortCreditsPerShare`, `effectiveShareCost`, `premiumRecoveredPercent`; `premiumRecoveredFraction` (US-108)                                                                                                                                    | Excludes `LEAPS_CLOSE` (US-120), so a closed PMCC reads its basis at close.                                                       |
| Open legs                     | `pmccOpenLegs { long, short \| null }`, `pmccShortRetiredOn` on `positions:get`                                                                                                                                                                                                                                                                                                      | Coverage is derived from legs, never a phase (US-115/119/120 convention).                                                         |
| Timeline                      | `pmccTimeline` on `positions:get` (US-109): `valuationDate`, `closedDate`, `cycles`, `gaps` (`LEADING`/`BETWEEN`/`TRAILING`/`WHOLE_WINDOW` with `days`), `summary { cycleCount, closedCount, open, average, uncoveredDays }`; `findOpenCycle(timeline, openShort)` in `pmcc-cycle.ts`                                                                                                | `valuationDate` comes from main's injectable clock, so e2e can pin it.                                                            |
| Phases                        | `WheelPhase` has `PMCC_OPEN` and `PMCC_CLOSED` (US-120); `isKnownPmccPhase`, `toPmccListPhase`, `UnknownPmccPhase` (`src/main/pmcc-phase.ts`)                                                                                                                                                                                                                                        | US-108's card renders the raw stored string as an unknown phase's label (`pmcc-position-card.spec.ts`, `PMCC_ASSIGNED`).          |
| Header actions                | `PositionDetailActions.tsx`: inline PMCC JSX gated on `strategyType === 'PMCC' && phase === 'PMCC_OPEN'`, six handlers, testids `sell-pmcc-short-btn`, `record-pmcc-expiration-btn`, `roll-pmcc-short-btn`, `close-pmcc-short-early-btn`, `roll-pmcc-leaps-btn`, `close-pmcc-btn`                                                                                                    | **Today an expired short still offers roll and close-early.** The AC drops them.                                                  |
| Expired-short test            | `isShortExpirationPassed(expiration, valuationDate)` (`lib/pmcc-retire.ts`, US-119)                                                                                                                                                                                                                                                                                                  | True when the valuation date is after the expiration.                                                                             |
| Header badge                  | `PhaseBadge` with `pmccCoverageLabel` (US-115/120): teal `LEAPS + short call open` / `LEAPS open · no short call`, muted `PMCC Closed`                                                                                                                                                                                                                                               | Already in place of the wheel phase pill.                                                                                         |
| Closed banner                 | US-120 `ClosedBanner` in `pages/PositionDetailContent.tsx`: `Closed on {date} · Final P&L {signed}` from `costBasisSnapshot.finalPnl`                                                                                                                                                                                                                                                |                                                                                                                                   |
| PMCC cockpit branch           | `PositionCockpit.tsx` renders `PmccLegReference`, `PmccCostBasis`, `PmccTimelineSummary`, `PmccLegTimeline` for a PMCC; the wheel branch renders `VerdictBlock`, `RiskSnapshot`, `ContextStrip`                                                                                                                                                                                      | Nothing above the drawers yet.                                                                                                    |
| Snapshots on the detail page  | `useOptionSnapshots(legs)`, `useStockQuotes([ticker])` in `PositionDetailPage.tsx`                                                                                                                                                                                                                                                                                                   | The page asks only for `activeLeg`'s symbol, so a PMCC has no LEAPS mark today.                                                   |
| Money text                    | `fmtMoneyGrouped` (`lib/format.ts`), `signedMoneyGrouped`, `minusMoneyGrouped` (`lib/money-format.ts`, U+2212), `fmtPct1`                                                                                                                                                                                                                                                            | Renderer only. Core lane reasons need grouped money; see ADR.                                                                     |
| Thresholds in the renderer    | `useAlertDefaults()` → `{ profitTargetPercent, managementWindowDte }`; position overrides (US-58)                                                                                                                                                                                                                                                                                    |                                                                                                                                   |
| E2e                           | `e2e/pmcc-timeline-helpers.ts` (`VARIANTS`, `LEAPS_ONLY`, `OUTLASTING_SHORT`, `seedPmcc`, `seedXyz`, `openDetail`, `launchTimeline`, `summaryStat`); `e2e/pmcc-close-helpers.ts` (`launchClose`, `XYZ_HEALTHY`, `XYZ_BROKEN`, `NO_LEAPS_QUOTE`); `e2e/pmcc-card-helpers.ts` (`setPmccPhase`); `WHEELBASE_FAKE_NOW`, `WHEELBASE_MOCK_STOCK_QUOTES`, `WHEELBASE_MOCK_OPTION_SNAPSHOTS` | Two US-120 `it.todo`s wait for this story (`pmcc-close-position.spec.ts`, BROKEN lane; CLOSED lanes and `0 open`).                |

## What does not exist

- `src/main/core/pmcc-cockpit.ts`, `pmcc-actions.ts` and any lane vocabulary (`HOLD`, `TAKE PROFIT`, `EXPIRED · RECORD IT`, `NO SHORT CALL`, `HEALTHY`, `DELTA DECAYING`, `BROKEN`, `CLOSED`).
- A per-leg snapshot request on the detail page.
- `PmccCockpit`, `PmccHero`, `PmccLane`, `PmccGuardrails`.
- `recordAssignment`: US-111 is Backlog. No handler, no sheet, no testid.

## Reconciling the acceptance figures

Every figure below was recomputed from the Background legs (`e2e/pmcc-timeline-helpers.ts`) and
the story's quotes. 17 scenarios; two figures do not reconcile.

| Scenario                | Figure                                 | Check                                                                                                                                        | Result                                           |
| ----------------------- | -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| Background              | LEAPS cost $22.50                      | 25.00 − 26.00 + 23.50                                                                                                                        | ✓                                                |
|                         | credits $15.95, basis $6.55 ($655.00)  | 22.50 − 15.95                                                                                                                                | ✓                                                |
| 1 Hero                  | `Cycle 9 · $118.00 · 7d`               | 2027-08-13 → 2027-08-20                                                                                                                      | ✓                                                |
|                         | 89.7% captured                         | (1.95 − 0.20) / 1.95                                                                                                                         | ✓                                                |
|                         | 11.7% below strike                     | (118 − 104.20) / 118 = 11.69                                                                                                                 | ✓                                                |
|                         | `$85.00 · 161d · Δ 0.82`, 22.6% above  | → 2028-01-21; (104.20 − 85) / 85 = 22.59                                                                                                     | ✓                                                |
|                         | Net P&L +$1,775.00, +271.0%            | 24.50×100 − 0.20×100 − 655 = 1,775; 1,775/655                                                                                                | ✓                                                |
|                         | TAKE PROFIT over EXPIRING              | 7 DTE: neither ≤5 nor ≤7 changes it — TAKE PROFIT ranks above EXPIRING                                                                       | ✓                                                |
| 2 Guardrails            | $91.55; +$26.45; +$2,645.00            | 85 + 6.55; 118 − 91.55; ×100                                                                                                                 | ✓                                                |
|                         | 154 days slack                         | 2027-08-20 → 2028-01-21                                                                                                                      | ✓                                                |
|                         | 70.9%, `$15.95 of $22.50`              | 15.95 / 22.50 = 70.89                                                                                                                        | ✓                                                |
|                         | `9 · 8 closed · 1 open`, +$1.75, 44d   | 14.00 / 8; US-109's 44 uncovered days                                                                                                        | ✓                                                |
| 3 Disagree              | in the money by $3.40                  | 121.40 − 118                                                                                                                                 | ✓                                                |
|                         | −84.6% of max                          | (1.95 − 3.60) / 1.95                                                                                                                         | ✓                                                |
|                         | Net P&L +$2,705.00                     | 37.20×100 − 3.60×100 − 655                                                                                                                   | ✓                                                |
| 4 Gold                  | 1.6% below, 38.5% captured             | (118 − 116.10)/118 = 1.61; (1.95 − 1.20)/1.95 = 38.46                                                                                        | ✓                                                |
| 5 Below breakeven       | $99.65; $0.65 under; −$65.00           | 80 + 19.65; 99.65 − 99; (99 − 80 − 19.65)×100. Fixture: LEAPS $80 at $21.20, one $99 short at $1.55 → basis $19.65                           | ✓                                                |
| 6 Roll window           | 35d                                    | 2027-08-13 → 2027-09-17                                                                                                                      | ✓                                                |
| 7 Delta                 | Δ 0.54 below 0.60; stock $86.50 > $85  | not BROKEN                                                                                                                                   | ✓                                                |
| 8 Broken                | $1.90 below the $85.00 strike          | 85 − 83.10                                                                                                                                   | ✓                                                |
| 9 Coverage              | −29 days                               | 2027-10-16 → 2027-09-17 (`OUTLASTING_SHORT`, IMPT)                                                                                           | ✓                                                |
| 10 LEAPS only           | 3 days uncovered                       | cycle 8 expired 2027-07-16, valued 2027-07-19 (`VARIANTS.withoutCycle9`)                                                                     | ✓                                                |
| 11 Expired              | `expired 2027-08-20 below the strike`  | 104.20 < 118, valued 2027-08-23                                                                                                              | ✓                                                |
| 13 Wide                 | 12.2%                                  | 3.00 / 24.50                                                                                                                                 | ✓                                                |
| **EXPIRING** (UI table) | "≤7 DTE"                               | main's `isExpirationImminent` is 0..5; the card and the alert both use it                                                                    | **✗ → ≤5**; core boundary tests are 5/6, not 7/8 |
| **16 Closed**           | "closed on 2027-08-20 with +$2,725.00" | +$2,725.00 is US-111's sell-and-cover close, dated 2027-08-23 (OPT-19; mockup `closed` preset). An exercise closing 2027-08-20 is +$2,645.00 | **✗ → closed 2027-08-23, +$2,725.00**            |

The e2e reproduces +$2,725.00 through US-120's real close path (US-111 is not built): cycle 9
expired and recorded 2027-08-20, then the LEAPS sold at $33.80 on 2027-08-23 → 3,380.00 − 655.00
= +$2,725.00. Linear is not edited.

## Domain review (options-expert)

Reviewed with the repo's `options-expert` persona (`.claude/skills/options-expert/SKILL.md`,
`docs/options-expert/interview-and-edge-cases.md` § PMCC-Specific Failures). The story's own
Domain Review stands; these points bear on the open decisions.

- **Expired, unrecorded short.** After the expiration the contract no longer exists, so its
  quote, captured percent and the 2% band mean nothing. What matters is which side of the strike
  the stock closed on: below → it expired, record it (gold); at or above → it was assigned, the
  LEAPS must cover, record the assignment (red). BELOW BREAKEVEN still outranks that red because
  an assignment below the effective share cost locks in a loss. With no stock quote the page
  cannot tell the two apart and must say so rather than guess.
- **EXPIRING at ≤5, not ≤7.** The 5-day cut is what the queue (US-106) and the card already use.
  A lane that turns gold two days earlier than the card and the alert teaches the trader that the
  three disagree. Gamma risk is concentrated in the last week, but the management window (21 DTE)
  already covers "start deciding"; EXPIRING is the "decide now" state.
- **MANAGEMENT WINDOW belongs in the lane.** Between 6 and 21 DTE the card shows it; a lane that
  reads HOLD there contradicts the card one click away. It ranks below EXPIRING and above HOLD.
- **BROKEN at the strike.** At exactly the LEAPS strike the LEAPS has no intrinsic value. That is
  the failure state, so `price ≤ strike` is BROKEN.
- **No delta.** Without a delta the lane cannot claim "tracking as synthetic stock"; it should
  show only the price-based distance.
- **Closed guardrails.** The effective share cost and premium recovered at close are the
  trader's post-mortem numbers; coverage has no meaning once nothing is held.

## Architecture Decisions

### ADR: Two ordered lane registries in a pure `pmcc-cockpit.ts`

- **Decision:** `src/main/core/pmcc-cockpit.ts` exports `shortLaneStatus(input)` and
  `leapsLaneStatus(input)`. Each walks an ordered `readonly LaneRule[]` of `{ status, match, tone,
reason }` and returns the first `LaneVerdict` that matches; the last rule (`HOLD`, `HEALTHY`)
  always matches. `match` returns a typed match object or `null`, exactly as US-108's
  `defineAction`, so `tone` and `reason` never run on an input where the rule did not fire.
  `worseTone(a, b)` picks the hero tint (red › gold › green › muted). `CLOSED_LANE` is the one
  terminal verdict. No I/O, no logging.
- **Why:** The story asks for the alert `RULES` / `PMCC_SIGNALS` shape and no if/return chains. A
  typed match keeps reasons total.
- **Alternatives:** Extending `evaluatePmccSignals` (it ranks across both legs into one lane; the
  story's point is two lanes). Status in the renderer (not mutation-tested; the card already
  showed copy drifting).

### ADR: Lanes import every threshold; four predicates get one exported home

- **Decision:** Nothing is redefined. Area 2 exports from their current owners:
  - `isShortBelowBreakeven({ shortStrike, leapsStrike, basisPerShare })` and
    `isLeapsDeltaBelowFloor(delta)` from `pmcc-card.ts` (today private `belowBreakevenMatch` /
    `deltaBelowFloor` bodies);
  - `shortCapturedPercent({ entryPremium, mid, contracts })` from `pmcc-card.ts`: a guarded
    `computeUnrealizedPnl(...).pnlPercent`, `null` when the mid is missing or the entry is not
    positive;
  - `isProfitTargetReached(capturedPercent, targetPercent)` from `profit-target.ts`.
    The card registry, `shortTrailing` and the alert `PROFIT_TARGET` rule switch to them (pure
    refactor; their tests stay green). The lanes use those plus `isPmccAssignmentRisk`,
    `priceDirection`, `percentBelowStrike`, `isExpirationImminent`, `isInManagementWindow`,
    `isInLeapsRollWindow`, `pmccBreakeven`, `pmccMaxIfCalled`.
    BROKEN's `isLeapsBroken({ strike, price })` (`price ≤ strike`) is new and lives in
    `pmcc-cockpit.ts`, because no rule owns it yet (the story's Out of Scope flags the alert).
- **Why:** The story: "Import thresholds from where they already live … Nothing is redefined."
  Exporting the private bodies is the only way to reference them.

### ADR: EXPIRING is main's ≤5, not the story's ≤7

- **Decision:** EXPIRING uses `isExpirationImminent` (0..5). Boundary tests at 5 and 6.
- **Why:** The story says the lanes "share the predicates and thresholds; this story adds no new
  rule". A 7-day cut would be a new threshold. No AC figure changes: scenario 1's 7 DTE short is
  TAKE PROFIT either way. Open Question 2.

### ADR: MANAGEMENT WINDOW is a short-lane status

- **Decision:** Short precedence: BELOW BREAKEVEN › ASSIGNMENT RISK › EXPIRED · RECORD IT ›
  TAKE PROFIT › EXPIRING › MANAGEMENT WINDOW › HOLD. Gold, reason
  `{N}d left · inside the {W}-day management window`.
- **Why:** The card shows it (US-108). Not in the story's status list, so Open Question 1. No AC
  fixture sits in 6..21 DTE with HOLD expected.

### ADR: An expired short is read from the stock, not its quote

- **Decision:** `dte < 0` (valuation date after expiration, the same test as
  `isShortExpirationPassed`):
  - BELOW BREAKEVEN fires only when the stock is at or above the strike;
  - ASSIGNMENT RISK fires only red, with `expired {date} at or above the strike · record the assignment`;
  - otherwise EXPIRED · RECORD IT (gold): `expired {date} below the strike · record the expiration`,
    or with no stock quote `expired {date} · record the expiration or the assignment`;
  - TAKE PROFIT, EXPIRING, MANAGEMENT WINDOW and HOLD never fire.
- **Why:** AC 11 and the domain review. Open Questions 3 and 7.

### ADR: `pmccActionsFor` owns state → actions, one global order, filtered

- **Decision:** `src/main/core/pmcc-actions.ts`:
  - `PMCC_ACTION_ORDER = ['sellShort', 'recordExpiration', 'rollShort', 'closeShortEarly', 'recordAssignment', 'rollLeaps', 'closePosition'] as const`; `PmccActionId` derived from it.
  - `pmccActionsFor({ phase, short })` where `short: 'NONE' | 'OPEN' | 'EXPIRED'` returns the order filtered by an `Record<PmccShortState, ReadonlySet<PmccActionId>>`; `[]` for any phase but `PMCC_OPEN` (closed or unknown).
  - The renderer's `PMCC_ACTION_BUTTONS: Record<PmccActionId, { label, testId }>` keeps every existing testid; `recordAssignment` gets `record-pmcc-assignment-btn` / `Record Assignment →`.
  - `PositionDetailActions` takes `pmccHandlers: Partial<Record<PmccActionId, () => void>>` and renders an id only when its handler exists.
- **Why:** The one order reproduces all three AC sequences by filtering. The handler map is
  how US-111 lands before or after US-118 with no edit here beyond one handler. The story's
  signature `{ phase, shortExpired, status }` folds into `short`; no action depends on a lane
  status in any AC, so `status` is dropped (recorded deviation).

### ADR: Live figures from the recomputed ledger; Final P&L from the terminal snapshot

- **Decision:** Guardrails and Net P&L read `pmccLedger` (recomputed from legs on every read) and
  `pmccTimeline`, never `costBasisSnapshot`. A closed PMCC's `Final P&L` is
  `allSnapshots.findLast(s => s.finalPnl !== null)?.finalPnl`.
- **Why:** US-126 (OPT-31, Backlog) records that a backdated snapshot can make
  `costBasisSnapshot` stale. This story does not fix it; it avoids depending on it. Dependency
  noted, no work planned.

### ADR: Grouped money text moves to `src/shared/money-text.ts`

- **Decision:** `fmtMoneyGrouped`, `signedMoneyGrouped`, `minusMoneyGrouped` move to
  `src/shared/money-text.ts`; `lib/format.ts` and `lib/money-format.ts` re-export them, so no
  renderer import changes.
- **Why:** Lane reasons are built in core ("call-away locks in −$65.00") and core already imports
  from `src/shared/`. A second formatter in core would drift.

### ADR: The hero carries the PMCC pill; the header keeps US-115's badge

- **Decision:** The header keeps `PhaseBadge` with `pmccCoverageLabel` (teal). The hero's top
  line is the ticker plus a teal `PMCC` pill; an unknown phase adds its raw label beside it.
  US-120's closed banner stays and keeps its `Final P&L`; the hero's P&L line repeats it from the
  terminal snapshot.
- **Why:** The story's "PMCC pill in place of `PhaseBadge`" predates US-115/US-120, which already
  replaced the wheel pill with the coverage badge that US-120's e2e asserts. Open Questions 5, 6.

### ADR: The renderer's today is `pmccTimeline.valuationDate`

- **Decision:** DTE, expired-ness and uncovered days are computed from `valuationDate` with
  `daysBetween` (core), never `newYorkToday()`.
- **Why:** The renderer clock cannot be pinned in e2e; US-109/119/120 do the same.

### ADR: Per-leg snapshots on the detail page; no new IPC

- **Decision:** `PositionDetailPage` asks `useOptionSnapshots` for one CALL entry per open PMCC
  leg (`pmccOpenLegs.long`, `.short`), wheel unchanged. Net P&L reuses US-108's fold through
  `lib/pmcc-net-pnl.ts`, extracted from the card's private `derivePnl`. No IPC channel, preload
  entry or migration. The story's "DEBUG the snapshot join in the page hook" has no target:
  the renderer has no logger, so nothing is logged (recorded deviation).

### ADR: E2e seeds every state; Record Assignment waits for US-111

- **Decision:** New `e2e/pmcc-cockpit.spec.ts` + `e2e/pmcc-cockpit-helpers.ts`. States are
  seeded through `_test:pmcc-seed-position` with quotes mocked per launch. The closed scenario
  closes through US-120's sheet. Every "offers Record Assignment →" clause is a named `it.todo`
  until US-111 provides the handler. US-120's two `it.todo`s are converted.
- **Guardrail labels** are written upper-case in the DOM text (`EFFECTIVE SHARE COST`,
  `PREMIUM RECOVERED`, `COVERAGE`, `CYCLES`) and the strip uses no `role="region"` named
  `Coverage`, so existing exact-text and region lookups (`pmcc-cost-basis.spec.ts`,
  `pmcc-leg-timeline.spec.ts`) stay unique.

## Open Questions

Each has a chosen default the plan implements. None blocks.

1. **MANAGEMENT WINDOW in the short lane?** The story's list omits it; the card shows it.
   **Default:** add it, gold, between EXPIRING and HOLD.
2. **EXPIRING threshold.** Story ≤7; main ≤5. **Default:** ≤5 (`isExpirationImminent`).
3. **Expired-short precedence.** **Default:** as the ADR: below breakeven (stock at/above) ›
   red ASSIGNMENT RISK (stock at/above) › EXPIRED · RECORD IT.
4. **Closed date in AC 16.** **Default:** 2027-08-23 with +$2,725.00 (US-111 sell-and-cover;
   reproduced via US-120). Linear unchanged; the product owner should correct the scenario.
5. **US-120's banner already shows `Final P&L`.** **Default:** keep it; the hero line repeats it.
6. **Header pill.** **Default:** keep US-115's coverage badge in the header; the `PMCC` pill
   lives in the hero.
7. **Copy for an expired short at/above the strike and with no stock quote.** **Default:**
   `expired {date} at or above the strike · record the assignment`;
   `expired {date} · record the expiration or the assignment`.
8. **Guardrails on an unknown phase.** **Default:** frozen like a closed PMCC (ledger values,
   no live comparison), P&L `—`.
9. **Net P&L with an expired, unrecorded short.** The contract has no quote. **Default:**
   `—` / `unavailable — a leg has no mark`, as any missing mark.
10. **A LEAPS past its own expiration.** **Default:** out of scope; ROLL WINDOW covers 0..60,
    negative DTE falls to HEALTHY/BROKEN. Flag a follow-up for the epic.
11. **LEAPS lane reason with no delta.** **Default:** the price clause alone (`22.6% above strike`);
    with neither delta nor price, `no quote this poll`.
12. **Closed CYCLES shows `0 open`.** US-109's drawer omits a zero open count. **Default:** the
    guardrail always prints `· N open`, as the mockup; the drawer is unchanged.

## Conflicts with sibling stories and main

- **US-111 (OPT-19):** should use testid `record-pmcc-assignment-btn`, label
  `Record Assignment →`, and register its handler under `recordAssignment` in the page's handler
  map. If it lands first with inline JSX, US-118 moves that button into the map.
- **US-119 on main:** the expired state today offers `Roll Short Call →` and
  `Close Short Early →`; this story removes them (AC 15). No existing e2e asserts them there.
- **US-120 on main:** two `it.todo`s become tests here; its banner and badge are kept.
- **US-123 (OPT-29):** the NO SHORT CALL lane is a live derivation from legs and the timeline,
  independent of US-123's NO_SHORT_OPEN alert.
- **US-126 (OPT-31):** not fixed here; avoided by reading the recomputed ledger.
