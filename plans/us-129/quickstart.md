# Quickstart: US-129 — Record a PMCC one step at a time

Renderer only. No migration, seed data or environment variables beyond the existing e2e fakes.

## Unit and component tests (Vitest, Node ABI)

```bash
pnpm rebuild:node     # only if the last run was e2e / dev (better-sqlite3 ABI)
pnpm vitest run --project renderer \
  src/renderer/src/lib/pmcc-entry.test.ts \
  src/renderer/src/lib/pmcc-entry-steps.test.ts \
  src/renderer/src/hooks/usePmccLegChain.test.tsx \
  src/renderer/src/components/ExpirationStrikePicker.test.tsx \
  src/renderer/src/components/PmccLegSection.test.tsx \
  src/renderer/src/components/FillDetails.test.tsx \
  src/renderer/src/components/PmccStepTabs.test.tsx \
  src/renderer/src/components/PmccEntryForm.test.tsx \
  src/renderer/src/components/NewPositionSheet.test.tsx \
  src/renderer/src/components/SellPmccShortForm.test.tsx \
  src/renderer/src/components/SellPmccShortSheet.test.tsx \
  src/shared/money-text.test.ts
```

Passing: all green, with no `CallContractPicker` test left (the file is deleted). Then run the full
gate from CLAUDE.md: `pnpm test`, `pnpm lint`, `pnpm typecheck`, `pnpm format`.

## E2E (Electron ABI)

```bash
pnpm rebuild:electron
pnpm test:e2e -- e2e/pmcc-entry-steps.spec.ts e2e/open-pmcc-position.spec.ts e2e/pmcc-sell-short.spec.ts
```

`pnpm test:e2e` runs `electron-vite build` first, so a renderer change is always picked up.

Passing:

- `pmcc-entry-steps.spec.ts`: one `it` per `Then` of OPT-34, every one green.
- `open-pmcc-position.spec.ts`: US-101's 40 cases green. Two are restated for US-129
  (`plan.md` § E2e Tests).
- `pmcc-sell-short.spec.ts`: US-115's 20 cases green, plus the US-129 Sell Short Call scenario.

Run `pnpm rebuild:node` afterwards before going back to Vitest.

## By hand (`pnpm dev`, fake market data)

1. Launch with `FAKE_MARKET_DATA=true FAKE_BROKER=true`, with
   `WHEELBASE_MOCK_OPTION_SNAPSHOTS` set to the AC chain (`e2e/pmcc-entry-steps-helpers.ts`
   `stepsChain()` prints it) and `WHEELBASE_MOCK_STOCK_QUOTES` set to XYZ at 104.20.
2. Open `New position`, choose `PMCC`, and type `XYZ`. The sheet opens on `1 · LEAPS`, with Jun 18
   '27 pressed.
3. Press `Sep 17 '27`, then tap `$90.00`. The sheet moves to `2 · Short call`.
4. Tap `$110.00`. The sheet shows `3 · Fills` with 21.30 / 2.40, and `Initial net debit $1,890.00`.
5. Select `Edit`, set Short fees to 0.65, then select `Done`. The line reads
   `Filled today · $0.65 fees`.
6. Select `Record PMCC`. The card shows the PMCC.
7. On the PMCC detail page, close the short early, then open `Sell Short Call`. The ladder
   replaces the dropdown, and a pick fills the price.
