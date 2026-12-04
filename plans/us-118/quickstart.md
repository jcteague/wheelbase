# Quickstart: US-118 — PMCC detail cockpit

## Setup

No migration, seed data or environment change. Work on a worktree off `main`.

`better-sqlite3` is built for one Node ABI at a time, and pnpm does not run the `pre*` scripts:

```bash
pnpm rebuild:node       # before pnpm test (Vitest)
pnpm rebuild:electron   # before pnpm test:e2e / pnpm dev
```

## Unit and integration tests

```bash
pnpm rebuild:node
pnpm test src/shared/money-text.test.ts src/renderer/src/lib/format.test.ts src/renderer/src/lib/money-format.test.ts
pnpm test src/main/core/pmcc-card.test.ts src/main/core/pmcc-card.property.test.ts
pnpm test src/main/core/profit-target.test.ts src/main/core/alerts.test.ts
pnpm test src/main/core/pmcc-cockpit.test.ts src/main/core/pmcc-cockpit.property.test.ts
pnpm test src/main/core/pmcc-actions.test.ts src/main/core/pmcc-actions.property.test.ts
pnpm test src/renderer/src/lib/pmcc-net-pnl.test.ts src/renderer/src/lib/pmcc-card-display.test.ts
pnpm test src/renderer/src/lib/pmcc-cockpit-display.test.ts src/renderer/src/lib/pmcc-action-buttons.test.ts
pnpm test src/renderer/src/lib/pmcc-detail-snapshots.test.ts
pnpm test src/renderer/src/components/position-cockpit src/renderer/src/components/PositionDetailActions
pnpm test src/renderer/src/pages
pnpm test               # everything; all must pass
```

## Mutation testing (core engines)

```bash
pnpm test:mutation --mutate src/main/core/pmcc-cockpit.ts,src/main/core/pmcc-actions.ts,src/main/core/pmcc-card.ts,src/main/core/profit-target.ts
```

Report: `reports/mutation/index.html`. `pmcc-cockpit.ts` and `pmcc-actions.ts` must be clean;
in `pmcc-card.ts` / `profit-target.ts` only the newly exported predicates. A survivor must
reproduce before acting on it; record an equivalent one with its reason (Stryker disable comment,
as `pmcc-card.ts` already does).

## E2E tests

```bash
pnpm rebuild:electron
pnpm test:e2e e2e/pmcc-cockpit.spec.ts
pnpm test:e2e e2e/pmcc-close-position.spec.ts   # the two converted it.todos
```

`pmcc-cockpit.spec.ts` launches with `WHEELBASE_FAKE_NOW=2027-08-13T16:00:00Z` (noon New York)
and mock quotes per test (`launchCockpit({ fakeNow, quotes })`), seeds XYZ through
`_test:pmcc-seed-position` with US-109's Background, and opens the detail page. LEAPS-only
relaunches at 2027-07-19; the expired and closed scenarios relaunch at 2027-08-23.

Regression: `pnpm test:e2e e2e/pmcc-cost-basis.spec.ts e2e/pmcc-leg-timeline.spec.ts
e2e/pmcc-short-call-roll.spec.ts e2e/pmcc-leaps-roll.spec.ts e2e/pmcc-retire-short-call.spec.ts
e2e/pmcc-sell-short.spec.ts e2e/pmcc-close-position.spec.ts e2e/pmcc-position-card.spec.ts
e2e/position-cockpit.spec.ts e2e/open-pmcc-position.spec.ts`.

## Seeing it in the app

```bash
pnpm rebuild:electron
WHEELBASE_FAKE_NOW=2027-08-13T16:00:00Z pnpm dev
```

Open any PMCC detail page. Expect, top to bottom:

1. Header: breadcrumb left; right, the teal coverage badge, a divider, then the state's actions.
2. Hero: ticker + teal `PMCC` pill; two lanes (SHORT CALL | LEAPS), each with its status pill,
   facts and one-sentence reason; the outer tint follows the worse lane; beneath, Net P&L.
3. Guardrails: EFFECTIVE SHARE COST, COVERAGE, PREMIUM RECOVERED (with meter), CYCLES.
4. The existing drawers: Leg reference, Cost basis, Timeline summary, Leg timeline.

A wheel position looks exactly as before. Compare against the mockup:
`pnpm mockups` → Epic 09 PMCC position detail, presets `healthy`, `in-the-money`,
`assignment-risk`, `below-breakeven`, `roll-window`, `delta-decaying`, `broken`, `leaps-only`,
`no-marks`, `expire`, `closed`, `wheel`.

## Passing criteria

- All unit, property, renderer and e2e tests pass; `pnpm lint`, `pnpm typecheck`, `pnpm format` clean.
- 17 e2e tests in `pmcc-cockpit.spec.ts` (one per scenario); the US-111 clauses are named `it.todo`s.
- US-120's two `it.todo`s are real tests and pass.
- No reproducible, non-equivalent surviving mutant in `pmcc-cockpit.ts` or `pmcc-actions.ts`.
