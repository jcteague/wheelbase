# Quickstart: US-112 — IVR on the PMCC position card

## Prerequisites

- Node ABI for Vitest: `pnpm rebuild:node` (switch back with `pnpm rebuild:electron` before e2e).
- No migration, no seed data, no new credential. IV rank comes from the stored IV30 series
  (US-121); unit tests seed it the way `get-position.test.ts` (US-114) does.
- Nothing is blocked: US-108's card, US-114's `lib/ivr-context.ts`, `readStoredLastEarnings` and
  the `['positions']` invalidation are all on `main`.

## Unit + integration

```bash
pnpm test -- src/main/services/list-positions.test.ts         # ivr on every item, store-only, run state
pnpm test -- src/main/services/create-pmcc-position.test.ts   # listItem carries the same ivr
pnpm test -- src/main/ipc/positions.test.ts                   # list + create-pmcc pass now and runState
pnpm test -- src/renderer/src/lib/ivr-context.test.ts         # LEAPS registry, shared withheld path
pnpm test -- src/renderer/src/lib/ivr-context.property.test.ts
pnpm test -- src/renderer/src/lib/pmcc-card-display.test.ts   # ivrContext from the card's signals
pnpm test -- src/renderer/src/components/position-card        # IvrFaceCell, IvrContextRow, PmccCard, DetailBar
pnpm test -- src/renderer/src/pages/PositionsListPage.test.tsx
pnpm test                                                     # everything green before moving on
```

Expect fixture churn when `ivr` becomes required: `listPositions(db, { now: TEST_NOW })` call
sites in `list-positions*.test.ts` and `createPmccPosition(…, { today: TEST_TODAY })` sites
gain `runState` / `now` (one shared test constant), and renderer list-item fixtures
(`src/renderer/src/test-fixtures/wheel-cards.ts`) gain `ivr: NO_IVR` from
`test-fixtures/ivr-pairs.ts`.

## Lint / types / format

```bash
pnpm lint && pnpm typecheck && pnpm format
```

## E2E

```bash
pnpm rebuild:electron
pnpm test:e2e -- e2e/pmcc-card-ivr.spec.ts
pnpm test:e2e -- e2e/pmcc-roll-ivr-context.spec.ts   # the un-skipped card-vs-sheet test
pnpm test:e2e -- e2e/pmcc-position-card.spec.ts      # US-108 regression: Detail bar label
```

The suite runs at `E2E_NOW` (`e2e/dates.ts`, US-128). The new spec follows
`pmcc-roll-ivr-context.spec.ts`: `buildIvrLaunchEnv` with `seriesForRank(rank, { endingSessionsAgo })`
per ticker, `collectIvrNow`, earnings from `WHEELBASE_MOCK_EARNINGS` stored by `runAlertEvaluation`,
PMCCs seeded with `seedPmcc`, and the card read through `xyzCard` / `cardFor`, `detailBar`,
`tagFacts`, `stripFacts` from `e2e/pmcc-card-readers.ts`. Fixture dates are offsets from
`BASE_DAY` (`daysAfterBaseDay`) with the story's literal date in a comment.

## Passing criteria

- Every named e2e test in `plan.md` Area 7 passes, and the US-114 card-vs-sheet test runs (no
  `it.skip`).
- `list-positions.test.ts` proves a wheel item differs from its pre-story shape only by `ivr`.
- With the trading calendar never fetched and no IV30 series stored, the list still returns every item with
  `ivr: { ivRank: null, ivRankAbsence: { reason: 'not_collected' } }` and one calendar WARN per read.
