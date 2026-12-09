# Quickstart: US-114 — IVR context in the PMCC Roll Short Call sheet

No migration, no seed data, no new environment variable.

## Unit and integration tests (Vitest, Node ABI)

```bash
pnpm rebuild:node
pnpm test -- src/main/services/earnings-dates.test.ts \
             src/main/services/get-position.test.ts \
             src/main/ipc/positions.test.ts \
             src/renderer/src/lib/ivr-context.test.ts \
             src/renderer/src/components/pmcc/IvrRollContext.test.tsx \
             src/renderer/src/components/RollPmccShortCallForm.test.tsx \
             src/renderer/src/components/RollPmccShortCallSheet.test.tsx \
             src/renderer/src/hooks/useIvrSnapshotUpdates.test.ts \
             src/renderer/src/pages/PositionDetailPage.test.tsx
```

Passing means every listed file is green and `pnpm test` is green overall.

## E2E (Electron ABI)

```bash
pnpm rebuild:electron
pnpm test:e2e -- e2e/pmcc-roll-ivr-context.spec.ts
```

The spec launches through `buildIvrLaunchEnv` (`e2e/ivr-helpers.ts`): a fake IV series
(`WHEELBASE_FAKE_IV_SERIES`, `seriesForRank(62, { endingSessionsAgo })`), the shared fake clock
(`WHEELBASE_FAKE_NOW`) and, for the earnings scenarios, `WHEELBASE_MOCK_EARNINGS`. The XYZ PMCC is
seeded with `_test:pmcc-seed-position`. Regression guards that must stay green unmodified:
`e2e/pmcc-short-call-roll.spec.ts` (US-104) and the wheel roll-CC spec (US-14).

After e2e, run `pnpm rebuild:node` before going back to `pnpm test`.

## Manual check

1. `pnpm dev`, then add XYZ to the watchlist with market-data credentials and let IVR collect.
2. Open an XYZ PMCC with a short call and choose **Roll Short Call →**.
3. Check that the **IV context** section sits between "Current short call" and "Replacement short call",
   that typing a replacement expiration past the next earnings date turns the reading gold
   `RICH · EVENT-DRIVEN`, and that the Net section is unchanged.

## Gates

`pnpm test` → `pnpm lint` → `pnpm typecheck` → `pnpm format`. No `src/main/core/` file changes
in this story, so no mutation run or property file is required.
