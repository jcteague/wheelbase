# Quickstart: US-111 — Handle PMCC short call assignment

## Setup

No migration, seed data or environment change. Work on a `wb-111` worktree off `main` (US-120
merged; US-115 / US-119 helpers present).

`better-sqlite3` is built for one Node ABI at a time, and pnpm does not run the `pre*` scripts:

```bash
pnpm rebuild:node       # before pnpm test (Vitest)
pnpm rebuild:electron   # before pnpm test:e2e / pnpm dev
```

## Unit and integration tests

```bash
pnpm rebuild:node
pnpm test src/main/core/types.test.ts src/main/pmcc-phase.test.ts
pnpm test src/main/core/costbasis.test.ts src/main/core/costbasis.property.test.ts
pnpm test src/main/core/pmcc-rules.test.ts src/main/core/pmcc-rules.property.test.ts
pnpm test src/main/core/lifecycle.test.ts src/main/core/lifecycle.property.test.ts
pnpm test src/main/core/pmcc-timeline.test.ts src/main/core/pmcc-timeline.property.test.ts
pnpm test src/main/services/pmcc-ledger.test.ts src/main/services/pmcc-timeline.test.ts
pnpm test src/main/services/assign-pmcc-short-position.test.ts
pnpm test src/main/ipc/positions.test.ts
pnpm test src/renderer/src/schemas/assign-pmcc-short.test.ts src/renderer/src/lib/pmcc-assignment-view.test.ts
pnpm test src/renderer/src/lib/pmcc-timeline-rows.test.ts src/renderer/src/lib/phase.test.ts
pnpm test src/renderer/src/hooks/useAssignPmccShort.test.ts src/renderer/src/hooks/useLeapsSnapshot.test.ts
pnpm test src/renderer/src/components/RecordPmccAssignment src/renderer/src/components/PositionDetailActions
pnpm test src/renderer/src/pages
pnpm test               # everything; all must pass
```

## Mutation testing (core engines)

```bash
pnpm test:mutation --mutate src/main/core/costbasis.ts,src/main/core/pmcc-rules.ts,src/main/core/lifecycle.ts,src/main/core/pmcc-timeline.ts
```

Report: `reports/mutation/index.html`. The new functions (`settlePmccAssignment`,
`pmccAssignmentIssues`, `pmccClosingDate`, `assignPmccShort`, the timeline's assigned `cover`
and `disposal`) must be clean; kill a survivor with a test or record it as equivalent with its
reason. A survivor must reproduce before acting on it.

## E2E tests

```bash
pnpm rebuild:electron
pnpm test:e2e e2e/pmcc-assignment.spec.ts
pnpm test:e2e e2e/pmcc-assignment-risk-alert.spec.ts   # the alert-resolution test (John's comment)
```

The spec launches with `WHEELBASE_FAKE_NOW=2027-08-24T16:00:00Z` (noon New York) and mock
quotes (XYZ $121.40; LEAPS `XYZ280121C00085000` $37.00 × $37.40, mid $37.20), and seeds XYZ
through `_test:pmcc-seed-position` with US-109's Background (cycle 9 open, $118 call sold
2027-07-23 at $1.95, expiring 2027-08-20). The layout test relaunches at
`2027-08-23T16:00:00Z` so the LEAPS reads the AC's `151 DTE` (research Open Question 6). The
loss case seeds its own PMCC (`DGL`, $80 LEAPS at $21.20, $99 short at $1.55, stock $99.40, no
LEAPS quote); the cover-limit case patches cycle 9 to 2 contracts.

Regression: `pnpm test:e2e e2e/pmcc-leg-timeline.spec.ts e2e/pmcc-cost-basis.spec.ts
e2e/pmcc-close-position.spec.ts e2e/pmcc-retire-short-call.spec.ts e2e/pmcc-sell-short.spec.ts
e2e/pmcc-position-card.spec.ts e2e/call-away.spec.ts e2e/csp-flow.spec.ts`
(`pmcc-leg-timeline.spec.ts:286` is updated by this story: the assigned row no longer reads
`settlement recorded by US-111`).

## Seeing it in the app

```bash
pnpm rebuild:electron
pnpm dev
```

Open any PMCC with an open short call: `Record Assignment →` sits after `Close Short Early →`
(and after `Record Expiration →` once the short has expired). The three settlements live in one
460 px sheet; choose each and watch the result card. Compare with `pnpm mockups` →
`epic-09-pmcc-position-detail`, presets `assignment` and `closed`.

## Passing criteria

1. `pnpm test`, `pnpm lint`, `pnpm typecheck`, `pnpm format` all clean.
2. All 23 tests in `e2e/pmcc-assignment.spec.ts` pass (15 scenario tests + 6 outline rows + 2
   reconciliation checks), plus the alert-resolution test in
   `e2e/pmcc-assignment-risk-alert.spec.ts`.
3. The sell-and-cover test asserts `+$2,725.00` and fails if the page shows `+$2,645.00`.
4. No surviving, reproducible, non-equivalent mutant in the new core functions.
5. The regression specs above still pass; the wheel's call-away (US-10) is unchanged.
