# Contract: positions:list (amended by US-112)

## Purpose

Return every position as a list item for the dashboard, plus (new in US-112) the underlying's IV
rank pair on every item, so the PMCC card can show the reading and read it for the short call and
the LEAPS. Wheel items carry the pair too; the wheel card does not render it (US-88 does).

The same item shape is returned as `listItem` by `positions:create-pmcc`, which the renderer
inserts into the cached list without a refetch.

## Request

```typescript
// Unchanged: positions:list takes no payload.
window.api.listPositions(): Promise<PositionListItem[]>
```

## Response (success)

`positions:list` is not wrapped in an envelope; it returns the array directly (unchanged).

```typescript
type PositionListItem = WheelListItem | PmccListItem

interface PositionListItemBase {
  // …every existing field, unchanged:
  // id, ticker, status, premiumCollected, effectiveCostBasis, profitTargetPercent, nextEarnings

  /** [US-112] Exactly one half is non-null. Present on every item, wheel and PMCC, open and
   *  closed. The same shape as positions:get's `ivr` (US-114). */
  ivr:
    | {
        ivRank: {
          value: string | null // whole-number rank ('62'); null = flat 52-week window
          percentile: string
          low: string // 4 dp
          high: string // 4 dp
          observedAt: string // ISO instant of the anchor session's close
          ageTradingDays: number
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

The pair is read from the store only (`iv30` series, `trading_session`, `earnings_date`), once per
call for all distinct tickers. `pending`, `no_market_data` and `failed` come from the app's shared
in-memory `IvRunState`. The handler never calls a provider.

Example item (XYZ PMCC, story Background):

```json
{
  "id": "…",
  "ticker": "XYZ",
  "status": "ACTIVE",
  "strategyType": "PMCC",
  "nextEarnings": null,
  "ivr": {
    "ivRank": {
      "value": "62",
      "percentile": "…",
      "low": "0.2000",
      "high": "0.6000",
      "observedAt": "2026-11-05T21:00:00.000Z",
      "ageTradingDays": 1,
      "state": "fresh"
    },
    "ivRankAbsence": null
  }
}
```

## Error codes

| field | code | message |
| --- | --- | --- |
| — | — | `positions:list` has no payload and no error envelope (unchanged). |

US-112 adds no error. A degraded IVR read (no cached calendar, a failed series read, a failed
earnings read) yields `ivr.ivRank: null` with an absence on the affected items. It never fails the
list.

## Logging

- DEBUG `list_positions_ivr_joined { tickers, readings, absences }` (new)
- DEBUG `list_positions_earnings_joined`, `list_positions_query_start`,
  `list_positions_query_complete`; INFO `positions_listed` (unchanged)
- WARN is left to the degrading reads themselves: `readTradingCalendar` ("Trading calendar has
  never been fetched; IVR freshness is unavailable" / "…does not cover today…"),
  `ivr_assessment_series_read_failed`, `ivr_assessment_unreadable_reading`,
  `earnings_date_read_failed`. One list read logs the calendar WARN once, however many tickers.

## Source

- Handler: `src/main/ipc/positions.ts` (`positions:list`: `listPositions(db, { now: getCurrentDate(), runState })`; `positions:create-pmcc` passes `{ today, now, runState }`)
- Service: `src/main/services/list-positions.ts` (`listPositions`, `readPmccListItem`, private `toListItems`)
- Read: `src/main/services/stored-iv-ranks.ts` (new `readStoredIvRankPairs`), over
  `src/main/services/iv-rank-lookup.ts` (`readIvRankLookup`, `lookupOf`),
  `src/main/services/trading-calendar-store.ts` (`readTradingCalendar`),
  `src/main/services/earnings-dates.ts` (`readStoredLastEarnings`, `readStoredNextEarnings`)
- Type: `src/main/schemas.ts` (`PositionListItemBase`)
