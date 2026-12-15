---
story: us-122
kind: feature
parent: null
topics: [screener, pmcc, market-data, watchlist]
status: planned
---

# Implementation Plan: US-122 — Review a PMCC screener match in the PMCC entry form

## Summary

`Review trade →` on the PMCC lens's `Matching diagonal` card hands the diagonal to the New position
sheet in PMCC mode. The sheet opens on US-129's `3 · Fills` step with both legs set as ladder
picks, both fills pre-filled from the promoted marks, `Contracts per leg` 1 and the thesis from the
watchlist note. A one-shot re-quote of both contracts feeds US-68's promoted strip and a single
per-leg banner (offline > missing > stale > moved > edited > match).

Nothing is recorded until `Record PMCC`; US-101's validation and US-129's steps are unchanged.
Done means every OPT-28 scenario passes as an e2e case, the wheel's promote e2e passes unmodified,
and `/update-spec us-122` has recorded the change.

## Supporting Documents

- **User Story & Acceptance Criteria:** Linear [OPT-28](https://linear.app/optionswheel/issue/OPT-28)
  (`US-122`), reconciled with US-129 on 2026-12-11. Linear is the source; there is no story file.
- **Research & Design Decisions:** `plans/us-122/research.md`. Two `NEEDS CLARIFICATION` items
  (Cancel's destination; banner copy for partial states) are built on stated defaults.
- **Data Model & Selection Logic:** `plans/us-122/data-model.md`. § 2 the promoted form defaults,
  § 4 the banner state machine and every copy literal, § 6 test literals, § Type Design the types.
- **Contract:** `plans/us-122/contracts/pmcc-promote-navigation.md` (the hash query string; no IPC).
- **Quickstart & Verification:** `plans/us-122/quickstart.md`.
- **Mockups:** `mockups/epic-09-pmcc-screener.mdx` (`diagonal detail`, `review trade`) and
  `mockups/epic-09-pmcc-new-position.mdx` (`promoted-*`). The sheet mockup predates US-129: take
  banner copy, tones and figures from it, and layout from the shipped three-step form.

## Prerequisites

Already on `main`:

- **US-68:** `lib/promote.ts` (`markMovedMaterially`, `isPremiumOverridden`, wheel codec and
  banner), `usePromotedQuote`, `usePromoteBanner`, `PromotedFormChrome`, `PromotedQuoteNotice`,
  `PromoteProvenance`, `useMarketStatusDisplay`, the consume-on-mount in `NewPositionSheet`.
- **US-101 / US-129:** `NewPositionSheet` (Standard / PMCC, hide-don't-unmount),
  `PmccEntryForm` (steps, `goTo`, `restartLegs`), `PmccLegPick` / `PmccLegFill`,
  `ExpirationStrikePicker`, `usePmccLegChain` (keeps and holds the selected contract's quote),
  `pickLabel`, `reachableSteps`, `FillDetails`, `PmccCashFlows`, `pmccEntrySchema`,
  `EMPTY_PMCC_DEFAULTS`.
- **US-110:** `PmccScreenerCandidate` (legs carry strike, expiration, mark, delta, timestamp),
  `MatchingDiagonalCard`, `BenchDetailMatch`, `BenchGrid`'s lens union, `WatchlistPage`'s lens.
- **Shared:** `buildOccSymbol`, `shortExpiresBeforeLeaps` / `shortStrikeAboveLeaps`
  (`src/main/core/pmcc-rules.ts`), `marketToday()`.
- **E2E:** `launchScreener` + `callFixtures`, `BENCH_DIAGONALS`, `promoteCard`,
  `setMarketDataError`, `CLOSED_SESSION` / `POST_SESSION`, `e2eDate`, the label helpers in
  `pmcc-screener-helpers.ts`.

## Implementation Areas

### 1. PMCC promote codec

**Files to create or modify:**

- `src/renderer/src/lib/pmcc-promote.ts` — new: types, `buildPmccPromoteSearch`,
  `parsePmccPromotedParams`, `promotedContractId`.
- `src/renderer/src/lib/promote.ts` — export `instantSchema` (no other change).
- `src/renderer/src/lib/pmcc-promote.test.ts` — new.

**Red — tests to write** (`lib/pmcc-promote.test.ts`, `today = '2026-09-18'`):

- `buildPmccPromoteSearch` on the XLF source (strikes `'42.0000'` / `'53.0000'`, marks `'10.30'` /
  `'0.64'`, timestamp `2026-09-18T14:42:15Z`) with note `'  Core financials ETF — …  '`: asserts
  the exact params `promoted=1`, `strategy=PMCC`, `ticker=XLF`, `longStrike=42`,
  `longExpiration=2028-01-21`, `longMark=10.30`, `shortStrike=53`, `shortExpiration=2026-10-23`,
  `shortMark=0.64`, `quotedAt=…`, trimmed `thesis`.
- Mark normalisation to 2 dp, half up: `'10.3000'` → `longMark=10.30`; `'0.645'` → `0.65` (the
  rounding digit is 5); `'0.6449'` → `0.64`.
- Blank / null note omits `thesis`.
- Round trip: `parsePmccPromotedParams(buildPmccPromoteSearch(src, note), today)` equals the
  literal `PmccPromotedCandidate` (nested `long` / `short`).
- Returns `null` for: no `promoted`; `promoted=1` without `strategy=PMCC` (a wheel payload); each
  missing field (`it.each` over the 9 fields); non-positive strike or mark; bad date; bad instant;
  thesis over 500 chars.
- Expiration boundaries: short expiring `2026-09-18` (= today) → `null`; `2026-09-19` → parsed;
  LEAPS expiring today → `null`.
- Pair rules: short expiration equal to the LEAPS's → `null`; one day before → parsed. Short strike
  equal to the LEAPS strike → `null`; `0.01` above → parsed.
- The OPT-28 malformed examples (verbatim query strings) each → `null`.
- `promotedContractId(candidate, 'long')` → `'XLF280121C00042000'`; `'short'` →
  `'XLF261023C00053000'`.
- No property file: this is a renderer lib, not a `src/main/core/` engine.

**Green — implementation:**

- `PmccPromoteSource` and `PmccPromotedCandidate` per data-model § Type Design
  (`PmccPromotedCandidate = z.output<typeof pmccPromotedParamsSchema>`; the schema validates the
  flat params with `tickerSchema`, `positiveMoneySchema`, `isoDateSchema`, `instantSchema`, then
  `.transform`s to `{ ticker, long, short, quotedAt, thesis? }`).
- `buildPmccPromoteSearch(candidate, note?)` and `parsePmccPromotedParams(search, today)` per
  `contracts/pmcc-promote-navigation.md`. Expirations must sort after `today` (ISO day strings
  compare correctly); the pair checks reuse `shortExpiresBeforeLeaps` and `shortStrikeAboveLeaps`.
- `promotedContractId(candidate, leg)` via `buildOccSymbol({ …, instrumentType: 'CALL' })`.

**Refactor — cleanup to consider:**

- Share the thesis rule with `promote.ts` (export its fragment) rather than restating it.
- Check naming against US-68 (`buildPromoteSearch` / `parsePromotedParams`).

**Acceptance criteria covered:**

- "A malformed or expired handoff opens a plain PMCC entry" (codec half).
- "Review trade pre-fills the PMCC entry form" (payload half).

### 2. PMCC banner state machine and copy

**Files to create or modify:**

- `src/renderer/src/lib/pmcc-promote.ts` — add `PmccPromoteBanner`, `derivePmccPromoteBanner`,
  `pmccPromoteBannerMessage`, `freshDebit`, `pmccProvenanceInstant`.
- `src/renderer/src/lib/pmcc-promote.test.ts` — extend.

**Red — tests to write** (inputs built from data-model § 6 literals):

- Precedence, one test per adjacent pair, each with both conditions true: `offline` over
  `missing`; `missing` over `stale`; `stale` over `moved` (CLOSED and EXT); `moved` over `edited`;
  `edited` over `match`. `none` while every active leg is `'pending'`.
- `none` when no leg is still promoted, even with `'failed'` quotes.
- A non-promoted leg is ignored: short `stillPromoted: false` with a moved fresh mark and LEAPS
  matching → `match` listing the LEAPS only.
- `moved` threshold boundaries via `markMovedMaterially` per leg: LEAPS fresh `10.815` (move
  0.515, at the threshold) → not moved; `10.8151` → moved; short fresh `0.69` (0.05) → not moved,
  `0.6901` → moved.
- `freshDebit`: (10.85, 0.64) → `{ netDebit: '10.21', percentOfWidth: '92.82' }`; (10.30, 0.55) →
  `'9.75'`, `'88.64'`; (10.85, 0.55) → `'10.30'`, `'93.64'`; `null` when the short is not still
  promoted.
- `edited`: LEAPS fill `'10.40'` → `edited` naming the LEAPS; a cleared fill `''` is not an edit;
  `'10.3'` equals `10.30` and is not an edit.
- `pmccProvenanceInstant`: both landed → newer timestamp; one `'missing'` → the landed one's;
  none landed → `promotedQuotedAt`.
- `pmccPromoteBannerMessage`: one test per row of data-model § 4's copy table, asserting the literal
  (offline, missing LEAPS, missing short, missing both, stale CLOSED, stale EXT, the three moved
  rows, moved without `freshDebit`, edited one leg, edited both, match both, match one leg);
  `null` for `none`.

**Green — implementation:**

- `PmccPromoteBanner` discriminated union on `kind` with `NonEmpty<T>` leg lists (data-model
  § Type Design). `derivePmccPromoteBanner(input: PmccPromoteBannerInput)` implements data-model
  § 4's table, first match wins, reusing `markMovedMaterially` and `isPremiumOverridden` from
  `lib/promote.ts`.
- `freshDebit(longMark, shortMark, longStrike, shortStrike)` in `decimal.js`, 2 dp.
- `pmccPromoteBannerMessage(banner)` holds every literal; money `fmtMoney`, time `fmtQuoteTime`,
  date `fmtLongDate`.

**Refactor — cleanup to consider:**

- One `legName(role, form)` helper for `LEAPS` / `short call` / `short` instead of inline ternaries.
- Keep the copy table and the tests' literals in the same order for review.

**Acceptance criteria covered:**

- "Fresh quotes are shown for both legs" (banner), "Warn when a leg's mark has moved materially",
  "Warn when the market is not open", "The form still works when the fresh quotes cannot be
  fetched" (banner), "A promoted contract that the chain no longer lists is flagged", "Editing a
  pre-filled fill … " (banner), "Replacing a promoted contract drops its promoted mark" (banner).

### 3. One-shot snapshots for both legs

**Files to create or modify:**

- `src/renderer/src/hooks/usePromotedQuote.ts` — add `usePromotedSnapshots(symbols)`,
  `PromotedLegQuote`; re-express `usePromotedQuote` over it.
- `src/renderer/src/hooks/marketDataQueryKeys.ts` — add
  `promotedQuotes: (symbols: readonly string[]) => ['market', 'promoted-quotes', ...symbols]`.
- `src/renderer/src/hooks/usePromotedQuote.test.ts` — extend.

**Red — tests to write** (mock `window.api.getOptionSnapshots` at the boundary):

- Two symbols, both answered → each `{ mark: snapshot.mid, timestamp }`.
- One symbol absent from a fulfilled answer → that leg `'missing'`, the other landed.
- Rejected call → every leg `'failed'`; `unavailable: true` → every leg `'failed'`.
- In flight → every leg `'pending'`.
- One request for two symbols (`getOptionSnapshots` called once with both), no retry after a
  rejection, no refetch on a re-render.
- Existing `usePromotedQuote` tests pass unchanged; add one: an absent symbol is still `'failed'`
  for the wheel.

**Green — implementation:**

- `usePromotedSnapshots(symbols: readonly string[]): Readonly<Record<string, PromotedLegQuote>>`
  with US-68's query options (`staleTime: Infinity`, `gcTime: 0`, `retry: false`,
  `refetchInterval: false`, `refetchOnWindowFocus: false`), disabled for an empty list.
- `PromotedQuote = Exclude<PromotedLegQuote, 'missing'>`; `usePromotedQuote` maps `'missing'` →
  `'failed'`.

**Refactor — cleanup to consider:**

- `promotedOccSymbol`'s try/catch: keep for the wheel; the PMCC path builds symbols from an
  already-validated payload.

**Acceptance criteria covered:**

- "Fresh quotes are shown …", "… cannot be fetched", "A promoted contract that the chain no longer
  lists …" (data source).

### 4. Promoted chrome for PMCC

**Files to create or modify:**

- `src/renderer/src/components/PromotedQuoteNotice.tsx` — props become
  `{ kind: PromoteBannerKind | 'none'; message: string | null }`; `TONE` gains `missing: 'warning'`.
- `src/renderer/src/components/PromotedFormChrome.tsx` — pass `banner.kind` and
  `promoteBannerMessage(banner)`.
- `src/renderer/src/components/PromoteProvenance.tsx` — optional `strategy?: 'PMCC'` label.
- `src/renderer/src/hooks/usePmccPromoteBanner.ts` — new.
- `src/renderer/src/components/PmccPromotedChrome.tsx` — new.
- Tests: `PromotedQuoteNotice.test.tsx`, `PromoteProvenance.test.tsx`,
  `PmccPromotedChrome.test.tsx` (new).

**Red — tests to write:**

- `PromotedQuoteNotice`: `kind: 'missing'` renders `data-kind="missing"`, `data-tone="warning"`,
  the ⚠ glyph and the message; `none` or `null` message renders nothing (positive control: an
  `offline` render in the same file). Existing wheel cases keep their assertions.
- `PromoteProvenance` with `strategy="PMCC"` reads `⊞ Promoted from Screener · PMCC` and
  `Quoted 10:42:15`; without it, the wheel text is unchanged.
- `PmccPromotedChrome` (mock `window.api` snapshots + market status): open market, fresh 10.60 /
  0.68 at 14:58:40Z → strip `Quoted 10:58:40`, green banner with the match literal; LEAPS absent →
  `data-kind="missing"` and the missing literal; rejection → offline literal and strip
  `Quoted 10:42:15`; CLOSED → stale literal.

**Green — implementation:**

- `usePmccPromoteBanner(promoted, fills, stillPromoted)`: symbols from `promotedContractId`, then
  `usePromotedSnapshots` + `useMarketStatusDisplay` → `{ banner, quotedAt }` via
  `derivePmccPromoteBanner` and `pmccProvenanceInstant`.
- `PmccPromotedChrome` mirrors `PromotedFormChrome` (data-model § 4): `PromoteProvenance
strategy="PMCC"` then `PromotedQuoteNotice`. It is mounted only when promoted, so the plain form
  never starts the market-status poll (US-68's rule). Mockup: `epic-09-pmcc-new-position.mdx`
  `promoted-*` presets for strip text, tones (gold warning, green success) and copy.

**Refactor — cleanup to consider:**

- `PromotedFormChrome` and `PmccPromotedChrome` share the strip + notice layout; extract only if
  the duplication is more than the two-element wrapper.

**Acceptance criteria covered:**

- "Review trade pre-fills …" (strip), "Fresh quotes are shown …" (strip + green banner), the
  warning scenarios (banner slot, non-blocking).

### 5. Promoted fill hint on `PmccLegFill`

**Files to create or modify:**

- `src/renderer/src/components/PmccLegSection.tsx` — `PmccLegFill` gains optional `hint?: string`,
  passed to the fill `Field`.
- `src/renderer/src/components/PmccLegSection.test.tsx` — extend.

**Red — tests to write:**

- `PmccLegFill` with `hint="from screener — editable"` shows the hint beside `Bought at / share`;
  without it no hint renders (positive control: the label renders).

**Green — implementation:**

- Pass `hint` through to `Field` (US-68's `NewWheelForm` pattern). No other change to the parts.

**Refactor — cleanup to consider:**

- Check for duplication and naming consistency.

**Acceptance criteria covered:**

- "Review trade pre-fills …" (accented editable defaults, UI Changes).

### 6. `PmccEntryForm` in promoted mode

**Files to create or modify:**

- `src/renderer/src/components/PmccEntryForm.tsx` — `promoted?: PmccPromotedCandidate` prop.
- `src/renderer/src/components/PmccEntryForm.test.tsx` — extend (pinned `today="2026-09-18"`,
  `window.api` chain/snapshot/market-status mocks with the XLF literals and the $54 call).

**Red — tests to write:**

- Promoted render: the `3 · Fills` tab has `aria-current="step"`; tabs read
  `1 · LEAPS · Jan 21 '28 $42` and `2 · Short call · Oct 23 '26 $53`; Ticker `XLF`, Contracts
  per leg `1`; `Bought at / share` `10.30`, `Sold at / share` `0.64`; rows read
  `Jan 21 '28 $42 call` / `Oct 23 '26 $53 call` with hints `mid 10.30 · Δ 0.81` /
  `mid 0.64 · Δ 0.29`; `Filled today · $0.00 fees`; the Advanced disclosure is open with Thesis
  `Core financials ETF — run a PMCC while IVR stays under 50`; both fills show
  `from screener — editable`.
- Cash flows: `$1,030.00`, `$64.00`, `$0.00`, footer `$966.00`, `Strike width / share: $11.00`,
  `Debit / strike width, before fees: 87.82%`.
- Selecting the `1 · LEAPS` tab: the `Jan 21 '28 · 490 DTE` expiration button is pressed and the
  `$42.00` row (`aria-label` `Jan 21 '28 · $42.00 · Δ 0.81 · mid 10.30`) is pressed.
- Re-pick: on `2 · Short call`, tapping the `$54.00` row moves to Fills with `Sold at / share`
  `0.48`, the short row `Oct 23 '26 $54 call`, no `from screener — editable` on the short fill, and
  the banner no longer names the short (assert its literal: match for the LEAPS only).
- Re-picking the same promoted `$53.00` row keeps the short promoted: its fill becomes the fresh
  mid and the banner is `edited` naming the short.
- `Not listed?` on a promoted leg drops its promoted mark (hint gone, banner ignores it).
- Editing Ticker clears both legs and returns to `1 · LEAPS` (US-129) and the banner is gone.
- Editing `Bought at / share` to `10.40`: `$1,040.00`, `$976.00`, `88.73%`, and the edited literal.
- Clearing `Bought at / share` + `Record PMCC` → `Enter the actual LEAPS fill price.` and no
  `createPmccPosition` call.
- Record PMCC on a promoted entry submits fills `10.30` / `0.64`, contracts 1, and the thesis.
- Without `promoted`, the form still opens on `1 · LEAPS` with no strip (positive control: the
  `BUY TO OPEN` header renders).

**Green — implementation:**

- `defaultValues`: `promoted ? promotedPmccDefaults(promoted, today) : …` (data-model § 2; a small
  pure function in `lib/pmcc-promote.ts`, tested there).
- `useState<PmccStep>(promoted ? 'fills' : 'leaps')`; the Advanced `<details>` open state seeded
  from `Boolean(promoted)` and kept in sync with `onToggle`.
- `stillPromoted` derived per leg from `useWatch` on `long.contractId` / `short.contractId` vs
  `promotedContractId`; fills watched for the banner.
- Render `PmccPromotedChrome` above the Ticker row when `promoted` (mockup `promoted-*`: strip,
  then the banner slot); pass `hint` to each `PmccLegFill` while its leg is still promoted.
- No change to `select()`, `restartLegs`, `enterManually` or validation: replacement and un-promote
  follow from the derived flag (research ADR).

**Refactor — cleanup to consider:**

- Keep the promoted wiring in one place (`usePmccPromoteBanner` call + derived flags) rather than
  spread through the JSX.
- Check `PmccEntryForm` length; extract the Fills step body if it crosses ~500 lines.

**Acceptance criteria covered:**

- "Review trade pre-fills …", "The opening cash flows …", "Editing a pre-filled fill …",
  "Replacing a promoted contract …", "US-101 validation still runs on a promoted entry".

### 7. `NewPositionSheet` honours a PMCC promote

**Files to create or modify:**

- `src/renderer/src/components/NewPositionSheet.tsx`
- `src/renderer/src/components/NewPositionSheet.test.tsx`

**Red — tests to write:**

- `search` = a valid PMCC promote (dates relative to the pinned `marketToday`): the PMCC toggle is
  pressed, the form shows `3 · Fills` and the strip; Standard's form is hidden.
- `strategy=PMCC&ticker=XLF` with malformed legs (each OPT-28 example): PMCC toggle pressed, Ticker
  `XLF`, `1 · LEAPS` current, no `promote-provenance`, no `promote-banner`, and
  `window.history.replaceState` called (query cleared).
- `?ticker=AAPL` with no `strategy`: Standard selected (unchanged).
- A wheel promote (US-68 params): Standard selected and pre-filled exactly as before.

**Green — implementation:**

- Read once in `useState` initialisers: `strategy` param → initial `strategy` (`'PMCC'` or
  `'STANDARD'`); `pmccPromoted = parsePmccPromotedParams(search, marketToday()) ?? undefined`.
- Pass `defaultTicker` and `promoted={pmccPromoted}` to `PmccEntryForm`. The consume-on-mount and
  closing behaviour are unchanged (research: Cancel destination pending).

**Refactor — cleanup to consider:**

- Group the four one-shot `useState` reads into one `useState(() => readHandoff(search))`.

**Acceptance criteria covered:**

- "A malformed or expired handoff opens a plain PMCC entry", "Review trade pre-fills …" (routing),
  "The wheel's Review trade path is unchanged".

### 8. `Review trade →` on the Matching diagonal card

**Files to create or modify:**

- `src/renderer/src/components/MatchingDiagonalCard.tsx` — `onReview` prop and button.
- `src/renderer/src/components/BenchDetailMatch.tsx` — PMCC lens gains `onReview`.
- `src/renderer/src/components/BenchGrid.tsx` — PMCC `BenchGridLens` gains `onReview`; pass it in
  `detailLens`.
- `src/renderer/src/pages/WatchlistPage.tsx` — `handlePmccReview`.
- Tests: `MatchingDiagonalCard.test.tsx`, `BenchDetail.test.tsx`, `BenchGrid.test.tsx`,
  `WatchlistPage.test.tsx`; `e2e/pmcc-screener.spec.ts` lines ~236–244.

**Red — tests to write:**

- `MatchingDiagonalCard`: a `Review trade →` button (by role) below the caption; clicking calls
  `onReview` with the candidate. Replaces "offers no Review trade action" (superseded).
- `BenchDetail` PMCC lens: the diagonal card's button calls the lens's `onReview`; a held-back
  diagonal (`bench-detail-held-back`) has no Review trade (positive control: the held-back line
  renders).
- `WatchlistPage` (PMCC lens, XLF selected, mocked `window.api`): clicking `bench-review-XLF`
  navigates to `#/new?promoted=1&strategy=PMCC&…&thesis=Core+financials…`; the wheel lens still
  navigates with the US-68 payload (no `strategy`).
- `pmcc-screener.spec.ts`: flip the US-110 "no Review trade on the diagonal" assertion to one
  `bench-review-XLF`; nothing else in the file changes.

**Green — implementation:**

- Button identical in class and placement to `MatchingPutCard`'s, `data-testid`
  `bench-review-<ticker>` (mockup `epic-09-pmcc-screener.mdx` `diagonal detail`: gold
  `Review trade →` below the caption). Update the US-110 comments that say there is no handoff.
- `handlePmccReview(candidate)`: note lookup as `handleReview`, then
  `navigate('/new?' + buildPmccPromoteSearch(candidate, note))`.

**Refactor — cleanup to consider:**

- `handleReview` / `handlePmccReview` share the note lookup; extract `noteFor(ticker)`.

**Acceptance criteria covered:**

- "The matching-diagonal card offers Review trade", "Review trade never records a position"
  (departure), "The wheel's Review trade path is unchanged".

### 9. E2E helpers

**Files to create or modify:**

- `e2e/screener-helpers.ts` — `setCallSnapshotFixtures(app, specs: CallFixtureSpec[])` beside
  `setOptionSnapshotFixtures` (same env mutation, `buildCallFixtures`).
- `e2e/pmcc-promote-helpers.ts` — new: `launchPmccPromote(name, opts)` (PMCC lens bench with
  `BENCH_DIAGONALS`, XLF note), `reviewDiagonal(page, 'XLF')` (select, click `bench-review-XLF`,
  wait for `promote-provenance`), `XLF_LONG` / `XLF_SHORT` / `XLF_SHORT_54` specs, label helpers
  (`tabLabel(offset, strike)` → `Jan 21 '28 $42` from `LEAPS_FAR_OFFSET`), `fillRow(page, side)`
  readers, and `withMarks(leapsMid, shortMid)` to build drifted fixtures at
  `FRESH_QUOTE_TIMESTAMP`.

**Red — tests to write:**

- None of their own: they are exercised by Area 10. Keep them free of assertions.

**Green — implementation:**

- As listed. The $54 call is added only in the replacement spec's fixtures, so `pmcc-screener.spec`
  data is untouched. Dates come from offsets (`screenerDate`, `e2eDate`), never 2026 literals.

**Refactor — cleanup to consider:**

- Reuse `pmcc-entry-steps-helpers.ts` readers (tab labels, ladder rows) instead of new selectors
  where they fit.

**Acceptance criteria covered:**

- Supports every scenario in Area 10.

### 10. E2e Tests

**Files to create or modify:**

- `e2e/pmcc-promote-to-trade.spec.ts` — new, one `it` per OPT-28 scenario / example row.

**Red — tests to write** (names mirror the AC):

1. `The matching-diagonal card offers Review trade` — PMCC lens, XLF selected: `bench-review-XLF`
   with text `Review trade →` in the diagonal card; the Wheel lens's Matching put card still has
   its own.
2. `Review trade pre-fills the PMCC entry form from the diagonal` — PMCC toggle pressed;
   `3 · Fills` current; strip `⊞ Promoted from Screener · PMCC` + `Quoted <screener time>`; Ticker
   `XLF`, Contracts `1`; tab labels; the two Fills rows (contract, hint, fill); Thesis text;
   `Filled today · $0.00 fees`; `1 · LEAPS` step shows the `… · 490 DTE` button and the `$42.00`
   row pressed; `2 · Short call` shows `… · 35 DTE` and `$53.00` pressed.
3. `The opening cash flows are computed from the pre-filled fills` — `$1,030.00`, `$64.00`,
   `$0.00`, `pmcc-initial-net-debit` `$966.00`, `$11.00`, `87.82%`.
4. `Review trade never records a position` — no row in `positions`; Cancel closes the sheet and
   the DB still has none. Destination assertion per the research `NEEDS CLARIFICATION` (default:
   `#/`, the shipped behaviour).
5. `Fresh quotes are shown for both legs when the sheet opens` — fixtures re-served at 10.60 / 0.68
   after the screener run: hints `mid 10.60`, `mid 0.68`; strip `Quoted <fresh time>`; fills
   `10.30` / `0.64`; green `Fresh quotes LEAPS $10.60 · short $0.68 — …` with `data-tone="success"`.
6. `Warn when a leg's mark has moved materially — LEAPS 10.85`
7. `Warn when a leg's mark has moved materially — short 0.55`
8. `Warn when a leg's mark has moved materially — both` — each: gold banner literal, fills
   `10.30` / `0.64`, `record-pmcc` enabled (move to Fills is already current).
9. `Warn when the market is not open — CLOSED`
10. `Warn when the market is not open — EXT` — `CLOSED_SESSION` / `POST_SESSION` launches; stale
    literal with the screener time; fills pre-filled; `record-pmcc` enabled.
11. `The form still works when the fresh quotes cannot be fetched` — `setMarketDataError` after the
    bench loads: offline literal; every promoted value present; no `mid ·` hint on either row;
    the `1 · LEAPS` step shows `Quotes unavailable. Enter your filled trade manually.`;
    `record-pmcc` enabled.
12. `A promoted contract that the chain no longer lists is flagged, not blocked` — re-serve without
    the XLF LEAPS: missing literal; LEAPS row has no hint, short row `mid 0.64 · Δ 0.29`; tab still
    `Jan 21 '28 $42`; `Bought at / share` `10.30`.
13. `Editing a pre-filled fill recomputes the cash flows and is what gets recorded` — fill
    `10.40`: `$1,040.00`, `$976.00`, `88.73%`, edited literal; after Record PMCC the LEAPS leg's
    `fill_price` is `10.40` (via `sqlite` helper).
14. `Replacing a promoted contract drops its promoted mark` — with the $54 fixture: `2 · Short
call` tab, tap `$54.00` under `… · 35 DTE`: on `3 · Fills`, short row `… $54 call`,
    `Sold at / share` `0.48`; banner text contains no `short`.
15. `US-101 validation still runs on a promoted entry` — clear `Bought at / share`, Record PMCC:
    `Enter the actual LEAPS fill price.`, no position; then on `2 · Short call` → `Not listed?` →
    short Expiration = the LEAPS expiration, back to Fills, Record PMCC: `2 · Short call` current,
    its tab labelled `…, has an error`, `Short call must expire before the LEAPS call.` shown.
16. `A malformed or expired handoff opens a plain PMCC entry — missing fields`
17. `A malformed or expired handoff opens a plain PMCC entry — expired short call`
18. `A malformed or expired handoff opens a plain PMCC entry — short expires after the LEAPS` —
    each: `location.hash` set to the query (offset dates); PMCC toggle pressed, `1 · LEAPS`
    current, Ticker `XLF`, empty fills; no strip, no banner; `location.search` empty; then a plain
    `#/new` opens Standard with an empty Ticker.
19. `The wheel's Review trade path is unchanged` — Wheel lens `promoteCard(page, 'XLF')`: Standard
    toggle pressed, US-68 fields pre-filled; plus `promote-to-trade.spec.ts` runs unmodified
    (quickstart).

**AC audit:** OPT-28 has 14 scenarios (two outlines of 3 and 2 examples, one of 3). Tests 1–19
cover each scenario and each example row exactly once: card (1), pre-fill (2), cash flows (3),
never records (4), fresh (5), moved ×3 (6–8), not open ×2 (9–10), offline (11), missing (12),
edited (13), replaced (14), validation (15), malformed ×3 (16–18), wheel (19). No AC is uncovered.

**Green — implementation:**

- Areas 1–9. If a test fails, fix the code, not the assertion.

**Refactor — cleanup to consider:**

- Falsify each assertion once against the running app (US-68's practice) before trusting it.

**Acceptance criteria covered:**

- Every OPT-28 scenario, one test each, as listed.

## After the plan completes

- Resolve the two research `NEEDS CLARIFICATION` items in Linear (OPT-28), not here.
- Run `/update-spec us-122`: the US-68 feature page (PMCC branch of the codec and banner), the
  US-110 / US-129 feature pages (Review trade on the diagonal; promoted entry opens on Fills), and
  the `contracts/` page for the navigation contract.
