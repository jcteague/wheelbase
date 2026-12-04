# US-123 — Implementation verification

Planning only; nothing below exists yet. Prerequisites are all on `main` (`f23d799`):
US-107's PMCC evaluation path, US-115 `sellPmccShortPosition`, US-119
`expirePmccShortPosition`, US-120 `closePmccPosition`.

## Setup

No migration, credentials or network. Temporary SQLite databases and the fake market-data
provider only; never the user's journal DB.

## Focused Red / Green checks (Vitest, Node ABI)

```bash
pnpm rebuild:node
TZ=America/New_York pnpm exec vitest run \
  src/main/core/alerts.test.ts \
  src/main/core/alerts.property.test.ts \
  src/main/core/position-order.test.ts \
  src/main/core/position-order.property.test.ts \
  src/main/services/evaluate-alerts-pmcc.test.ts \
  src/main/services/evaluate-alerts.test.ts \
  src/main/services/alerts.test.ts \
  src/main/services/alerts-logging.test.ts \
  src/main/services/list-positions.test.ts \
  src/main/ipc/alerts.test.ts \
  src/renderer/src/lib/position-list-items.test.ts \
  src/renderer/src/components/ManagementQueueRow.test.tsx \
  src/renderer/src/components/ManagementQueue.test.tsx
```

Service fixtures (`TZ=America/New_York`, `now` at 16:00Z): reuse US-106's `seedBackground`
/ `run` / `rowsFor` / `openRule` and US-107's `valuedAt` / `openRowsFor` / `openRow` in
`src/main/services/evaluate-alerts-pmcc.test.ts` (LEAPS `$80.0000` exp `2027-09-17`, short
`$110.0000` exp `2026-10-16`, 1 contract). The no-short Background is that seed plus
`expirePmccShortPosition(db, PMCC_ID, { positionId: PMCC_ID }, { today: '2026-10-19' })`,
valued at `2026-10-19` (LEAPS ≈ 333 DTE, so US-107's window stays quiet). The co-fire case
alone uses US-107's `seedWindowPmcc` (short `$112.0000` exp `2027-08-20`) expired and valued
at `2027-08-23` (LEAPS 25 DTE). Sale / close / expiry go through the real services
(`sellPmccShortPosition`, `closePmccPosition`, `expirePmccShortPosition`) with their
`{ today }` option, the way US-107 calls `rollPmccLeapsPosition` — see plan Area 4.

Property stress for the new `NO_SHORT_OPEN` and `orderDte` properties (then delete the
scratch setup; leave normal runs unseeded):

```ts
// scratch vitest setup, not committed
fc.configureGlobal({ numRuns: 500, seed: <n>, endOnFailure: true })
```

Run across ~5 seeds.

## Post-change gates, in order

```bash
pnpm test
pnpm lint
pnpm typecheck
pnpm format
```

Logging review:

- INFO `alert_opened` (`positionId`, `ruleCode`, `urgency`, `alertId`) on every insert —
  replaces DEBUG `alert_inserted`.
- INFO `alert_resolved` (`alertId`, `positionId`, `ruleCode`, `from`) per resolved row;
  DEBUG `alerts_resolved` / `alerts_dismissals_cleared` counts unchanged.
- DEBUG `pmcc_alert_legs_selected` (`positionId`, `leapsLegId`, `shortLegId`) per PMCC
  candidate.
- Nothing logged from `src/main/core/`.

## Electron acceptance (Electron ABI)

```bash
pnpm rebuild:electron
TZ=America/New_York MAIN_VITE_LOG_LEVEL=debug pnpm test:e2e e2e/pmcc-no-short-alert.spec.ts
```

- Launch with `launch(label)` / `disposeHarness` from `e2e/pmcc-alert-helpers.ts` (temp DB,
  closed fake session so no interval run races `runAlertEvaluation`, stdout captured for the
  INFO checks).
- Seed XYZ with `window.api.createPmccPosition`: `$80` LEAPS at `localDate(287)` (> 60 DTE so
  US-107's window stays quiet), a `$110` short at `localDate(14)`, 1 contract, then make it
  LEAPS-only with `recordEvent` (`e2e/pmcc-ledger-helpers.ts`, the
  `_test:pmcc-record-leg-event` seam) writing `SHORT_CALL_EXPIRED` filled `localToday()`.
- Sell a new short through the real IPC: `window.api.sellPmccShort({ positionId, strike: 112,
  expiration: localDate(30), contracts: 1, fillPrice: 2.1, fillDate: localToday(), fees: 0 })`.
- Close through the real IPC: `window.api.closePmcc({ positionId, salePricePerShare: 30,
  fillDate: localToday(), fees: 0 })`.
- Dismiss with `dismissAlertViaQueue(page, 'XYZ')` (`e2e/alert-helpers.ts`).
- Ordering: MSFT wheel CC at 7 DTE (`seedMsftCoveredCall(page, 7)`), ABC PMCC with a `$60`
  short at `localDate(12)` and a `$40` LEAPS at `localDate(287)`, AAPL CSP assigned into
  `HOLDING_SHARES` (`seedCsp` + `window.api.assignPosition`). Read the active cards' tickers in
  DOM order from `[data-testid="position-card"] [data-testid="position-ticker"]`.
- Read stored alerts with `readAlertRows` and the queue with `listManagementQueueItems` /
  `QUEUE_ROW`; correlate by `rule_code` / exact summary, not by ticker alone.

Regressions to rerun (they changed in this story, see research § Existing tests):

```bash
TZ=America/New_York MAIN_VITE_LOG_LEVEL=debug pnpm test:e2e \
  e2e/pmcc-assignment-risk-alert.spec.ts e2e/pmcc-leaps-roll-window-alert.spec.ts \
  e2e/management-queue.spec.ts e2e/dismiss-alert.spec.ts e2e/expiration-imminent-alert.spec.ts \
  e2e/pmcc-position-card.spec.ts e2e/pmcc-close-position.spec.ts
pnpm rebuild:node
```

**Passing:** the 8 Linear scenarios, as 8 named e2e cases, pass; the unit, service, property
and renderer suites pass; the four gates are clean. Then run `/update-spec us-123`.
