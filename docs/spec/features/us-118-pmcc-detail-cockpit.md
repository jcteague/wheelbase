# US-118: PMCC detail cockpit — two-lane status, guardrails and header actions

<!-- generated:from us-118 -->

## Summary

A PMCC's detail page opens with a cockpit above its drawers (Leg reference, Cost basis, Timeline
summary, Leg timeline). It has three parts, all derived in the renderer from what `positions:get`
already returns, plus the stock quote and one option snapshot per open leg:

- **A two-lane hero** (`role="region"`, `PMCC status`). The ticker and a teal `PMCC` pill sit
  above two lanes, `Short call lane` and `LEAPS lane`. Each lane has a title, a facts line, a
  status pill and a one-sentence reason. The hero's tint follows the worse lane (red › gold ›
  green › muted). Under the lanes is **Net P&L**: every open leg at its mid, netted against the
  cost basis (US-108's fold). A closed PMCC shows **Final P&L** from its terminal snapshot
  instead.
- **A guardrails strip** (`PMCC guardrails`) with four cells: EFFECTIVE SHARE COST, COVERAGE,
  PREMIUM RECOVERED (with a meter) and CYCLES. Every cell reads the recomputed ledger, the open
  legs' terms or the timeline summary, never a quote, so the strip is identical with or without
  marks.
- **Header actions from one map.** `pmccActionsFor({ phase, short })` decides which PMCC buttons
  the header offers. `PositionDetailActions` renders one button per offered action that has a
  handler.

Two pure core engines own the logic. `src/main/core/pmcc-cockpit.ts` holds the two ordered lane
registries, and `src/main/core/pmcc-actions.ts` holds the action map. Every threshold is imported
from its existing owner; the only new predicate is `isLeapsBroken` (stock ≤ LEAPS strike). The
wheel cockpit (`VerdictBlock`, `RiskSnapshot`, `ContextStrip`) is unchanged, and a PMCC never
renders it.

**No migration, IPC channel or preload change.**

Story: Linear OPT-24 / US-118 (there is no story file). Builds on US-101, US-103, US-104–107,
US-108, US-109, US-111, US-115, US-119 and US-120.

## Acceptance criteria

The scenarios come from Linear OPT-24. The fixture is US-109's XYZ Background, valued 2027-08-13 at
noon New York: one LEAPS at $85 expiring 2028-01-21, and cycle 9's $118 call expiring 2027-08-20,
sold at $1.95. The basis is $6.55 / share. The quotes are XYZ $104.20, the LEAPS 24.20 × 24.80
(Δ 0.82) and the short 0.15 × 0.25. `e2e/pmcc-cockpit.spec.ts` has one `it` per scenario, plus one
for a PMCC closed by assignment.

1. **The hero shows two lanes with their own status, never one verdict.** The short lane reads
   `Cycle 9 · $118.00 · 7d` / TAKE PROFIT / `89.7% of max captured · 11.7% below strike`. The
   LEAPS lane reads `$85.00 · 161d · Δ 0.82` / HEALTHY /
   `tracking as synthetic stock · 22.6% above strike`. Net P&L reads `+$1,775.00` green, with
   `+271.0% of basis · cost basis $6.55 / share`. There is no `pnl-summary`, `Risk snapshot`,
   `Context` or `% of max profit`.
2. **The guardrails strip carries the three PMCC-only numbers plus the cycle count.**
   - EFFECTIVE SHARE COST: `$91.55`, `short $118.00 is +$26.45 above · call-away locks in
+$2,645.00`, green.
   - COVERAGE: `154 days slack`, `short 2027-08-20 · LEAPS 2028-01-21`.
   - PREMIUM RECOVERED: `70.9%` (meter `aria-valuenow` 70.9), `$15.95 of $22.50`.
   - CYCLES: `9 · 8 closed · 1 open`, `+$1.75 avg net · 44d uncovered`.
   - With no quotes at all, the cells are identical and Net P&L reads `—`.
3. **The two lanes disagree and the page says so plainly.** XYZ $121.40: the short lane is red
   ASSIGNMENT RISK, `in the money by $3.40 · −84.6% of max · LEAPS would have to cover`. The LEAPS
   lane is green HEALTHY on the same page. Net P&L is `+$2,705.00`. The header offers
   `Record Assignment →`.
4. **Approaching the short strike turns the lane gold before it turns red.** XYZ $116.10: gold
   ASSIGNMENT RISK, `1.6% below strike · 38.5% of max captured`.
5. **A short strike below the effective share cost is the structural error, and it wins the
   lane.** An $80 LEAPS and a $99 short, basis $19.65, XYZ $99.40: red BELOW BREAKEVEN,
   `strike $99.00 is $0.65 under your effective share cost · call-away locks in −$65.00 · stock is
through the strike`. EFFECTIVE SHARE COST reads `$99.65` with a red sub.
6. **The LEAPS lane turns gold inside the roll window.** IMPT: ROLL WINDOW,
   `35d · roll while it still has time value to sell`. The header offers `Roll LEAPS →`.
7. **The LEAPS lane turns gold when delta drops below the floor.** DELTA DECAYING,
   `Δ 0.54 below 0.60 · no longer tracking as synthetic stock`.
8. **The LEAPS lane turns red when the stock is through the LEAPS strike.** BROKEN,
   `stock $1.90 below the $85.00 strike · the LEAPS is all extrinsic` (it wins over Δ 0.42).
9. **Coverage in the red when a short outlasts the LEAPS.** IMPT: COVERAGE `−29 days`, red,
   `short outlasts the LEAPS · US-102 rejects new legs in this shape`.
10. **LEAPS only — the short lane invites the next cycle.** 2027-07-19: NO SHORT CALL,
    `3 days uncovered · sell one to resume income`. Net P&L is `+$1,560.00` /
    `+183.5% of basis · cost basis $8.50 / share`. The header is `Sell Short Call →`,
    `Roll LEAPS →`, `Close Position →`.
11. **An expired but unrecorded short call asks to be recorded.** 2027-08-23, XYZ $104.20: gold
    EXPIRED · RECORD IT, `expired 2027-08-20 below the strike · record the expiration`. The header
    starts `Record Expiration →`, `Record Assignment →`, with no `Roll Short Call →` or
    `Close Short Early →`. At XYZ $118.00 the lane is red ASSIGNMENT RISK,
    `expired 2027-08-20 at or above the strike · record the assignment`.
12. **A missing LEAPS mark blanks the P&L and nothing else.** Net P&L reads `—` /
    `unavailable — a leg has no mark`. The LEAPS facts read `Δ —` with HEALTHY /
    `22.6% above strike`. The short lane and every guardrail match scenarios 1 and 2.
13. **A wide LEAPS spread flags the P&L.** LEAPS 23.00 × 26.00: Net P&L carries the ⚠ titled
    `Wide spread — the LEAPS spread makes this P&L unreliable`.
14. **Header actions follow the position state.** See the table under What was built.
15. **A closed PMCC shows terminal lanes and frozen guardrails.** Cycle 9 is recorded expired,
    then the LEAPS is sold through US-120's sheet at $33.80 on 2027-08-23. Both lanes read CLOSED
    (muted), and the hero reads `Final P&L +$2,725.00`, as the banner does. EFFECTIVE SHARE COST is
    `$91.55 … · at close`, COVERAGE `—` / `position closed`, PREMIUM RECOVERED `70.9%`, and CYCLES
    `9 · 9 closed · 0 open` / `+$1.77 avg net …`. The header has no action, and a different LEAPS
    quote changes nothing. The story's date, 2027-08-20, was corrected to 2027-08-23 (research).
16. **A PMCC phase this story does not know renders a neutral hero.** `PMCC_ASSIGNED`: the hero
    shows `XYZ`, `PMCC`, `PMCC_ASSIGNED`, both lane statuses `—`, no `pnl-summary`, and no header
    action.
17. **A classic wheel is unchanged.** A `CC_OPEN` wheel keeps `pnl-summary`, `Risk snapshot` and
    `Context`, and shows no PMCC region or testid.

US-120's two `it.todo`s in `e2e/pmcc-close-position.spec.ts` are now passing tests: the BROKEN
LEAPS lane before a losing close, and the CLOSED lanes with `8 · 8 closed · 0 open` after a close.

## What was built

### Lane vocabulary and precedence

`SHORT_LANE_STATUSES` and `LEAPS_LANE_STATUSES` are `as const` tuples, so one list drives the type
and the renderer's tone tests. `PmccLaneStatus` adds `CLOSED`, which only `CLOSED_LANE` produces.
`LaneVerdict<S>` is `{ status, tone, reason }`, and `LaneTone` is `red | gold | green | muted`.

Each lane is an ordered registry of rules built with `defineLaneRule`. A rule's `match` returns a
typed match object or `null`, and `tone` and `reason` read only that match. The lane returns the
first rule that fires, and the last rule always fires.

**Short lane** (`SHORT_LANE_RULES`):

| #   | Status              | Tone  | Fires when                                                                 |
| --- | ------------------- | ----- | -------------------------------------------------------------------------- |
| 0   | NO SHORT CALL       | gold  | no short is open (`{n} days uncovered · sell one to resume income`)        |
| 1   | BELOW BREAKEVEN     | red   | `isShortBelowBreakeven`, and the short is live or the stock is at/above it |
| 2a  | ASSIGNMENT RISK     | red   | live, `isPmccAssignmentRisk`, stock at or above the strike                 |
| 2b  | ASSIGNMENT RISK     | gold  | live, `isPmccAssignmentRisk`, stock below the strike (within 2%)           |
| 2c  | ASSIGNMENT RISK     | red   | expired, stock at or above the strike                                      |
| 3   | EXPIRED · RECORD IT | gold  | expired (below the strike, or no stock quote)                              |
| 4   | TAKE PROFIT         | gold  | `isProfitTargetReached(shortCapturedPercent, target)`                      |
| 5   | EXPIRING            | gold  | `isExpirationImminent(dte)`: 0..5                                          |
| 6   | MANAGEMENT WINDOW   | gold  | `isInManagementWindow(dte, window)`: 6..window                             |
| 7   | HOLD                | green | always                                                                     |

**LEAPS lane** (`LEAPS_LANE_RULES`):

| #   | Status         | Tone  | Fires when                                                   |
| --- | -------------- | ----- | ------------------------------------------------------------ |
| 1   | BROKEN         | red   | `isLeapsBroken`: a known stock price ≤ the LEAPS strike      |
| 2   | DELTA DECAYING | gold  | `isLeapsDeltaBelowFloor`: delta < `LEAPS_DELTA_FLOOR` (0.60) |
| 3   | ROLL WINDOW    | gold  | `isInLeapsRollWindow(dte)`: 0..60                            |
| 4   | HEALTHY        | green | always                                                       |

The rules behave as follows:

- **An expired short is read from the stock, not its quote.** It is expired when
  `daysBetween(valuationDate, expiration) < 0`, so the expiration day is still live. Once expired,
  only rows 1 (stock through the strike), 2c and 3 can fire, because the contract's quote and its
  captured percent no longer mean anything.
- **No quote never invents risk.** With no stock price, an open short is never ASSIGNMENT RISK
  and the LEAPS is never BROKEN. HOLD drops the clauses it cannot compute, and HEALTHY with
  neither delta nor price reads `no quote this poll`.
- **Thresholds resolve per position.** The profit target and management window resolve as the
  position's override, then the saved default (`useAlertDefaults`), then the built-in 50 / 21.
- **Copy.** Percentages are 1 dp, half up, with the U+2212 minus, through
  `src/shared/percent-text.ts` (`minusPct1`). It never prints `−0.0%`. Money comes from
  `src/shared/money-text.ts`.

### View model

`derivePmccCockpit(input)` (`src/renderer/src/lib/pmcc-cockpit-display.ts`) returns a
`PmccCockpitModel`:

- **`open`** (`PMCC_OPEN`): the two `LaneView`s, `{ title, facts, verdict }`, plus
  `heroTone = worseTone(short, leaps)`, the Net P&L and the guardrails. The facts read
  `Cycle 9 · $118.00 · 7d` (or `… · expired`) and `$85.00 · 161d · Δ 0.82` (or `Δ —`). With no
  short, the lane reads `SHORT CALL` / `no short call open`.
- **`closed`** (`PMCC_CLOSED`): both lanes are `CLOSED_LANE`, with facts `position closed` and
  `$85.00 · closed`. The P&L is `Final P&L`, taken from the terminal snapshot. It reads `—` when
  no snapshot carries a `final_pnl`.
- **`neutral`**: a phase this build does not know (its raw string, beside the `PMCC` pill), or a
  PMCC with no ledger, open legs or timeline. Both lanes show `—`, and the guardrails are frozen.

DTE, expired-ness and uncovered days are counted from `pmccTimeline.valuationDate` (main's
injectable Eastern clock), never the renderer's clock.

**Net P&L** comes from `derivePmccNetPnl({ leaps, shorts, basisTotal })` in
`src/renderer/src/lib/pmcc-net-pnl.ts`, which the list card shares:

```
netPnl = Σ LEAPS mid × 100 × contracts − Σ short mid × 100 × contracts − ledger.basisTotal
line   = "{±pct}% of basis · cost basis {basisPerShare} / share"   ("basis not positive" when basis ≤ 0)
```

Any open leg without a usable mark gives `—` / `unavailable — a leg has no mark`. A wide LEAPS
spread (`isWideSpread`) adds the ⚠ through `WidePnlMark`, whose tooltip is `WIDE_PNL_TOOLTIP`.

**Guardrails** come from `pmccGuardrails` in `src/renderer/src/lib/pmcc-guardrails.ts`:

| Cell                 | Formula                                                                                                      | Notes                                                                                             |
| -------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| EFFECTIVE SHARE COST | `pmccBreakeven = leapsStrike + basisPerShare`; lock-in `pmccMaxIfCalled = (short − leaps − basis) × 100 × n` | green/red by `isShortBelowBreakeven`; no short: `{K} strike + {basis} basis · no short call open` |
| COVERAGE             | `daysBetween(short.expiration, leaps.expiration)`                                                            | `N days slack` green, `−N days` red; no short: `—`; closed: `position closed`                     |
| PREMIUM RECOVERED    | `shortCreditsPerShare / leapsCostPerShare` (ledger)                                                          | meter green, gold at ≥ 100%; the meter reads the displayed percent                                |
| CYCLES               | timeline summary                                                                                             | always prints `· N open`, including `0 open`                                                      |

Closed and neutral cockpits drop the live comparisons and mute the cells: `· at close` and
`position closed`, or `no live comparison`.

### Header action map

`pmccShortState(openShort, valuationDate)` is `NONE`, `OPEN` (through the expiration day) or
`EXPIRED`. `pmccActionsFor({ phase, short })` filters `PMCC_ACTION_ORDER` by that state, and
returns `[]` for any phase but `PMCC_OPEN`:

| Short state      | Header (in order)                                                                 |
| ---------------- | --------------------------------------------------------------------------------- |
| `OPEN`           | `Roll Short Call →`, `Close Short Early →`, `Record Assignment →`, `Roll LEAPS →` |
| `EXPIRED`        | `Record Expiration →`, `Record Assignment →`, `Roll LEAPS →`                      |
| `NONE`           | `Sell Short Call →`, `Roll LEAPS →`, `Close Position →`                           |
| closed / unknown | the badge only                                                                    |

The renderer side works like this:

- **Buttons.** `PMCC_ACTION_BUTTONS` (`src/renderer/src/lib/pmcc-action-buttons.ts`) maps each id
  to its label and its existing testid. `pmccButtons(ids, handlers)` drops an id with no handler.
- **Handlers.** `PositionDetailPage` builds `pmccShort` and a `pmccHandlers` map with all seven
  handlers, one for each sibling story's sheet. A sibling story plugs in by adding its handler,
  with no change to the state logic.
- **No wheel buttons.** A PMCC never renders a wheel button.
- **Badge and pill.** The header keeps US-115's coverage badge, and the hero carries the `PMCC`
  pill.
- **Expired short.** It offers neither `Roll Short Call →` nor `Close Short Early →`. The engine
  still accepts a back-filled buyback, capped at the expiration date.
- **`isShortExpirationPassed`** (US-119's `lib/pmcc-retire.ts`) delegates to `pmccShortState`.

### Page wiring

`PositionDetailPage` asks `useOptionSnapshots` for `pmccSnapshotLegs(detail)`: the LEAPS and the
open short as CALLs. This happens only in `PMCC_OPEN`, because a closed PMCC's last LEAPS leg is
the one it sold. A wheel keeps its one active leg. `usePmccCockpit(detail, snapshots, price)`
joins the snapshots back to the legs (`pmccLegSnapshots`, through `usableSnapshot`) and finds the
terminal `final_pnl` (`allSnapshots.findLast`). It then calls `derivePmccCockpit` with the
position's threshold overrides and the alert defaults. The model reaches `PositionCockpit`
through `PositionDetailContent`, and its PMCC branch renders `PmccCockpit` (`PmccHero` +
`PmccGuardrails`) before the drawers.

### Deliberate limits

- A LEAPS past its own expiration (DTE < 0) falls to HEALTHY or BROKEN (research Open Question
  10).
- The lanes compare unrounded values and print 1 dp, so a figure near a threshold can display on
  the other side (49.99% captured shows `50.0%` without TAKE PROFIT).
- Until the alert defaults load, the lanes use the built-in 50 / 21.
- The closed banner (US-120) reads `costBasisSnapshot.finalPnl`, while the hero reads the terminal
  snapshot.
- `PmccLegReference`'s caption `Live P&L unavailable until PMCC valuation ships` still shows,
  although the hero now has a live Net P&L.

## Architecture decisions

Recorded in this story:

- **Two ordered lane registries in a pure `pmcc-cockpit.ts`, with every threshold imported and
  an expired short read from the stock.** See
  [pmcc-cockpit-two-lane-registries](../architecture/02-adrs/pmcc-cockpit-two-lane-registries.md).
- **EXPIRING is main's ≤ 5 DTE, and MANAGEMENT WINDOW is a short-lane status.** Same ADR.
- **`pmccActionsFor` owns state → actions: one global order, filtered by the short's state, bound
  to buttons by a handler map.** See
  [pmcc-header-action-map](../architecture/02-adrs/pmcc-header-action-map.md), which extends
  [action-buttons-phase-gated](../architecture/02-adrs/action-buttons-phase-gated.md).
- **Live figures come from the recomputed ledger, and Final P&L from the terminal snapshot,**
  never `costBasisSnapshot` (US-126). See
  [pmcc-ledger-recomputed-from-legs](../architecture/02-adrs/pmcc-ledger-recomputed-from-legs.md).
- **Grouped money and percent text live in `src/shared/`** (`money-text.ts`, `percent-text.ts`),
  so core reasons and renderer copy format one way.
- **The renderer's today is `pmccTimeline.valuationDate`.**
- **Per-leg snapshots on the detail page, with no new IPC.**
- **One file per cockpit part.** See
  [cockpit-component-decomposition](../architecture/02-adrs/cockpit-component-decomposition.md).

Existing decisions this story builds on:

- [pure-core-engines](../architecture/02-adrs/pure-core-engines.md).
- [decimal-money-math](../architecture/02-adrs/decimal-money-math.md).
- [configurable-alert-thresholds](../architecture/02-adrs/configurable-alert-thresholds.md).
- [spread-no-bid-renderer-predicates](../architecture/02-adrs/spread-no-bid-renderer-predicates.md).

See [domain/wheel-lifecycle](../domain/wheel-lifecycle.md) for the PMCC transitions the header
offers.

## Contracts touched

- **No IPC, preload or schema change.** The cockpit reads `positions:get` as it is:
  `pmccLedger`, `pmccOpenLegs`, `pmccTimeline`, `allSnapshots` and `position.phase`. See
  [contracts/ipc-handlers](../contracts/ipc-handlers.md).
- **Module contract `pmccActionsFor` / `pmccShortState`** (`src/main/core/pmcc-actions.ts`), as in
  the table above. Its invariants are property-tested: the result is a subsequence of
  `PMCC_ACTION_ORDER` with no duplicates; roll and close-early only when `OPEN`; sell and
  close-position only when `NONE`; record-expiration only when `EXPIRED`; `[]` outside
  `PMCC_OPEN`; and `EXPIRED` ⇔ `daysBetween(valuation, expiration) < 0`.
- **New core exports:** `isShortBelowBreakeven`, `isLeapsDeltaBelowFloor` and
  `shortCapturedPercent` (`pmcc-card.ts`), and `isProfitTargetReached` (`profit-target.ts`, now
  also used by the `PROFIT_TARGET` alert rule).
- **Renderer props:** `PositionDetailActions` takes `pmccShort` and `pmccHandlers`, which replace
  the per-action PMCC handler props. `PositionCockpit` and `PositionDetailContent` take an
  optional `pmccCockpit`, and `SectionCard` takes an optional `aria-label`.

## Source files

- **Core:**
  - `src/main/core/pmcc-cockpit.ts` (new)
  - `src/main/core/pmcc-actions.ts` (new)
  - `src/main/core/pmcc-card.ts`, `src/main/core/profit-target.ts`, `src/main/core/alerts.ts`
- **Shared:** `src/shared/money-text.ts` (new), `src/shared/percent-text.ts` (new)
- **Renderer:**
  - `src/renderer/src/lib/pmcc-cockpit-display.ts`, `pmcc-guardrails.ts`, `pmcc-net-pnl.ts`,
    `pmcc-detail-snapshots.ts`, `pmcc-action-buttons.ts` (new)
  - `src/renderer/src/lib/pmcc-card-display.ts`, `pmcc-card-legs.ts`, `snapshot-legs.ts`,
    `pmcc-retire.ts`, `format.ts`, `money-format.ts`
  - `src/renderer/src/components/position-cockpit/PmccCockpit.tsx`, `PmccHero.tsx`,
    `PmccLane.tsx`, `PmccGuardrails.tsx`, `pmcc-cockpit-tones.ts` (new), `PositionCockpit.tsx`
  - `src/renderer/src/components/position-cockpit/PmccCockpit.fixture.ts` (test fixture)
  - `src/renderer/src/components/PositionDetailActions.tsx`,
    `src/renderer/src/components/position-card/PnlFigure.tsx` (`WidePnlMark`),
    `src/renderer/src/components/ui/SectionCard.tsx`
  - `src/renderer/src/pages/usePmccCockpit.ts` (new), `PositionDetailPage.tsx`,
    `PositionDetailContent.tsx`
- **E2E:**
  - `e2e/pmcc-cockpit.spec.ts`: 18 tests, one per OPT-24 scenario plus a PMCC closed by
    assignment
  - `e2e/pmcc-cockpit-helpers.ts`: launch, quote presets, the `BELOW_BREAKEVEN` seed and the lane,
    P&L, guardrail and header readers
  - `e2e/pmcc-timeline-helpers.ts`: `expire` exported, `VARIANTS.c9Expired`
  - `e2e/pmcc-close-position.spec.ts`: US-120's two converted `it.todo`s
  - `e2e/pmcc-assignment.spec.ts`: the expired-state action row without roll or close-early

Sources: [extract: us-118](../.extracts/us-118.md), `plans/us-118/`,
`docs/us-118-implementation.md`.

Related stories:

- [us-101](./us-101-open-pmcc-position.md): the PMCC detail page and `PmccLegReference`.
- [us-103](./us-103-pmcc-cost-basis.md): the recomputed ledger every guardrail reads.
- [us-104](./us-104-roll-pmcc-short-call.md), [us-105](./us-105-roll-pmcc-leaps.md),
  [us-115](./us-115-sell-subsequent-pmcc-short-call.md),
  [us-119](./us-119-retire-pmcc-short-call.md), [us-120](./us-120-close-pmcc-position.md) and
  [us-111](./us-111-pmcc-short-call-assignment.md): the sheets the header map opens.
- [us-106](./us-106-pmcc-assignment-risk-alert.md) and
  [us-107](./us-107-pmcc-leaps-roll-window-alert.md): the 2% band and the 60-day roll window the
  lanes import.
- [us-126](./us-126-current-basis-recording-order.md): why Final P&L reads the terminal snapshot.
- US-108 (the PMCC card's fold and predicates) and US-109 (the timeline and its valuation date)
  have no feature page yet.

<!-- /generated -->

<!-- Hand-written notes below this line are preserved across regeneration. -->
