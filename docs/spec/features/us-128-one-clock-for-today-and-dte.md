# US-128: One clock for today and DTE, and an e2e suite pinned to a fixed clock

<!-- generated:from us-128 -->

## Summary

The app has one rule for "today": **the market's day is New York's day of the app clock.** Every
write service is told the day by its IPC handler, DTE is a count of civil days from that day on both
sides of the bridge, and the renderer reads the same clock the main process does. Story: Linear
OPT-33 (a bug fix). Shipped to `main` on 2026-12-11.

Before this story the app had four ideas of "today": the main process's local day, the main
process's Eastern day of the injected clock (PMCC services only), the renderer's local day, and the
renderer's UTC day (the cockpit's DTE). They disagreed every evening in New York and on any computer
outside US Eastern time. The e2e suite read the real clock, so some specs passed on some days and
failed on others.

The story also fixes the tests. A Vitest zone matrix runs designated tests once per host time zone,
the e2e suite runs on one pinned instant (Wednesday 2027-07-14, noon Eastern), and a lint rule keeps
the real clock out of `e2e/`. A full e2e run on the combined code passed: 60 spec files, 778 tests,
1 skipped, 1 todo.

No schema, migration or persisted field changed. No public IPC request or response shape changed.

## Acceptance criteria

The verbatim Gherkin lives in Linear OPT-33; the list below paraphrases the plan, with the values
each scenario is tested with.

1. **The cockpit and the card agree on DTE in the evening** — host zone Chicago, clock
   `2027-07-17T00:30Z`; a put expiring 2027-07-23 reads `7d to expiration` on the card and `7 DTE`
   on the cockpit.
2. **Wheel and PMCC actions agree on today** — Chicago, `2027-07-17T04:30Z`; a covered call and a
   PMCC short call recorded with the fill date cleared both carry fill date 2027-07-17.
3. **Dates do not depend on the computer's time zone** (outline, 10 rows) — five zones × two
   instants: the covered-call sheet's Fill Date, the card and cockpit DTE, and the "Fill date cannot
   be in the future" refusal for tomorrow are the same in every zone.
4. **The app's clock reaches every reader of today** — on the default pinned clock, a covered-call
   sheet and a new wheel both default to 2027-07-14 and the card reads `9d to expiration`.
5. **The e2e suite does not depend on when it runs** — the suite's clock constants and the launched
   app's valuation date are the pinned day; the lint rule is the durable half.
6. **Daytime behaviour is unchanged** — Chicago at noon Central reads the same day as before.

## What was built

### Main process: services are told the day

- `ServiceToday` (`{ today }`) in `src/main/dates.ts` is what a write service is told about the
  clock. `ServiceClock` adds an optional `now` instant and replaces four near-identical PMCC option
  interfaces.
- The handlers in `src/main/ipc/positions.ts` derive `easternToday()` from the injected clock
  (`etDateOf(getCurrentDate())`). `registerParsedPositionHandler` passes `{ today }` as a fourth
  argument to every parsed handler; a service that does not need the day does not declare it.
  `positions:create`, `positions:create-pmcc` and `positions:expire-cc` pass it the same way.
- Eleven services that used to read the local day now take it: create position, create PMCC, close
  / expire / roll CSP, open / close / expire / roll covered call, roll PMCC short call, roll PMCC
  LEAPS. `assign-csp` and `record-call-away` date from the payload and are untouched.
- `localToday` and `localDate` are deleted from `src/main/dates.ts`.
- `positions:list` calls `listPositions(db, { now })` and derives `today = etDateOf(now)` once.

A blank fill, assignment or settlement date defaults to `today`. A date after `today` is refused
with the existing `cannot_be_future` code and message; only the `today` it is compared against
changed.

**Behaviour fix.** `openCoveredCallPosition` compared the fill date with itself, so a future
covered-call fill date was never refused. It now compares with `today`.

### DTE

```
dte = daysBetween(today, expiration)        civil days between two YYYY-MM-DD days
```

`computeDte` and `daysBetween` in `src/main/core/dte.ts` never read a clock. Main's `computeDte`
takes `today` as a required string, so every caller has to choose a day; callers holding an instant
pass `etDateOf(now)` (alerts, both screeners, the positions list). The renderer's `computeDte` and
`computeDteFromInput` (`src/renderer/src/lib/format.ts`) take a civil-date string defaulting to
`marketToday()` and count with the same `daysBetween`. The card and the cockpit therefore agree at
every instant. `dte` is `0` on expiration day and `null` with no valid expiration.

The screeners read the Eastern day once per ticker run and pass it down. `earningsWithinHolding`
and `candidateEarnings` take the day as a string. Before, the earnings holding window started at
the computer's midnight while the same verdict's DTE counted from the Eastern day.

### Renderer: the app clock

`src/renderer/src/lib/app-clock.ts` is the one entry point:

- `appNow()` — the app clock's instant.
- `marketToday()` — New York's day of that instant, as `YYYY-MM-DD`.
- `marketTodayDate()` — the same day as a `Date`, for the calendar page, `useToday`, the date
  picker and the call-chain window.

Sheet and form defaults, DTE, the position list items, the PMCC card display, `useToday` (which now
rolls over at New York's midnight) and the date picker's "today" all read it. `newYorkToday(now)`
in `src/renderer/src/lib/dates.ts` stays as the Eastern formatter, with `now` required; the
renderer's `localToday` and `localDate` are deleted.

Under test, `appNow()` follows the main process's fake clock. The preload exposes
`window.api.testClockNow` only when `WHEELBASE_FAKE_NOW` is set, as a synchronous call on
`_test:clock-now`. Main registers that channel (`registerTestClockIpc`,
`src/main/ipc/test-clock.ts`) only when a fake clock exists, and answers from the fake clock on
every call, so a spec that moves the clock moves the renderer too. Production exposes no member and
makes no synchronous IPC call.

### Not clock readers

These compare instants with the real clock and were left alone on purpose: quote staleness and
market status, the chain-staleness check in `ExpirationStrikePicker.tsx`, `created_at` /
`detected_at`, and the time portion of `snapshot_at` (its date portion is the trade date, which now
comes from Eastern today).

### Proving host-zone independence

`HOST_ZONES` (`src/shared/host-zones.ts`) lists Los Angeles, Chicago, London, Tokyo and UTC.
`vitest.config.ts` generates a `main-zones:<zone>` and a `renderer-zones:<zone>` project per zone.
Each runs every `*.zones.test.*` file with `TZ` set; the plain `main` and `renderer` projects
exclude those files. `pnpm test` runs all twelve projects. A sentinel test in each zone project
(`host-zone.zones.test.ts`) asserts the zone actually took effect, so a project whose `TZ` was
ignored fails instead of passing vacuously.

Unit fixtures anchor to `TEST_TODAY` (`src/main/test-utils.ts`), not the real clock.

### The e2e clock

- `e2e/dates.ts` exports `E2E_NOW` (`2027-07-14T16:00:00.000Z`), `E2E_TODAY` (`2027-07-14`) and
  `e2eDate(offsetDays)`. The old real-clock helpers are deleted.
- `e2e/setup.ts` sets `WHEELBASE_FAKE_NOW` to `E2E_NOW` unless a spec already set it. Every launch
  spreads the environment, so every spec gets the pinned clock. Helpers that set their own instant
  (the IVR helpers need an after-close instant) still override it.
- `BASE_DAY`, the IV fixtures' anchor, derives from `E2E_TODAY`.
- An ESLint override for `e2e/**/*.ts` bans argument-less `new Date()` and `Date.now()`. Quote
  timestamps and elapsed-time measurements carry a disable comment with the reason.
- `e2e/host-time-zones.spec.ts` launches Electron once per outline row with `TZ` set and first
  asserts the zone took effect in both processes. The rest of the suite runs once on the pinned
  clock.

US-128 merged last of the four stories shipped that day and converted the e2e specs of
[US-114](./us-114-pmcc-roll-ivr-context.md), [US-127](./us-127-cc-roll-fill-date-window.md) and
[US-129](./us-129-pmcc-entry-steps.md) to the pinned clock.

### Known limits

- `pnpm typecheck` does not cover `e2e/`. Type errors already present there were left as found.
- The e2e specs were written after the production change, so their failure against the old code was
  not observed. The `*.zones.test.*` unit tests carry the observed failing state for the same rules.
- `OpenCoveredCallSheet` keeps its own state handling; converting it to React Hook Form was out of
  scope.
- Branding ISO-day strings as a distinct type was out of scope.

## Architecture decisions

- **Services take `{ today }` from the handler; the handler's Eastern day is the only source.** One
  injected clock per request. Rejected: a module-level clock singleton (hidden dependency, defeats
  test pinning) and passing an instant for each service to convert (the conversion repeated in
  eleven places). See [eastern-civil-dates](../architecture/02-adrs/eastern-civil-dates.md).
- **DTE is `daysBetween(today, expiration)` everywhere.** Removing the instant argument removes the
  bug class instead of patching each caller, and a required `today` makes the compiler list every
  caller. Rejected: converting an instant inside `computeDte` (a caller could still pass a
  host-local midnight); UTC epoch-day arithmetic (a second implementation of the same thing). See
  [shared-dte-helper](../architecture/02-adrs/shared-dte-helper.md) and
  [server-side-dte-and-derived-fields](../architecture/02-adrs/server-side-dte-and-derived-fields.md).
- **The renderer reads the app clock through one module, synchronously.** Form defaults render
  synchronously, so an async read would render blank first. Gating the test channel on the
  environment variable means production never pays for it. Asking main on each call, not copying
  the value at startup, keeps one clock when a spec moves it.
- **`_test:clock-now` is a deliberate exception to the IPC envelope.** A synchronous call needs a
  bare return value, and the channel is test-only like the other `_test:*` channels. See
  [ipc-envelope-contract](../architecture/02-adrs/ipc-envelope-contract.md).
- **Zone matrix as Vitest projects that set `TZ`, with a sentinel.** Each forked worker is its own
  process, so one project's zone cannot leak into another's. Rejected: a shell loop outside
  `pnpm test`; stubbing `TZ` per test after modules have cached formatters.
- **The e2e suite runs on one pinned instant.** A mid-cycle Wednesday two days before a monthly
  expiration keeps 0-DTE and expiration-boundary rules off the default path. Rejected: pinning per
  spec (a forgotten spec silently reads the real clock).
- **e2e helpers were renamed, not re-implemented,** so no helper name claims to read the local
  clock.
- **A lint rule, not a single passing run, proves the suite does not depend on when it runs.**

The domain rule is described in [dates and time](../domain/dates-and-time.md).

## Contracts touched

- All `positions:*` action channels, `positions:create`, `positions:create-pmcc`, `positions:list`
  — shapes and error codes unchanged. The `today` they validate against, and the `dte` values
  `positions:list` returns, now come from the Eastern day of the injected clock →
  [contracts/ipc-handlers.md](../contracts/ipc-handlers.md)
- `_test:clock-now` (new, test-only, synchronous) — no payload; returns the fake clock's current
  instant as an ISO 8601 UTC string. Not registered in production →
  [contracts/ipc-handlers.md](../contracts/ipc-handlers.md)
- `window.api.testClockNow` (new, optional preload member) — present only when
  `WHEELBASE_FAKE_NOW` is set.
- Zod schemas: none changed.
- Schema: none.

Related: [US-127](./us-127-cc-roll-fill-date-window.md) introduced the `ServiceToday` seam for the
covered-call roll; this story applies it to every write service.

## Source files

Main process:

- `src/main/dates.ts`
- `src/main/core/dte.ts`
- `src/main/core/screener.ts`, `src/main/core/pmcc-screener.ts`
- `src/main/ipc/positions.ts`
- `src/main/ipc/test-clock.ts` (new)
- `src/main/index.ts`
- `src/main/services/list-positions.ts`, `src/main/services/list-positions-pmcc.ts`
- `src/main/services/evaluate-alerts.ts`, `src/main/services/earnings-dates.ts`
- `src/main/services/positions.ts`, `close-csp-position.ts`, `expire-csp-position.ts`,
  `roll-csp-position.ts`, `open-covered-call-position.ts`, `close-covered-call-position.ts`,
  `expire-cc-position.ts`, `roll-cc-position.ts`, `create-pmcc-position.ts`,
  `roll-pmcc-short-call-position.ts`, `roll-pmcc-leaps-position.ts` (all under
  `src/main/services/`)
- `src/main/services/close-pmcc-position.ts`, `sell-pmcc-short-position.ts`,
  `assign-pmcc-short-position.ts`, `pmcc-short-retire-record.ts`,
  `expire-pmcc-short-position.ts`, `close-pmcc-short-early-position.ts` (the PMCC services that
  already took the day; their option types now come from `ServiceClock`)
- `src/main/test-utils.ts` (`TEST_TODAY`, `isoDateFrom`)

Preload and shared:

- `src/preload/index.ts`, `src/preload/index.d.ts`
- `src/shared/host-zones.ts` (new)

Renderer:

- `src/renderer/src/lib/app-clock.ts` (new)
- `src/renderer/src/lib/dates.ts`, `src/renderer/src/lib/format.ts`
- `src/renderer/src/lib/position-list-items.ts`, `src/renderer/src/lib/pmcc-card-display.ts`,
  `src/renderer/src/lib/pmcc-card-tier2.ts`
- `src/renderer/src/hooks/useToday.ts`, `src/renderer/src/hooks/useCallChain.ts`
- `src/renderer/src/pages/CalendarPage.tsx`, `src/renderer/src/components/ui/date-picker.tsx`
- `src/renderer/src/components/AssignmentSheet.tsx`, `OpenCoveredCallSheet.tsx`,
  `CloseCcEarlySheet.tsx`, `PmccEntryForm.tsx`, `RollPmccShortCallSheet.tsx`,
  `RollPmccLeapsSheet.tsx`, `ClosePmccSheet.tsx`, `SellPmccShortSheet.tsx` (all under
  `src/renderer/src/components/`)

Zone tests (not sibling tests; they run once per host zone):

- `src/shared/host-zone.zones.test.ts`, `src/renderer/src/lib/host-zone.zones.test.ts` (sentinels)
- `src/main/core/dte.zones.test.ts`, `src/main/core/screener.zones.test.ts`
- `src/main/ipc/positions.zones.test.ts`, `src/main/services/list-positions.zones.test.ts`
- `src/renderer/src/lib/app-clock.zones.test.ts`, `src/renderer/src/lib/format.zones.test.ts`
- `src/renderer/src/components/OpenCoveredCallSheet.zones.test.tsx`

E2e and config:

- `e2e/dates.ts`, `e2e/setup.ts`, `e2e/trading-day-fixtures.ts`
- `e2e/host-time-zones.spec.ts` (new; AC 1, 2, 3, 6)
- `e2e/app-clock.spec.ts` (new; AC 4, 5)
- `e2e/host-clock-helpers.ts` (new; `launchAt`, `seedBackground`, DTE and fill-date readers)
- `e2e/pmcc-close-helpers.ts`, `e2e/pmcc-timeline-helpers.ts`, `e2e/pmcc-cockpit-helpers.ts`,
  `e2e/pmcc-assignment-helpers.ts`
- `vitest.config.ts`, `eslint.config.mjs`
- The remaining e2e specs and helpers were moved onto `E2E_TODAY` / `e2eDate` by a mechanical
  rename and are not listed individually.

<!-- /generated -->

<!-- Hand-written notes below this line are preserved across regeneration. -->
