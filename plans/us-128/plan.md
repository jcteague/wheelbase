---
story: us-128
kind: bugfix
parent: null
topics: [dates-and-time, wheel-lifecycle, alerts, market-data, ipc-handlers, position-detail]
status: planned
---

# Implementation Plan: US-128 — One clock for "today" and DTE, and an e2e suite that never reads the real clock

## Summary

Every calendar day in the app — default fill dates, "cannot be in the future" checks, DTE on the
card and the cockpit, the calendar page — comes from one injected clock read in
`America/New_York`: `easternToday()` in the main process and `marketToday()` (via a new
`app-clock.ts`) in the renderer, which follows the main process's fake clock in e2e runs. DTE is
counted as `daysBetween(today, expiration)` on both sides, replacing the main process's host-zone
count and the renderer's UTC count. A Vitest zone matrix (LA, Chicago, London, Tokyo, UTC) proves
host independence, the e2e suite runs on a pinned instant (Wednesday 2027-07-14, noon Eastern),
and an ESLint rule keeps the real clock out of `e2e/`. Done = all ACs pass as e2e tests, the zone
projects are green, and `localToday` / `localDate` no longer exist.

## Supporting Documents

- **User Story & Acceptance Criteria:** Linear [OPT-33](https://linear.app/optionswheel/issue/OPT-33) (US-128)
- **Research & Design Decisions:** `plans/us-128/research.md`
- **Data Model & Signatures:** `plans/us-128/data-model.md`
- **API Contract (test-only):** `plans/us-128/contracts/test-clock-now.md`
- **Quickstart & Verification:** `plans/us-128/quickstart.md`
- **Spec:** `docs/spec/domain/dates-and-time.md`, `docs/spec/architecture/02-adrs/eastern-civil-dates.md`

## Prerequisites

- US-118 merged (#33–#36) — the story's stated precondition.
- `etDateOf` (`src/main/core/trading-calendar.ts`), `daysBetween` (`src/main/core/dte.ts`),
  `newYorkToday` (`src/renderer/src/lib/dates.ts`), `createFakeClock` / `setFakeNow`
  (`src/main/integrations/fake-clock.ts`) and the PMCC services' `{ today }` pattern already exist.
- No schema or migration changes.

**Seam for US-127 (OPT-32, planned in parallel):** Area 4 gives `rollCcPosition` the signature
`(db, positionId, payload, { today }: ServiceToday)`, and the `positions:roll-cc` handler passes
`easternToday()`. US-127's fill-date floor, expiration ceiling and future-date check must compare
against that `today`. If US-127 lands first, it adds the parameter with this exact type and this
story only re-points its source.

## Implementation Areas

### 1. Shared zone list and the Vitest zone matrix

**Files to create or modify:**

- `src/shared/host-zones.ts` — new: `HOST_ZONES` tuple and `HostZone` type.
- `vitest.config.ts` — generate `main-zones:<zone>` and `renderer-zones:<zone>` projects from
  `HOST_ZONES`, each with `test.env: { TZ: zone }`; add `exclude: ['**/*.zones.test.*']` to the
  existing `main` and `renderer` projects.
- `src/shared/host-zone.zones.test.ts`, `src/renderer/src/lib/host-zone.zones.test.ts` — sentinels.

**Red — tests to write:**

- `src/shared/host-zone.zones.test.ts`: `Intl.DateTimeFormat().resolvedOptions().timeZone` equals
  `process.env.TZ`, and `process.env.TZ` is one of `HOST_ZONES`.
- Same file: the July offset matches a literal table per zone —
  `new Date(2027, 6, 17).getTimezoneOffset()` is `420` (LA), `300` (Chicago), `-60` (London),
  `-540` (Tokyo), `0` (UTC). Fails if `TZ` did not take effect.
- `src/renderer/src/lib/host-zone.zones.test.ts`: the same two assertions under jsdom.

**Green — implementation:**

- `HOST_ZONES = ['America/Los_Angeles', 'America/Chicago', 'Europe/London', 'Asia/Tokyo', 'UTC'] as const`
  and `type HostZone = (typeof HOST_ZONES)[number]` in `src/shared/host-zones.ts`
  (data-model.md § Type Design).
- `vitest.config.ts`: `...HOST_ZONES.map(zone => ({ test: { name: \`main-zones:${zone}\`, environment: 'node', include: ['src/main/**/*.zones.test.ts', 'src/shared/**/*.zones.test.ts'], env: { TZ: zone } } }))`and the renderer equivalent (jsdom,`globals`, `setupFiles`, react plugin, `@`alias, include`src/renderer/\*_/_.zones.test.{ts,tsx}`). Pool stays the default `forks`.

**Refactor — cleanup to consider:**

- Extract the renderer project's shared settings (plugins, alias, setup file, timeout) into one
  object used by both `renderer` and `renderer-zones:*`, so they cannot drift.

**Acceptance criteria covered:**

- Infrastructure for "Dates do not depend on the computer's time zone" at unit level.

### 2. Main `computeDte` counts civil days from a civil `today`

**Files to create or modify:**

- `src/main/core/dte.ts` — signature change.
- `src/main/core/dte.test.ts`, `src/main/core/dte.property.test.ts` — update/add.
- `src/main/core/dte.zones.test.ts` — new.

**Red — tests to write:**

- `dte.test.ts`: `computeDte('2027-07-23', '2027-07-16')` → `7`; `computeDte('2027-07-16', '2027-07-16')` → `0`;
  `computeDte('2027-07-15', '2027-07-16')` → `-1`; `computeDte(null, '2027-07-16')` → `null`;
  `computeDte('2027-7-2', '2027-07-16')` and `computeDte('not a date', …)` → `null`.
- DST boundary examples: `computeDte('2027-03-15', '2027-03-13')` → `2` (US spring-forward on
  2027-03-14) and `computeDte('2027-11-08', '2027-11-06')` → `2` (fall-back 2027-11-07).
- `dte.property.test.ts` — **oracle**: for `fc.tuple(isoDay, isoDay)`, `daysBetween(a, b)` equals
  `(Date.UTC(b) − Date.UTC(a)) / 86_400_000` computed from the split year/month/day (independent
  epoch-day formula). **Invariant**: `computeDte(e, t) === daysBetween(t, e)` for valid days.
  **Inverse**: `daysBetween(a, b) === −daysBetween(b, a)`.
- `dte.zones.test.ts`: the oracle property and the DST examples above (runs once per zone).

**Green — implementation:**

- `computeDte(expiration: string | null, today: string): number | null` — returns `null` unless
  `expiration` is an ISO day (`isIsoDay` from `trading-calendar.ts`), else `daysBetween(today, expiration)`.
  No default parameter.

**Refactor — cleanup to consider:**

- Update the module doc comment (it currently says "Calendar days from `now`").

**Acceptance criteria covered:**

- "The cockpit and the card agree on DTE in the evening" (engine side); outline's `dte` column.

### 3. Main DTE callers pass Eastern `today`; `positions:list` uses the injected clock

**Files to create or modify:**

- `src/main/services/list-positions.ts` — `listPositions(db, { now })`, `readPmccListItem(db, id, { now })`; `toWheelItem` takes `today`.
- `src/main/services/list-positions-pmcc.ts` — `readPmccSummaries` / `toLegSummary` take `today: string`.
- `src/main/services/evaluate-alerts.ts` — compute `today = etDateOf(now)` once; pass to the three `computeDte` calls.
- `src/main/core/screener.ts`, `src/main/core/pmcc-screener.ts` — `computeDte(x, etDateOf(currentDate))`, computed once per run.
- `src/main/services/create-pmcc-position.ts` — `readPmccListItem(db, positionId, { now })` call.
- `src/main/ipc/positions.ts` — `positions:list` calls `listPositions(db, { now: getCurrentDate() })`.
- Matching `*.test.ts` files.

**Red — tests to write:**

- `list-positions.test.ts`: a wheel with a put expiring `2027-07-23`, `listPositions(db, { now: new Date('2027-07-17T00:30:00.000Z') })`
  → item `dte` `7` (Eastern day is 2027-07-16); with `now` `2027-07-17T04:30:00.000Z` → `6`.
- `list-positions-pmcc.test.ts`: LEAPS and short `dte` use the Eastern day of `now` at the same two instants.
- `evaluate-alerts.test.ts`: `now = 2027-07-17T00:30:00.000Z` and a CC expiring `2027-07-21` gives
  the rule `dte: 5`, not `4` — pinned with a 5/6 DTE-window boundary rule so a UTC/host-day count
  changes the outcome.
- `screener.test.ts` / `pmcc-screener.test.ts`: candidate `dte` at `currentDate = 2027-07-17T00:30Z`
  equals `daysBetween('2027-07-16', expiration)`.
- `list-positions.zones.test.ts`: the two `listPositions` cases run under every zone.
- `positions.test.ts` (IPC): with `getCurrentDate` pinned, `positions:list` returns the DTE for
  the Eastern day of that clock.

**Green — implementation:**

- In each caller, derive `const today = etDateOf(now)` once and thread it; `listPositions` keeps
  passing `now` to `readStoredNextEarnings` (it needs the instant).
- `positions:list` handler: `listPositions(db, { now: getCurrentDate() })`.
- DEBUG log in `listPositions`: `{ today }` on `list_positions_query_start`.

**Refactor — cleanup to consider:**

- Check `sortPositionsByDte` and any other consumer for leftover `new Date()`.

**Acceptance criteria covered:**

- "The cockpit and the card agree on DTE in the evening" (card side); outline `dte`; "The app's
  clock reaches every reader of today" (card reads 9d).

### 4. Services take `{ today }`; handlers pass `easternToday()`; `localToday` deleted

**Files to create or modify:**

- `src/main/dates.ts` — add `ServiceToday`; delete `localToday`, `localDate`.
- 11 services: `positions.ts`, `close-csp-position.ts`, `expire-csp-position.ts`,
  `roll-csp-position.ts`, `open-covered-call-position.ts`, `close-covered-call-position.ts`,
  `expire-cc-position.ts`, `roll-cc-position.ts`, `create-pmcc-position.ts`,
  `roll-pmcc-short-call-position.ts`, `roll-pmcc-leaps-position.ts`.
- PMCC option types in `close-pmcc-position.ts`, `sell-pmcc-short-position.ts`,
  `expire-pmcc-short-position.ts`, `close-pmcc-short-early-position.ts`,
  `assign-pmcc-short-position.ts` — alias `ServiceToday`.
- `src/main/ipc/positions.ts` — `registerParsedPositionHandler` passes `{ today: easternToday() }`
  as a 4th argument; `positions:create`, `positions:create-pmcc`, `positions:expire-cc` pass it.
- `src/main/test-utils.ts` — `TEST_TODAY = '2027-07-14'`; `isoDate(n)` offsets from it.
- `src/main/dates.test.ts`, every affected service test, `lifecycle.test.ts`.

**Red — tests to write:**

- For each of the 11 services, one test that omits the payload date and asserts the recorded leg's
  `fillDate` (or `openedDate` / expiration reference) is the injected `today`, e.g.
  `openCoveredCallPosition(db, id, { …, fillDate: undefined }, { today: '2027-07-17' })` → leg
  `fillDate` `'2027-07-17'`.
- For each service that rejects future dates (`createPosition`, `openCoveredCall`, `closeCsp`,
  `closeCoveredCall`, `rollCsp`, `rollCc`, `createPmcc`, both PMCC rolls): fill date
  `'2027-07-18'` with `today '2027-07-17'` throws `ValidationError` field `fillDate`, code
  `cannot_be_future`, message `Fill date cannot be in the future`; `'2027-07-17'` is accepted
  (boundary at and either side).
- `expireCcPosition` / `expireCspPosition`: with `today` before the expiration the expire is
  rejected; on the expiration day it is accepted (wheel rule `referenceDate >= expiration`).
- `positions.test.ts` (IPC): with `getCurrentDate = () => new Date('2027-07-17T04:30:00.000Z')`,
  `positions:open-cc` with no fill date records `2027-07-17`, and `positions:sell-pmcc-short` with
  no fill date records the same day (unit form of "Wheel and PMCC actions agree on today").
- `positions.zones.test.ts`: the IPC case above under every zone — the recorded day is
  `2027-07-17` in all five.
- `dates.test.ts`: delete the `localToday` / `localDate` tests; keep `makeSnapshotAt`.

**Green — implementation:**

- `export type ServiceToday = { readonly today: string }` in `src/main/dates.ts`
  (data-model.md § Type Design). Each service replaces `const today = localToday()` with its
  `{ today }: ServiceToday` parameter and adds `today` to its existing `*_inputs` DEBUG log.
- `registerParsedPositionHandler`'s `handler` type becomes
  `(db, positionId, payload, clock: ServiceToday) => object`; it calls
  `handler(db, parsed.positionId, parsed, { today: easternToday() })`. Move `easternToday` above it
  (or pass it in) so the helper can call it. The five PMCC wrappers collapse to direct references.
- `createPosition(db, payload, { today }, ivrOnDemand)` and `createPmccPosition(...)` likewise.
- `test-utils.ts`: `export const TEST_TODAY = '2027-07-14'`;
  `isoDate(n) = format(addDays(parseISO(TEST_TODAY), n), 'yyyy-MM-dd')`. Service tests pass
  `{ today: TEST_TODAY }`.

**Refactor — cleanup to consider:**

- Remove the now-redundant per-PMCC options type names if they are pure aliases (keep the export
  name only if other modules import it).
- Check every service for a second `new Date()` that derives a civil date (instants for
  `created_at` stay).

**Acceptance criteria covered:**

- "Wheel and PMCC actions agree on today"; outline's "fill date of `<tomorrow>` is rejected";
  "The app's clock reaches every reader of today" (main side).

### 5. Test-only clock channel and preload exposure

**Files to create or modify:**

- `src/main/ipc/test-clock.ts` — new `registerTestClockIpc(clock: Clock)`.
- `src/main/index.ts` — call it when `fakeClock` is defined.
- `src/preload/index.ts`, `src/preload/index.d.ts` — conditional `testClockNow`.
- `src/main/ipc/test-clock.test.ts` — new.

**Red — tests to write:**

- `test-clock.test.ts`: with a stubbed `ipcMain.on` capturing the listener, a fake clock at
  `2027-07-14T16:00:00.000Z` sets `event.returnValue` to `'2027-07-14T16:00:00.000Z'`; after
  `setFakeNow('2027-07-17T04:30:00.000Z')` the next call returns that instant.

**Green — implementation:**

- `registerTestClockIpc(clock)`: `ipcMain.on('_test:clock-now', (event) => { event.returnValue = clock.now().toISOString() })`
  per `contracts/test-clock-now.md`. DEBUG log `test_clock_now_registered` once.
- `src/main/index.ts`: `if (fakeClock) registerTestClockIpc(fakeClock)`.
- Preload: `...(process.env.WHEELBASE_FAKE_NOW !== undefined ? { testClockNow: (): string => ipcRenderer.sendSync('_test:clock-now') as string } : {})`
  on `api`; `index.d.ts`: `testClockNow?: () => string`.

**Refactor — cleanup to consider:**

- Co-locate with `test-iv-history.ts`'s `_test:ivr-set-now` if that reads better.

**Acceptance criteria covered:**

- "The app's clock reaches every reader of today" (plumbing).

### 6. Renderer app clock

**Files to create or modify:**

- `src/renderer/src/lib/app-clock.ts` — new: `appNow`, `marketToday`.
- `src/renderer/src/lib/dates.ts` — `newYorkToday(now: Date)` required; delete `localToday`, `localDate`.
- `src/renderer/src/lib/app-clock.test.ts`, `app-clock.zones.test.ts`, `dates.test.ts`.

**Red — tests to write:**

- `app-clock.test.ts`: with `window.api.testClockNow` stubbed to return `'2027-07-14T16:00:00.000Z'`,
  `appNow().toISOString()` is that string and `marketToday()` is `'2027-07-14'`.
- Without `testClockNow`, under `vi.useFakeTimers({ toFake: ['Date'] })` +
  `vi.setSystemTime(new Date('2027-07-17T00:30:00.000Z'))`, `marketToday()` is `'2027-07-16'`.
- `app-clock.zones.test.ts`: at `2027-07-17T00:30Z` → `'2027-07-16'`; at `2027-07-17T04:30Z` →
  `'2027-07-17'` in every zone (the outline's `today` column).
- `dates.test.ts`: `newYorkToday(new Date('2027-03-14T06:30:00.000Z'))` → `'2027-03-14'` (EDT
  starts that day) and `newYorkToday(new Date('2027-03-14T04:30:00.000Z'))` → `'2027-03-13'`.

**Green — implementation:**

- `appNow(): Date` → `window.api.testClockNow ? new Date(window.api.testClockNow()) : new Date()`.
- `marketToday(): string` → `newYorkToday(appNow())`.
- Delete renderer `localToday` / `localDate` (callers move in Areas 7–9).

**Refactor — cleanup to consider:**

- Make `test-setup.ts`'s `window.api` stub type-check against the optional member without casts.

**Acceptance criteria covered:**

- "Dates do not depend on the computer's time zone" (renderer `today`); "The app's clock reaches
  every reader of today" (renderer side).

### 7. Renderer DTE on `daysBetween` and the app clock

**Files to create or modify:**

- `src/renderer/src/lib/format.ts` — `computeDte`, `computeDteFromInput`.
- `src/renderer/src/lib/position-list-items.ts` — `toWheelListItem(res, today = marketToday())`.
- `src/renderer/src/lib/pmcc-card-display.ts`, `src/renderer/src/lib/pmcc-card-tier2.ts` — `today: string`.
- Callers that pass `parseISO(today)` to `computeDteFromInput`: `RollPmccShortCallForm`,
  `RollPmccLeapsForm`, `PmccCoverageRuler`, `PmccLegSection`, `lib/pmcc-leaps-roll-view.ts`,
  `lib/pmcc-entry.ts`, `lib/pmcc-roll-coverage.ts` — pass the string.
- Tests: `format.test.ts`, `format.zones.test.ts` (new), `position-list-items.test.ts`,
  `pmcc-card-display.test.ts`, `pmcc-card-tier2.test.ts`, cockpit specs.

**Red — tests to write:**

- `format.test.ts`: `computeDte('2027-07-23', '2027-07-16')` → `7`; `computeDteFromInput('2027-07-23', '2027-07-16')` → `7`;
  `computeDteFromInput('2027-07', '2027-07-16')` → `null`.
- `format.zones.test.ts`: with the system time pinned to `2027-07-17T00:30Z` and no explicit
  `today`, `computeDte('2027-07-23')` → `7` in every zone (the UTC bug returned `6`); at
  `2027-07-17T04:30Z` → `6`.
- `ContextStrip` / `RiskSnapshot` / `VerdictBlock` specs: with the clock pinned to
  `2027-07-17T00:30Z`, a put expiring `2027-07-23` renders `7 DTE` (query by visible text).
- `position-list-items.test.ts`: `toWheelListItem(res, '2027-07-16')` → `dte: 7`.
- `pmcc-card-display.test.ts` / `pmcc-card-tier2.test.ts`: `today '2027-07-16'`, earnings
  `2027-07-20` → `daysToEarnings: 4`; opened `2027-07-01` → `opened 2027-07-01 · 15d ago`.

**Green — implementation:**

- `computeDte(expiration: string, today: string = marketToday()): number` → `daysBetween(today, expiration)`
  (import from `../../../main/core/dte`, as `position-list-items.ts` already does).
- `computeDteFromInput(expiration: string | undefined, today: string = marketToday()): number | null`
  → ISO guard, then `daysBetween`.
- `pmcc-card-tier2.ts` "opened Nd ago" uses `daysBetween(pmcc.openedAt, today)`.
- `PmccCard.tsx` passes nothing (default `marketToday()`), so production behaviour is the app clock.

**Refactor — cleanup to consider:**

- Delete the doc comment on `computeDteFromInput` that contrasts the UTC basis (no longer true).
- Consider whether `computeDte` and `computeDteFromInput` can share one guarded implementation
  without changing `computeDte`'s non-null return type for its existing callers.

**Acceptance criteria covered:**

- "The cockpit and the card agree on DTE in the evening"; outline `dte`; pinned-clock card 9d.

### 8. Renderer form and sheet defaults use `marketToday()`

**Files to create or modify:**

- `AssignmentSheet.tsx`, `OpenCoveredCallSheet.tsx`, `CloseCcEarlySheet.tsx`, `PmccEntryForm.tsx`
  (`localToday()` → `marketToday()`).
- `RollPmccShortCallSheet.tsx`, `RollPmccLeapsSheet.tsx`, `ClosePmccSheet.tsx`,
  `SellPmccShortSheet.tsx` (`today = newYorkToday()` → `today = marketToday()`).
- `RollCcForm.tsx`, `RollCspForm.tsx`, `RollCcSuccess.tsx`, `RollCspSuccess.tsx`,
  `PositionDetailPage.tsx`, `lib/verdict.ts`, `NewWheelForm.tsx`, `NewWheelDerivedRow.tsx`,
  `PmccLegReference.tsx` — no code change beyond Area 7's default unless they pass a `Date`.
- Component tests for each changed sheet.

**Red — tests to write:**

- `OpenCoveredCallSheet.test.tsx`: with `window.api.testClockNow` returning
  `'2027-07-17T00:30:00.000Z'`, the Fill Date field reads `2027-07-16` (query by label).
- `AssignmentSheet.test.tsx`, `CloseCcEarlySheet.test.tsx`, `PmccEntryForm.test.tsx`: same pinned
  clock → default date `2027-07-16`.
- `OpenCoveredCallSheet.zones.test.tsx`: at `2027-07-17T04:30Z`, Fill Date reads `2027-07-17` in
  every zone.
- One PMCC sheet test (e.g. `SellPmccShortSheet.test.tsx`) asserting the default follows
  `testClockNow`, not the system time (set them to different days).

**Green — implementation:**

- Replace each default with `marketToday()`. `OpenCoveredCallSheet` keeps its current state
  handling (converting it to React Hook Form is out of scope); only the initial value changes.

**Refactor — cleanup to consider:**

- Remove now-unused `../lib/dates` imports.

**Acceptance criteria covered:**

- Outline "the fill date field reads `<today>`"; "every default date reads 2027-07-14";
  "Wheel and PMCC actions agree on today" (UI defaults).

### 9. Calendar, `useToday`, call-chain window and the date picker

**Files to create or modify:**

- `src/renderer/src/hooks/useToday.ts`, `src/renderer/src/pages/CalendarPage.tsx`,
  `src/renderer/src/hooks/useCallChain.ts`, `src/renderer/src/components/ui/date-picker.tsx`.
- Tests: `useToday.test.ts`, `CalendarPage.test.tsx`, `useCallChain.test.ts`, `date-picker.test.tsx`.

**Red — tests to write:**

- `useToday.test.ts`: with `testClockNow` at `2027-07-17T00:30Z`, the hook returns local midnight of
  `2027-07-16` (`format(result, 'yyyy-MM-dd')` → `'2027-07-16'`).
- `CalendarPage.test.tsx`: pinned to `2027-07-14T16:00Z`, the page opens on July 2027 and the
  2027-07-14 cell is marked today (`aria-current="date"` or the existing today marker).
- `useCallChain.test.ts`: the requested `expirationFrom` is `today + dteMin` from `'2027-07-14'`.
- `date-picker.test.tsx`: opening the picker highlights 2027-07-14 as today under the pinned app clock.

**Green — implementation:**

- `useToday`: initial state `parseISO(marketToday())`; the rollover timeout is the ms from
  `appNow()` to the next Eastern midnight (`etInstantAt(nextDay, '00:00')` from
  `main/core/trading-calendar`), re-read via `marketToday()` when it fires.
- `CalendarPage`: `startOfMonth(parseISO(marketToday()))` for the initial month and the Today button.
- `useCallChain`: `chainWindow(preset, parseISO(marketToday()), bounds)`.
- `DatePicker`: pass `today={parseISO(marketToday())}` to the calendar; the `parse` reference date
  can stay `new Date()` (it only supplies missing fields, and the format is complete).

**Refactor — cleanup to consider:**

- Check `expiration-calendar.ts`'s "frozen `new Date()`" comment still applies.

**Acceptance criteria covered:**

- "The app's clock reaches every reader of today" (calendar and picker); outline `today`.

### 10. E2e clock infrastructure and the lint guard

**Files to create or modify:**

- `e2e/setup.ts` — default `WHEELBASE_FAKE_NOW`.
- `e2e/dates.ts` — `E2E_NOW`, `E2E_TODAY`, `e2eDate(n)`; delete `localToday`, `localDate`, `nyToday`.
- ~49 e2e specs/helpers — rename call sites; re-derive literal expectations tied to the date.
- `e2e/trading-day-fixtures.ts` — `mostRecentWeekday()` from `E2E_TODAY`.
- `eslint.config.mjs` — `e2e/**/*.ts` override.
- Workaround comments in `pmcc-assignment.spec.ts`, `pmcc-cockpit.spec.ts`,
  `pmcc-retire-short-call.spec.ts`, `pmcc-close-position.spec.ts`,
  `backdated-leg-cost-basis.spec.ts`, `pmcc-sell-short-helpers.ts` — remove; pin the dates they
  could not before.

**Red — tests to write:**

- Lint as the failing test: add the rule first; `pnpm lint` reports every argument-less
  `new Date()` / `Date.now()` in `e2e/`. The area is green when `pnpm lint` passes.
- `e2e/dates.ts` unit check inside the e2e guard spec (Area 11): `e2eDate(0) === E2E_TODAY`,
  `e2eDate(9) === '2027-07-23'`.

**Green — implementation:**

- `export const E2E_NOW = '2027-07-14T16:00:00.000Z'`, `export const E2E_TODAY = '2027-07-14'`,
  `export function e2eDate(offsetDays: number): string` in `e2e/dates.ts`.
- `e2e/setup.ts`: `process.env.WHEELBASE_FAKE_NOW ??= E2E_NOW`.
- Mechanical rename `localToday()` / `nyToday()` → `E2E_TODAY`, `localDate(n)` → `e2eDate(n)`;
  then run the suite and fix specs whose expected copy encodes a weekday, month name or a
  0-DTE/expiration-day assumption.
- ESLint `no-restricted-syntax` for `e2e/**/*.ts` with selectors
  `NewExpression[callee.name='Date'][arguments.length=0]` and
  `CallExpression[callee.object.name='Date'][callee.property.name='now']`; quote-staleness sites
  get `// eslint-disable-next-line no-restricted-syntax -- quote timestamp is an instant`.

**Refactor — cleanup to consider:**

- Helpers that conditionally set `env.WHEELBASE_FAKE_NOW` (`pmcc-close-helpers`,
  `pmcc-timeline-helpers`, `pmcc-cockpit-helpers`) may now drop the `null` branch.
- `ivr-helpers.ts`'s `DEFAULT_FAKE_NOW` stays (IV specs need an after-close instant), but check it
  no longer derives from the real clock.

**Acceptance criteria covered:**

- "The e2e suite does not depend on when it runs".

### 11. E2e Tests

New spec `e2e/host-time-zones.spec.ts` (zone launches) and `e2e/app-clock.spec.ts` (pinned clock).
Fixture: a TSLA wheel with a $240.00 put expiring 2027-07-23 and an AAPL wheel holding 100 shares
in `HOLDING_SHARES`, created through the UI/IPC at launch. Each zone launch asserts its sentinel
(`app.evaluate` and `window.evaluate` of `Intl.DateTimeFormat().resolvedOptions().timeZone`) before
the scenario steps; if the renderer ignores `TZ`, set it with CDP
`Emulation.setTimezoneOverride` (research.md).

**Red — tests to write:**

- `e2e/host-time-zones.spec.ts` — `it('The cockpit and the card agree on DTE in the evening')`:
  `TZ=America/Chicago`, `WHEELBASE_FAKE_NOW=2027-07-17T00:30:00.000Z`; the TSLA card reads
  `7d to expiration` and the TSLA cockpit reads `7 DTE`.
- `e2e/host-time-zones.spec.ts` — `it('Wheel and PMCC actions agree on today')`:
  `TZ=America/Chicago`, `WHEELBASE_FAKE_NOW=2027-07-17T04:30:00.000Z`; open a covered call on AAPL
  and sell a short call on a seeded PMCC (`_test:pmcc-seed-position`, no open short), each with the
  fill date cleared; both recorded legs show fill date `2027-07-17`. (If a form will not submit a
  blank date, send that one action through `window.api` with `fillDate` omitted — the AC is about
  the service default.)
- `e2e/host-time-zones.spec.ts` — `describe('Dates do not depend on the computer\'s time zone')`
  with `it.each` over the 10 outline rows built from `HOST_ZONES` × the two instants, named
  `` `${zone} at ${instant}` ``: the AAPL covered-call sheet's Fill Date reads `<today>`; the TSLA
  card and cockpit read `<dte>`; submitting Fill Date `<tomorrow>` shows
  `Fill date cannot be in the future`.
- `e2e/app-clock.spec.ts` — `it('The app\'s clock reaches every reader of today')`: default
  `WHEELBASE_FAKE_NOW` (`2027-07-14T16:00Z`); the covered-call sheet on AAPL and a new wheel's
  fill date both read `2027-07-14`; the dashboard TSLA card reads `9d to expiration`.
- `e2e/app-clock.spec.ts` — `it('The e2e suite does not depend on when it runs')`:
  `process.env.WHEELBASE_FAKE_NOW === E2E_NOW`, `e2eDate(0) === '2027-07-14'`, and the launched
  app's `positions:get` `valuationDate` for a seeded position is `2027-07-14` — proving the default
  clock reaches the app; the lint rule (Area 10) is the durable half of this AC.
- `e2e/host-time-zones.spec.ts` — `it('Daytime behaviour is unchanged')`: `TZ=America/Chicago`,
  `WHEELBASE_FAKE_NOW=2027-07-14T17:00:00.000Z` (12:00 Central); the covered-call Fill Date reads
  `2027-07-14` (the host-local date, as before) and the TSLA card reads `9d to expiration`.

**Green — implementation:**

- Launch helper `launchInZone({ zone, now })` in `e2e/host-time-zones.spec.ts` (or `e2e/helpers.ts`
  if reused), spreading `process.env` and overriding `TZ` and `WHEELBASE_FAKE_NOW`.
- Seed through existing helpers (`createWheel`, assignment helpers, `_test:pmcc-seed-position`).

**Refactor — cleanup to consider:**

- Share the TSLA/AAPL fixture builder between the two new specs.

**Acceptance criteria covered (AC audit):**

| AC                                                                          | E2e test                                                            |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| The cockpit and the card agree on DTE in the evening                        | `host-time-zones.spec.ts` › same name                               |
| Wheel and PMCC actions agree on today                                       | `host-time-zones.spec.ts` › same name                               |
| Scenario Outline: Dates do not depend on the computer's time zone (10 rows) | `host-time-zones.spec.ts` › describe, one `it.each` case per row    |
| The app's clock reaches every reader of today                               | `app-clock.spec.ts` › same name                                     |
| The e2e suite does not depend on when it runs                               | `app-clock.spec.ts` › same name + `pnpm lint` rule                  |
| Daytime behaviour is unchanged                                              | `host-time-zones.spec.ts` › same name (plus the full suite passing) |
