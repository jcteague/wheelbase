# Quickstart: US-112 — IV rank on the PMCC position card

No migration, no seed data, no new environment variable.

## Unit and integration tests (Vitest, Node ABI)

```bash
pnpm rebuild:node
pnpm test -- src/main/services/stored-iv-ranks.test.ts \
             src/main/services/list-positions.test.ts \
             src/main/services/list-positions.zones.test.ts \
             src/main/services/get-position.test.ts \
             src/main/services/create-pmcc-position.test.ts \
             src/main/ipc/positions.test.ts \
             src/renderer/src/lib/ivr-context.test.ts \
             src/renderer/src/lib/pmcc-card-display.test.ts \
             src/renderer/src/lib/position-list-items.test.ts \
             src/renderer/src/components/pmcc/IvrFaceCell.test.tsx \
             src/renderer/src/components/pmcc/IvrContextRow.test.tsx \
             src/renderer/src/components/pmcc/IvrRollContext.test.tsx \
             src/renderer/src/components/position-card/PmccCard.test.tsx \
             src/renderer/src/pages/PositionsListPage.test.tsx
```

Passing means every listed file is green and `pnpm test` is green overall (the `ivr` field
touches every list-item fixture, so the full run is the real check).

## E2E (Electron ABI)

```bash
pnpm rebuild:electron
pnpm test:e2e -- e2e/pmcc-card-ivr-context.spec.ts e2e/pmcc-roll-ivr-context.spec.ts
```

Both specs launch through `buildIvrLaunchEnv` (`e2e/ivr-helpers.ts`) via the shared
`e2e/pmcc-ivr-fixtures.ts`: a fake IV series (`seriesForRank(rank, { endingSessionsAgo })`,
`flatSeries` for the flat window), the pinned clock (US-128) and, for the earnings scenarios,
`WHEELBASE_MOCK_EARNINGS` plus one alert run to fill the store. XYZ PMCCs are seeded with
`_test:pmcc-seed-position`. Regression guards that must stay green unmodified:
`e2e/pmcc-position-card.spec.ts` (US-108), `e2e/pmcc-short-call-roll.spec.ts` (US-104) and the
wheel card specs (US-18).

Then run the whole suite once before calling the build done (`pnpm test:e2e`), since the list
payload changed for every card.

After e2e, run `pnpm rebuild:node` before going back to `pnpm test`.

## Manual check

1. `pnpm dev`, with market-data credentials saved, and let IVR collect for a PMCC ticker
   (Settings → collect now).
2. On the dashboard, check the PMCC card header reads ticker, PMCC, glyphs, then `IVR`, the
   numeral with its ring and the zone word, then the price.
3. Click **Detail · breakeven · max if called · Δ · extrinsic · IV** and check the two IV context
   cells sit on their own row after Entry net debit, with the LEAPS cell's tone opposite the
   short-call cell's.
4. Open the same position's **Roll Short Call →** sheet and check its IV context reads the same
   status and sentence as the card's short-call cell.
5. Check a wheel card shows no IVR.

## Gates

`pnpm test` → `pnpm lint` → `pnpm typecheck` → `pnpm format`. No `src/main/core/` file changes in
this story, so no mutation run or property file is required.
