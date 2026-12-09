# Contract: positions:list

## Purpose

Return every position as a list row, in list order. US-123 changes **only the order** of an
active PMCC with no open short call: it sorts as if its DTE were 0. No field changes.

## Request

```typescript
// No payload.
window.api.listPositions()
```

## Response (success)

```typescript
// Unchanged shape: PositionListItem[] (WheelListItem | PmccListItem), not wrapped by
// handleIpcCall (as before US-123).
PositionListItem[]

// Order (src/main/core/position-order.ts, sortPositionsByDte — ascending key, null last, stable):
//   wheel row                              → item.dte
//   PMCC with ≥ 1 SHORT in pmcc.legs       → nearest SHORT dte (pmccNextDecisionDte)
//   ACTIVE PMCC with no SHORT in pmcc.legs → 0  (NO_SHORT_ORDER_DTE)   ← CHANGED (US-123)
//   CLOSED PMCC with no SHORT              → nearest LONG dte (unchanged)
// The key is independent of any alert or dismissal.
// A no-short PMCC row's own data is unchanged: pmcc.legs = [{ side: 'LONG', dte: <LEAPS DTE>, … }].
```

The renderer's `insertPositionListItem` (`src/renderer/src/lib/position-list-items.ts`) uses
the same comparator, so an optimistic insert lands where the next fetch would put it.

## Error codes

| field      | code             | message                                                                                                        |
| ---------- | ---------------- | -------------------------------------------------------------------------------------------------------------- |
| `__root__` | `internal_error` | No story-specific validation errors. `positions:list` is not wrapped by `handleIpcCall` (unchanged by US-123). |

## Source

- Handler: `src/main/ipc/positions.ts` (unchanged)
- Service: `src/main/services/list-positions.ts` — `listPositions` (unchanged; calls `sortPositionsByDte`)
- Engine: `src/main/core/position-order.ts` — `PositionOrderInput.status`, `NO_SHORT_ORDER_DTE`, `orderDte`
