# Quickstart: US-113 — IV term structure on the PMCC entry form

No migration, no seed data, no new environment variable, no `src/main` change.

## Unit and component tests (Vitest, Node ABI)

```bash
pnpm rebuild:node
pnpm test -- src/renderer/src/lib/pmcc-entry.test.ts \
             src/renderer/src/lib/iv-term-structure.test.ts \
             src/renderer/src/lib/iv-term-structure.zones.test.ts \
             src/renderer/src/components/ExpirationStrikePicker.test.tsx \
             src/renderer/src/components/pmcc/IvTermStructureBlock.test.tsx \
             src/renderer/src/components/PmccEntryForm.test.tsx
```

`iv-term-structure.zones.test.ts` runs once per host zone (Los Angeles, Chicago, London, Tokyo,
UTC) through the `renderer-zones:*` projects in `vitest.config.ts`. Passing means every listed
file is green in every project, and `pnpm test` is green overall.

## E2E (Electron ABI)

```bash
pnpm rebuild:electron
pnpm test:e2e -- e2e/pmcc-iv-term-structure.spec.ts
```

The spec launches with `launchPmcc` (`e2e/pmcc-helpers.ts`). `xyzChainFixtures({ long: { impliedVolatility }, short: { impliedVolatility } })`
sets the per-leg IVs, and the clock is pinned to `E2E_NOW` (US-128). Two tests (the quote refresh and
the mid-session market-data failure) rewrite the fake provider's env through `app.evaluate`, then
wait for the chain's 60 s poll. Expect each to take about 60–90 s.

These regression guards must stay green without modification: `e2e/open-pmcc-position.spec.ts` (US-101),
`e2e/pmcc-entry-steps.spec.ts` (US-129) and `e2e/pmcc-sell-short.spec.ts` (US-115, which also uses
`ExpirationStrikePicker`).

After e2e, run `pnpm rebuild:node` before going back to `pnpm test`.

## Manual check

1. `pnpm dev` with market-data credentials, then **New position → PMCC**, ticker of a liquid name.
2. Pick a LEAPS and a short call, then on **3 · Fills** check that **IV term structure** sits between
   the fees / fill-dates line and **Opening cash flows**. It should show both IVs with `quoted HH:mm ET`,
   Spread, Ratio and the read.
3. Go back to **2 · Short call**, choose **Not listed? Enter strike and expiration**, type a contract,
   and return to Fills. The block reads `n/a` · "manual entry — no quote to read the short call's IV".
4. Toggle **Standard**. No IV block appears. Toggle back, and the PMCC draft and block are unchanged.

## Gates

`pnpm test` → `pnpm lint` → `pnpm typecheck` → `pnpm format`. No `src/main/core/` file changes,
so no property file or mutation run is required.
