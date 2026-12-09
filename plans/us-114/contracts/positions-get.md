# Contract: positions:get (amended by US-114)

## Purpose

Return one position with its legs, snapshots and PMCC fields, plus (new in US-114) the
underlying's assessed IV rank pair and its stored next earnings date, as display-only context
for the PMCC Roll Short Call sheet.

## Request

```typescript
// Unchanged — src/main/schemas.ts
export const GetPositionPayloadSchema = z.object({ positionId: PositionIdSchema })
```

## Response (success)

```typescript
{
  ok: true
  // …every existing PositionDetailResult field, byte-for-byte unchanged:
  // position, activeLeg, costBasisSnapshot, legs, allSnapshots, initialNetDebit,
  // pmccLedger, pmccOpenLegs, pmccShortRetiredOn, pmccTimeline

  /** [US-114] Exactly one half is non-null. Present for every strategy. */
  ivr:
    | {
        ivRank: {
          value: string | null // integer rank ('62'); null = flat 52-week window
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

  /** [US-114] Stored next print on or after Eastern today; null when unknown. Never fetched. */
  nextEarnings: string | null // 'YYYY-MM-DD'
}
```

Both fields are read from the store only (`iv30` series, `trading_session`, `earnings_date`). The
handler never calls a provider. A degraded read (no cached calendar, a failed series or earnings
read) yields `ivr.ivRank: null` and/or `nextEarnings: null`. It never produces an error envelope.

## Error codes

| field      | code             | message                          |
| ---------- | ---------------- | -------------------------------- |
| `__root__` | `not_found`      | `Position not found` (unchanged) |
| `__root__` | `internal_error` | standard envelope (unchanged)    |

US-114 adds no validation error. The IVR and earnings reads degrade instead of failing.

## Logging

- DEBUG `position_ivr_joined { positionId, ticker, state, absence }`
- DEBUG `position_next_earnings_store_read { positionId, ticker, nextEarnings }`
- WARN is left to the degrading reads themselves: `readTradingCalendar` ("Trading calendar has
  never been fetched…" / "…does not cover today…"), `ivr_assessment_series_read_failed`,
  `ivr_assessment_unreadable_reading` and `earnings_date_read_failed`.

## Source

- Handler: `src/main/ipc/positions.ts` (`positions:get`; deps gain `runState`)
- Service: `src/main/services/get-position.ts` (`getPositionDetail`)
- Reads: `src/main/services/iv-rank-lookup.ts` (`readIvRankLookup`, `lookupOf`),
  `src/main/services/trading-calendar-store.ts` (`readTradingCalendar`),
  `src/main/services/earnings-dates.ts` (`readStoredNextEarnings`, new `readStoredLastEarnings`)
