# US-123 — Flag a PMCC with no open short call

Adds a medium-urgency `NO_SHORT_OPEN` alert. It opens for every active PMCC whose LEAPS is
open with no short call open, read from the recorded open legs through the PMCC evaluation
path US-107 built. The positions list orders such a PMCC as if its DTE were 0, ahead of every
position with a later decision, while its card keeps showing the LEAPS DTE. The order reads
the legs, not the alert, so dismissing the alert does not move the row. The queue labels the
row `PMCC · LEAPS`, lists only alerts of active positions, and its empty state now says
"positions". Every alert open and resolve is logged at INFO.

Story: [OPT-29](https://linear.app/optionswheel/issue/OPT-29/us-123-flag-a-pmcc-with-no-open-short-call-action-queue-alert-and-top) ·
Plan: `plans/us-123/plan.md` · Selection and type design: `plans/us-123/data-model.md` ·
Decisions: `plans/us-123/research.md` · Contracts: `plans/us-123/contracts/`

## Why

A PMCC earns its income from the short calls sold against the LEAPS. Between shorts, the
LEAPS is uncovered: it keeps losing time value and nothing pays for it. Before this story a
PMCC in that state raised nothing, and the list sorted it by its LEAPS, often a year out, so
it sank to the bottom of the active list exactly when it needed the next sale.

## What changed

### The rule — `src/main/core/alerts.ts`

| Field      | Value                                                                                      |
| ---------- | ------------------------------------------------------------------------------------------ |
| Code       | `NO_SHORT_OPEN` (appended to `RuleCode` and `RULES`, after `PMCC_LEAPS_ROLL_WINDOW`)       |
| Leg        | `leaps`, present iff `phase === 'PMCC_OPEN'`                                               |
| Predicate  | `!LEG_PRESENT.short(input)`: no open short call in the recorded legs                       |
| Skip guard | short absent and `leapsStrike` not numeric → `missing_strike` (never prints `$0.00`)       |
| Summary    | `No short call open — the XYZ $80.00 LEAPS is uncovered.`                                  |
| Urgency    | medium; action `Review position`                                                           |
| Inputs     | one new `AlertEvaluationInput` field, `ticker`, read through `NoShortOpenInput` (a `Pick`) |

- **`RULE_LEG` replaces the per-rule `leg` field.** It is an exported, exhaustive
  `Readonly<Record<RuleCode, RuleLeg>>`; `PMCC_LEAPS_ROLL_WINDOW` and `NO_SHORT_OPEN` map to
  `leaps`, every other code to `short`. `evaluatePosition` filters `RULES` through
  `LEG_PRESENT[RULE_LEG[rule.code]]`. A code without a leg is a compile error, as before, and
  the renderer can now read the same table.
- "Short absent" has one definition, `LEG_PRESENT.short`, shared with the short-leg rules'
  applicability, so `NO_SHORT_OPEN` and the short-leg rules never fire together.
- The skip is guarded on short-absence, so a PMCC with a short open and a null
  `leapsStrike` gains no `NO_SHORT_OPEN` skip (US-107's property "LEAPS fields never change a
  short-leg evaluation" still holds).

### List order — `src/main/core/position-order.ts`

- `PositionOrderInput` gains a required `status: WheelStatus`. `orderDte` returns
  `NO_SHORT_ORDER_DTE = 0` for an **active** PMCC whose legs hold no `SHORT`; otherwise it is
  unchanged. `pmccNextDecisionDte` is untouched, so the card's `"{n}d to next decision"`
  subline still shows the LEAPS DTE.
- The status gate keeps closed PMCCs (whose legs read `[LONG]` after US-120) in LEAPS order.
- The sort is stable: a wheel at 0 DTE keeps its place relative to an idle PMCC.

### Evaluation service — `src/main/services/evaluate-alerts.ts`

- `toEvaluationInput` passes `ticker: row.ticker`.
- `loadPmccEvaluableRows` logs DEBUG `pmcc_alert_legs_selected`
  `{ positionId, leapsLegId, shortLegId }` (`shortLegId` is `null` when no short is open).
- No selection change: a LEAPS-only PMCC already arrived as `instrumentType: null` (US-107).

### Persistence — `src/main/services/alerts.ts`

- `listManagementQueue` adds `AND p.status = 'ACTIVE'`: a closed position's alerts leave the
  queue at once, before the next evaluation resolves them. This applies to every strategy.
- INFO `alert_opened` `{ positionId, ruleCode, urgency, alertId }` on insert (replaces DEBUG
  `alert_inserted`), and INFO `alert_resolved` `{ alertId, positionId, ruleCode, from }` per
  resolved row.

### Queue UI — `src/renderer/src/components/`

- `ManagementQueueRow.tsx`: the PMCC badge is `PMCC_LEG_LABEL[RULE_LEG[item.ruleCode]]`, so a
  `NO_SHORT_OPEN` row reads `PMCC · LEAPS`. The literal compare on
  `PMCC_LEAPS_ROLL_WINDOW` is gone.
- `ManagementQueue.tsx`: the empty state reads "All active positions are outside the
  management window and below their alert thresholds."

```mermaid
flowchart LR
  legs[(recorded legs)] --> replay[pmccOpenLegs]
  replay --> eval[loadPmccEvaluableRows<br/>instrumentType null when no short]
  eval --> rule{NO_SHORT_OPEN<br/>short leg absent?}
  rule -- yes --> open[upsertOpenAlert<br/>INFO alert_opened]
  rule -- no --> resolve[resolveAlertsNotIn<br/>INFO alert_resolved]
  open --> queue[listManagementQueue<br/>active positions only]
  replay --> list[listPositions]
  list --> order{active PMCC<br/>with no SHORT leg?}
  order -- yes --> zero[order as DTE 0<br/>card shows LEAPS DTE]
  order -- no --> dte[order by next decision DTE]
```

## Lifecycle

| Event                                                      | Alert                                                                                                          |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Short expires, is bought back or assigned (cover and keep) | opens on the next run                                                                                          |
| New short sold                                             | resolves on the next run                                                                                       |
| PMCC closed (LEAPS sold)                                   | leaves the queue at once; the row resolves on the next run                                                     |
| Dismissed                                                  | stays dismissed while no short is open; a sale clears the dismissal, so the next uncovered stretch fires again |
| Short past its expiration but not recorded                 | still counts as open: no alert; the row sorts by its own negative DTE                                          |

## Tests

- Core: `alerts.test.ts` (`RULE_LEG`, `NO_SHORT_OPEN` cases), `alerts.property.test.ts`
  (oracle, mutual exclusion with short-leg rules, summary to 2 dp), `position-order.test.ts`
  and `position-order.property.test.ts` (DTE 0 for active no-short PMCCs, independent of the
  LEAPS DTE, closed PMCC not lifted, stable ties).
- Services: `evaluate-alerts-pmcc.test.ts` (S1–S5 on real PMCC events, dismissal gap,
  expired-unrecorded short, co-fire with the roll window, bulk-read failure, wheels, DEBUG
  log), `alerts.test.ts` (active-only queue), `alerts-logging.test.ts` (INFO events),
  `list-positions.test.ts` (order through the real list query).
- Renderer: `ManagementQueueRow.test.tsx`, `ManagementQueue.test.tsx`,
  `position-list-items.test.ts`.
- E2e: `e2e/pmcc-no-short-alert.spec.ts`, one named case per Linear scenario (S1–S8).
  Restated: `pmcc-assignment-risk-alert.spec.ts` (no-short case and US-111's cover and keep,
  which now leave `NO_SHORT_OPEN` open) and `pmcc-leaps-roll-window-alert.spec.ts` (LEAPS-only
  case now has both LEAPS-leg rows open).

## Defaults taken (research § Open Questions)

1. `ticker` added to `AlertEvaluationInput` to keep the AC's summary literal.
2. The queue hides closed positions' alerts for every strategy.
3. Empty-state copy says "positions".
4. An expired-but-unrecorded short is still open (no alert); a follow-up could flag it.
5. Badge `PMCC · LEAPS` for `NO_SHORT_OPEN`.
6. Existing US-59 dismissal behaviour: a sale and its expiry recorded with no evaluation in
   between leave the old dismissal in place.
7. No tie-breaker at DTE 0; the stable sort keeps SQL order.
8. The card subline keeps the LEAPS DTE.
