# Contract: pmcc-promote-navigation (hash query string)

> **Not an IPC handler.** US-122 adds no IPC surface. This is the cross-page contract between
> `WatchlistPage` (producer, PMCC lens) and `NewPositionSheet` → `PmccEntryForm` (consumer),
> carried on the wouter hash route per the wouter-hash-routing-query-prefill ADR. It extends US-68's
> `promote-navigation` contract with a `strategy=PMCC` discriminator; without `strategy` the
> payload is US-68's wheel payload, unchanged.

## Purpose

Carry one PMCC screener diagonal (both legs, the quote instant and an optional watchlist-note
thesis) into the PMCC entry form as one-shot, editable defaults.

## Request

Produced by `buildPmccPromoteSearch(candidate, note?)` in `src/renderer/src/lib/pmcc-promote.ts`:

```typescript
// #/new?promoted=1&strategy=PMCC&ticker=XLF
//       &longStrike=42&longExpiration=2028-01-21&longMark=10.30
//       &shortStrike=53&shortExpiration=2026-10-23&shortMark=0.64
//       &quotedAt=2026-09-18T14%3A42%3A15Z[&thesis=<encoded>]

type PmccPromoteSearchParams = {
  promoted: '1'
  strategy: 'PMCC' // absent → US-68 wheel payload
  ticker: string
  longStrike: string // Decimal-normalised ('42.0000' → '42')
  longExpiration: string // YYYY-MM-DD
  longMark: string // 2 dp, ROUND_HALF_UP ('10.30')
  shortStrike: string
  shortExpiration: string
  shortMark: string
  quotedAt: string // ISO instant: the candidate's timestamp (newer leg)
  thesis?: string // watchlist note, trimmed; omitted when empty
}
```

## Response (success)

`parsePmccPromotedParams(search, today)` returns:

```typescript
type PmccPromotedCandidate = {
  ticker: string
  long: { strike: string; expiration: string; mark: string }
  short: { strike: string; expiration: string; mark: string }
  quotedAt: string
  thesis?: string
}
// or null — not a PMCC promote, or the params failed validation
```

## Error codes

| field    | code | message                                                                                                                                                                                                                                                                                                                                                                                                              |
| -------- | ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| _(none)_ | —    | No IPC envelope applies. `parsePmccPromotedParams` returns `null` when any field is missing or malformed, either expiration is on or before `today`, the short does not expire before the long, or the short strike is not above the long. The sheet then opens plain, honouring `strategy=PMCC` and `ticker` individually. The query is cleared either way, keyed off the raw `promoted` param (US-68's leak rule). |

## Source

- Producer: `src/renderer/src/pages/WatchlistPage.tsx` (`handlePmccReview` →
  `navigate('/new?' + buildPmccPromoteSearch(candidate, note))`), raised by
  `MatchingDiagonalCard`'s `Review trade →`.
- Codec: `src/renderer/src/lib/pmcc-promote.ts`.
- Consumer: `src/renderer/src/components/NewPositionSheet.tsx` → `PmccEntryForm` `promoted` and
  `defaultTicker` props.
