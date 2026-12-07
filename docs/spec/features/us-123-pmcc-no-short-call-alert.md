# US-123: Flag a PMCC with no open short call — action-queue alert and top-of-list ordering

<!-- generated:from us-123 -->

## Summary

Adds the `NO_SHORT_OPEN` rule to the pure alert registry (see [alerts](../domain/alerts.md)). A
medium-urgency alert opens for every active PMCC whose LEAPS is open with no short call open, and
reads `No short call open — the XYZ $80.00 LEAPS is uncovered.` It reads the recorded open legs
through the PMCC evaluation path [US-107](us-107-pmcc-leaps-roll-window-alert.md) built, so it
opens whatever emptied the short (expiry, buyback, or [US-111](us-111-pmcc-short-call-assignment.md)'s
cover and keep) and resolves when a new short is sold
([US-115](us-115-sell-subsequent-pmcc-short-call.md)) or the PMCC is closed
([US-120](us-120-close-pmcc-position.md)).

Between short calls the LEAPS earns nothing and keeps decaying. Before this story a PMCC in that
state raised no alert and sorted by its LEAPS, often a year out, so it sank to the bottom of the
active list exactly when it needed the next sale. Now the positions list orders an active
no-short PMCC as if its DTE were 0, independent of the alert, while its card keeps showing the
LEAPS DTE.

Around the rule:

- The rule→leg mapping moves from a per-rule `leg` field to the exported `RULE_LEG` table, which
  the [management queue](us-51-management-queue-dashboard.md) badge reads: the row shows
  `PMCC · LEAPS`. See [alert-rules-declare-their-leg](../architecture/02-adrs/alert-rules-declare-their-leg.md).
- The queue lists only alerts of active positions, for every strategy, so a closed position's row
  leaves the queue at once. See [management-queue-read-path](../architecture/02-adrs/management-queue-read-path.md).
- The queue's empty state reads "All active positions are outside the management window and below
  their alert thresholds."
- Every alert open and resolve is logged at INFO (`alert_opened`, `alert_resolved`).

**No schema or migration change.** Story: Linear OPT-29 / US-123 (Linear is the requirements
authority). No mockup.

## Acceptance criteria

From Linear OPT-29, one named e2e case each in `e2e/pmcc-no-short-alert.spec.ts`:

| Ref | Scenario                                                                     |
| --- | ---------------------------------------------------------------------------- |
| S1  | A PMCC with no open short call raises a Management Queue alert               |
| S2  | Selling a new short call resolves the alert                                  |
| S3  | Closing the PMCC resolves the alert                                          |
| S4  | A dismissed alert stays dismissed until a short is sold, then can fire again |
| S5  | A PMCC with an open short call raises no NO_SHORT_OPEN alert                 |
| S6  | A no-short PMCC sorts at the top of the positions list                       |
| S7  | Sorting does not depend on the alert's state                                 |
| S8  | Leave classic wheels unaffected                                              |

## What was built

### The rule — `src/main/core/alerts.ts`

| Field      | Value                                                                         |
| ---------- | ----------------------------------------------------------------------------- |
| Code       | `NO_SHORT_OPEN`, appended after `PMCC_LEAPS_ROLL_WINDOW`                      |
| Leg        | `leaps` in `RULE_LEG` (present iff `phase === 'PMCC_OPEN'`)                   |
| Predicate  | `!LEG_PRESENT.short(input)`, so it never fires together with a short-leg rule |
| Skip guard | short absent and `leapsStrike` non-numeric → `missing_strike`                 |
| Summary    | `No short call open — the {ticker} ${strike} LEAPS is uncovered.`             |
| Urgency    | medium; action `Review position`                                              |
| Input      | `ticker` added to `AlertEvaluationInput`; the rule reads `NoShortOpenInput`   |

A short past its expiration with no recorded expiry, close or assignment still counts as open,
like every other reader of `pmccOpenLegs`: no alert, and the row sorts by its own negative DTE.

### List order — `src/main/core/position-order.ts`

`PositionOrderInput` requires `status`. `orderDte` returns `NO_SHORT_ORDER_DTE = 0` for an
`ACTIVE` PMCC with no `SHORT` leg; a closed PMCC keeps its LEAPS order. `pmccNextDecisionDte`
is unchanged, so the card subline still reads the LEAPS DTE. The renderer's
`insertPositionListItem` uses the same comparator.

### Services

- `src/main/services/evaluate-alerts.ts`: `toEvaluationInput` passes `ticker`;
  `loadPmccEvaluableRows` logs DEBUG `pmcc_alert_legs_selected`.
- `src/main/services/alerts.ts`: `listManagementQueue` filters `p.status = 'ACTIVE'`; INFO
  `alert_opened` (replacing DEBUG `alert_inserted`) and per-row INFO `alert_resolved`.

### Renderer

- `ManagementQueueRow.tsx`: `PMCC_LEG_LABEL[RULE_LEG[item.ruleCode]]`.
- `ManagementQueue.tsx`: the empty-state line says "positions".

## Architecture decisions

- Reuse US-107's PMCC evaluation path unchanged.
- `NO_SHORT_OPEN` is a LEAPS-leg rule whose test is "the short leg is absent".
- `ticker` is the one field added to the engine input, to keep the AC's summary literal.
- The predicate is the recorded open legs; an expired-but-unrecorded short is still open.
- An active PMCC with no open short orders as DTE 0; `pmccNextDecisionDte` is unchanged.
- Export the rule→leg table; the queue badge reads it
  ([alert-rules-declare-their-leg](../architecture/02-adrs/alert-rules-declare-their-leg.md)).
- The management queue lists only alerts of active positions
  ([management-queue-read-path](../architecture/02-adrs/management-queue-read-path.md)).
- INFO on every alert open and resolve, emitted by the persistence primitives.

Defaults taken on the plan's open questions: the queue filter applies to every strategy; a sale
and its expiry recorded with no evaluation in between leave an old dismissal in place (existing
US-59 behaviour); no tie-breaker at DTE 0 (stable sort).

## Contracts touched

- [`alerts:list`](../contracts/ipc-handlers.md#alertslist): active positions only; new `ruleCode`
  value `NO_SHORT_OPEN`.
- [`positions:list`](../contracts/ipc-handlers.md#positionslist): order only.

## Source files

- `src/main/core/alerts.ts`, `src/main/core/position-order.ts`
- `src/main/services/alerts.ts`, `src/main/services/evaluate-alerts.ts`
- `src/renderer/src/components/ManagementQueueRow.tsx`, `src/renderer/src/components/ManagementQueue.tsx`
- `e2e/pmcc-no-short-alert.spec.ts`; restated `e2e/pmcc-assignment-risk-alert.spec.ts`,
  `e2e/pmcc-leaps-roll-window-alert.spec.ts`
- Implementation notes: `docs/us-123-implementation.md`

<!-- /generated -->
