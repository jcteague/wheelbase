# US-122: Promote a matching diagonal to the PMCC entry form

<!-- generated:from us-122 -->

## Summary

The PMCC lens's `Matching diagonal` card gains a `Review trade →` action. It hands the diagonal to
the New position sheet in PMCC mode ([US-101](./us-101-open-pmcc-position.md)). The sheet opens on
[US-129](./us-129-pmcc-entry-steps.md)'s `3 · Fills` step with both legs set as ladder picks. Both
fills are pre-filled from the promoted marks, `Contracts per leg` is 1, and the thesis comes from
the ticker's [watchlist note](./us-63-manage-watchlist.md). Story: Linear OPT-28 (Epic 09).

As with [US-68](./us-68-promote-result-to-new-wheel.md), a promote never records anything on its
own. A one-shot re-quote of both contracts feeds the provenance strip and a single per-leg banner
(`offline > missing > stale > moved > edited > match`). Nothing is written until `Record PMCC`, and
US-101's validation and US-129's steps are unchanged. A handoff that fails validation opens a plain
PMCC entry with only the ticker. Either way the query is removed from the URL on mount. The wheel
promote path is unchanged.

Renderer only: no table, migration, IPC schema or core-engine change.

## Acceptance criteria

The verbatim Gherkin lives in Linear OPT-28 (14 scenarios with outline rows). All are covered by
`e2e/pmcc-promote-to-trade.spec.ts` (19 tests). Background: XLF, LEAPS $42 expiring Jan 21 '28 at
mark 10.30, short $53 expiring Oct 23 '26 at mark 0.64.

1. **The matching-diagonal card offers Review trade.** In the PMCC lens with XLF selected,
   `bench-review-XLF` reads `Review trade →`. The Wheel lens's Matching put card keeps its own.
2. **Review trade pre-fills the PMCC entry form.** The PMCC toggle is pressed and `3 · Fills` is
   current. The strip reads `⊞ Promoted from Screener · PMCC` and `Quoted <time>`. Ticker `XLF`,
   Contracts `1`, tabs `1 · LEAPS · Jan 21 '28 $42` and `2 · Short call · Oct 23 '26 $53`, fills
   `10.30` / `0.64` with hints `mid 10.30 · Δ 0.81` / `mid 0.64 · Δ 0.29`, the thesis from the
   note, and `Filled today · $0.00 fees`. The pick steps open on the promoted expiration with the
   promoted strike row pressed.
3. **Opening cash flows come from the pre-filled fills:** `$1,030.00`, `$64.00`, `$0.00`, net debit
   `$966.00`, strike width `$11.00`, debit / width `87.82%`.
4. **Review trade never records a position.** No `positions` row is written, and closing the sheet
   records nothing (see Open questions on where it returns).
5. **Fresh quotes are shown for both legs.** At 10.60 / 0.68 the hints and strip update, the fills
   stay `10.30` / `0.64`, and a green `match` banner shows.
6. **Warn when a leg's mark moved materially** (LEAPS; short; both). Gold banner, fills unchanged,
   `Record PMCC` enabled.
7. **Warn when the market is not open** (CLOSED; EXT). Stale banner with the screener time.
8. **The form still works when fresh quotes cannot be fetched.** Offline banner, every promoted
   value present, no `mid ·` hints, `Record PMCC` enabled.
9. **A promoted contract the chain no longer lists is flagged, not blocked.** Missing banner; the
   leg keeps its tab label and fill.
10. **Editing a pre-filled fill recomputes the cash flows and is what gets recorded.** `10.40` gives
    `$1,040.00`, `$976.00`, `88.73%`, the edited banner, and a recorded LEAPS `fill_price` of
    `10.40`.
11. **Replacing a promoted contract drops its promoted mark.** Tapping `$54.00` fills the new
    contract's mid (`0.48`) and the banner no longer names the short.
12. **US-101 validation still runs on a promoted entry** (empty LEAPS fill; short expiring on the
    LEAPS expiration routes back to `2 · Short call` with its error).
13. **A malformed or expired handoff opens a plain PMCC entry** (missing fields; expired short;
    short after the LEAPS). PMCC toggle pressed, `1 · LEAPS` current, Ticker `XLF`, empty fills, no
    strip or banner. The query is cleared, so a later plain `#/new` opens Standard and empty.
14. **The wheel's Review trade path is unchanged.** `promote-to-trade.spec.ts` runs unmodified.

## What was built

### The codec

`src/renderer/src/lib/pmcc-promote.ts` holds the PMCC promote logic, I/O-free:
`buildPmccPromoteSearch` / `parsePmccPromotedParams` (a Zod-validated `URLSearchParams` codec),
`promotedContractId`, `promotedPmccDefaults`, the banner state machine `derivePmccPromoteBanner`,
`freshDebit`, `pmccProvenanceInstant`, and all banner copy in `pmccPromoteBannerMessage`. It reuses
US-68's `markMovedMaterially` and `isPremiumOverridden`. The wheel codec in `lib/promote.ts` is
unchanged; that module only gains exports (`instantSchema`, `promotedThesisSchema`) and the shared
quote types (`FreshQuote`, `PromotedLegQuote`, `PromotedSnapshots`, `PromotedQuote`).

The parser rejects a pair that US-101 would reject: both expirations must be after `today`
(`marketToday()`), the short must expire before the LEAPS (`shortExpiresBeforeLeaps`) and its
strike must be above the LEAPS (`shortStrikeAboveLeaps`). Both predicates come from
`src/main/core/pmcc-rules.ts`, so the codec cannot disagree with the form's validation.

### The entry point

`MatchingDiagonalCard` (and the PMCC members of `BenchDetailLens` / `BenchGridLens`) take an
`onReview(candidate)` callback and render `Review trade →` as `bench-review-<ticker>`.
`WatchlistPage.handlePmccReview` looks up the note through `noteFor(ticker)` (shared with the wheel
handler) and navigates to `#/new?` plus the encoded search.

### The sheet

`NewPositionSheet` reads the handoff once through `readHandoff(search)`, which returns a union on
`strategy`: each strategy carries only its own promoted payload. `strategy=PMCC` sets the initial
toggle to PMCC, and `PmccEntryForm` now receives `defaultTicker` (before this story only
`NewWheelForm` did) and `promoted`. On mount the sheet strips the handoff query from both
`location.search` and `location.hash`, keyed off the raw `promoted` param as in US-68.

### Promoted mode on the PMCC form

With `promoted` set, `PmccEntryForm`'s `defaultValues` come from `promotedPmccDefaults(promoted,
today)`: per leg the `contractId` (rebuilt with `buildOccSymbol`), strike, expiration and the
promoted mark as fill, plus ticker, `contracts: '1'` and thesis. `step` starts at `'fills'`. Fees and
fill dates keep the plain defaults. Because each leg looks exactly like a ladder pick,
`usePmccLegChain` holds that contract's quote, the ladder opens on the promoted row, and US-129's
step reachability already allows Fills. The Advanced disclosure opens only when a thesis was
promoted.

A leg is "still promoted" while its `contractId` equals `promotedContractId(promoted, leg)`. While
it is, its fill row carries US-68's `from screener — editable` hint (`PmccLegFill` gained a `hint`
prop). A re-pick, `Not listed?`, `Pick from the chain` or a ticker edit each clear or change the
`contractId`, so the leg stops being promoted without any stored flag.

### Fresh quotes and the banner

`usePromotedSnapshots({ long, short })` in `hooks/usePromotedQuote.ts` runs one TanStack query over the
existing `getOptionSnapshots` IPC for both legs, under `marketDataQueryKeys.promotedQuotes(symbols)`
with US-68's one-shot settings (no polling, no retry, no focus refetch). Both it and the wheel's
`usePromotedQuote` call a private `useOneShotSnapshots`; the wheel keeps its own cache key.

`usePmccPromoteBanner` joins the snapshots with `useMarketStatusDisplay` and returns `{ banner,
quotedAt }`. `PmccPromotedChrome` renders the strip (`PromoteProvenance` with `strategy="PMCC"`)
and the banner (`PromotedQuoteNotice`). It mounts only when promoted, so the plain form never
starts the market-status poll.

The banner reads the one-shot snapshot. The Fills `mid · Δ` hint still reads US-129's polled chain.

### End-to-end verification

`e2e/pmcc-promote-to-trade.spec.ts` covers every scenario at `E2E_NOW` 2027-07-14
([US-128](./us-128-one-clock-for-today-and-dte.md)), deriving all dates from US-110's offsets
(`LEAPS_FAR_OFFSET` 490, `SHORT_OFFSET` 35). Malformed examples use offsets too, so they fail the
codec for the intended reason. US-110's assertion of _no_ `bench-review-XLF` in
`pmcc-screener.spec.ts` is the only existing assertion flipped. US-113's IV term-structure block
still renders on the promoted Fills step, and its spec passes unmodified.

### Decisions after review (2026-12-27)

- **Closing returns to the page the sheet was opened from**, the watchlist or the positions list.
  Closing a review (×, Escape, the scrim or Cancel) navigates to `/watchlist` with
  `{ strategy, ticker }` as the history entry's state. `WatchlistPage` reads it on mount
  (`readBenchFocus`), so the bench reopens on the same lens with the stock still selected. This
  covers the wheel promote too. A sheet opened from any other page closes to the positions list.
  Recording a PMCC still lands on the positions list, where its confirmation banner is.
- **The strip hides with the last promoted leg.** `PmccPromotedChrome` is mounted only while at
  least one leg still holds its promoted contract.
- **A note over 500 characters is cut to 500** by `promotedThesisSchema`, for both strategies, so it
  no longer fails the handoff. US-134 (OPT-37) removes the limit.
- **Quote times are New York's.** `fmtQuoteTime` formats in `America/New_York` on every host zone,
  including the wheel's strip and banners and the bench's stale caption.
- **Banner copy the AC does not spell out** was accepted as built: both legs missing, both edited, a
  match on one leg, and the moved copy without the net-debit clause.

### Open questions

- A `#/new?strategy=PMCC&ticker=XLF` link without `promoted=1` is not consumed on mount.

## Architecture decisions

- **A promoted entry is a ready-made ladder pick that opens on Fills.** Seeding `contractId` makes
  each leg exactly what a ladder tap would make, so the Fills hint, the pressed ladder row and step
  reachability all follow from US-129 with no new step logic. Rejected: seeding manual legs (no
  hint, pick steps open in manual mode); opening on `1 · LEAPS` (contradicts US-129 and the AC).
- **"Still promoted" is derived from the leg's contract, not stored.** Every way of replacing a
  contract already changes `contractId`. A stored flag would need a writer in four places, and
  `onPicked` also fires on a same-row re-pick.
- **A re-pick fills in the new contract's mid.** US-129's `select()` runs unchanged (its ADR "A pick
  fills in the mid"), so a promoted mark never survives under a different strike. OPT-28's scenario
  was updated to match on 2026-12-11. Rejected: clearing the fill only on a promoted re-pick.
- **PMCC promote lives beside US-68's, not inside its functions.** The wheel codec and banner had to
  stay byte-for-byte unchanged, and the PMCC banner differs in shape (per-leg lists, a `missing`
  kind, plural copy). Rejected: widening `derivePromoteBanner`'s input. Shared quote types live in
  `lib/promote.ts`, not the hook module, so pure libs do not import from hooks.
- **One one-shot snapshot query for both legs; `missing` is per leg.** One request means one
  outcome for an outage, and "missing" is only distinguishable from "outage" when the provider
  answered. Rejected: two `usePromotedQuote` calls that could disagree.
- **The banner reads the one-shot snapshot; the Fills hint reads the polled chain.** The banner is a
  point-in-time confirmation (US-68), and the hint is US-129's live reference. Feeding the banner
  from the chain would misreport an out-of-band promoted contract as missing, because the chain is
  filtered to the entry presets' DTE and delta windows.
- **The codec rejects pairs US-101 would reject,** using the same pure `pmcc-rules` predicates. It
  carries strike and expiration, not `contractId`, because the form needs them anyway.
- **Consume-on-mount also strips a query inside the hash.** OPT-28 opens `#/new?promoted=1…`, which
  places the query in `location.hash`; US-68's clear kept the hash verbatim. See
  [wouter-hash-routing-query-prefill](../architecture/02-adrs/wouter-hash-routing-query-prefill.md).
- **One banner slot for both strategies.** `PromotedQuoteNotice` takes the banner and its copy function;
  `PromoteBannerKind` is derived from both banner unions, and `TONE` gains `missing: 'warning'`, so a
  new kind without a tone fails to compile. Each chrome passes its own copy.
- **No property tests, mutation run or logging.** This is a renderer lib, not a `src/main/core/`
  engine, and nothing in the main process changes.

## Contracts touched

No IPC, preload, Zod or database contract was added or changed
([contracts/ipc-handlers.md](../contracts/ipc-handlers.md) is unaffected). The fresh quotes use the
existing `market-data:optionSnapshots` channel ([market data](../domain/market-data.md)).

**pmcc-promote-navigation** (hash query string, produced by `WatchlistPage`, consumed by
`NewPositionSheet`):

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
  longMark: string // 2 dp, ROUND_HALF_UP
  shortStrike: string
  shortExpiration: string
  shortMark: string
  quotedAt: string // ISO instant: the candidate's timestamp (newer leg)
  thesis?: string // trimmed watchlist note, cut to 500 chars; omitted when empty
}
```

`parsePmccPromotedParams(search, today)` returns a `PmccPromotedCandidate` (`{ ticker, long, short,
quotedAt, thesis? }`) or `null`. `null` is not an error state: the sheet opens plain, still honouring
`strategy=PMCC` and `ticker`, and the query is cleared either way.

**Banner precedence** (`derivePmccPromoteBanner`; only legs still promoted take part, first match
wins):

| #   | kind      | when                                                         | tone  |
| --- | --------- | ------------------------------------------------------------ | ----- |
| 1   | `offline` | the snapshot query failed or the provider is unavailable     | gold  |
| 2   | `missing` | the provider answered without a leg's contract               | gold  |
| 3   | `stale`   | market display is `CLOSED` or `EXT`                          | gold  |
| 4   | `moved`   | a leg's fresh mark moved past max($0.05, 5%) of its promoted | gold  |
| 5   | `edited`  | a leg's fill differs from its promoted mark                  | green |
| 6   | `match`   | every active leg's fresh quote landed                        | green |
| —   | `none`    | no active leg, or the re-fetch is pending                    | —     |

`moved` adds the net debit at fresh marks when both legs are active and fresh:
`netDebit = freshLong − freshShort` and `percentOfWidth = netDebit ÷ (shortStrike − longStrike) ×
100`, both 2 dp `ROUND_HALF_UP`. The copy literals live in `pmccPromoteBannerMessage`; the unit
tests and the e2e spec assert the same strings.

**DOM contract:** `bench-review-<ticker>`, plus US-68's `promote-provenance` and `promote-banner`
(with `data-kind` and `data-tone`).

Related: [US-68](./us-68-promote-result-to-new-wheel.md),
[US-101](./us-101-open-pmcc-position.md), [US-113](./us-113-pmcc-iv-term-structure.md),
[US-128](./us-128-one-clock-for-today-and-dte.md), [US-129](./us-129-pmcc-entry-steps.md),
[design system](../architecture/03-design-system.md),
[dates and time](../domain/dates-and-time.md).

## Source files

- `src/renderer/src/lib/pmcc-promote.ts` (new)
- `src/renderer/src/lib/promote.ts` (exports and shared quote types only)
- `src/renderer/src/hooks/usePromotedQuote.ts` (`usePromotedSnapshots`)
- `src/renderer/src/hooks/usePmccPromoteBanner.ts` (new)
- `src/renderer/src/hooks/marketDataQueryKeys.ts`
- `src/renderer/src/components/PmccPromotedChrome.tsx` (new)
- `src/renderer/src/components/PromotedQuoteNotice.tsx`
- `src/renderer/src/components/PromotedFormChrome.tsx`
- `src/renderer/src/components/PromoteProvenance.tsx`
- `src/renderer/src/components/PmccEntryForm.tsx`
- `src/renderer/src/components/PmccLegSection.tsx`
- `src/renderer/src/components/NewPositionSheet.tsx`
- `src/renderer/src/components/MatchingDiagonalCard.tsx`
- `src/renderer/src/components/BenchDetailMatch.tsx`
- `src/renderer/src/components/BenchGrid.tsx`
- `src/renderer/src/pages/WatchlistPage.tsx`
- `src/main/core/pmcc-rules.ts` and `src/shared/option-symbol.ts` (reused, unchanged)
- `e2e/pmcc-promote-to-trade.spec.ts` (new; 19 tests)
- `e2e/pmcc-promote-helpers.ts` (new; `launchPmccPromote`, `reviewDiagonal`, XLF leg specs)
- `e2e/screener-helpers.ts` (`setCallSnapshotFixtures`)
- `e2e/pmcc-screener.spec.ts` (one US-110 assertion flipped)

Promoted-mode unit tests live in `PmccEntryForm.promoted.test.tsx`, beside the US-129 suite.

<!-- /generated -->

<!-- Hand-written notes below this line are preserved across regeneration. -->
