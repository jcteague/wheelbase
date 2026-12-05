# US-126 — A position's current cost basis is the most recently recorded one, even when a leg is backdated — Tasks

Plan: `plans/us-126/plan.md`; the area numbers below match it. Story: Linear
[OPT-31](https://linear.app/optionswheel/issue/OPT-31). Read `research.md` and `data-model.md`
before starting an area. There is no `contracts/` folder: no IPC contract changes.

## How to Use

- Check off each task when it is complete: change `[ ]` to `[x]`.
- Within an area, tasks run **in sequence**: Red → Green → Refactor.
- Areas in the same layer run **in parallel**; dispatch a separate agent for each.
- Cross-area dependencies are noted inline. Do not start a task until its dependency is checked off.
- Every expected value in a test is a literal from `plan.md` or `data-model.md` § 5. It is never the output of the function under test.
- Every unit test pins the clock: `vi.useFakeTimers({ toFake: ['Date'] })` and `vi.setSystemTime(new Date(y, m, d, h, min))` (local constructor), so each stamped time of day is a literal.
- `better-sqlite3` ABI:
  - run `pnpm rebuild:node` before Vitest work;
  - run `pnpm rebuild:electron` before Layer 2;
  - never run a Vitest agent and an e2e agent at the same time.

Shared files to watch when areas run in parallel:

| File                                                     | Areas                                                                                                                                       |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/renderer/src/lib/deriveRunningBasis.ts`             | 2 edits it; 1's `snapshot-order-wheel.test.ts` imports it (its running-basis case goes green only after Area 2 Green)                       |
| `src/main/services/get-position.ts`, `list-positions.ts` | 1 only. If US-120's same-day fix lands on `main` first, rebase and replace its `ORDER BY` with `latestSnapshotSubquery()` (open question 3) |
| `e2e/leg-chain-display.spec.ts`                          | 3 moves its leg-table helpers to `e2e/leg-history-helpers.ts`; no other area touches it                                                     |

---

## Layer 1 — Reads and running basis (no dependencies)

> These areas can start immediately and run in parallel.

### Area 1 — Server reads: current snapshot is the most recently recorded, history is trade date then recording order

- [x] **[Red]** Write failing tests in `src/main/services/snapshot-order-sql.test.ts`, `src/main/services/snapshot-order-sql.property.test.ts`, `src/main/services/get-position.test.ts`, `src/main/services/list-positions.test.ts`, `src/main/services/snapshot-order-pmcc.test.ts` and `src/main/services/snapshot-order-wheel.test.ts`; add the fixtures `xyzAtCycle8OpenBeforeLeapsRoll` and `recordXyzLeapsRoll` to `src/main/services/test-fixtures/pmcc-legs.ts` and create `src/main/services/test-fixtures/wheel-chain.ts` (`recordAaplWheelThroughCcOpen`), as `data-model.md` § 6.
  - Test cases (full list in `plan.md` Area 1 Red):
    - Raw rows, `getPosition`: a later insert with an earlier date (`07-09` `8.5000`, then `07-02` `9.0500`) → `'9.0500'`; same date at an earlier clock time (`03-22T18:00` `174.2000`, then `03-22T09:00` `172.4000`) → `'172.4000'`; identical `snapshot_at` and `created_at` → the second inserted; `allSnapshots` dates `['2027-07-02', '2027-07-09', '2027-07-16', '2027-07-16']` with `T15:00` before `T09:00`.
    - Raw rows, `listPositions`: a wheel and a PMCC position, each with a backdated second row → `'9.0500'` / `'1345.0000'` and `'172.4000'` / `'760.0000'`; `readPmccListItem` agrees.
    - Query plan: `EXPLAIN QUERY PLAN` of `SELECT p.id, (${latestSnapshotSubquery()}) FROM positions p WHERE p.id = ?` has `SEARCH cost_basis_snapshots USING INDEX idx_snapshots_position_at (position_id=?)` and no `SCAN cost_basis_snapshots`.
    - PMCC § 5.2: buyback `0.55` dated `2027-07-02` after the 07-09 LEAPS roll → current `PMCC_SHORT_CLOSED` `'9.0500'` / `'1345.0000'`, equal to `pmccLedgerFromLegs`; list agrees; history `['PMCC_SHORT_CLOSED', 'PMCC_LEAPS_ROLL']`.
    - PMCC § 5.3: short roll dated `2027-07-02`, buy `0.9`, sell `1.6`, `$114 · 2027-08-20` → `PMCC_SHORT_ROLL` `'7.8000'` / `'1470.0000'`, equal to the ledger.
    - PMCC § 5.4: LEAPS roll dated `2027-07-19` recorded first, then the expiration → current `PMCC_SHORT_EXPIRED`.
    - PMCC § 5.5: expiration recorded 2027-07-17 15:00, close at `24.1` filled `2027-07-16` recorded 2027-07-18 09:00 → `PMCC_LEAPS_CLOSED` `finalPnl '1560.0000'`; history `['PMCC_LEAPS_ROLL', 'PMCC_SHORT_EXPIRED', 'PMCC_LEAPS_CLOSED']`.
    - Wheel § 5.6: CC open recorded 2027-03-22 18:00, roll (buy `1`, sell `2.8`, `$185 · 2027-05-21`, fill `2027-03-22`) recorded 2027-03-23 09:00 → current `CC_ROLL` `'172.4000'` / `'760.0000'`; list agrees; call-away → `finalPnl '1260.0000'` (not `'1080.0000'`); history `['CSP_OPEN', 'CSP_ASSIGN', 'CC_OPEN', 'CC_ROLL']`; `deriveRunningBasis` → `['176.5000', '176.5000', '174.2000', null, '172.4000']`.
    - § 5.7 in-order regressions, PMCC and wheel: each entry on its own day → `'1560.0000'`, `'8.5000'` / `'1400.0000'`, `'172.4000'` / `'760.0000'`, `'1260.0000'`; history in recording order.
    - The existing `allSnapshots` ordering test passes unchanged.
  - Property cases (`snapshot-order-sql.property.test.ts`): for strictly increasing `snapshot_at` values (`orderedDays` plus increasing clock times) inserted in that order, `costBasisSnapshot` is the last inserted row and `allSnapshots` is the insertion order, which matches a `SELECT … ORDER BY snapshot_at` oracle run in the test. Fresh in-memory DB per run.
  - Run `pnpm test src/main/services/snapshot-order-sql.test.ts src/main/services/snapshot-order-sql.property.test.ts src/main/services/get-position.test.ts src/main/services/list-positions.test.ts src/main/services/snapshot-order-pmcc.test.ts src/main/services/snapshot-order-wheel.test.ts`. Every scenario test must fail with the "today" value in `data-model.md` § 5. The exceptions pass on `main` and guard the change: the in-order § 5.7 tests, the property, and the cross-day history test in § 5.2. The query-plan test fails because the module does not exist yet.
- [x] **[Green]** Implement in `src/main/services/snapshot-order-sql.ts` (new), `src/main/services/get-position.ts` and `src/main/services/list-positions.ts` _(depends on: Area 1 Red ✓)_.
  - `latestSnapshotSubquery()` → `SELECT id FROM cost_basis_snapshots WHERE position_id = p.id ORDER BY rowid DESC LIMIT 1`; `SNAPSHOT_HISTORY_ORDER` → `ORDER BY substr(snapshot_at, 1, 10) ASC, rowid ASC`. Comment that the first ten characters of `snapshot_at` are the literal trade date.
  - `GET_QUERY` and `LIST_QUERY`: `LEFT JOIN cost_basis_snapshots cbs ON cbs.id = (${latestSnapshotSubquery()})`, replacing the inline `ORDER BY snapshot_at DESC, rowid DESC` (or US-120's `(final_pnl IS NOT NULL) DESC, …` if it is on `main`).
  - `GET_ALL_SNAPSHOTS_QUERY`: `… WHERE position_id = ? ${SNAPSHOT_HISTORY_ORDER}`.
  - No writer, schema, index or migration change.
  - Run the same tests. All must pass except the wheel running-basis case, which waits for Area 2 Green.
- [x] **[Refactor]** Run `/refactor` on `src/main/services/snapshot-order-sql.ts`, `get-position.ts` and `list-positions.ts` _(depends on: Area 1 Green ✓)_.
  - **Invoke the `/refactor` skill.** Do not skip it or treat it as a visual review.
  - Consider:
    - `grep -rn "snapshot_at DESC" src/main --include=*.ts` finds no production "latest snapshot" read left;
    - test-only SQL in `close-csp-position.test.ts`, `expire-csp-position.test.ts` and `roll-pmcc-leaps-position.test.ts` moves to `rowid DESC` only if clearer;
    - the comment above `makeSnapshotAt` in `src/main/dates.ts` says the time part orders nothing.
  - Run `pnpm test && pnpm lint && pnpm typecheck`.

### Area 2 — Renderer: running basis keeps recording order within a day

- [x] **[Red]** Write failing tests in `src/renderer/src/lib/deriveRunningBasis.test.ts` and `src/renderer/src/components/position-cockpit/PositionCockpit.spec.tsx`.
  - Test cases:
    - Same-day roll recorded later at an earlier clock time: legs `[CSP_OPEN 03-01, ASSIGN 03-19, CC_OPEN 03-22, ROLL_FROM 03-22, ROLL_TO 03-22]`, snapshots in server order `[03-01T10:00 176.5000, 03-19T16:30 176.5000, 03-22T18:00 174.2000, 03-22T09:00 172.4000]` → `['176.5000', '176.5000', '174.2000', null, '172.4000']`.
    - The same snapshots with the 03-01 row passed last → the same result.
    - Existing cases pass unchanged.
    - `PositionCockpit.spec.tsx`: a `CC_OPEN` wheel detail whose `allSnapshots` is that server order → the drawer's leg table shows `$172.40` in the `Roll To` row's `Running Basis / Share` cell and `$174.20` in the `CC Open` row.
  - Property cases: none. This is a renderer helper, not a core engine.
  - Run `pnpm test src/renderer/src/lib/deriveRunningBasis.test.ts src/renderer/src/components/position-cockpit/PositionCockpit.spec.tsx`. Every new test must fail (today `'172.4000'` lands on `CC_OPEN` and `'174.2000'` on `ROLL_TO`).
- [x] **[Green]** Implement in `src/renderer/src/lib/deriveRunningBasis.ts` _(depends on: Area 2 Red ✓)_.
  - Stable sort on the event date only: `[...snapshots].sort((a, b) => snapshotEventDate(a).localeCompare(snapshotEventDate(b)))`.
  - Rename `snapshotDate` to `snapshotEventDate`, with a comment that `snapshotAt.slice(0, 10)` is the literal trade date, not an instant.
  - Doc comment: snapshots arrive in `allSnapshots` order; within a trade date that is recording order, and the clock time orders nothing.
  - Run the same tests. All must pass. Then rerun `pnpm test src/main/services/snapshot-order-wheel.test.ts` if Area 1 Green is checked off.
- [x] **[Refactor]** Run `/refactor` on `src/renderer/src/lib/deriveRunningBasis.ts` _(depends on: Area 2 Green ✓)_.
  - **Invoke the `/refactor` skill.** Do not skip it or treat it as a visual review.
  - Consider: the renderer's `snapshotEventDate` comment and the server's `substr(snapshot_at, 1, 10)` comment say the same thing in the same words.
  - Run `pnpm test && pnpm lint && pnpm typecheck`.

### Area 2b — Covered-call actions after a roll (added in the build)

Found while writing § 5.6's call-away test: after a covered call is rolled, the active leg is the
`ROLL_TO` call, but `recordCallAwayPosition` and `closeCoveredCallPosition` accepted only a
`CC_OPEN` leg, and the position detail sheets prefilled from the first `CC_OPEN` leg in the list.
John chose to fix it in US-126.

- [x] **[Red]** Service tests in `record-call-away-position.test.ts` (rolled strike `185.0000`, the
      rolled expiration, final P&L `1255.0000`) and `close-covered-call-position.test.ts` (rolled strike
      and expiration, leg P&L `175.0000`, a close dated before the roll is refused); hook tests in
      `usePositionDetailSheets.test.ts` (sheets open on the rolled call, on a second call after an early
      close, and stay closed after the only call was closed or while the active leg is a rolled CSP).
      The call-away cases in `snapshot-order-wheel.test.ts` come back (`1260.0000`).
- [x] **[Green]** `openCoveredCallLeg` (`CC_OPEN`, or a `ROLL_TO` call) used by both services and
      by `usePositionDetailSheets`.
- [x] **[Refactor]** One helper in `src/shared/covered-call-leg.ts` for main and renderer.
- [x] E2e: `Closing a rolled covered call early buys back the call it was rolled to` in
      `e2e/backdated-leg-cost-basis.spec.ts`.

---

## Layer 2 — E2E Tests

**Requires:** Area 1 Green ✓ and Area 2 Green ✓

### Area 3 — E2E Tests

- [x] **[Red]** Write failing e2e tests in `e2e/backdated-leg-cost-basis.spec.ts` _(depends on: Area 1 Green ✓, Area 2 Green ✓)_.
  - Helpers first:
    - `e2e/snapshot-order-helpers.ts`: `setRecordedTime(dbPath, positionId, triggerEvent, hhmm)` through the existing `sqlite` helper, `currentSnapshot(page, id)` and `listItem(page, id)`;
    - `e2e/leg-history-helpers.ts`: move `getLegHistoryTable`, `getLegHistoryRowByRole` and `getCellText` out of `e2e/leg-chain-display.spec.ts`, which then imports them;
    - `e2e/pmcc-timeline-helpers.ts`: add `VARIANTS.atCycle8BeforeLeapsRoll` (`data-model.md` § 6).
  - PMCC tests use `launchTimeline('2027-07-19T16:00:00Z')`, `seedXyz(page, VARIANTS.atCycle8BeforeLeapsRoll)` and the Background LEAPS roll through `window.api.rollPmccLeaps({ positionId, proceedsPerContract: 26, replacementDebitPerContract: 23.5, newStrike: 85, newExpiration: '2028-01-21', fillDate: '2027-07-09' })`. Wheel tests use real-clock dates relative to the run day with the AC's dollar figures (open question 5). Add `disposeTimeline` in `afterEach`.
  - One `it()` per OPT-31 scenario; each test name mirrors the AC. Full steps and assertions are in `plan.md` Area 3.
  - AC coverage:
    - AC-1: A buyback dated before a recorded LEAPS roll becomes the current basis → `it('A buyback dated before a recorded LEAPS roll becomes the current basis')`
    - AC-2: A short-call roll dated before a recorded LEAPS roll becomes the current basis → `it('A short-call roll dated before a recorded LEAPS roll becomes the current basis')`
    - AC-3: An expiration recorded after a later-dated LEAPS roll is the latest event → `it('An expiration recorded after a later-dated LEAPS roll is the latest event')`
    - AC-4: A PMCC closed on the day its last short expired shows its final P&L → `it('A PMCC closed on the day its last short expired shows its final P&L')`. Expiration rewritten to 15:00, close rewritten to 09:00, reload; banner `Final P&L +$1,560.00`.
    - AC-5: History keeps trade-date order → `it('History keeps trade-date order')`. Passes on `main`; it is a guard.
    - AC-6: A wheel roll recorded a day late becomes the current basis → `it('A wheel roll recorded a day late becomes the current basis')`. `CC_OPEN` rewritten to 18:00, `CC_ROLL` to 09:00; card `Cost basis $172.40`, `Premium collected $760.00`.
    - AC-7: The next wheel leg builds on the most recently recorded basis → `it('The next wheel leg builds on the most recently recorded basis')`. `+$1,260.00`, not `$1,080`.
    - AC-8: Wheel history keeps trade-date order → `it('Wheel history keeps trade-date order')`. `CC Open` row `$174.20`, `Roll To` row `$172.40`.
    - AC-9: Entries recorded in date order are unchanged → `it('Entries recorded in date order are unchanged')`. PMCC and wheel in one launch. Passes on `main`; it is the regression guard.
  - Run `pnpm rebuild:electron`, then `pnpm test:e2e e2e/backdated-leg-cost-basis.spec.ts`. Because Layer 1 is complete, the tests may already pass. Show each one falsifiable: break its expected literal, or revert the subquery locally, once, and confirm it fails for the right reason. Then restore it.
- [x] **[Green]** Make the e2e tests pass _(depends on: Area 3 Red ✓)_.
  - A failure means Area 1 or 2 is incomplete. Fix it there, not in the spec.
  - Run `pnpm test:e2e`. All tests must pass, including `leg-chain-display`, `pmcc-leg-timeline`, `pmcc-cost-basis`, `pmcc-leaps-roll`, `pmcc-short-call-roll`, `pmcc-close-position`, `csp-flow` and `call-away`.
- [x] **[Refactor]** Run `/refactor` on the e2e tests _(depends on: Area 3 Green ✓)_.
  - **Invoke the `/refactor` skill.** Do not skip it or treat it as a visual review.
  - Keep `setRecordedTime` the only place in e2e that edits `snapshot_at`, and leave no copy of the moved leg-table helpers.

---

## Completion Checklist

- [x] All Red tasks complete (tests written and failing for the right reason, or shown falsifiable where they guard existing behaviour)
- [x] Core-engine areas have property tests, or a stated "no property" reason:
  - Area 1: the order-agreement property in `snapshot-order-sql.property.test.ts`;
  - Area 2: none, renderer helper.
- [x] All Green tasks complete (all tests passing)
- [x] All Refactor tasks complete (lint and typecheck clean)
- [x] E2E tests cover every AC: 9 of 9
- [x] `pnpm test && pnpm lint && pnpm typecheck && pnpm format`, all clean
- [x] `/update-spec us-126` run before the plan directory is removed. It must cover:
  - the latest-row selector in `docs/spec/domain/cost-basis.md` and the `append-only-cost-basis-snapshots` ADR (recording order, not `snapshot_at`; drop the stale `now + 1ms` note);
  - the history order (trade date, then recording order) and `deriveRunningBasis`'s within-day input order;
  - the `VACUUM` / rowid risk.
