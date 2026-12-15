# Quickstart: US-122 — Review a PMCC screener match in the PMCC entry form

Renderer only. No migration, seed data or new environment variable. E2E uses the existing fakes:
`WHEELBASE_MOCK_OPTION_SNAPSHOTS` (serves both `getOptionSnapshots` and the call chain),
`FAKE_MARKET_DATA_ERROR` (outage), and the US-128 pinned clock (`E2E_NOW` 2027-07-14).

## Unit and component tests (Vitest, Node ABI)

```bash
pnpm rebuild:node     # only if the last run was e2e / dev (better-sqlite3 ABI)
pnpm vitest run --project renderer \
  src/renderer/src/lib/pmcc-promote.test.ts \
  src/renderer/src/lib/promote.test.ts \
  src/renderer/src/hooks/usePromotedQuote.test.ts \
  src/renderer/src/components/PromotedQuoteNotice.test.tsx \
  src/renderer/src/components/PromoteProvenance.test.tsx \
  src/renderer/src/components/PmccPromotedChrome.test.tsx \
  src/renderer/src/components/PmccLegSection.test.tsx \
  src/renderer/src/components/PmccEntryForm.test.tsx \
  src/renderer/src/components/NewPositionSheet.test.tsx \
  src/renderer/src/components/MatchingDiagonalCard.test.tsx \
  src/renderer/src/components/BenchDetail.test.tsx \
  src/renderer/src/pages/WatchlistPage.test.tsx
```

Passing: all green, and `lib/promote.test.ts` passes with no assertion changed (the wheel codec
and banner are untouched). Then the full gate from CLAUDE.md: `pnpm test`, `pnpm lint`,
`pnpm typecheck`, `pnpm format`.

No mutation run: nothing under `src/main/core/` changes.

## E2E (Electron ABI)

```bash
pnpm rebuild:electron
pnpm test:e2e -- e2e/pmcc-promote-to-trade.spec.ts \
  e2e/promote-to-trade.spec.ts e2e/pmcc-screener.spec.ts \
  e2e/pmcc-entry-steps.spec.ts e2e/open-pmcc-position.spec.ts
```

Passing:

- `pmcc-promote-to-trade.spec.ts`: one `it` per OPT-28 scenario (one per example row for the
  outlines), each named after its scenario, all green.
- `promote-to-trade.spec.ts`, `pmcc-entry-steps.spec.ts` and `open-pmcc-position.spec.ts` pass
  **unmodified** (OPT-28 Technical Notes).
- `pmcc-screener.spec.ts` passes with one deliberate edit: its US-110 check that the diagonal
  card has **no** `bench-review-XLF` (lines ~236–244) is superseded by US-122 and flips to "has
  one" (plan Area 8). OPT-28 says this spec must pass unmodified; that cannot hold for this one
  assertion.

## Manual check (optional)

```bash
pnpm rebuild:electron && pnpm dev
```

Watchlist → PMCC lens → select a ranked stock → `Review trade →`. The sheet opens on `3 · Fills`
with the strip and a banner; `1 · LEAPS` shows the promoted row pressed.
