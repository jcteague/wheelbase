# Contract: positions:roll-cc

## Purpose

Rolls the open covered call (buy-to-close it, sell-to-open a replacement) as a linked
`ROLL_FROM` / `ROLL_TO` pair. US-127 adds a fill-date window: not before the open call was sold,
not after it expired, not in the future.

## Request

```typescript
// src/main/schemas.ts — fillDate tightened to an ISO day (was z.string().optional())
export const RollCcPayloadSchema = RollPayloadBaseSchema.extend({
  fillDate: IsoDateSchema.optional() // blank → the injected Eastern today
})
// { positionId, costToClosePerContract: number > 0, newPremiumPerContract: number > 0,
//   newExpiration: 'YYYY-MM-DD', newStrike?: number > 0, fillDate?: 'YYYY-MM-DD' }
```

## Response (success)

```typescript
// Unchanged
type RollCcResult = RollResultBase<'CC_OPEN'>
// { position: { id, ticker, phase: 'CC_OPEN', status: 'ACTIVE' },
//   rollFromLeg, rollToLeg, rollChainId, costBasisSnapshot }
```

## Error codes

New in US-127:

| field      | code                               | message                                                                                              |
| ---------- | ---------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `fillDate` | `invalid_format` (Zod regex issue) | `Must be a valid date (YYYY-MM-DD)`                                                                  |
| `__root__` | `no_open_covered_call`             | `No open covered call on this position`                                                              |
| `fillDate` | `close_date_before_open`           | `Fill date cannot be before the call being rolled was sold (YYYY-MM-DD)` — the open call's fill date |
| `fillDate` | `close_date_after_expiration`      | `Fill date cannot be after the call being rolled expired (YYYY-MM-DD)` — the open call's expiration  |
| `fillDate` | `cannot_be_future`                 | `Fill date cannot be in the future`                                                                  |

Unchanged: `__root__`/`not_found`, `__root__`/`no_active_leg`, `__phase__`/`invalid_phase`,
`newExpiration`/`must_be_on_or_after_current`, `__roll__`/`no_change`,
`costToClosePerContract`/`must_be_positive`, `newPremiumPerContract`/`must_be_positive`,
`__root__`/`no_snapshot`, `__root__`/`no_assign_leg`, `__root__`/`internal_error`.

Order: phase → open call → fill-date window (before → after expiration → future) → new expiration →
no change → money. The renderer runs the fill-date window itself (`ccRollFillDateIssues`) and
shows the same message on its Fill Date field.

## Source

- Handler: `src/main/ipc/positions.ts` — `(db, id, payload) => rollCcPosition(db, id, payload, { today: easternToday() })`
- Service: `src/main/services/roll-cc-position.ts`
- Engine: `src/main/core/lifecycle.ts` `rollCc`; rule `src/main/core/fill-date-window.ts` `ccRollFillDateIssues`
