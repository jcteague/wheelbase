# Data Model: US-122 — Review a PMCC screener match in the PMCC entry form

Renderer only. No table, migration, IPC schema or core-engine change. Everything below is view
state, a query-string payload, or a pure derivation over them.

## 1. The handoff payload

### `PmccPromoteSource` — what the Review trade click carries

From US-110's ranked candidate (`PmccScreenerCandidate`, i.e. `PmccScoredCandidate` over IPC):

| Field                                 | Type     | Source                                  |
| ------------------------------------- | -------- | --------------------------------------- |
| `ticker`                              | `string` | candidate                               |
| `long.strike`, `short.strike`         | `string` | leg, 4 dp from the engine (`'42.0000'`) |
| `long.expiration`, `short.expiration` | `string` | leg, `yyyy-MM-dd`                       |
| `long.mark`, `short.mark`             | `string` | leg, provider precision                 |
| `timestamp`                           | `string` | candidate: the newer leg's ISO instant  |

Plus the ticker's watchlist note (`string | null`), looked up by `WatchlistPage`.

### Query string (see `contracts/pmcc-promote-navigation.md`)

`promoted=1&strategy=PMCC&ticker=XLF&longStrike=42&longExpiration=2028-01-21&longMark=10.30`
`&shortStrike=53&shortExpiration=2026-10-23&shortMark=0.64&quotedAt=2026-09-18T14%3A42%3A15Z`
`[&thesis=…]`

### `PmccPromotedCandidate` — the parsed payload

```
{
  ticker: string
  long:  { strike: string; expiration: string; mark: string }
  short: { strike: string; expiration: string; mark: string }
  quotedAt: string
  thesis?: string
}
```

Validation (`parsePmccPromotedParams(search, today)` → `null` on any failure):

| Rule                                         | Implementation                                               |
| -------------------------------------------- | ------------------------------------------------------------ |
| `promoted === '1'` and `strategy === 'PMCC'` | early return                                                 |
| `ticker`                                     | `tickerSchema`                                               |
| strikes, marks                               | `positiveMoneySchema`                                        |
| expirations                                  | `isoDateSchema`, each **after** `today`                      |
| `quotedAt`                                   | `instantSchema` (exported from `lib/promote.ts`)             |
| `thesis`                                     | trimmed, 1–500 chars, optional (US-68's rule)                |
| short expires before long                    | `shortExpiresBeforeLeaps(short.expiration, long.expiration)` |
| short strike above long                      | `shortStrikeAboveLeaps(short.strike, long.strike)`           |

Normalisation in `buildPmccPromoteSearch`: strikes `new Decimal(s).toString()`; marks
`toDecimalPlaces(2, ROUND_HALF_UP).toFixed(2)`; thesis trimmed, omitted when empty.

## 2. The entry form in promoted mode

`PmccEntryForm` gains `promoted?: PmccPromotedCandidate`. With it, `defaultValues` are:

| Path                         | Value                                                                  |
| ---------------------------- | ---------------------------------------------------------------------- |
| `ticker`                     | `promoted.ticker`                                                      |
| `contracts`                  | `'1'`                                                                  |
| `long.contractId`            | `promotedContractId(promoted, 'long')` → `XLF280121C00042000`          |
| `long.strike`                | `new Decimal(strike).toFixed(2)` → `'42.00'`                           |
| `long.expiration`            | `'2028-01-21'`                                                         |
| `long.fillPrice`             | `promoted.long.mark` → `'10.30'`                                       |
| `long.fees`, `long.fillDate` | `EMPTY_PMCC_DEFAULTS(today)` (`'0.00'`, today)                         |
| `short.*`                    | same shape → `XLF261023C00053000`, `'53.00'`, `'2026-10-23'`, `'0.64'` |
| `thesis`                     | `promoted.thesis ?? ''`                                                |

View state: `step` starts at `'fills'`; the Advanced disclosure starts open.

Derived, never stored: `promotedLegs: Record<PmccLeg, boolean>` —
`watch(`${leg}.contractId`) === promotedContractId(promoted, leg)`.

## 3. Fresh quotes

`usePromotedSnapshots(symbols: string[])` → `PromotedSnapshots`:

| Query outcome                    | Per-leg value                       |
| -------------------------------- | ----------------------------------- |
| in flight                        | `'pending'`                         |
| rejected, or `unavailable: true` | `'failed'` (every leg)              |
| fulfilled, symbol present        | `{ mark: snapshot.mid, timestamp }` |
| fulfilled, symbol absent         | `'missing'`                         |

Wheel wrapper `usePromotedQuote` maps `'missing'` → `'failed'` (its current behaviour).

## 4. The banner state machine

Input (`PmccPromoteBannerInput`):

| Field              | Meaning                                                                                 |
| ------------------ | --------------------------------------------------------------------------------------- |
| `ticker`           | for the `missing` copy                                                                  |
| `legs`             | per leg: `promoted` (strike, expiration, mark), `fresh`, `currentFill`, `stillPromoted` |
| `marketDisplay`    | `MarketStatusDisplay` from `useMarketStatusDisplay`                                     |
| `promotedQuotedAt` | the screener's instant (what `offline`, `missing` and `stale` name)                     |

Only legs with `stillPromoted` take part ("active legs"). First match wins:

| #   | kind      | when                                                                   | carries                                                                                       | tone  |
| --- | --------- | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ----- |
| 0   | `none`    | no active leg                                                          | —                                                                                             | —     |
| 1   | `offline` | any active leg's fresh is `'failed'`                                   | `quotedAt`                                                                                    | gold  |
| 2   | `missing` | any active leg's fresh is `'missing'`                                  | `ticker`, missing legs (role, strike, expiration), `quotedAt`                                 | gold  |
| 3   | `stale`   | `marketDisplay` is `CLOSED` or `EXT`                                   | `quotedAt`, `session`                                                                         | gold  |
| 4   | `moved`   | any active leg's fresh mark `markMovedMaterially` vs its promoted mark | moved legs (role, promoted, fresh); `freshDebit` when both legs active and fresh, else `null` | gold  |
| 5   | `edited`  | any active leg's `isPremiumOverridden(currentFill, promoted.mark)`     | edited legs (role, entered, promoted)                                                         | green |
| 6   | `match`   | every active leg's fresh landed                                        | active legs (role, fresh mark)                                                                | green |
| 7   | `none`    | otherwise (re-fetch pending)                                           | —                                                                                             | —     |

`freshDebit`: `netDebit = freshLong − freshShort` (2 dp); `percentOfWidth = netDebit ÷
(promoted short strike − promoted long strike) × 100` (2 dp, `ROUND_HALF_UP`), `decimal.js`.

Strip instant (`pmccProvenanceInstant`): the newest `timestamp` among active legs' landed fresh
quotes; `promotedQuotedAt` when none landed.

### Copy (`pmccPromoteBannerMessage`) — every literal the tests assert

Leg names: `LEAPS` / `short call` in moved; `LEAPS` / `short` in match and edited (as the AC).

| kind                     | literal (XLF fixture)                                                                                                                                                                                                                            |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| offline                  | `Couldn't refresh quotes — showing screener snapshot from 10:42:15. Verify before recording.`                                                                                                                                                    |
| missing                  | `The $42.00 LEAPS expiring Jan 21, 2028 is no longer in XLF's chain — pre-filled from the 10:42:15 screener snapshot. Choose a contract or enter your fill manually.`                                                                            |
| missing (short)          | `The $53.00 short call expiring Oct 23, 2026 is no longer in XLF's chain — …` (same tail)                                                                                                                                                        |
| missing (both)           | assumed, see research.md: `The $42.00 LEAPS expiring Jan 21, 2028 and the $53.00 short call expiring Oct 23, 2026 are no longer in XLF's chain — pre-filled from the 10:42:15 screener snapshot. Choose contracts or enter your fills manually.` |
| stale CLOSED             | `Market closed — the pre-filled marks are stale after-hours snapshots (quoted 16:00:02). Verify before recording.`                                                                                                                               |
| stale EXT                | `Extended hours — options aren't trading, so the pre-filled marks are stale snapshots (quoted 16:00:02). Verify before recording.`                                                                                                               |
| moved (LEAPS)            | `Price moved: LEAPS quoted $10.30 → now $10.85 — net debit at fresh marks $10.21 (92.82% of width). Review before submitting.`                                                                                                                   |
| moved (short)            | `Price moved: short call quoted $0.64 → now $0.55 — net debit at fresh marks $9.75 (88.64% of width). Review before submitting.`                                                                                                                 |
| moved (both)             | `Price moved: LEAPS quoted $10.30 → now $10.85 · short call quoted $0.64 → now $0.55 — net debit at fresh marks $10.30 (93.64% of width). Review before submitting.`                                                                             |
| moved, `freshDebit` null | assumed: `Price moved: LEAPS quoted $10.30 → now $10.85. Review before submitting.`                                                                                                                                                              |
| edited                   | `Recording your entered prices, not the screener snapshot (LEAPS $10.40 vs $10.30).`; both legs joined with `·` (assumed)                                                                                                                        |
| match                    | `Fresh quotes LEAPS $10.60 · short $0.68 — no material move from the promoted marks.`; one active leg: `Fresh quotes LEAPS $10.30 — …` (assumed)                                                                                                 |

Money via `fmtMoney`; times via `fmtQuoteTime`; the missing expiration via `fmtLongDate`
(`Jan 21, 2028`).

## 5. Bench lens

`BenchGridLens` and `BenchDetailLens`: the PMCC variant gains
`onReview: (candidate: PmccScreenerCandidate) => void`. `MatchingDiagonalCard` gains the same prop
and renders `Review trade →` (`data-testid="bench-review-<ticker>"`), styled as `MatchingPutCard`'s.

## 6. Test literals

| Fixture             | Value                                                                                                              |
| ------------------- | ------------------------------------------------------------------------------------------------------------------ |
| unit `today`        | `'2026-09-18'`                                                                                                     |
| LEAPS               | `$42.00`, `2028-01-21`, mark `10.30`, bid `10.15`, ask `10.45`, Δ `0.81`, `XLF280121C00042000`                     |
| short               | `$53.00`, `2026-10-23`, mark `0.64`, bid `0.62`, ask `0.66`, Δ `0.29`, `XLF261023C00053000`                        |
| replacement short   | `$54.00`, `2026-10-23`, Δ `0.26`, bid `0.46`, ask `0.50`, mid `0.48`, `XLF261023C00054000`                         |
| screener `quotedAt` | `2026-09-18T14:42:15Z` (renders `10:42:15` ET in the unit tests that pin `TZ`; e2e uses `QUOTE_TIMESTAMP` helpers) |
| fresh instant       | `2026-09-18T14:58:40Z` → `10:58:40`                                                                                |
| tab labels          | `Jan 21 '28 $42`, `Oct 23 '26 $53`, `Oct 23 '26 $54`                                                               |
| Fills hints         | `mid 10.30 · Δ 0.81`, `mid 0.64 · Δ 0.29`                                                                          |
| cash flows          | `$1,030.00`, `$64.00`, `$0.00`, `$966.00`, `$11.00`, `87.82%`; edited `$1,040.00`, `$976.00`, `88.73%`             |

Note: `fmtQuoteTime` formats in the host zone (`format(parseISO(…))`), as US-68 shipped. Unit
tests follow `PromoteProvenance.test.tsx`'s existing approach; do not change the formatter here.

## Type Design

| Type                               | File                                               | Construct                                                                                                                                                                                 | What it buys                                                                                                                                                                        |
| ---------------------------------- | -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PmccPromoteSource`                | `lib/pmcc-promote.ts`                              | `Pick<PmccScreenerCandidate, 'ticker' \| 'timestamp'> & { long: LegSource; short: LegSource }` with `LegSource = Pick<PmccScreenerCandidate['long'], 'strike' \| 'expiration' \| 'mark'>` | Derived from the IPC candidate: a renamed screener field breaks the codec at compile time; tests build it from a literal, not a 20-field fixture (US-68's `PromoteSource` pattern). |
| `PmccPromotedCandidate`            | `lib/pmcc-promote.ts`                              | `z.output<typeof pmccPromotedParamsSchema>`; the schema validates the flat params and `.transform`s them into the nested `{ long, short }` shape                                          | Type and validation cannot drift; the flat-to-nested mapping lives in one place.                                                                                                    |
| `PromotedLegQuote`                 | `hooks/usePromotedQuote.ts`                        | union `'pending' \| 'failed' \| 'missing' \| FreshQuote` (`FreshQuote = { mark: string; timestamp: string }`)                                                                             | Extends US-68's `PromotedQuote` by one literal; `PromotedQuote` becomes `Exclude<PromotedLegQuote, 'missing'>` so the wheel type is derived, not copied.                            |
| `PromotedSnapshots`                | `hooks/usePromotedQuote.ts`                        | `Readonly<Record<string, PromotedLegQuote>>` keyed by OCC symbol                                                                                                                          | Plain type.                                                                                                                                                                         |
| `PmccPromoteBanner`                | `lib/pmcc-promote.ts`                              | discriminated union on `kind`; `moved`, `edited`, `match` and `missing` hold `NonEmpty<T>` (`readonly [T, ...T[]]`) leg lists; `moved.freshDebit: FreshDebit \| null`                     | A `moved` or `match` banner with no legs is unrepresentable, so `pmccPromoteBannerMessage` never formats an empty list.                                                             |
| `PromoteBannerKind`                | `components/PromotedQuoteNotice.tsx`               | `Exclude<(PromoteBanner \| PmccPromoteBanner)['kind'], 'none'>`; `TONE: Record<PromoteBannerKind, 'warning' \| 'success'>`                                                                | Derived from both unions: adding a banner kind without a tone fails to compile.                                                                                                     |
| `PmccLeg`                          | `lib/pmcc-entry-steps.ts` (existing)               | reused `'long' \| 'short'`                                                                                                                                                                | Same leg key as the form paths, so `promotedContractId(promoted, leg)` and `${leg}.contractId` agree.                                                                               |
| `BenchGridLens`, `BenchDetailLens` | `components/BenchGrid.tsx`, `BenchDetailMatch.tsx` | existing discriminated unions on `strategy`; the PMCC member gains `onReview: (c: PmccScreenerCandidate) => void`                                                                         | Keeps a PMCC handler from receiving a put (and vice versa) with no cast.                                                                                                            |
| `PmccEntryFormProps.promoted`      | `components/PmccEntryForm.tsx`                     | optional `PmccPromotedCandidate`                                                                                                                                                          | Plain optional prop.                                                                                                                                                                |
