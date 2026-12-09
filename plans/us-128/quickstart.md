# Quickstart: US-128

No migrations, seed data or new dependencies.

## Unit + zone matrix

```bash
pnpm rebuild:node
pnpm test
```

`pnpm test` now runs, besides `main` and `renderer`, ten zone projects:
`main-zones:<zone>` and `renderer-zones:<zone>` for America/Los_Angeles, America/Chicago,
Europe/London, Asia/Tokyo and UTC. Run one zone while iterating:

```bash
pnpm vitest run --project 'main-zones:Asia/Tokyo'
pnpm vitest run --project 'renderer-zones:America/Los_Angeles'
```

Passing criteria: every project green, including the `host-zone.zones.test.ts` sentinels (they fail
if a project's `TZ` did not take effect). To prove host independence by hand, the plain projects
must also pass under a foreign zone:

```bash
TZ=Asia/Tokyo pnpm vitest run --project main --project renderer
TZ=America/Los_Angeles pnpm vitest run --project main --project renderer
```

## E2E

```bash
pnpm rebuild:electron
pnpm test:e2e
```

The suite runs on `WHEELBASE_FAKE_NOW=2027-07-14T16:00:00.000Z` (noon Eastern, Wednesday) set in
`e2e/setup.ts`. Spot-check the zone outline alone:

```bash
pnpm build && pnpm vitest run --config vitest.e2e.config.ts e2e/host-time-zones.spec.ts
```

Passing criteria: all specs green; `e2e/host-time-zones.spec.ts` runs 10 outline rows plus the
evening, wheel-vs-PMCC and pinned-clock scenarios.

## Lint guard

```bash
pnpm lint
```

Must report no `no-restricted-syntax` errors in `e2e/` (argument-less `new Date()` / `Date.now()`
are banned there; quote-staleness sites carry a reasoned disable comment).

## Mutation (core engine touched: `dte.ts`)

```bash
pnpm rebuild:node
pnpm test:mutation --mutate src/main/core/dte.ts
```

## Gate

`pnpm test`, `pnpm lint`, `pnpm typecheck`, `pnpm format`, then `pnpm test:e2e`.
