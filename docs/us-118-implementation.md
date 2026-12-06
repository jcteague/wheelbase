# US-118 — PMCC detail cockpit: two-lane status, guardrails and header actions

A PMCC's detail page now opens with a cockpit above its drawers. Before this story the page went
straight to US-101's leg reference and the US-103 / US-109 drawers: it showed no status, no live
P&L and no guardrails, and the header buttons came from inline JSX with six handler props.
The cockpit has three parts:

- a **two-lane hero**. The SHORT CALL lane and the LEAPS lane each get their own status pill,
  facts and one-sentence reason. The hero is tinted by the worse lane, and the Net P&L line sits
  under the lanes. A closed PMCC shows `Final P&L` from its terminal snapshot instead.
- a **guardrails strip** with four cells: EFFECTIVE SHARE COST, COVERAGE, PREMIUM RECOVERED and
  CYCLES. Every cell is a ledger or calendar figure, so the strip renders the same with no quote.
- a **header action map**. One pure function, `pmccActionsFor`, decides which PMCC buttons
  appear in each state. The page supplies one handler per action.

Two pure core engines do the work. `src/main/core/pmcc-cockpit.ts` holds the two ordered lane
registries, and `src/main/core/pmcc-actions.ts` holds the action map. The wheel cockpit is
unchanged.

Story: Linear [OPT-24](https://linear.app/optionswheel/issue/OPT-24) · Plan:
`plans/us-118/plan.md` · Types and figures: `plans/us-118/data-model.md` · Decisions:
`plans/us-118/research.md` · Module contract: `plans/us-118/contracts/pmcc-actions-for.md`

## Scope

- **In:**
  - the SHORT CALL and LEAPS lanes, with their status vocabulary, precedence, tones and reasons;
  - the hero tint, which follows the worse lane;
  - Net P&L from US-108's fold (the same as the list card), with the ⚠ for a wide LEAPS spread
    and `—` when a leg has no mark;
  - a closed PMCC's `Final P&L` from its terminal snapshot, with both lanes `CLOSED` and the
    guardrails frozen;
  - a neutral hero for a PMCC phase this build does not know;
  - the four guardrail cells;
  - `pmccActionsFor` and the renderer's button map, which replace the inline header JSX;
  - per-leg option snapshots (LEAPS and short) on the detail page;
  - US-120's two `it.todo`s, converted to passing tests.
- **Out:**
  - any alert built on the lanes (US-123 can reuse the engines);
  - a LEAPS past its own expiration (see Follow-ups);
  - any change to the wheel cockpit, to `positions:get`, to IPC or to the schema.

No migration, IPC channel or preload change. Everything is derived from what `positions:get`
already returns (`pmccLedger`, `pmccOpenLegs`, `pmccTimeline`, `allSnapshots`, `position.phase`),
plus the stock quote and one option snapshot per open leg.

## Behaviour

XYZ is US-109's Background, valued 2027-08-13 at noon New York. It holds one LEAPS at $85
expiring 2028-01-21, and cycle 9's $118 call expiring 2027-08-20, sold at $1.95. The basis is
$6.55 / share. The quotes are XYZ $104.20, the LEAPS 24.20 × 24.80 (Δ 0.82) and the short
0.15 × 0.25.

### Two-lane hero

The page reads `SHORT CALL · Cycle 9` / `Cycle 9 · $118.00 · 7d` / **TAKE PROFIT** (gold) /
`89.7% of max captured · 11.7% below strike`. Beside it is `LEAPS` / `$85.00 · 161d · Δ 0.82` /
**HEALTHY** (green) / `tracking as synthetic stock · 22.6% above strike`. The hero tint is gold.

Each lane walks an ordered registry and shows the first rule that matches. The last rule always
matches.

| Short lane (first match wins) | Tone  | Fires when                                                                             |
| ----------------------------- | ----- | -------------------------------------------------------------------------------------- |
| NO SHORT CALL                 | gold  | no short is open: `{n} days uncovered · sell one to resume income`                     |
| BELOW BREAKEVEN               | red   | short strike < LEAPS strike + basis, and the short is live or the stock is at/above it |
| ASSIGNMENT RISK               | red   | live short, stock at or above the strike (`in the money by $3.40 · …`)                 |
| ASSIGNMENT RISK               | gold  | live short, stock within 2% below the strike                                           |
| ASSIGNMENT RISK               | red   | expired short, stock at or above the strike: `… record the assignment`                 |
| EXPIRED · RECORD IT           | gold  | expired short otherwise (`… below the strike`, or no stock quote)                      |
| TAKE PROFIT                   | gold  | captured ≥ the resolved profit target (default 50%)                                    |
| EXPIRING                      | gold  | 0 ≤ DTE ≤ 5 (`isExpirationImminent`)                                                   |
| MANAGEMENT WINDOW             | gold  | 6 ≤ DTE ≤ the resolved window (default 21)                                             |
| HOLD                          | green | always                                                                                 |

| LEAPS lane (first match wins) | Tone  | Fires when                                   |
| ----------------------------- | ----- | -------------------------------------------- |
| BROKEN                        | red   | stock price ≤ LEAPS strike (`isLeapsBroken`) |
| DELTA DECAYING                | gold  | delta < 0.60 (`isLeapsDeltaBelowFloor`)      |
| ROLL WINDOW                   | gold  | 0 ≤ DTE ≤ 60 (`isInLeapsRollWindow`)         |
| HEALTHY                       | green | always                                       |

A short is **expired** when the valuation date (`pmccTimeline.valuationDate`, main's injectable
Eastern clock) is after its expiration, so the expiration day itself is still live. Once it has
expired, its quote means nothing, so the lane reads the stock. Only BELOW BREAKEVEN (stock
through the strike), the red expired ASSIGNMENT RISK and EXPIRED · RECORD IT can fire.

Every threshold and predicate is imported from its existing owner:

- `alerts.ts`: `isPmccAssignmentRisk`, `priceDirection`, `percentBelowStrike`,
  `isExpirationImminent`, `isInManagementWindow` and `isInLeapsRollWindow`;
- `pmcc-card.ts`: `pmccBreakeven`, `pmccMaxIfCalled`, `LEAPS_DELTA_FLOOR`, and the newly exported
  `isShortBelowBreakeven`, `isLeapsDeltaBelowFloor` and `shortCapturedPercent`;
- `profit-target.ts`: the newly exported `isProfitTargetReached`.

`isLeapsBroken` is the only new predicate. The profit target and management window resolve as
the position's override, then the saved default, then the built-in constant.

### Net P&L and Final P&L

```
netPnl = Σ (LEAPS mid × 100 × contracts) − Σ (short mid × 100 × contracts) − ledger.basisTotal
line   = "{±pct}% of basis · cost basis {basisPerShare} / share"
```

For the Background this gives `+$1,775.00`, green, with `+271.0% of basis · cost basis $6.55 / share`.

- **A leg with no usable mark** gives `—` and `unavailable — a leg has no mark`. This includes
  an expired, unrecorded short, which has no quote. Nothing else on the page changes.
- **A wide LEAPS spread** (> 10% of mid) adds the ⚠, with the tooltip
  `Wide spread — the LEAPS spread makes this P&L unreliable`.
- **A closed PMCC** reads `Final P&L`, taken from the last snapshot that carries a `final_pnl`
  (`allSnapshots.findLast`). It never reads `costBasisSnapshot`, which US-126 can leave on a
  later, non-terminal row. Live marks are never read. A closed PMCC whose snapshots carry no
  `final_pnl` shows `Final P&L —`.

### Guardrails strip

| Cell                 | Open, short open (Background)                                                                                                                    | No short open                                      | Closed                                   |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------- | ---------------------------------------- |
| EFFECTIVE SHARE COST | `$91.55` · `short $118.00 is +$26.45 above · call-away locks in +$2,645.00` (green; red when the short strike is below the effective share cost) | `$85.00 strike + $6.55 basis · no short call open` | `… · at close`, muted                    |
| COVERAGE             | `154 days slack` · `short 2027-08-20 · LEAPS 2028-01-21` (red `−29 days` when the short outlasts the LEAPS)                                      | `—` · `LEAPS {exp} · nothing to cover`             | `—` · `position closed`                  |
| PREMIUM RECOVERED    | `70.9%`, meter green (gold at ≥ 100%) · `$15.95 of $22.50`                                                                                       | same                                               | same, muted                              |
| CYCLES               | `9 · 8 closed · 1 open` · `+$1.75 avg net · 44d uncovered`                                                                                       | same                                               | open count `0` (`9 · 9 closed · 0 open`) |

A neutral cockpit (unknown phase) freezes the cells the same way and reads `no live comparison`.
With no ledger, open legs or timeline, every cell reads `—`.

### Header action map

`pmccActionsFor({ phase, short })` filters one global order, `PMCC_ACTION_ORDER`, by the short's
state. `pmccShortState(openShort, valuationDate)` is `NONE`, `OPEN` (through the expiration day)
or `EXPIRED`. Any phase except `PMCC_OPEN` gets `[]`. `pmccButtons` drops an action that has no
handler. On the page all seven handlers are wired, including US-111's `recordAssignment`.

| Short state            | Header (in order)                                                                 |
| ---------------------- | --------------------------------------------------------------------------------- |
| `OPEN`                 | `Roll Short Call →`, `Close Short Early →`, `Record Assignment →`, `Roll LEAPS →` |
| `EXPIRED`              | `Record Expiration →`, `Record Assignment →`, `Roll LEAPS →`                      |
| `NONE`                 | `Sell Short Call →`, `Roll LEAPS →`, `Close Position →`                           |
| closed / unknown phase | badge only                                                                        |

```mermaid
stateDiagram-v2
    direction LR
    state PMCC_OPEN {
        NONE: NONE · Sell Short Call → · Roll LEAPS → · Close Position →
        OPEN: OPEN · Roll Short Call → · Close Short Early → · Record Assignment → · Roll LEAPS →
        EXPIRED: EXPIRED · Record Expiration → · Record Assignment → · Roll LEAPS →
        NONE --> OPEN: sell a short (US-115)
        OPEN --> EXPIRED: valuation date passes the expiration
        OPEN --> NONE: close early (US-119) · cover and keep (US-111)
        EXPIRED --> NONE: record expiration (US-119) · cover and keep (US-111)
        OPEN --> OPEN: roll short (US-104) · roll LEAPS (US-105)
    }
    PMCC_OPEN --> PMCC_CLOSED: close position (US-120) · exercise / sell and cover (US-111)
    PMCC_CLOSED: PMCC_CLOSED · no actions
```

Every button keeps its existing testid: `sell-pmcc-short-btn`, `record-pmcc-expiration-btn`,
`roll-pmcc-short-btn`, `close-pmcc-short-early-btn`, `record-pmcc-assignment-btn`,
`roll-pmcc-leaps-btn` and `close-pmcc-btn`. A PMCC never renders a wheel button. The header keeps
US-115's coverage badge, and the hero carries the teal `PMCC` pill.

## Data flow

```mermaid
flowchart LR
    subgraph main["Main process"]
        GET["positions:get<br/>pmccLedger (recomputed) · pmccOpenLegs<br/>pmccTimeline (valuationDate) · allSnapshots · phase"]
    end
    subgraph renderer["PositionDetailPage"]
        SNAPLEGS["pmccSnapshotLegs<br/>LEAPS + short CALL symbols"]
        Q["useOptionSnapshots · useStockQuotes"]
        AD["useAlertDefaults<br/>+ position overrides"]
        HOOK["usePmccCockpit"]
        JOIN["pmccLegSnapshots<br/>(usableSnapshot)"]
        DERIVE["derivePmccCockpit"]
        STATE["pmccShortState"]
    end
    subgraph core["Pure core"]
        LANES["shortLaneStatus · leapsLaneStatus<br/>(SHORT_LANE_RULES / LEAPS_LANE_RULES)"]
        TONE["worseTone"]
        ACTIONS["pmccActionsFor"]
    end
    subgraph lib["Renderer lib"]
        NET["derivePmccNetPnl"]
        GUARD["pmccGuardrails"]
        BTN["pmccButtons"]
    end
    subgraph ui["Components"]
        HERO["PmccHero → PmccLane ×2"]
        STRIP["PmccGuardrails"]
        HDR["PositionDetailActions"]
    end
    GET --> SNAPLEGS --> Q
    GET --> HOOK
    Q --> HOOK
    AD --> HOOK
    HOOK --> JOIN --> DERIVE
    DERIVE --> LANES --> TONE --> HERO
    DERIVE --> NET --> HERO
    DERIVE --> GUARD --> STRIP
    GET --> STATE --> ACTIONS --> BTN --> HDR
```

`derivePmccCockpit` returns one of three kinds:

- `open`, for `PMCC_OPEN`;
- `closed`, for `PMCC_CLOSED`: `CLOSED_LANE` on both lanes and the terminal `Final P&L`;
- `neutral`, for a phase this build does not know (the raw string beside the `PMCC` pill, both
  lanes `—`) or a PMCC with no ledger, open legs or timeline.

Only an open PMCC asks for option snapshots. `pmccSnapshotLegs` returns `[]` for any other phase,
because a closed PMCC's last LEAPS leg is the one it sold.

## Key files

`git diff --stat 3ab99e2..HEAD`: 62 files, +6,003 / −342.

**Core (`src/main/core/`)**

- `pmcc-cockpit.ts` (new):
  - the vocabulary: `SHORT_LANE_STATUSES`, `LEAPS_LANE_STATUSES`, `PmccLaneStatus`, `LaneTone`,
    `LaneVerdict<S>` and `CLOSED_LANE`;
  - `defineLaneRule`, plus the `SHORT_LANE_RULES` and `LEAPS_LANE_RULES` registries;
  - `shortLaneStatus`, `leapsLaneStatus`, `isLeapsBroken`, `worseTone`, `currentUncoveredDays`
    and `dayCount`.
- `pmcc-actions.ts` (new): `PMCC_ACTION_ORDER`, `PmccActionId`, `PmccShortState`,
  `pmccShortState` and `pmccActionsFor`.
- `pmcc-card.ts`: exports `isShortBelowBreakeven`, `isLeapsDeltaBelowFloor` and
  `shortCapturedPercent`. The card's private matchers call them.
- `profit-target.ts`: `isProfitTargetReached`. `alerts.ts`'s `PROFIT_TARGET` rule calls it.

**Shared (`src/shared/`)**

- `money-text.ts` (new): `fmtMoneyGrouped`, `signedMoneyGrouped` and `minusMoneyGrouped`, moved
  from the renderer. `lib/format.ts` and `lib/money-format.ts` re-export them.
- `percent-text.ts` (new): `minusPct1`, a 1-dp half-up percent with the U+2212 minus. The lanes
  and the PMCC card's short-call cue both use it.

**Renderer (`src/renderer/src/`)**

- `lib/pmcc-cockpit-display.ts` (new): `derivePmccCockpit`, `PmccCockpitModel`, `LaneView` and
  `NetPnlView`.
- `lib/pmcc-guardrails.ts` (new): `pmccGuardrails` and `GuardrailCell`.
- `lib/pmcc-net-pnl.ts` (new): `derivePmccNetPnl` and `PNL_NO_MARK`, extracted from the card's
  `derivePnl`. `lib/pmcc-card-display.ts` calls it.
- `lib/pmcc-detail-snapshots.ts` (new): `pmccSnapshotLegs` and `pmccLegSnapshots`.
  `lib/snapshot-legs.ts` gains the shared `pmccCallLeg`.
- `lib/pmcc-action-buttons.ts` (new): `PMCC_ACTION_BUTTONS`, `PmccActionHandlers` and
  `pmccButtons`.
- `lib/pmcc-card-legs.ts`: `shortTrailing` uses `shortCapturedPercent`, `isProfitTargetReached`
  and `minusPct1`.
- `lib/pmcc-retire.ts`: `isShortExpirationPassed` delegates to `pmccShortState`.
- `pages/usePmccCockpit.ts` (new): the hook that folds the detail, the snapshots, the price and
  the thresholds, and finds the terminal `final_pnl`.
- `pages/PositionDetailPage.tsx`:
  - asks for PMCC snapshots through `pmccSnapshotLegs`;
  - builds `pmccShort` and the seven-entry `pmccHandlers`;
  - passes `pmccCockpit` down through `PositionDetailContent`.
- `components/PositionDetailActions.tsx`: renders
  `pmccButtons(pmccActionsFor({ phase, short }), pmccHandlers)`. Two props, `pmccShort` and
  `pmccHandlers`, replace the seven `on*Pmcc*` props and `pmccShortExpired`.
- `components/position-cockpit/`:
  - new components: `PmccCockpit`, `PmccHero`, `PmccLane` and `PmccGuardrails`;
  - `pmcc-cockpit-tones.ts`, with the shared `LANE_TONE` and guardrail tone maps;
  - `PositionCockpit.tsx`, whose PMCC branch renders `PmccCockpit` above the drawers.
- `components/position-card/PnlFigure.tsx`: `WidePnlMark`, shared by the card and the hero.
- `components/ui/SectionCard.tsx`: an optional `aria-label`, which names the guardrails region.

**Tests**

- Core example and property tests:
  - `pmcc-cockpit` checks totality, status/tone pairing, BELOW BREAKEVEN and BROKEN dominance,
    the expired-short and no-quote rules, `worseTone` algebra and registry order;
  - `pmcc-actions` checks the contract invariants and `EXPIRED` ⇔ `daysBetween < 0`;
  - `pmcc-card` and `profit-target` cover the new exports.
- Renderer tests:
  - `pmcc-cockpit-display`, `pmcc-net-pnl`, `pmcc-detail-snapshots`, `pmcc-action-buttons`,
    `money-text` and `percent-text`;
  - specs for the four components and `PositionCockpit`;
  - `PositionDetailActions` and the page.
- `e2e/pmcc-cockpit.spec.ts` with `e2e/pmcc-cockpit-helpers.ts`. It has one `it` per OPT-24
  scenario (17), plus one more: a PMCC closed by US-111's sell and cover also reads its
  `Final P&L` from the terminal snapshot.
- `e2e/pmcc-close-position.spec.ts`: US-120's BROKEN-lane and CLOSED-lanes / `0 open`
  `it.todo`s are now real tests.
- `e2e/pmcc-assignment.spec.ts`: US-111's expired-state action row drops `Roll Short Call` and
  `Close Short Early`.
- `e2e/pmcc-timeline-helpers.ts`: `expire` is exported, and `VARIANTS.c9Expired` is new.

## Deviations from the plan

- **EXPIRING is ≤ 5 DTE, not the story's ≤ 7.** It is main's `isExpirationImminent`, shared with
  the card and the alert. The core boundary tests are 5 and 6 (research ADR).
- **The closed scenario is dated 2027-08-23 at +$2,725.00, not 2027-08-20.** The e2e test
  reproduces it through US-120's close: cycle 9 is recorded expired on 2027-08-20, then the LEAPS
  is sold at $33.80 on 2027-08-23 (research § Reconciling). Linear was not edited.
- **US-111 merged first.** `Record Assignment →` is part of the action map. It is asserted in the
  e2e tests for scenarios 3, 11 and 14. None of the plan's three `it.todo`s exists.
- **An expired short no longer offers `Roll Short Call →` or `Close Short Early →`.** US-111's
  e2e `actionRow` for the expired state was updated to match. The engine still accepts a
  back-filled buyback after the expiration, with the fill date capped at the expiration; the
  header just does not offer it.
- **`derivePmccNetPnl` takes `{ leaps, shorts, basisTotal }`** and returns tone `gain | loss`. The
  plan had `{ legs, basisTotal, leapsSnapshot }`. With the LEAPS as its own field, the fold always
  has its long leg and the ⚠ has one source.
- **`pmccSnapshotLegs` returns `[]` unless the phase is `PMCC_OPEN`.** The plan said "a wheel
  returns `[]`". A closed PMCC's `pmccOpenLegs` still returns the sold LEAPS, which has no live
  mark to fetch.
- **The thresholds input is `{ overrides, defaults }`, resolved inside the cockpit** with
  `resolveProfitTarget` / `resolveManagementWindowDte`. The plan passed resolved numbers.
  `defaults` is `undefined` while `useAlertDefaults` loads, so the lanes fall back to the
  built-in 50 / 21 (see Follow-ups).
- **`WIDE_PNL_TOOLTIP` stayed in `PnlFigure.tsx`.** The card and the hero now share the ⚠ through
  the new `WidePnlMark` component.
- **The derivation lives in `pages/usePmccCockpit.ts`.** This was the plan's optional Area 10
  refactor. The hook also owns the terminal-snapshot lookup.
- **One shared percent formatter.** `src/shared/percent-text.ts` (`minusPct1`, half up, 1 dp,
  signed by the rounded figure) serves the lanes and the card's short-call cue, so the two never
  round apart. It never prints `−0.0%`, so the card's former `−0.0% of max` now reads
  `0.0% of max`.
- **`shortCapturedPercent` returns `null` on a negative mid or a bad contract count,** as well as
  on a missing mid or a non-positive entry. It never throws.
- **Closed lane copy.** The SHORT CALL lane reads `position closed`, and the LEAPS lane reads
  `$85.00 · closed`. The plan gave no facts for the closed lanes.
- **A closed PMCC with no terminal figure shows `Final P&L —`** (muted), not a live mark.
- **The premium-recovered meter reads the cell's displayed percent** (`aria-valuenow` 70.9), so
  the meter and the value cannot disagree.
- **Refactors were done by hand.** The `/refactor` skill was not available in the build session.

## Follow-ups

- **A LEAPS past its own expiration** (DTE < 0) falls through to HEALTHY or BROKEN. Research Open
  Question 10 kept it out of scope. As a result, the lane reads green HEALTHY the day after the
  LEAPS expires. It needs its own status (or a ROLL WINDOW that covers negative DTE) before a
  LEAPS expiry story lands.
- **`PmccLegReference`'s caption `Live P&L unavailable until PMCC valuation ships` is stale.** The
  hero now shows a live Net P&L. `e2e/open-pmcc-position.spec.ts` and
  `PmccLegReference.spec.tsx` assert the caption, so they need to change with it.
- **Two sources for a closed PMCC's result.** US-120's closed banner reads
  `costBasisSnapshot.finalPnl`, while the hero reads the terminal snapshot. They agree today. If
  US-126's backdating case leaves `costBasisSnapshot` on a later, non-terminal row, the banner
  would drift from the hero.
- **A displayed figure near a threshold can round onto the other side.** The lanes compare
  unrounded values and print 1 dp, so 49.99% captured shows `50.0%` on a lane that is not
  TAKE PROFIT. The same applies to the 2% band and the delta floor.
- **The lanes use the built-in 50 / 21 defaults until the alert defaults load.** A trader with a
  saved default of 80% can see TAKE PROFIT flash before it settles. Holding the lanes until
  `useAlertDefaults` resolves would remove the flash.
