# ADR: PMCC header actions come from one pure map, bound to buttons by a handler map

<!-- generated:from us-118 -->

## Decision

- **Core.** `src/main/core/pmcc-actions.ts` is pure:
  - `PMCC_ACTION_ORDER` is the one global order: `sellShort` (US-115), `recordExpiration` (US-119),
    `rollShort` (US-104), `closeShortEarly` (US-119), `recordAssignment` (US-111), `rollLeaps`
    (US-105) and `closePosition` (US-120). `PmccActionId` is derived from it.
  - `pmccShortState(openShort, valuationDate)` returns `NONE` (no open short), `OPEN` (through
    its expiration day) or `EXPIRED` (when `daysBetween(valuationDate, expiration) < 0`).
  - `pmccActionsFor({ phase, short })` filters the order through
    `Record<PmccShortState, ReadonlySet<PmccActionId>>`. It returns `[]` for any phase but
    `PMCC_OPEN`, which covers `PMCC_CLOSED` and any phase this build does not know.
- **Renderer.** `src/renderer/src/lib/pmcc-action-buttons.ts`:
  - `PMCC_ACTION_BUTTONS: Record<PmccActionId, { label, testId }>` keeps every existing testid;
  - `PmccActionHandlers` is `Partial<Record<PmccActionId, () => void>>`;
  - `pmccButtons(ids, handlers)` keeps only the ids that have a handler.
- **Header.** `PositionDetailActions` takes `pmccShort` and `pmccHandlers`. For a PMCC with an open
  LEAPS it renders `pmccButtons(pmccActionsFor({ phase, short: pmccShort }), pmccHandlers)` after
  the coverage badge. `PositionDetailPage` supplies all seven handlers, and `pmccShort` from the
  open short and `pmccTimeline.valuationDate`.

| Short state      | Header (in order)                                                                 |
| ---------------- | --------------------------------------------------------------------------------- |
| `OPEN`           | `Roll Short Call →`, `Close Short Early →`, `Record Assignment →`, `Roll LEAPS →` |
| `EXPIRED`        | `Record Expiration →`, `Record Assignment →`, `Roll LEAPS →`                      |
| `NONE`           | `Sell Short Call →`, `Roll LEAPS →`, `Close Position →`                           |
| closed / unknown | none (the badge only)                                                             |

## Context / Why

- **One tested function.** Before this decision, the header was inline JSX with one boolean
  gate per button and one handler prop per action. The gates had already drifted: an expired
  short still offered `Roll Short Call →` and `Close Short Early →`, which the story removes.
- **One order serves every state.** Filtering a single order by a per-state set reproduces all
  three AC sequences, so no state can list its buttons in a different order.
- **Sibling stories plug in by handler.** `PmccActionHandlers` is partial, so an action with no
  handler has no button and no `landed` flag is needed. US-111 merged before this story; its
  `Record Assignment →` became one handler in the map.
- **Today is the valuation date.** `valuationDate` comes from main's injectable Eastern clock, so
  e2e can pin it. `isShortExpirationPassed` (US-119) delegates to `pmccShortState`, so the header
  and the retire sheets agree on when a short has expired.

## Alternatives considered

- **Keep the inline gates.** Rejected: untested and already inconsistent.
- **Take the lane status as an input** (the story's `{ phase, shortExpired, status }`). Rejected:
  no action depends on a lane status in any AC. `shortExpired` folds into `short`.
- **`landed` flags per sibling story.** Rejected: the partial handler map does the same with no
  flag to remove later.

## Consequences

- A new PMCC action is one tuple entry. `PMCC_ACTION_BUTTONS` fails to compile until the action
  has a label and testid, and the action shows once the page supplies a handler.
- The engine guards stay authoritative. Hiding a button is a UI layer
  ([action-buttons-phase-gated](./action-buttons-phase-gated.md)). For example, a back-filled
  buyback after the expiration is still accepted by `closePmccShortEarly`, but the header no
  longer offers it.
- The invariants are property-tested:
  - the result is a subsequence of the order, with no duplicates;
  - `rollShort` and `closeShortEarly` appear only when `OPEN`;
  - `sellShort` and `closePosition` appear only when `NONE`;
  - `recordExpiration` appears only when `EXPIRED`;
  - the result is `[]` outside `PMCC_OPEN`.

## Sources

- [extract: us-118](../../.extracts/us-118.md)
- [feature: us-118-pmcc-detail-cockpit](../../features/us-118-pmcc-detail-cockpit.md)
<!-- /generated -->
