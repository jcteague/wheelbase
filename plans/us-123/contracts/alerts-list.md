# Contract: alerts:list

## Purpose

Return every open alert **of an active position**, enriched with its position's ticker,
phase and rule code, sorted for the Management Queue. US-123 adds the active-position filter
and a new possible `ruleCode`, `'NO_SHORT_OPEN'`.

## Request

```typescript
// No payload.
window.api.alerts.list()
```

## Response (success)

```typescript
{
  ok: true
  items: Array<{
    alertId: string
    positionId: string
    ticker: string
    phase: WheelPhase // 'PMCC_OPEN' for a NO_SHORT_OPEN row
    ruleCode: RuleCode // NEW VALUE (US-123): 'NO_SHORT_OPEN'
    urgency: 'high' | 'medium' | 'low' // 'medium' for NO_SHORT_OPEN
    summary: string // e.g. 'No short call open — the XYZ $80.00 LEAPS is uncovered.'
    quickAction: string // 'Review position'
    triggeredAt: string
  }>
}
// Shape unchanged. Ordering unchanged: urgency high → medium → low, then triggered_at ASC.
// CHANGED (US-123): only alerts whose position has status = 'ACTIVE' are returned
//   (SQL: `WHERE a.status = 'open' AND p.status = 'ACTIVE'`). An open alert of a position
//   closed since the last evaluation run (US-120 close, wheel call-away, CSP/CC close,
//   US-111 closing settlement) is no longer listed; the next run resolves the row itself.
```

Renderer use: `ManagementQueueRow` labels a `PMCC_OPEN` row's badge from
`RULE_LEG[item.ruleCode]` (`src/main/core/alerts.ts`): `NO_SHORT_OPEN` and
`PMCC_LEAPS_ROLL_WINDOW` → `PMCC · LEAPS`; every other code → `PMCC · short call`.

## Error codes

| field      | code             | message                                                                       |
| ---------- | ---------------- | ----------------------------------------------------------------------------- |
| `__root__` | `internal_error` | Standard `handleIpcCall` envelope only — no story-specific validation errors. |

## Source

- Handler: `src/main/ipc/alerts.ts` (unchanged)
- Service: `src/main/services/alerts.ts` — `listManagementQueue` (status filter)
- Types: `src/main/schemas.ts` `ManagementQueueItem` (unchanged); `RuleCode`, `RULE_LEG` in
  `src/main/core/alerts.ts`
