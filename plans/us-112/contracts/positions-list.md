# Contract: positions:list (amended)

## Purpose

Returns every position as a dashboard list item; this story adds the underlying's
freshness-assessed IV rank pair to each item so the PMCC card can render it without a second call.

## Request

```typescript
// No payload. Unchanged.
```

## Response (success)

```typescript
// PositionListItem[] — every existing field unchanged, plus on every item (wheel and PMCC):
{
  // …
  ivr:
    | {
        ivRank: {
          value: string | null     // integer rank ('62'); null when the 52-week window is flat
          percentile: string
          low: string              // 52-week IV30 low, 4 dp
          high: string             // 52-week IV30 high, 4 dp
          observedAt: string       // ISO instant of the anchor session's close
          ageTradingDays: number   // completed sessions since observation
          state: 'fresh' | 'aging' | 'stale' | 'expired' | 'predates_earnings'
        }
        ivRankAbsence: null
      }
    | {
        ivRank: null
        ivRankAbsence:
          | { reason: 'pending' | 'no_market_data' | 'failed' | 'not_collected' }
          | { reason: 'insufficient_history'; coverage: number; window: number; required: number }
      }
}
```

The type is the existing `IvRankPair` (`src/main/services/iv-rank-lookup.ts`), the same pair
`positions:get` carries as `ivr` since US-114 and the bench rows carry since US-121. It is read
store-only, once per distinct ticker, with `now` and the app's shared `IvRunState` from the
handler, the cached trading calendar and `readStoredLastEarnings`. The wheel card ignores it
until US-88.

## Error codes

| field | code | message                                                                                                                                                                                                                                                    |
| ----- | ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| —     | —    | No story-specific errors. `positions:list` is not wrapped in `handleIpcCall` and its shape is unchanged apart from `ivr`. The IVR join never fails the list: each store read degrades to "unknown" and logs its own WARN, and `ivr` reads `not_collected`. |

## Push event (existing, new consumer)

`ivr:snapshot-updated` `{ ticker }` — emitted after an on-demand collection (US-100).
`useIvrSnapshotUpdates` already invalidates `['positions']` (US-114); this story mounts the hook on
`PositionsListPage`, so a reading that lands out of band refreshes the card.

## Source

- Handler: `src/main/ipc/positions.ts` — `positions:list` now passes
  `{ now: getCurrentDate(), runState }` (`runState` is already a `registerPositionsHandlers` option).
- Service: `src/main/services/list-positions.ts` (`listPositions`, `readPmccListItem`, `ListIvrRead`)
- Reused: `src/main/services/iv-rank-lookup.ts` (`readIvRankLookup`, `lookupOf`),
  `src/main/services/earnings-dates.ts` (`readStoredLastEarnings`),
  `src/main/services/trading-calendar-store.ts` (`readTradingCalendar`)
- Types: `src/main/schemas.ts` (`PositionListItemBase.ivr`); `src/preload/index.d.ts` and
  `src/renderer/src/api/positions.ts` import it.
