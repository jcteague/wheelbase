# Contract: `pmccActionsFor` and the header action map

## Purpose

US-118 adds **no IPC channel, preload entry or migration**. Its one cross-story contract is the
pure function that decides which header actions a PMCC offers, and the renderer map that turns
an action id into a button. Sibling stories (US-104, US-105, US-111, US-115, US-119, US-120) plug
in by supplying a handler; none edits the state logic.

## Module

`src/main/core/pmcc-actions.ts` — pure, no I/O, no logging.

```typescript
export const PMCC_ACTION_ORDER = [
  'sellShort', // US-115
  'recordExpiration', // US-119
  'rollShort', // US-104
  'closeShortEarly', // US-119
  'recordAssignment', // US-111
  'rollLeaps', // US-105
  'closePosition' // US-120
] as const
export type PmccActionId = (typeof PMCC_ACTION_ORDER)[number]

export type PmccShortState = 'NONE' | 'OPEN' | 'EXPIRED'

/** 'NONE' when no short is open; 'EXPIRED' when valuationDate is after its expiration. */
export function pmccShortState(
  short: { expiration: string } | null,
  valuationDate: string
): PmccShortState

export function pmccActionsFor(input: {
  phase: string // position.phase, known or not
  short: PmccShortState
}): readonly PmccActionId[]
```

## Behaviour

| `phase`          | `short`   | Returns (in this order)                                         |
| ---------------- | --------- | --------------------------------------------------------------- |
| `PMCC_OPEN`      | `OPEN`    | `rollShort`, `closeShortEarly`, `recordAssignment`, `rollLeaps` |
| `PMCC_OPEN`      | `EXPIRED` | `recordExpiration`, `recordAssignment`, `rollLeaps`             |
| `PMCC_OPEN`      | `NONE`    | `sellShort`, `rollLeaps`, `closePosition`                       |
| `PMCC_CLOSED`    | any       | `[]`                                                            |
| any other string | any       | `[]`                                                            |

Invariants (property-tested):

- The result is a subsequence of `PMCC_ACTION_ORDER` with no duplicates.
- `rollShort` and `closeShortEarly` appear only when `short === 'OPEN'`.
- `sellShort` and `closePosition` appear only when `short === 'NONE'`.
- `recordExpiration` appears only when `short === 'EXPIRED'`.
- No wheel action id exists in the type (`openCoveredCall`, `recordCallAway`, `rollCsp`, `rollCc`).
- `pmccShortState(s, d)` is `EXPIRED` exactly when `daysBetween(d, s.expiration) < 0`, so the
  expiration day itself is `OPEN`.

## Renderer binding

`src/renderer/src/lib/pmcc-action-buttons.ts`:

```typescript
export const PMCC_ACTION_BUTTONS: Record<PmccActionId, { label: string; testId: string }>
export type PmccActionHandlers = Partial<Record<PmccActionId, () => void>>
export function pmccButtons(
  ids: readonly PmccActionId[],
  handlers: PmccActionHandlers
): { id: PmccActionId; label: string; testId: string; onClick: () => void }[]
```

`PositionDetailActions` renders `pmccButtons(pmccActionsFor(...), handlers)` for
`strategyType === 'PMCC'` in place of the inline JSX, after the existing `PhaseBadge`. The wheel
branch is untouched.

Labels and testids: see `data-model.md` § 4. Existing testids are kept verbatim; the new one is
`record-pmcc-assignment-btn`.

### For US-111

Supply `recordAssignment: () => openSheet(...)` in the page's `pmccHandlers`. Nothing else in
this module changes. Until then the button is absent and every AC clause that expects it is a
named `it.todo`.

## Error codes

None. The function is total over its input; an unknown phase returns `[]`. No IPC call is made
or added, so there is no `IpcResult` error, no log event and no user-facing failure message.

## Source

- AC "Header actions follow the position state" and the action clauses of scenarios 3, 6, 10, 11
  and 16 (OPT-24).
- Story Technical Notes: "Header action map is a pure function `pmccActionsFor(...)`". The input
  folds `shortExpired` into `short` and drops `status` (research ADR).
