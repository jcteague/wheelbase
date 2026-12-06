---
story: us-128
kind: bugfix
parent: null
topics: [dates-and-time, wheel-lifecycle, pmcc, alerts, ipc-handlers, position-cards, testing]
status: planned
---

# Implementation Plan: US-128 — Use the Eastern date for "today" everywhere, whatever the computer's time zone

## Summary

Every reader of "today" takes it from one clock and one zone. In the main process,
`registerPositionsHandlers` already computes `easternToday()` from the injectable `getCurrentDate`; every
wheel service, position creation, PMCC entry, both PMCC rolls and `positions:list` now receive it as a
required `{ today }`, and `localToday()` / `localDate()` are deleted. `computeDte` counts days between two
civil dates, and the alert evaluator and screeners pass `etDateOf(now)`. In the renderer, a new
`app-clock.ts` (`appNow()`, `marketToday()`) replaces every local or UTC read of the day; in test builds
it reads main's fake clock through a synchronous preload call. The e2e suite runs on a pinned default
instant with dates as offsets from a literal anchor, and a lint rule keeps the real clock out of `e2e/`.
Done means the seven OPT-33 scenarios pass as e2e tests launched under `TZ=America/Los_Angeles`, `UTC`
and `America/New_York`, the full suite passes under all four zones, and `docs/spec` records the rule.

## Supporting Documents

Read these before starting implementation:

- **User Story & Acceptance Criteria:** Linear [OPT-33](https://linear.app/optionswheel/issue/OPT-33) (`US-128`). Linear is the source; there is no story file.
- **Research & Design Decisions:** `plans/us-128/research.md` (story facts checked against the code, six renderer gaps the story leaves out, ADRs, open questions)
- **Data Model & Signatures:** `plans/us-128/data-model.md` (§ 5 holds every test instant and literal)
- **API Contract:** `plans/us-128/contracts/test-clock-now.md` (the one new channel, test builds only)
- **Quickstart & Verification:** `plans/us-128/quickstart.md`

No production IPC request or response shape changes. `positions:list` and the wheel handlers keep their
payloads; what changes is which day they judge by.

Decisions taken as defaults, pending John (research.md § Open Questions): the six renderer gaps are in
scope (1); migrated e2e files use offsets from a literal anchor (2); the four-zone full run is on demand
(3); this build writes the cited spec page and ADR, which do not exist yet (4); the default e2e instant is
2027-07-16 noon Eastern (5).

## Prerequisites

Already on `main`:

- `etDateOf`, `etInstantAt`, `isIsoDay` (`src/main/core/trading-calendar.ts`); `daysBetween`
  (`src/main/core/dte.ts`); `newYorkToday` (`src/renderer/src/lib/dates.ts`).
- `easternToday()` and the `getCurrentDate` injection in `registerPositionsHandlers`; the PMCC services'
  `{ today, now? }` options (US-115, US-119, US-120, US-111) — the pattern every wheel service follows.
- `createFakeClock` / `setFakeNow` and `WHEELBASE_FAKE_NOW`; `_test:ivr-set-now`; the `NODE_ENV === 'test'`
  registration block in `src/main/index.ts`.
- The per-file `TZ` precedent: `src/main/services/earnings-dates.timezone.test.ts` (US-98).
- The e2e convention that every launch spreads `process.env` (`e2e/setup.ts`).

Build after US-118 (PRs 33–36) merges: it touches `src/renderer/src/lib/format.ts` and four e2e files this
story migrates, and adds `e2e/pmcc-cockpit.spec.ts`, which must be migrated too.

No migration.

## Implementation Areas

### 1. Core — DTE counts days between two civil dates

**Files to create or modify:**

- `src/main/core/dte.ts` — `computeDte(expiration: string | null, today: string): number | null`
- `src/main/core/screener.ts`, `src/main/core/pmcc-screener.ts` — compute `etDateOf(currentDate)` once per run and pass it
- Tests: `src/main/core/dte.test.ts`, `src/main/core/dte.property.test.ts`, `src/main/core/screener.test.ts`, `src/main/core/pmcc-screener.test.ts`, new `src/main/core/screener.timezone.test.ts` (`process.env.TZ = 'America/Los_Angeles'` at file top)

**Red — tests to write:**

- `dte.test.ts`: `computeDte('2027-07-23', '2027-07-17')` is `6`; `('2027-07-23', '2027-07-16')` is `7`; same day is `0`; `('2027-07-15', '2027-07-16')` is `-1`; `null`, `''` and `'2027-13-40'` return `null` (replace the `Date`-based cases).
- `dte.property.test.ts`, property (inverse / round-trip): for any ISO day `t` and integer `n` in −800..800, `computeDte(addDays(t, n), t) === n`.
- `dte.property.test.ts`, property (oracle): `computeDte(e, t) === daysBetween(t, e)` for any two ISO days.
- `dte.property.test.ts`, property (guard): any non-ISO string returns `null`, never `NaN`.
- `screener.timezone.test.ts`: with the host in Los Angeles, a run at `WEST_EVENING` (`2027-07-17T05:30Z`) reports a 2027-07-23 strike at DTE `6`; at `UTC_AHEAD` (`2027-07-17T01:00Z`) at DTE `7`. Same pair for the PMCC screener's `dte`.

**Green — implementation:**

- `computeDte` per `data-model.md` § 2.4: guard null/unparseable, then `daysBetween(today, expiration)`. No default argument.
- `screenWatchlist…` engines: `const today = etDateOf(currentDate)` at the top of the run; every `computeDte` call takes `today`.

**Refactor — cleanup to consider:**

- `computeDte` and `daysBetween` may collapse to one function with a null guard; keep both names only if callers read better.
- Check for duplication and naming consistency.

**Acceptance criteria covered:**

- "West of Eastern, DTE counts from the market's day" and "A UTC computer does not run a day ahead" (engine half).

### 2. Main services take `{ today }`; `localToday()` leaves the main process

**Files to create or modify:**

- `src/main/dates.ts` — delete `localToday`, `localDate`; add `TodayOption` (`data-model.md` § 2.1)
- The eleven services in `data-model.md` § 2.2: `positions.ts` (`createPosition`), `close-csp-position.ts`, `roll-csp-position.ts`, `expire-csp-position.ts`, `open-covered-call-position.ts`, `close-covered-call-position.ts`, `expire-cc-position.ts`, `roll-cc-position.ts`, `create-pmcc-position.ts`, `roll-pmcc-short-call-position.ts`, `roll-pmcc-leaps-position.ts`
- `src/main/test-utils.ts` — `TEST_TODAY`, `TEST_NOW`, `isoDate` anchored on `TEST_TODAY` (`data-model.md` § 5.1)
- `src/main/services/test-fixtures/wheel-chain.ts`, `src/main/services/test-fixtures/pmcc-legs.ts` — pass `{ today }`
- Tests: each service's `*.test.ts`; `src/main/dates.test.ts` (drop the `localToday`/`localDate` cases); `src/main/core/lifecycle.test.ts`, `roll-pmcc-short-call-position.test.ts`, `roll-pmcc-leaps-position.test.ts` (literals instead of `localToday()`); the 22 files using `isoDate` pass `{ today: TEST_TODAY }` or pin `TEST_NOW`

**Red — tests to write:**

- One test per service, in its own test file, that the service judges by the `today` it is given, not the host's day. `openCoveredCallPosition(…, { fillDate: '2027-07-17' }, { today: '2027-07-17' })` records fill date `2027-07-17`; with `{ today: '2027-07-16' }` it throws `fillDate` / `cannot_be_future` / `Fill date cannot be in the future`. Same accept/reject pair for `createPosition`, `closeCspPosition`, `rollCspPosition`, `closeCoveredCallPosition`, `rollCcPosition`.
- Blank fill date takes `today`: `openCoveredCallPosition` with no `fillDate` and `{ today: '2027-07-17' }` records `2027-07-17`; same for the other fill-date services and both PMCC rolls (`rollPmccShortCallPosition`, `rollPmccLeapsPosition` record `fillDate` `2027-07-17`).
- Expiry reference: `expireCspPosition` / `expireCcPosition` on a contract expiring `2027-07-16` succeed with `{ today: '2027-07-16' }` and throw the existing "not yet expired" error with `{ today: '2027-07-15' }`.
- `createPmccPosition` passes `today` to `openPmcc`: a LEAPS fill dated `2027-07-17` is accepted with `{ today: '2027-07-17' }` and rejected with `{ today: '2027-07-16' }`.
- New `src/main/services/wheel-today.timezone.test.ts` (`process.env.TZ = 'America/Los_Angeles'`, clock pinned at `WEST_EVENING` with `vi.setSystemTime`): `openCoveredCallPosition` given `{ today: '2027-07-17' }` accepts `2027-07-17`. This fails today because the service ignores the argument and reads the host's `2027-07-16`.
- Typecheck is the Red for "no caller forgets today": `TodayOption` is required, so `pnpm typecheck` lists every call site until each passes one.

**Green — implementation:**

- Each service replaces `const today = localToday()` with the `today` from its final `options: TodayOption` (creators: `TodayOption & { ivrOnDemand?: IvrOnDemand }`, `data-model.md` § 2.2). Log `today` in each service's existing `*_inputs` DEBUG line.
- `isoDate(n)` = `format(addDays(parseISO(TEST_TODAY), n), 'yyyy-MM-dd')`.

**Refactor — cleanup to consider:**

- The PMCC options types become `TodayOption & { now?: string }` (`data-model.md` Type Design).
- `fillDate ?? today` appears in nine services; extract only if a shared helper reads better than the one-liner.
- Check for duplication and naming consistency.

**Acceptance criteria covered:**

- "West of Eastern, a trade dated on the market's day is accepted" and "A UTC computer does not run a day ahead" (service half).
- "Wheel and PMCC actions agree on today" (both now take the same argument).

### 3. Reads — positions list, PMCC list summary and alerts count from Eastern today

**Files to create or modify:**

- `src/main/services/list-positions.ts` — `listPositions(db, { today })`, `readPmccListItem(db, id, { today })`, `toListItems(db, rows, today)`
- `src/main/services/list-positions-pmcc.ts` — `toLegSummary(leg, side, today)` and callers
- `src/main/services/create-pmcc-position.ts` — `readPmccListItem(db, id, { today })` with its own `today`
- `src/main/services/evaluate-alerts.ts` — `const today = etDateOf(now)`; the three `computeDte` calls take it
- `src/renderer/src/lib/position-list-items.ts`, `src/renderer/src/lib/pmcc-card-display.ts` — compile against the new `computeDte` (temporary `newYorkToday(now)`; Area 6 moves them to `app-clock`)
- Tests: `list-positions.test.ts` (wheel and PMCC list cases), `evaluate-alerts.test.ts`, `evaluate-alerts-pmcc.test.ts`, new `src/main/services/dte-reads.timezone.test.ts` (`TZ = 'UTC'`)

**Red — tests to write:**

- `list-positions.test.ts`: a wheel with a CSP expiring `2027-07-23` lists `dte: 6` with `{ today: '2027-07-17' }` and `7` with `{ today: '2027-07-16' }`.
- PMCC list: a LEAPS expiring `2028-01-21` and short expiring `2027-08-20` report leg `dte` `188` and `34` with `{ today: '2027-07-17' }`.
- `evaluate-alerts`: with `now = UTC_AHEAD` (`2027-07-17T01:00Z`) a CC expiring `2027-07-23` is evaluated at `dte: 7`; with `now = WEST_EVENING` at `6`. Assert through the stored alert or the rule input the suite already observes (e.g. the expiration-imminent threshold crossing at DTE 7 vs 6 with a 7-day window).
- `dte-reads.timezone.test.ts` (`TZ = 'UTC'`, `vi.setSystemTime(UTC_AHEAD)`): `evaluateAlerts({ now: UTC_AHEAD })` counts `7`, not the host's `6`.

**Green — implementation:**

- Thread `today` per `data-model.md` § 2.3. `evaluateAlerts` logs `today` in `alert_evaluation_start`.

**Refactor — cleanup to consider:**

- `readPmccListItem`'s callers: confirm none still reaches for `new Date()`.
- Check for duplication and naming consistency.

**Acceptance criteria covered:**

- "West of Eastern, DTE counts from the market's day"; "A UTC computer does not run a day ahead" (TSLA 7d).

### 4. IPC — every positions handler passes `easternToday()`; test clock channel

**Files to create or modify:**

- `src/main/ipc/positions.ts` — `registerParsedPositionHandler` passes `{ today: easternToday() }` as a fourth argument; `positions:list`, `positions:create`, `positions:create-pmcc`, `positions:expire-cc` pass it too; the five PMCC lambdas collapse onto the registrar
- `src/main/ipc/test-clock.ts` (new) — `registerTestClockIpc(clock)`: `ipcMain.on('_test:clock-now', (e) => { e.returnValue = clock.now().toISOString() })`
- `src/main/index.ts` — call `registerTestClockIpc(fakeClock)` inside the `NODE_ENV === 'test'` block when `fakeClock` is defined
- Tests: `src/main/ipc/positions.test.ts`, new `src/main/ipc/test-clock.test.ts`

**Red — tests to write:**

- `positions.test.ts`, with `getCurrentDate: () => new Date('2027-07-17T05:30:00Z')` (`WEST_EVENING`): `positions:open-cc` with `fillDate: '2027-07-17'` returns `{ ok: true }` and the leg's `fillDate` is `2027-07-17`; with `getCurrentDate` at `UTC_AHEAD` the same payload returns `{ ok: false }` with `field: 'fillDate'`, `code: 'cannot_be_future'`.
- `positions.test.ts`: `positions:list` at `WEST_EVENING` reports the TSLA CSP (`2027-07-23`) at `dte: 6`; at `UTC_AHEAD` at `7`.
- `positions.test.ts`: `positions:open-cc` and `positions:roll-pmcc-short`, each with no `fillDate`, at `WEST_EVENING` both record `2027-07-17` ("Wheel and PMCC actions agree").
- `positions.test.ts`: `positions:create` and `positions:create-pmcc` at `WEST_EVENING` accept a `2027-07-17` fill.
- `test-clock.test.ts`: the registered `_test:clock-now` listener sets `returnValue` to the clock's ISO instant, and follows `setFakeNow` when the clock moves.

**Green — implementation:**

- Widen `registerParsedPositionHandler`'s handler type per `data-model.md` § 2.2 and pass `{ today: easternToday() }`. Handlers stay one service call each.
- `registerTestClockIpc` per `contracts/test-clock-now.md`.

**Refactor — cleanup to consider:**

- `positions:expire-cc` is the one wheel handler not using the registrar; move it onto it if nothing blocks.
- Check for duplication and naming consistency.

**Acceptance criteria covered:**

- All four main-process scenarios end to end at the IPC boundary; "A computer in Eastern time behaves exactly as before" (handlers with an Eastern-noon clock give the same results as before).

### 5. Preload and renderer clock — `appNow()` and `marketToday()`

**Files to create or modify:**

- `src/preload/index.ts` and its type in `src/preload/index.d.ts` — `testClockNow` per `data-model.md` § 3
- `src/renderer/src/lib/app-clock.ts` (new) — `appNow()`, `marketToday()`
- `src/renderer/src/lib/dates.ts` — delete `localToday`, `localDate`; `newYorkToday(now: Date)` loses its default
- `src/renderer/src/hooks/useToday.ts` → `useMarketToday(): string`, rolling over at the next Eastern midnight via `etInstantAt`
- `src/renderer/src/test-setup.ts` — default `window.api.testClockNow` stub returning `null`
- Tests: new `src/renderer/src/lib/app-clock.test.ts`, new `src/renderer/src/lib/app-clock.timezone.test.ts` (`TZ = 'America/Los_Angeles'`), `src/renderer/src/lib/dates.test.ts`, `src/renderer/src/hooks/useToday.test.ts` (renamed with the hook to `useMarketToday.test.ts`)

**Red — tests to write:**

- `app-clock.test.ts`: with `testClockNow` returning `'2027-07-17T05:30:00.000Z'`, `appNow().toISOString()` is that instant and `marketToday()` is `'2027-07-17'`; with it returning `null` and `vi.setSystemTime(UTC_AHEAD)`, `marketToday()` is `'2027-07-16'`.
- `app-clock.timezone.test.ts` (host in Los Angeles, `vi.setSystemTime(WEST_EVENING)`, stub `null`): `marketToday()` is `'2027-07-17'`, where the deleted `localToday()` gave `'2027-07-16'`.
- `useMarketToday`: renders `'2027-07-16'` at `2027-07-17T03:59:00Z` (23:59 EDT) and `'2027-07-17'` after advancing fake timers two minutes; it does not roll at local midnight (host `TZ = 'America/Los_Angeles'`, advance across 07:00Z: value unchanged).

**Green — implementation:**

- Per `data-model.md` §§ 3, 4.1, 4.2. `useMarketToday` schedules its timeout for `etInstantAt(addDays(today, 1), '00:00')`.

**Refactor — cleanup to consider:**

- `newYorkToday` and main's `etDateOf` produce the same string; if the renderer can import `etDateOf` (it already imports from `main/core`), `newYorkToday` can be deleted. Decide here.
- Check for duplication and naming consistency.

**Acceptance criteria covered:**

- Foundation for "a blank fill date defaults to the market's day" and the renderer half of every DTE scenario.

### 6. Renderer — DTE and default dates read the app clock

**Files to create or modify (all per `data-model.md` §§ 4.3–4.4):**

- `src/renderer/src/lib/format.ts` — `computeDte(expiration, today = marketToday())` on `daysBetween`; `computeDteFromInput(expiration, today: string = marketToday())`
- Callers passing `parseISO(today)`: `PmccCoverageRuler.tsx`, `RollPmccLeapsForm.tsx`, `RollPmccShortCallForm.tsx`, `lib/pmcc-leaps-roll-view.ts`, `lib/pmcc-roll-coverage.ts`, `PmccLegSection.tsx`, `lib/pmcc-entry.ts`
- Defaults: `AssignmentSheet.tsx`, `OpenCoveredCallSheet.tsx`, `CloseCcEarlySheet.tsx`, `PmccEntryForm.tsx`, `RollPmccShortCallSheet.tsx`, `RollPmccLeapsSheet.tsx`, `SellPmccShortSheet.tsx`, `ClosePmccSheet.tsx`
- Readers: `pages/CalendarPage.tsx`, `hooks/useCallChain.ts`, `CallContractPicker.tsx`, `lib/position-list-items.ts`, `lib/pmcc-card-display.ts`, `components/ui/date-picker.tsx`
- Tests: `format.test.ts`, the sheet/form specs above (`OpenCoveredCallSheet.test.tsx`, `CloseCcEarlySheet.test.tsx`, `AssignmentSheet.test.tsx`, `PmccEntryForm.test.tsx`), `PmccLegReference.spec.tsx` and `NewWheelDerivedRow.test.tsx` (drop their local `localDate`), `CalendarPage.test.tsx`, `position-list-items.test.ts`, `pmcc-card-display.test.ts`, new `src/renderer/src/components/eastern-defaults.timezone.spec.tsx` (`TZ = 'America/Los_Angeles'`)

**Red — tests to write:**

- `format.test.ts`: `computeDte('2027-07-23', '2027-07-17')` is `6`; with no second argument and `testClockNow` at `UTC_AHEAD`, `7` (the UTC arithmetic gave `6`). `computeDteFromInput('2027-07-23', '2027-07-17')` is `6`; a half-typed `'2027-07-2'` is `null`.
- `eastern-defaults.timezone.spec.tsx` (host Los Angeles, clock `WEST_EVENING`, stub `null`): `OpenCoveredCallSheet`'s fill date field reads `2027-07-17`; `CloseCcEarlySheet` submits `fillDate: '2027-07-17'` when left blank; `AssignmentSheet` shows no future warning for `2027-07-17` and shows it for `2027-07-18`; `PmccEntryForm` defaults its dates to `2027-07-17`.
- `RiskSnapshot` / `ContextStrip` / `VerdictBlock` (one spec, whichever already renders DTE): a CSP expiring `2027-07-23` reads `6d` with the clock at `WEST_EVENING`.
- `CalendarPage.test.tsx`: with `testClockNow` at `E2E_NOW`, the grid opens on July 2027 and marks the 16th as today.
- `position-list-items.test.ts`: `toWheelListItem(res, '2027-07-17')` gives `dte: 6` for `2027-07-23`.
- `pmcc-card-display.test.ts`: days to earnings for `2027-07-20` is `3` with `now = WEST_EVENING`.
- `useCallChain` / `CallContractPicker`: the chain window starts from `appNow()` (assert the window's first expiration with `testClockNow` pinned).

**Green — implementation:**

- Replace each read per `data-model.md` § 4.4. No component reads `new Date()` for a calendar day afterwards; `PositionDetailPage`'s quote age and `useStockQuotes` keep `Date.now()` (instants, research.md).

**Refactor — cleanup to consider:**

- `computeDte` vs `computeDteFromInput` now differ only in the ISO guard; consider one function with the guard.
- `grep -rn "new Date()" src/renderer/src` should list only the instant readers named in research.md.
- Check for duplication and naming consistency.

**Acceptance criteria covered:**

- "West of Eastern, a blank fill date defaults to the market's day"; renderer half of the DTE scenarios; "Wheel and PMCC actions agree on today" (forms).

### 7. E2e infrastructure — a pinned default clock, literal anchors, no real-clock reads

**Files to create or modify:**

- `e2e/dates.ts` — `E2E_NOW`, `E2E_TODAY`, `e2eDate(n)`; delete `localToday`, `localDate`, `nyToday` (`data-model.md` § 5.3)
- `e2e/setup.ts` — `process.env.WHEELBASE_FAKE_NOW ??= E2E_NOW`
- `e2e/quote-clock.ts` (new) — `freshQuoteTimestamp()`; `e2e/market-data-fixtures.ts`, `option-pnl.spec.ts`, `position-cockpit.spec.ts`, `pmcc-helpers.ts` use it for quote and `now` stamps
- The 46 files importing `./dates` (list in research.md) plus `e2e/pmcc-cockpit.spec.ts` from US-118: `localToday()` → `E2E_TODAY`, `localDate(n)` → `e2eDate(n)`, `nyToday()` → `E2E_TODAY`; delete the "wheel services take today from the wall clock" workarounds in `backdated-leg-cost-basis.spec.ts`, `pmcc-assignment.spec.ts`, `pmcc-close-position.spec.ts`, `pmcc-cockpit.spec.ts`
- `e2e/pmcc-roll-helpers.ts` — `dteOf` counts from `E2E_TODAY`
- `e2e/trading-day-fixtures.ts` — anchor on `E2E_TODAY` (a weekday), drop `mostRecentWeekday()` and its "derived rather than pinned" comment
- `e2e/calendar-helpers.ts`, `e2e/helpers.ts`, `e2e/cc-expiration.spec.ts`, `e2e/csp-assignment.spec.ts`, `e2e/open-covered-call.spec.ts` — month navigation and `getFullYear()` from `E2E_TODAY`
- Launch helpers with a `fakeNow: string | null` parameter (`pmcc-close-helpers.ts`, `pmcc-assignment-helpers.ts`, `pmcc-sell-short-helpers.ts`, `pmcc-timeline-helpers.ts`, `ivr-helpers.ts`, `screener-helpers.ts`, `pmcc-cockpit-helpers.ts`) — `fakeNow: string` defaulting to `E2E_NOW`; no "leave the real clock" path
- `eslint.config.mjs` — override for `e2e/**/*.ts`: `no-restricted-syntax` for `NewExpression[callee.name='Date'][arguments.length=0]` and `CallExpression[callee.object.name='Date'][callee.property.name='now']`
- `package.json` — `"test:e2e:zones"`: build once, then run the e2e config under `TZ=America/Los_Angeles`, `America/Chicago`, `America/New_York`, `UTC` in turn

**Red — tests to write:**

- Lint is the Red: add the ESLint override first; `pnpm lint` reports every real-clock read in `e2e/` (expect the 16 `new Date()` files plus `e2e/dates.ts`).
- Run `TZ=America/Los_Angeles pnpm test:e2e` before the migration with `WHEELBASE_FAKE_NOW` defaulted to `E2E_NOW`: specs that still build fixtures from the real clock fail (a 2026 expiration is "in the past" on 2027-07-16). Record the failing list in the phase notes.

**Green — implementation:**

- Migrate each file. Expected values stay the same expression with the anchor swapped, so a reviewer can check each hunk mechanically.
- `freshQuoteTimestamp()` carries the single `// eslint-disable-next-line no-restricted-syntax -- quote staleness is an instant the renderer judges by the real clock` comment.

**Refactor — cleanup to consider:**

- Several specs define their own launch function with the same env; fold them onto one helper only where the env is identical.
- Check for duplication and naming consistency.

**Acceptance criteria covered:**

- "The e2e suite passes at any hour in any time zone" (no expected value derived from the real clock; lint keeps it so).

### 8. E2e Tests

**Files to create or modify:**

- `e2e/eastern-today.spec.ts` (new) — every date a literal. Each test launches on a fresh DB with `TZ` and `WHEELBASE_FAKE_NOW` set in the launch env (`data-model.md` § 5.2), seeds the story's background through the UI (AAPL wheel to HOLDING_SHARES; TSLA $240.00 put expiring 2027-07-23), then acts.
- `e2e/eastern-today-helpers.ts` (new) — `launchAt({ tz, now })`, `seedBackground(page)`

**Red — tests to write (one `it()` per AC; names mirror the AC):**

- AC-1 → `it('west of Eastern, a trade dated on the market\'s day is accepted')`: `TZ=America/Los_Angeles`, `now=WEST_EVENING`; open a covered call on AAPL with fill date `2027-07-17`; the leg history shows fill `2027-07-17`.
- AC-2 → `it('west of Eastern, a blank fill date defaults to the market\'s day')`: same launch; open the covered-call sheet on AAPL; the fill date field reads `2027-07-17`.
- AC-3 → `it('west of Eastern, DTE counts from the market\'s day')`: same launch; the dashboard's TSLA card reads `6d` to expiration.
- AC-4 → `it('a UTC computer does not run a day ahead')`: `TZ=UTC`, `now=UTC_AHEAD`; a covered call on AAPL with fill date `2027-07-17` is rejected with `Fill date cannot be in the future`, and the TSLA card reads `7d`.
- AC-5 → `it('wheel and PMCC actions agree on today')`: `TZ=America/Los_Angeles`, `now=WEST_EVENING`; record a covered call on AAPL and a PMCC entry (seeded LEAPS + short via `_test:pmcc-seed-position`, then a short-call roll from the UI) with the date left blank; both legs read `2027-07-17` in their leg histories.
- AC-6 → `it('the e2e suite passes at any hour in any time zone')`: `TZ=America/Los_Angeles`, `now=WEST_EVENING`; the renderer's `marketToday()` (read through the covered-call sheet's default) equals `positions:get`'s `valuationDate` (`2027-07-17`), proving renderer and main share one pinned clock across a New York midnight the host has not reached. The suite-wide half is Area 7's lint rule and `pnpm test:e2e:zones`.
- AC-7 → `it('a computer in Eastern time behaves exactly as before')`: `TZ=America/New_York`, `now=E2E_NOW`; open a covered call with the date blank and view the dashboard: the fill date reads `2027-07-16` and TSLA reads `7d`, the values the pre-US-128 app gives on an Eastern host.

**Green — implementation:**

- Areas 1–7 make these pass; this area adds only the spec and its helpers.

**Refactor — cleanup to consider:**

- Share `launchAt` with Area 7's launch helpers if the env matches.

**Acceptance criteria covered:**

- AC audit: all seven OPT-33 scenarios map one-to-one to AC-1 … AC-7 above.
