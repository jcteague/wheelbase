# US-122 — Review a PMCC screener match in the PMCC entry form — Tasks

## How to Use

- Check off tasks as they complete: change `[ ]` to `[x]`
- Tasks within each area run **sequentially**: Red → Green → Refactor
- Areas in the same layer run **in parallel** — dispatch separate agents for each
- Cross-area dependencies are noted inline; do not start a task until its dependency is checked off
- Plan areas are referenced as `(plan § N)`; literals live in `data-model.md` § 4 and § 6

---

## Layer 1 — Foundation (no dependencies)

> These areas can be started immediately and run in parallel.

### PMCC promote codec (plan § 1)

- [x] **[Red]** Write failing tests — `src/renderer/src/lib/pmcc-promote.test.ts`
  - Test cases: `buildPmccPromoteSearch` exact params for XLF (strikes `42`/`53`, marks `10.30`/`0.64`,
    `quotedAt`, trimmed `thesis`); mark rounding `'10.3000'`→`10.30`, `'0.645'`→`0.65`,
    `'0.6449'`→`0.64`; blank/null note omits `thesis`; round trip to the literal
    `PmccPromotedCandidate`; `null` for no `promoted`, no `strategy=PMCC`, each of the 9 missing fields
    (`it.each`), non-positive strike/mark, bad date, bad instant, thesis > 500 chars; expiration
    boundaries (short today → null, today+1 → parsed, LEAPS today → null); pair rules (equal
    expirations → null, one day before → parsed; equal strikes → null, +0.01 → parsed); the three
    OPT-28 malformed query strings → null; `promotedContractId` long/short OCC ids;
    `promotedPmccDefaults(promoted, today)` literal defaults (data-model § 2)
  - Property cases: no property — renderer lib, not a `src/main/core/` engine
  - Run `pnpm test src/renderer/src/lib/pmcc-promote.test.ts` — all new tests must fail
- [x] **[Green]** Implement — `src/renderer/src/lib/pmcc-promote.ts`, export `instantSchema` from
      `src/renderer/src/lib/promote.ts` _(depends on: PMCC promote codec Red ✓)_
  - `PmccPromoteSource`, `pmccPromotedParamsSchema` (+ `.transform` to nested),
    `PmccPromotedCandidate = z.output<…>`, `buildPmccPromoteSearch(candidate, note?)`,
    `parsePmccPromotedParams(search, today)`, `promotedContractId(candidate, leg)`,
    `promotedPmccDefaults(promoted, today)`; pair checks reuse `shortExpiresBeforeLeaps` /
    `shortStrikeAboveLeaps`
  - Run `pnpm test src/renderer/src/lib/pmcc-promote.test.ts` — all tests must pass
- [x] **[Refactor]** `/refactor` — `src/renderer/src/lib/pmcc-promote.ts` _(depends on: PMCC promote codec Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Share the thesis rule with `promote.ts`; check naming against US-68
  - Run `pnpm test && pnpm lint && pnpm typecheck`

### One-shot snapshots for both legs (plan § 3)

- [x] **[Red]** Write failing tests — `src/renderer/src/hooks/usePromotedQuote.test.ts`
  - Test cases: two symbols answered → `{ mark, timestamp }` each; one absent → `'missing'`;
    rejected → all `'failed'`; `unavailable: true` → all `'failed'`; in flight → all `'pending'`;
    one call with both symbols, no retry after rejection, no refetch on re-render; wheel
    `usePromotedQuote` with an absent symbol is still `'failed'`
  - Run `pnpm test src/renderer/src/hooks/usePromotedQuote.test.ts` — all new tests must fail
- [x] **[Green]** Implement — `src/renderer/src/hooks/usePromotedQuote.ts`,
      `src/renderer/src/hooks/marketDataQueryKeys.ts` _(depends on: Snapshots Red ✓)_
  - `usePromotedSnapshots(symbols)`, `PromotedLegQuote`, `PromotedQuote = Exclude<…, 'missing'>`,
    `marketDataQueryKeys.promotedQuotes(symbols)`; `usePromotedQuote` wraps it
  - Run `pnpm test src/renderer/src/hooks/usePromotedQuote.test.ts` — all tests must pass
- [x] **[Refactor]** `/refactor` _(depends on: Snapshots Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Run `pnpm test && pnpm lint && pnpm typecheck`

### Promoted fill hint on `PmccLegFill` (plan § 5)

- [x] **[Red]** Write failing tests — `src/renderer/src/components/PmccLegSection.test.tsx`
  - Test cases: `hint="from screener — editable"` renders beside `Bought at / share`; absent → no
    hint (positive control: label renders)
  - Run `pnpm test src/renderer/src/components/PmccLegSection.test.tsx` — all new tests must fail
- [x] **[Green]** Implement — `src/renderer/src/components/PmccLegSection.tsx` _(depends on: Fill hint Red ✓)_
  - Optional `hint?: string` passed through to the fill `Field`
  - Run `pnpm test src/renderer/src/components/PmccLegSection.test.tsx` — all tests must pass
- [x] **[Refactor]** `/refactor` _(depends on: Fill hint Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Run `pnpm test && pnpm lint && pnpm typecheck`

---

## Layer 2 — Banner + bench action (depends on the codec)

> These areas can run in parallel after **PMCC promote codec Green ✓**.

### PMCC banner state machine and copy (plan § 2)

**Requires:** PMCC promote codec Green ✓

- [x] **[Red]** Write failing tests — `src/renderer/src/lib/pmcc-promote.test.ts` _(depends on: PMCC promote codec Green ✓)_
  - Test cases: precedence per adjacent pair (offline>missing, missing>stale, stale>moved for CLOSED
    and EXT, moved>edited, edited>match); `none` while pending; `none` with no promoted leg even if
    failed; non-promoted leg ignored → match lists LEAPS only; moved boundaries (LEAPS 10.815 not
    moved, 10.8151 moved; short 0.69 not moved, 0.6901 moved); `freshDebit` three AC rows + `null`
    when short not promoted; edited `'10.40'`, `''` not an edit, `'10.3'` not an edit;
    `pmccProvenanceInstant` (newer landed / one missing / none landed); one message test per row of
    data-model § 4's copy table; `null` message for `none`
  - Run `pnpm test src/renderer/src/lib/pmcc-promote.test.ts` — all new tests must fail
- [x] **[Green]** Implement — `src/renderer/src/lib/pmcc-promote.ts` _(depends on: Banner Red ✓)_
  - `PmccPromoteBanner` (NonEmpty leg lists), `derivePmccPromoteBanner`, `freshDebit`,
    `pmccProvenanceInstant`, `pmccPromoteBannerMessage`; reuse `markMovedMaterially`,
    `isPremiumOverridden`; money via `src/shared/money-text.ts` formatters
  - Run `pnpm test src/renderer/src/lib/pmcc-promote.test.ts` — all tests must pass
- [x] **[Refactor]** `/refactor` _(depends on: Banner Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - One `legName` helper; keep copy table and test literals in the same order
  - Run `pnpm test && pnpm lint && pnpm typecheck`

### `Review trade →` on the Matching diagonal card (plan § 8)

**Requires:** PMCC promote codec Green ✓

- [x] **[Red]** Write failing tests — `MatchingDiagonalCard.test.tsx`, `BenchDetail.test.tsx`,
      `BenchGrid.test.tsx`, `pages/WatchlistPage.test.tsx` _(depends on: PMCC promote codec Green ✓)_
  - Test cases: card has `Review trade →` below the caption, click calls `onReview(candidate)`
    (replaces "offers no Review trade action"); BenchDetail PMCC lens passes it through; held-back
    line has none (positive control); WatchlistPage PMCC lens navigates to
    `#/new?promoted=1&strategy=PMCC&…&thesis=…`; wheel lens still navigates with the US-68 payload
  - Run the four files — all new tests must fail
- [x] **[Green]** Implement — `MatchingDiagonalCard.tsx`, `BenchDetailMatch.tsx`, `BenchGrid.tsx`,
      `pages/WatchlistPage.tsx` _(depends on: Review trade Red ✓)_
  - Button styled as `MatchingPutCard`'s, `data-testid="bench-review-<ticker>"`; lens unions gain
    `onReview`; `handlePmccReview` → `navigate('/new?' + buildPmccPromoteSearch(candidate, note))`
  - Run the four files — all tests must pass
- [x] **[Refactor]** `/refactor` _(depends on: Review trade Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Extract `noteFor(ticker)` shared by both review handlers; update US-110 comments
  - Run `pnpm test && pnpm lint && pnpm typecheck`

---

## Layer 3 — Promoted chrome for PMCC (plan § 4)

**Requires:** Banner Green ✓, Snapshots Green ✓

- [x] **[Red]** Write failing tests — `PromotedQuoteNotice.test.tsx`, `PromoteProvenance.test.tsx`,
      `PmccPromotedChrome.test.tsx` (new) _(depends on: Banner Green ✓, Snapshots Green ✓)_
  - Test cases: notice `kind: 'missing'` → `data-kind="missing"`, `data-tone="warning"`, ⚠, message;
    `none`/`null` renders nothing (positive control: offline render); provenance `strategy="PMCC"`
    reads `⊞ Promoted from Screener · PMCC` + `Quoted 10:42:15`, wheel text unchanged; chrome:
    open market fresh 10.60/0.68 → `Quoted 10:58:40` + green match literal; LEAPS absent → missing
    literal; rejection → offline literal + `Quoted 10:42:15`; CLOSED → stale literal
  - Run the three files — all new tests must fail
- [x] **[Green]** Implement — `PromotedQuoteNotice.tsx`, `PromotedFormChrome.tsx`,
      `PromoteProvenance.tsx`, `hooks/usePmccPromoteBanner.ts`, `PmccPromotedChrome.tsx` _(depends on: Chrome Red ✓)_
  - Notice props `{ kind, message }`, `TONE` derived from both banner unions; chrome mounts only when
    promoted
  - Run the three files — all tests must pass
- [x] **[Refactor]** `/refactor` _(depends on: Chrome Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Run `pnpm test && pnpm lint && pnpm typecheck`

---

## Layer 4 — `PmccEntryForm` in promoted mode (plan § 6)

**Requires:** Chrome Green ✓, Fill hint Green ✓, PMCC promote codec Green ✓

- [x] **[Red]** Write failing tests — `src/renderer/src/components/PmccEntryForm.test.tsx` _(depends on: Chrome Green ✓, Fill hint Green ✓)_
  - Test cases: promoted render opens on `3 · Fills`, tab labels, Ticker, Contracts 1, fills,
    rows + hints, `Filled today · $0.00 fees`, Advanced open with Thesis, both fills hinted; cash
    flows literals; `1 · LEAPS` shows `490 DTE` and `$42.00` pressed; re-pick `$54.00` → `0.48`,
    hint gone, banner LEAPS-only; same-row re-pick keeps promoted → edited; `Not listed?` drops
    promotion; ticker edit clears legs and banner; edit fill `10.40` literals + edited banner; clear
    fill + Record → validation, no create call; Record submits 10.30/0.64/1/thesis; no `promoted`
    → opens on `1 · LEAPS` with no strip. Coexist with US-113's IV term-structure block on Fills
  - Run `pnpm test src/renderer/src/components/PmccEntryForm.test.tsx` — all new tests must fail
- [x] **[Green]** Implement — `src/renderer/src/components/PmccEntryForm.tsx` _(depends on: Form Red ✓)_
  - `promoted?` prop; `defaultValues` from `promotedPmccDefaults`; initial step `'fills'`; Advanced
    open seeded; `stillPromoted` derived from `contractId`; render `PmccPromotedChrome`; pass `hint`
  - Run `pnpm test src/renderer/src/components/PmccEntryForm.test.tsx` — all tests must pass
- [x] **[Refactor]** `/refactor` _(depends on: Form Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Keep promoted wiring in one place; check form length
  - Run `pnpm test && pnpm lint && pnpm typecheck`

---

## Layer 5 — `NewPositionSheet` honours a PMCC promote (plan § 7)

**Requires:** Form Green ✓

- [x] **[Red]** Write failing tests — `src/renderer/src/components/NewPositionSheet.test.tsx` _(depends on: Form Green ✓)_
  - Test cases: valid PMCC promote → PMCC toggle pressed, `3 · Fills`, strip, Standard hidden;
    each malformed example → PMCC, Ticker `XLF`, `1 · LEAPS`, no strip/banner, query cleared;
    `?ticker=AAPL` → Standard; wheel promote → Standard pre-filled as before
  - Run `pnpm test src/renderer/src/components/NewPositionSheet.test.tsx` — all new tests must fail
- [x] **[Green]** Implement — `src/renderer/src/components/NewPositionSheet.tsx` _(depends on: Sheet Red ✓)_
  - One-shot reads of `strategy` and `parsePmccPromotedParams(search, marketToday())`; pass
    `defaultTicker` and `promoted` to `PmccEntryForm`
  - Run `pnpm test src/renderer/src/components/NewPositionSheet.test.tsx` — all tests must pass
- [x] **[Refactor]** `/refactor` _(depends on: Sheet Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Group the one-shot reads into one `useState(() => readHandoff(search))`
  - Run `pnpm test && pnpm lint && pnpm typecheck`

---

## Layer 6 — E2E Tests (plan § 9, § 10)

**Requires:** All Green tasks from previous layers ✓

### E2E Tests

- [x] **[Red]** Write failing e2e tests — `e2e/pmcc-promote-to-trade.spec.ts`, helpers in
      `e2e/pmcc-promote-helpers.ts` and `e2e/screener-helpers.ts` (`setCallSnapshotFixtures`) _(depends on: all Green tasks ✓)_
  - One `it()` per scenario / example row, names mirror the AC
  - AC coverage:
    - AC-1: The matching-diagonal card offers Review trade → `it('The matching-diagonal card offers Review trade')`
    - AC-2: Review trade pre-fills … → `it('Review trade pre-fills the PMCC entry form from the diagonal')`
    - AC-3: Cash flows → `it('The opening cash flows are computed from the pre-filled fills')`
    - AC-4: Never records → `it('Review trade never records a position')`
    - AC-5: Fresh quotes → `it('Fresh quotes are shown for both legs when the sheet opens')`
    - AC-6..8: Moved ×3 → `it("Warn when a leg's mark has moved materially — LEAPS 10.85" | "— short 0.55" | "— both")`
    - AC-9..10: Not open ×2 → `it('Warn when the market is not open — CLOSED' | '— EXT')`
    - AC-11: Offline → `it('The form still works when the fresh quotes cannot be fetched')`
    - AC-12: Missing → `it('A promoted contract that the chain no longer lists is flagged, not blocked')`
    - AC-13: Edited → `it('Editing a pre-filled fill recomputes the cash flows and is what gets recorded')`
    - AC-14: Replaced → `it('Replacing a promoted contract drops its promoted mark')`
    - AC-15: Validation → `it('US-101 validation still runs on a promoted entry')`
    - AC-16..18: Malformed ×3 → `it('A malformed or expired handoff opens a plain PMCC entry — missing fields' | '— expired short call' | '— short expires after the LEAPS')`
    - AC-19: Wheel unchanged → `it("The wheel's Review trade path is unchanged")`
  - `pmcc-screener.spec.ts`: flip the US-110 "no Review trade on the diagonal" assertion only
  - Run `pnpm test:e2e` — all new tests must fail
- [x] **[Green]** Make e2e tests pass _(depends on: E2E Red ✓)_
  - `promote-to-trade.spec.ts`, `pmcc-entry-steps.spec.ts`, `open-pmcc-position.spec.ts`,
    `pmcc-iv-term-structure.spec.ts` pass unmodified
  - Run `pnpm test:e2e` — all tests must pass
- [x] **[Refactor]** `/refactor` e2e tests _(depends on: E2E Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review

---

## Completion Checklist

- [x] All Red tasks complete (tests written and failing for right reason)
- [x] Core-engine areas have property tests, or a stated "no property" reason (no core engine changes)
- [x] All Green tasks complete (all tests passing)
- [x] All Refactor tasks complete (lint + typecheck clean)
- [x] E2E tests cover every AC
- [x] `pnpm test && pnpm lint && pnpm typecheck` — all clean
