# US-122 — Review a PMCC screener match in the PMCC entry form

Linear: OPT-28 · Plan: `plans/us-122/`

## What it does

The PMCC lens's **Matching diagonal** card gains a gold **Review trade →** button. Pressing it
hands the diagonal (both legs' strike, expiration and screener mark, the quote instant, and the
watchlist note) to the New position sheet through the URL. The sheet then:

- opens in **PMCC** mode on step **3 · Fills**, both legs picked as ladder contracts, fills
  pre-filled with the screener marks, 1 contract per leg, the note as the thesis;
- shows a **Promoted from Screener · PMCC · Quoted HH:mm:ss** strip;
- re-quotes both promoted contracts **once** (no poll, no retry) and shows one non-blocking
  banner, with precedence **offline > missing > stale > moved > edited > match**;
- never records anything by itself and never disables **Record PMCC**.

A leg stops being "promoted" as soon as its `contractId` differs from the promoted contract
(another ladder row, manual entry, a ticker change), and that leg drops out of the banner. A
handoff that fails validation (missing fields, an expired leg, a short that does not expire
before the LEAPS, a short strike at or below the LEAPS) opens a plain PMCC entry with only the
ticker. Either way the query is removed from the URL on mount, so the next plain open is fresh.

The wheel (US-68) promote path is unchanged.

## Flow

```mermaid
sequenceDiagram
  participant Card as MatchingDiagonalCard
  participant Page as WatchlistPage
  participant Sheet as NewPositionSheet
  participant Form as PmccEntryForm
  participant Chrome as PmccPromotedChrome
  participant MD as window.api (market data)

  Card->>Page: onReview(candidate)
  Page->>Sheet: navigate('/new?' + buildPmccPromoteSearch(candidate, note))
  Sheet->>Sheet: readHandoff(search) → parsePmccPromotedParams(search, marketToday())
  Sheet->>Sheet: strip query from URL (search and hash)
  Sheet->>Form: promoted (or undefined → plain PMCC entry)
  Form->>Form: defaults = promotedPmccDefaults(); initial step = fills
  Form->>Chrome: promoted, fills, stillPromoted
  Chrome->>MD: getOptionSnapshots([long OCC, short OCC]) — once
  MD-->>Chrome: snapshots | error
  Chrome->>Chrome: derivePmccPromoteBanner() → pmccPromoteBannerMessage()
```

## Key files

| File                                                   | Role                                                                                              |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| `src/renderer/src/lib/pmcc-promote.ts`                 | Codec (`buildPmccPromoteSearch`, `parsePmccPromotedParams`), defaults, banner derivation and copy |
| `src/renderer/src/hooks/usePromotedQuote.ts`           | `usePromotedSnapshots` — one-shot multi-symbol re-quote shared with the wheel hook                |
| `src/renderer/src/hooks/usePmccPromoteBanner.ts`       | Joins snapshots, market status, fills and "still promoted" into the banner                        |
| `src/renderer/src/components/PmccPromotedChrome.tsx`   | Strip + banner above the PMCC form                                                                |
| `src/renderer/src/components/PromotedQuoteNotice.tsx`  | Banner slot shared by wheel and PMCC (`{ banner, message }`)                                      |
| `src/renderer/src/components/PmccEntryForm.tsx`        | `promoted` prop: defaults, Fills start, fill hints, thesis disclosure                             |
| `src/renderer/src/components/NewPositionSheet.tsx`     | `readHandoff` routes `strategy=PMCC`; consume-on-mount strips search and hash queries             |
| `src/renderer/src/components/MatchingDiagonalCard.tsx` | The **Review trade →** button                                                                     |
| `src/renderer/src/pages/WatchlistPage.tsx`             | `handlePmccReview` builds the handoff URL                                                         |
| `e2e/pmcc-promote-to-trade.spec.ts`                    | One test per OPT-28 scenario and example row                                                      |

## Decisions after review

- Closing the sheet returns to the page it was opened from. A review returns to the watchlist, on
  the same lens with the stock still selected.
- The strip hides once neither leg holds its promoted contract.
- A watchlist note over 500 characters is cut to 500; US-134 (OPT-37) removes the limit.
- Quote times are New York's on every host zone.
- The banner copy the AC does not spell out was accepted as built.
