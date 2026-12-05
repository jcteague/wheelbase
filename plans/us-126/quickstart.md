# Quickstart: US-126 — A position's current cost basis is the most recently recorded one, even when a leg is backdated

## Setup

No migration, no seed data, no environment change. Work on a `wb-126` worktree off `main`.

`better-sqlite3` is built for one Node ABI at a time, and pnpm does not run the `pre*` scripts:

```bash
pnpm rebuild:node       # before pnpm test (Vitest)
pnpm rebuild:electron   # before pnpm test:e2e / pnpm dev
```

If US-120's same-day fix (`ORDER BY (final_pnl IS NOT NULL) DESC, snapshot_at DESC, rowid DESC`
in `GET_QUERY`) has reached `main` before you start, Area 1 replaces it; its own test must keep
passing (research ADR "US-126's order supersedes US-120's same-day fix").

## Unit and integration tests

```bash
pnpm rebuild:node
pnpm test src/main/services/snapshot-order-sql.test.ts
pnpm test src/main/services/get-position.test.ts src/main/services/list-positions.test.ts
pnpm test src/main/services/snapshot-order-pmcc.test.ts
pnpm test src/main/services/snapshot-order-wheel.test.ts
pnpm test src/renderer/src/lib/deriveRunningBasis.test.ts
pnpm test src/renderer/src/components/position-cockpit
# regressions the change must not move
pnpm test src/main/services/cost-basis-chain.test.ts src/main/services/pmcc-cost-basis-chain.test.ts
pnpm test src/main/services/close-pmcc-position.test.ts src/main/services/expire-pmcc-short-position.test.ts
pnpm test src/main/services/close-pmcc-short-early-position.test.ts src/main/services/roll-cc-position.test.ts
pnpm test               # everything; all must pass
pnpm lint && pnpm typecheck && pnpm format
```

Passing criteria: the new scenario tests in `snapshot-order-pmcc.test.ts` and
`snapshot-order-wheel.test.ts` fail on `main` with the "today" values in `data-model.md` § 5
(e.g. `8.5000` instead of `9.0500`, `1080.0000` instead of `1260.0000`) and pass after Area 1; the
in-order regressions pass before and after.

No core engine changes, so no mutation run is required. `deriveRunningBasis` is renderer code;
its new cases are example-based.

## E2E tests

```bash
pnpm rebuild:electron
pnpm test:e2e e2e/backdated-leg-cost-basis.spec.ts
```

- The PMCC scenarios launch with `launchTimeline('2027-07-19T16:00:00Z')` (noon New York), seed
  `VARIANTS.atCycle8BeforeLeapsRoll` through `_test:pmcc-seed-position` and record the Background
  LEAPS roll through `window.api.rollPmccLeaps`. The same-day close uses the same clock; its
  "recorded at 3:00 PM" expiration and "next morning at 9:00 AM" close are the recorded-time
  rewrite below (the fake clock pins the handlers' `today`, not the time `makeSnapshotAt` stamps).
- The wheel scenarios run on the real clock with `reachHoldingSharesState` and the US-7 / US-14
  sheets, dates relative to the run day, the AC's dollar figures literal.
- The "recorded at 6:00 PM / 9:00 AM" times are written by `setRecordedTime` in
  `e2e/snapshot-order-helpers.ts` (sqlite3 CLI against the run's temp DB; the `sqlite3` binary
  must be on `PATH`, as for the existing storage-failure specs).

Regression: `pnpm test:e2e e2e/pmcc-cost-basis.spec.ts e2e/pmcc-retire-short-call.spec.ts
e2e/pmcc-close-position.spec.ts e2e/cost-basis-sequential-rolls.spec.ts e2e/leg-chain-display.spec.ts
e2e/call-away.spec.ts e2e/cc-roll.spec.ts`.

## Existing data (open question 2 — read-only check, no repair)

After the change, a position whose snapshots were recorded out of trade order reads its current
figures from the most recently recorded row. For PMCC positions that row is already the full
recomputed ledger. For wheel positions, any snapshot recorded **after** an out-of-order one may
have been chained from a stale basis. List the candidates (read-only) on a copy of the user DB:

```bash
cp "<userData>/wheelbase.db" /tmp/wheelbase-check.db   # wheelbase-dev.db under pnpm dev; quit the app first
sqlite3 /tmp/wheelbase-check.db "
  SELECT DISTINCT p.ticker, p.strategy_type, p.phase, p.status, p.id
  FROM cost_basis_snapshots a
  JOIN cost_basis_snapshots b
    ON b.position_id = a.position_id
   AND b.rowid > a.rowid          -- b recorded after a
   AND b.snapshot_at < a.snapshot_at  -- but stamped earlier
  JOIN positions p ON p.id = a.position_id
  ORDER BY p.strategy_type, p.ticker;"
```

An empty result means no position was recorded out of order. For each wheel row returned, compare
the leg history against the snapshot chain by hand; the plan does not rewrite stored rows.
