# Refactor Phase Results: US-122 — Review a PMCC screener match in the PMCC entry form

## Automated Simplification

- code-simplifier agent run: passed (one change kept; tests green after)
- Files processed: `lib/pmcc-promote.ts`, `hooks/usePromotedQuote.ts`, `hooks/usePmccPromoteBanner.ts`,
  `components/PmccPromotedChrome.tsx`, `components/PromotedQuoteNotice.tsx`, the US-122 parts of
  `components/PmccEntryForm.tsx` and `components/NewPositionSheet.tsx`, `e2e/pmcc-promote-helpers.ts`,
  `e2e/pmcc-promote-to-trade.spec.ts`

## Refactorings Performed (during Green and after)

### 1. Remove duplication — one rounding helper in `pmcc-promote.ts`

**Before**: `freshDebit` carried its own `twoDp`, identical to the module's `cents`.
**After**: `freshDebit` uses `cents` (now `Decimal.Value`). Same output.

### 2. Remove duplication — one-shot snapshot query shared by wheel and PMCC

**File**: `hooks/usePromotedQuote.ts`
**Before (plan)**: `usePromotedQuote` re-expressed over `usePromotedSnapshots`.
**After**: both hooks call a private `useOneShotSnapshots(queryKey, symbols)` holding US-68's
query options once. The wheel keeps its own `promotedQuote` cache key, so US-68's tests pass
unmodified (they assert that key).

### 3. Derive types instead of copying them

`PromotedQuote = Exclude<PromotedLegQuote, 'missing'>` (lib/promote.ts);
`PromoteBannerKind` derived from both banner unions (PromotedQuoteNotice); `PmccPromotedCandidate =
z.output<…>`; `PmccBannerLeg` used in `usePmccPromoteBanner` instead of `Parameters<…>` gymnastics.

### 4. Share the thesis rule

`promotedThesisSchema` and `instantSchema` exported from `lib/promote.ts` and reused by the PMCC
codec (wheel schema behaviour unchanged).

### 5. Extract `noteFor(ticker)` in `WatchlistPage`

Both review handlers read the watchlist note through it.

### 6. Group the sheet's one-shot reads into `readHandoff(search)`

`NewPositionSheet` reads strategy, tickers, both promoted payloads and `carriesPromote` once.

### 7. `PromotedQuoteNotice` takes `{ kind, message }`

One banner slot for both strategies; each chrome passes its own copy function's output.

### 8. Review fixes (fresh-context reviews 1 and 2)

- **Derived banner members** (review 1, blocking): `PmccPromoteBanner`'s `offline`/`stale` members are
  `Extract<PromoteBanner, …>` and `LegContract` picks `strike`/`expiration` from `PromotedLeg`.
- **`Handoff` is a union on `strategy`** (review 2, blocking): the flat record allowed a STANDARD
  handoff carrying a PMCC candidate, or both tickers; now each strategy carries only its own
  `promoted` payload and the sheet derives each form's props from it.
- **Padded fill crashed the banner** (review 3, blocking bug): `" 10.40"` passed the override check
  but `new Decimal(" 10.40")` threw while rendering the edited copy. The banner now carries the
  trimmed fill; test "announces a fill typed with surrounding spaces as its parsed price".
- Dropped a malformed-handoff assertion that could never fail (review 3).
- Added a half-cent `freshDebit` rounding case (0.125 → 0.13) and moved the hash reset in the
  sheet test into `afterEach`.

### Type location (recorded departure)

`FreshQuote`, `PromotedLegQuote`, `PromotedSnapshots` and `PromotedQuote` live in `lib/promote.ts`
rather than `hooks/usePromotedQuote.ts` (data-model § Type Design): the pure banner modules need
them, and a lib importing a hook module's types would invert the dependency.

## Test Execution Results

```
pnpm test
 Test Files  472 passed (472)
      Tests  8567 passed (8567)
```

## Quality Checks

- ✅ `pnpm test` passed
- ✅ `pnpm lint` passed
- ✅ `pnpm typecheck` passed

## Files touched (production)

- `src/renderer/src/lib/pmcc-promote.ts` (new)
- `src/renderer/src/lib/promote.ts` (exports + derived types only)
- `src/renderer/src/hooks/usePromotedQuote.ts`, `hooks/marketDataQueryKeys.ts`
- `src/renderer/src/hooks/usePmccPromoteBanner.ts` (new)
- `src/renderer/src/components/PmccPromotedChrome.tsx` (new)
- `src/renderer/src/components/PromotedQuoteNotice.tsx`, `PromotedFormChrome.tsx`, `PromoteProvenance.tsx`
- `src/renderer/src/components/PmccEntryForm.tsx`, `PmccLegSection.tsx`, `NewPositionSheet.tsx`
- `src/renderer/src/components/MatchingDiagonalCard.tsx`, `BenchDetailMatch.tsx`, `BenchGrid.tsx`
- `src/renderer/src/pages/WatchlistPage.tsx`

## E2E coverage added or modified

- `e2e/pmcc-promote-to-trade.spec.ts` — 19 tests (new)
- `e2e/pmcc-promote-helpers.ts` (new), `e2e/screener-helpers.ts` (`setCallSnapshotFixtures`, `quotedAt` on calls)
- `e2e/pmcc-screener.spec.ts` — one superseded US-110 assertion flipped ("no Review trade" → one)

## Decisions and departures from the plan

- **Hash-query handoff.** OPT-28 opens the app at `#/new?promoted=1&strategy=PMCC…`, which puts the
  query inside `location.hash`; US-68's consume-on-mount kept the hash verbatim, so the query
  survived. The sheet now drops a hash query too (unit + e2e covered). The wheel path is unaffected
  (its query lives in `location.search`).
- **Cancel on `3 · Fills`.** The Fills footer has Back + Record PMCC, no Cancel; the e2e closes
  with the sheet's × ("Close sheet"). Destination stays the shipped positions list (`#/`), per the
  research NEEDS CLARIFICATION default — not "the bench with XLF still selected".
- **Promoted tests live in `PmccEntryForm.promoted.test.tsx`**, not the 950-line US-129 file: they
  need a different Background (XLF, 2026-09-18) and mocks for the re-quote and market status.
- **Advanced disclosure** opens when a thesis was promoted (no note → stays closed).
- **US-113 coexistence.** The IV term-structure block renders between the fees line and the cash
  flows on the promoted Fills step; `pmcc-iv-term-structure.spec.ts` passes unmodified.
- **Refactor tasks** were done as one `/refactor` pass over the whole feature, not per area.

## Advisory review findings not applied

- `PARAM_KEYS` uses an `Object.keys(...) as` cast (sound; `schema.in.keyof().options` would drop it).
- `PromotedSnapshots` is `Record<string, …>`; keying by leg would make a missing key visible.
- `pmccProvenanceInstant` takes the newest of the screener and fresh instants; § 4 says the newest
  fresh instant, falling back to the screener's (differs only if a fresh print predates the screener).
- `matched.length === active.length` guard in the match branch is untested (partial landing cannot
  happen: one request for both legs).
- `freshDebit` destructures `[long, short]` by position (correct given the guard).
- Test name "…announcing its new fill" over-claims; `{} as …['settingsQuery']` mock casts in two tests.
- ISO-day string comparison in the codec instead of `date-fns`.
- `PromotedQuoteNotice` takes `kind` and `message` separately (a mismatched pair is representable).
- `PmccPromotedChrome` and `PromotedFormChrome` are structurally similar.
- `usePromotedSnapshots`'s per-symbol mapping and the wheel's `toPromotedQuote` repeat the same
  error/pending/missing rules; one shared helper would remove the copy.
- `PmccEntryForm.promoted.test.tsx` finds fill inputs by `#id`, not label.
- Review cap: three fresh reviews were run (the skill's cap). Review 3's blocking finding was fixed
  test-first and every gate re-passed, but no fourth review was dispatched.
- A watchlist note over 500 characters fails the whole handoff (inherited from US-68).
- A `#/new?strategy=PMCC&ticker=XLF` link without `promoted=1` is not consumed on mount.
- The strip stays after a ticker change clears both legs (product question).

## Remaining Tech Debt

- [ ] `src/main/services/pmcc-screener.integration.test.ts` "still ranks every diagonal with its
      earnings unavailable…" failed once under full-suite coverage load and passes alone and in a
      plain `pnpm test` run — a pre-existing timing flake, not touched here.
- [ ] `fmtQuoteTime` formats in the host zone (US-68), not New York; unchanged by design.
