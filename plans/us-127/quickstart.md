# Quickstart: US-127

No migration, seed data or environment setup.

## Unit + integration (Vitest)

```bash
pnpm rebuild:node            # if the last run was e2e
pnpm test src/main/core/fill-date-window src/main/core/pmcc-rules src/main/core/lifecycle \
  src/main/services/roll-cc-position src/renderer/src/components/RollCcSheet \
  src/renderer/src/components/RollCcForm src/renderer/src/pages/PositionDetailPage
pnpm test                    # everything must pass
```

Pass criteria: every case in plan.md areas 1–5 passes; `pmccShortCloseIssues`' existing tests
(`pmcc-rules.test.ts`, `pmcc-rules.property.test.ts`) and the close-short / close-PMCC form tests
pass unmodified apart from the `CLOSE_FILL_DATE_IN_FUTURE` import path (`pmcc-rules.test.ts`,
`src/renderer/src/schemas/close-pmcc.test.ts`).

## Mutation

```bash
pnpm test:mutation --mutate src/main/core/fill-date-window.ts,src/main/core/lifecycle.ts
```

Expected survivors on `fill-date-window.ts`: none. Each `<` / `>` on the three bounds has a test at,
just before and just after the threshold.

## E2e

```bash
pnpm rebuild:electron
pnpm test:e2e e2e/cc-roll-fill-date.spec.ts e2e/cc-roll.spec.ts \
  e2e/backdated-leg-cost-basis.spec.ts e2e/close-cc-early.spec.ts e2e/cost-basis-sequential-rolls.spec.ts
```

If US-128 has landed, the new spec runs the app at `2027-04-19T16:00:00Z` with the story's literal
dates. If not, it seeds through `window.api` with `localDate(n)` offsets that keep each scenario's
gaps (see plan.md § Sequencing with US-128).

## Manual check

`pnpm dev`, open a wheel in `CC_OPEN`, open Roll Covered Call, pick a Fill Date before the call's
sale date: the field reads `Fill date cannot be before the call being rolled was sold (<date>)` and
Confirm Roll is disabled. Pick the sale date: the error clears.

## Post-change checklist

`pnpm test` → `pnpm lint` → `pnpm typecheck` → `pnpm format`, then `/update-spec us-127`.
