---
story: us-128
kind: bugfix
parent: null
topics: [dates-and-time, wheel-lifecycle, pmcc, alerts, ipc-handlers, position-cards, testing]
status: planned
---

# Implementation Plan: US-128 — One clock for "today" and DTE, and an e2e suite that never reads the real clock

## Summary

Every reader of "today" takes it from one injected clock, and every calendar day comes from that clock in
Eastern time. In the main process, `registerPositionsHandlers` already computes `easternToday()` from
`getCurrentDate`. Every wheel service, position creation, PMCC entry, both PMCC rolls and `positions:list`
now receive it as a required `{ today }`, and `localToday()` / `localDate()` are deleted. `computeDte`
counts the days between two civil dates. In the renderer, a new `app-clock.ts` (`appNow()`,
`marketToday()`) replaces every local or UTC read of the day, which fixes the cockpit's evening DTE. In
test builds it reads main's fake clock through a synchronous preload call. The e2e suite runs on one
pinned default instant, and a lint rule keeps the real clock out of `e2e/`.

Done means:

- the six OPT-33 scenarios pass as e2e tests, the Scenario Outline in all ten zone/instant rows;
- the zone tests pass in every zone of the matrix;
- the full e2e suite passes on its pinned clock whatever the hour;
- `docs/spec/domain/dates-and-time.md` no longer lists the three departures this story removes.

**Scope (OPT-33, trimmed 2026-12-06, revised 2026-12-07):** the bug is that clocks disagree. Eastern is
the zone because it is the market's day, and the app never reads the computer's zone, so it is correct
anywhere by construction. Version 1 targets US users, but the app must be **international-ready**, so a
zone matrix proves it:

- **Zones:** `America/Los_Angeles`, `America/Chicago`, `Europe/London`, `Asia/Tokyo` and `UTC`, covering
  both sides of UTC and a server.
- **How it runs:** Vitest projects run every `*.zones.test.ts(x)` once per zone in `pnpm test`. The e2e
  Scenario Outline launches Electron in each zone.

Out of scope:

- running the whole e2e suite in several zones;
- defaulting fill dates to the most recent session;
- non-date internationalisation (currency, locale formatting, tax).

## Supporting Documents

Read these before starting implementation:

- **User Story & Acceptance Criteria:** Linear [OPT-33](https://linear.app/optionswheel/issue/OPT-33) (`US-128`). Linear is the source; there is no story file.
- **Research & Design Decisions:** `plans/us-128/research.md` (story facts checked against the code, the renderer gaps the story names, ADRs, resolved questions)
- **Data Model & Signatures:** `plans/us-128/data-model.md` (§ 5 holds every test instant and literal)
- **API Contract:** `plans/us-128/contracts/test-clock-now.md` (the one new channel, test builds only)
- **Quickstart & Verification:** `plans/us-128/quickstart.md`

No production IPC request or response shape changes. `positions:list` and the wheel handlers keep their
payloads; what changes is which day they judge by.

## Prerequisites

Already on `main`:

- `etDateOf`, `etInstantAt`, `isIsoDay` (`src/main/core/trading-calendar.ts`); `daysBetween`
  (`src/main/core/dte.ts`); `newYorkToday` (`src/renderer/src/lib/dates.ts`).
- `easternToday()` and the `getCurrentDate` injection in `registerPositionsHandlers`. The PMCC services'
  `{ today, now? }` options (US-115, US-119, US-120, US-111) are the pattern every wheel service follows.
- `createFakeClock` / `setFakeNow` and `WHEELBASE_FAKE_NOW`; `_test:ivr-set-now`; the `NODE_ENV === 'test'`
  registration block in `src/main/index.ts`.
- The per-file `TZ` precedent: `src/main/services/earnings-dates.timezone.test.ts` (US-98). It stays
  as is; the zone matrix is new.
- Vitest 4 `projects` in `vitest.config.ts` (`main`, `renderer`); the zone projects are added beside them.
- The e2e convention that every launch spreads `process.env` (`e2e/setup.ts`).
- US-118 (merged, `f55d2a4`), including `e2e/pmcc-cockpit.spec.ts`, which this story migrates too.
- `docs/spec/domain/dates-and-time.md` and the `eastern-civil-dates` ADR (merged, `ff3be8a`).

No migration.

## Implementation Areas

### 1. Core — DTE counts days between two civil dates; the zone matrix

**Files to create or modify:**

- `vitest.config.ts` — zone projects (`data-model.md` § 6). For each zone in `TEST_ZONES`, add a
  `main@<zone>` project (node, `src/{main,shared}/**/*.zones.test.ts`) and a `renderer@<zone>` project
  (jsdom, `src/renderer/**/*.zones.test.{ts,tsx}`, same setup file and alias as `renderer`). Each sets
  `test.env.TZ`. The `main` and `renderer` projects exclude `**/*.zones.test.*`.
- `src/shared/test-zones.ts` (new) — `TEST_ZONES` (the five zones), shared by the config and the tests
- `src/main/core/dte.ts` — `computeDte(expiration: string | null, today: string): number | null`
- `src/main/core/screener.ts`, `src/main/core/pmcc-screener.ts` — compute `etDateOf(currentDate)` once per run and pass it
- Tests: `src/main/core/dte.test.ts`, `src/main/core/dte.property.test.ts`, new `src/main/core/dte.zones.test.ts`, `src/main/core/screener.test.ts`, `src/main/core/pmcc-screener.test.ts`

**Red — tests to write:**

- `dte.zones.test.ts`, zone canary: `Intl.DateTimeFormat().resolvedOptions().timeZone` equals the project's `TZ`. This proves `test.env.TZ` took effect before the file ran. If it does not, fall back to a `pnpm test:zones` script that loops `TZ=<zone> vitest run` over the zone files, and record the fallback in research.md.
- `dte.zones.test.ts`, inverse property, run in every zone: `computeDte(addDays(t, n), t) === n` for any ISO day `t` and `n` in −800..800. The generated days must span the US, UK and southern-hemisphere DST changes, so `isoDay` covers all months.

- `dte.test.ts`: `computeDte('2027-07-23', '2027-07-17')` is `6`; `('2027-07-23', '2027-07-16')` is `7`; same day is `0`; `('2027-07-15', '2027-07-16')` is `-1`; `null`, `''` and `'2027-13-40'` return `null`. These replace the `Date`-based cases.
- `dte.property.test.ts`, inverse / round-trip property: for any ISO day `t` and integer `n` in −800..800, `computeDte(addDays(t, n), t) === n`.
- `dte.property.test.ts`, oracle property: `computeDte(e, t) === daysBetween(t, e)` for any two ISO days.
- `dte.property.test.ts`, guard property: any non-ISO string returns `null`, never `NaN`.
- `screener.test.ts` / `pmcc-screener.test.ts`: a run at `ET_PAST_MIDNIGHT` (`2027-07-17T04:30Z`, 00:30 EDT on the 17th) reports a 2027-07-23 expiration at DTE `6`. A run at `ET_EVENING` (`2027-07-17T00:30Z`, 20:30 EDT on the 16th) reports it at `7`.

**Green — implementation:**

- `computeDte` per `data-model.md` § 2.4: guard null or unparseable input, then return `daysBetween(today, expiration)`. No default argument.
- Screener engines: compute `const today = etDateOf(currentDate)` once at the top of the run. Every `computeDte` call takes `today`.

**Refactor — cleanup to consider:**

- `computeDte` and `daysBetween` may collapse to one function with a null guard; keep both names only if callers read better.
- Check for duplication and naming consistency.

**Acceptance criteria covered:**

- "The cockpit and the card agree on DTE in the evening": engine half, one DTE definition.
- "Dates do not depend on the computer's time zone": the DTE arithmetic in every zone.

### 2. Main services take `{ today }`; `localToday()` leaves the main process

**Files to create or modify:**

- `src/main/dates.ts` — delete `localToday` and `localDate`; add `TodayOption` (`data-model.md` § 2.1)
- The eleven services in `data-model.md` § 2.2: `positions.ts` (`createPosition`), `close-csp-position.ts`, `roll-csp-position.ts`, `expire-csp-position.ts`, `open-covered-call-position.ts`, `close-covered-call-position.ts`, `expire-cc-position.ts`, `roll-cc-position.ts`, `create-pmcc-position.ts`, `roll-pmcc-short-call-position.ts`, `roll-pmcc-leaps-position.ts`
- `src/main/test-utils.ts` — `TEST_TODAY`, `TEST_NOW`, and `isoDate` anchored on `TEST_TODAY` (`data-model.md` § 5.1)
- `src/main/services/test-fixtures/wheel-chain.ts`, `src/main/services/test-fixtures/pmcc-legs.ts` — pass `{ today }`
- Tests:
  - each service's `*.test.ts`;
  - `src/main/dates.test.ts`: drop the `localToday` / `localDate` cases;
  - `src/main/core/lifecycle.test.ts`, `roll-pmcc-short-call-position.test.ts`, `roll-pmcc-leaps-position.test.ts`: literals instead of `localToday()`;
  - the 22 files that use `isoDate`: pass `{ today: TEST_TODAY }` or pin `TEST_NOW`.

**Red — tests to write:**

- One test per service, in its own test file, proving that the service judges by the `today` it is given, not the host's day:
  - `openCoveredCallPosition(…, { fillDate: '2027-07-17' }, { today: '2027-07-17' })` records fill date `2027-07-17`.
  - With `{ today: '2027-07-16' }`, the same call throws `fillDate` / `cannot_be_future` / `Fill date cannot be in the future`.
  - Write the same accept/reject pair for `createPosition`, `closeCspPosition`, `rollCspPosition`, `closeCoveredCallPosition` and `rollCcPosition`.
- A blank fill date takes `today`: `openCoveredCallPosition` with no `fillDate` and `{ today: '2027-07-17' }` records `2027-07-17`. The same holds for the other fill-date services and for both PMCC rolls: `rollPmccShortCallPosition` and `rollPmccLeapsPosition` record `fillDate` `2027-07-17`.
- Expiry reference: `expireCspPosition` and `expireCcPosition` on a contract expiring `2027-07-16` succeed with `{ today: '2027-07-16' }`. With `{ today: '2027-07-15' }` they throw the existing "not yet expired" error.
- `createPmccPosition` passes `today` to `openPmcc`: a LEAPS fill dated `2027-07-17` is accepted with `{ today: '2027-07-17' }` and rejected with `{ today: '2027-07-16' }`.
- Typecheck is the Red for "no caller forgets today". `TodayOption` is required, so `pnpm typecheck` lists every call site until each passes one.

**Green — implementation:**

- Each service replaces `const today = localToday()` with the `today` from its final `options: TodayOption` argument. The two creators take `TodayOption & { ivrOnDemand?: IvrOnDemand }` (`data-model.md` § 2.2). Log `today` in each service's existing `*_inputs` DEBUG line.
- `isoDate(n)` = `format(addDays(parseISO(TEST_TODAY), n), 'yyyy-MM-dd')`.

**Refactor — cleanup to consider:**

- The PMCC options types become `TodayOption & { now?: string }` (`data-model.md` Type Design).
- `fillDate ?? today` appears in nine services. Extract it only if a shared helper reads better than the one-liner.
- Check for duplication and naming consistency.

**Acceptance criteria covered:**

- "Wheel and PMCC actions agree on today": both kinds of service now take the same argument.

### 3. Reads — positions list, PMCC list summary and alerts count from Eastern today

**Files to create or modify:**

- `src/main/services/list-positions.ts` — `listPositions(db, { today })`, `readPmccListItem(db, id, { today })`, `toListItems(db, rows, today)`
- `src/main/services/list-positions-pmcc.ts` — `toLegSummary(leg, side, today)` and its callers
- `src/main/services/create-pmcc-position.ts` — `readPmccListItem(db, id, { today })` with its own `today`
- `src/main/services/evaluate-alerts.ts` — `const today = etDateOf(now)`; the three `computeDte` calls take it
- `src/renderer/src/lib/position-list-items.ts`, `src/renderer/src/lib/pmcc-card-display.ts` — compile against the new `computeDte` with a temporary `newYorkToday(now)`; Area 6 moves them to `app-clock`
- Tests: `list-positions.test.ts` (wheel and PMCC list cases), `evaluate-alerts.test.ts`, `evaluate-alerts-pmcc.test.ts`

**Red — tests to write:**

- `list-positions.test.ts`: a wheel with a CSP expiring `2027-07-23` lists `dte: 6` with `{ today: '2027-07-17' }` and `dte: 7` with `{ today: '2027-07-16' }`.
- PMCC list: a LEAPS expiring `2028-01-21` and a short expiring `2027-08-20` report leg `dte` `188` and `34` with `{ today: '2027-07-17' }`.
- `evaluate-alerts`: with `now = ET_EVENING`, a CC expiring `2027-07-23` is evaluated at `dte: 7`; with `now = ET_PAST_MIDNIGHT`, at `6`. Assert through the stored alert or the rule input the suite already observes; for example, the expiration-imminent threshold crossing at DTE 7 vs 6 with a 7-day window.

**Green — implementation:**

- Thread `today` through per `data-model.md` § 2.3. `evaluateAlerts` logs `today` in `alert_evaluation_start`.

**Refactor — cleanup to consider:**

- `readPmccListItem`'s callers: confirm none still reaches for `new Date()`.
- Check for duplication and naming consistency.

**Acceptance criteria covered:**

- "The cockpit and the card agree on DTE in the evening": the card's DTE comes from `positions:list`.

### 4. IPC — every positions handler passes `easternToday()`; test clock channel

**Files to create or modify:**

- `src/main/ipc/positions.ts`:
  - `registerParsedPositionHandler` passes `{ today: easternToday() }` as a fourth argument;
  - `positions:list`, `positions:create`, `positions:create-pmcc` and `positions:expire-cc` pass it too;
  - the five PMCC lambdas collapse onto the registrar.
- `src/main/ipc/test-clock.ts` (new) — `registerTestClockIpc(clock)`: `ipcMain.on('_test:clock-now', (e) => { e.returnValue = clock.now().toISOString() })`
- `src/main/index.ts` — call `registerTestClockIpc(fakeClock)` inside the `NODE_ENV === 'test'` block when `fakeClock` is defined
- Tests: `src/main/ipc/positions.test.ts`, new `src/main/ipc/test-clock.test.ts`, new `src/main/ipc/positions.zones.test.ts` (runs in every zone of the matrix)

**Red — tests to write:**

- `positions.test.ts`, with `getCurrentDate: () => ET_PAST_MIDNIGHT`:
  - `positions:open-cc` with `fillDate: '2027-07-17'` returns `{ ok: true }`, and the leg's `fillDate` is `2027-07-17`.
  - With `getCurrentDate` at `ET_EVENING`, the same payload returns `{ ok: false }` with `field: 'fillDate'`, `code: 'cannot_be_future'`.
- `positions.test.ts`: `positions:list` reports the TSLA CSP (`2027-07-23`) at `dte: 6` at `ET_PAST_MIDNIGHT` and at `7` at `ET_EVENING`.
- `positions.test.ts` ("Wheel and PMCC actions agree"): `positions:open-cc` and `positions:roll-pmcc-short`, each with no `fillDate`, both record `2027-07-17` at `ET_PAST_MIDNIGHT`.
- `positions.zones.test.ts`, run in every zone, with one table of `data-model.md` § 5.2 rows:
  - At `ET_EVENING`, a blank-dated `positions:open-cc` records `2027-07-16`, a fill of `2027-07-17` is rejected with `fillDate` / `cannot_be_future`, and `positions:list` reports TSLA at `dte: 7`.
  - At `ET_PAST_MIDNIGHT`, the same calls give `2027-07-17`, a rejection of `2027-07-18`, and `dte: 6`.
  - The expected values are identical in every zone. That is the assertion: the host zone is never read.
- `test-clock.test.ts`: the registered `_test:clock-now` listener sets `returnValue` to the clock's ISO instant, and follows `setFakeNow` when the clock moves.

**Green — implementation:**

- Widen `registerParsedPositionHandler`'s handler type per `data-model.md` § 2.2 and pass `{ today: easternToday() }`. Handlers stay one service call each.
- `registerTestClockIpc` per `contracts/test-clock-now.md`.

**Refactor — cleanup to consider:**

- `positions:expire-cc` is the one wheel handler not using the registrar; move it onto the registrar if nothing blocks.
- Check for duplication and naming consistency.

**Acceptance criteria covered:**

- "Wheel and PMCC actions agree on today" and "Daytime behaviour is unchanged", at the IPC boundary.
- "Dates do not depend on the computer's time zone" (main process).

### 5. Preload and renderer clock — `appNow()` and `marketToday()`

**Files to create or modify:**

- `src/preload/index.ts` and its type in `src/preload/index.d.ts` — `testClockNow` per `data-model.md` § 3
- `src/renderer/src/lib/app-clock.ts` (new) — `appNow()`, `marketToday()`
- `src/renderer/src/lib/dates.ts` — delete `localToday` and `localDate`; `newYorkToday(now: Date)` loses its default
- `src/renderer/src/hooks/useToday.ts` → `useMarketToday(): string`, which rolls over at the next Eastern midnight via `etInstantAt`
- `src/renderer/src/test-setup.ts` — a default `window.api.testClockNow` stub returning `null`
- Tests:
  - new `src/renderer/src/lib/app-clock.test.ts`;
  - new `src/renderer/src/lib/app-clock.zones.test.ts` (runs in every zone of the matrix);
  - `src/renderer/src/lib/dates.test.ts`;
  - `src/renderer/src/hooks/useToday.test.ts`, renamed with the hook to `useMarketToday.test.ts`.

**Red — tests to write:**

- `app-clock.test.ts`:
  - With `testClockNow` returning `'2027-07-17T04:30:00.000Z'`, `appNow().toISOString()` is that instant and `marketToday()` is `'2027-07-17'`.
  - With it returning `null` and `vi.setSystemTime(ET_EVENING)`, `marketToday()` is `'2027-07-16'`.
- `app-clock.zones.test.ts`, run in every zone with the stub returning `null`:
  - At `ET_EVENING`, `marketToday()` is `'2027-07-16'`, even though London, Tokyo and UTC are already on the 17th.
  - At `ET_PAST_MIDNIGHT`, `marketToday()` is `'2027-07-17'`, even though Los Angeles and Chicago are still on the 16th.
- `useMarketToday`: renders `'2027-07-16'` at `2027-07-17T03:59:00Z` (23:59 EDT) and `'2027-07-17'` after advancing fake timers two minutes.

**Green — implementation:**

- Per `data-model.md` §§ 3, 4.1, 4.2. `useMarketToday` schedules its timeout for `etInstantAt(addDays(today, 1), '00:00')`.

**Refactor — cleanup to consider:**

- `newYorkToday` and main's `etDateOf` produce the same string. If the renderer can import `etDateOf` (it already imports from `main/core`), `newYorkToday` can be deleted. Decide here.
- Check for duplication and naming consistency.

**Acceptance criteria covered:**

- "The app's clock reaches every reader of today" (renderer foundation). This also lays the foundation for the cockpit DTE fix.
- "Dates do not depend on the computer's time zone" (renderer clock).

### 6. Renderer — DTE and default dates read the app clock

**Files to create or modify (all per `data-model.md` §§ 4.3–4.4):**

- `src/renderer/src/lib/format.ts` — `computeDte(expiration, today = marketToday())` on `daysBetween`; `computeDteFromInput(expiration, today: string = marketToday())`
- Callers that currently pass `parseISO(today)`: `PmccCoverageRuler.tsx`, `RollPmccLeapsForm.tsx`, `RollPmccShortCallForm.tsx`, `lib/pmcc-leaps-roll-view.ts`, `lib/pmcc-roll-coverage.ts`, `PmccLegSection.tsx`, `lib/pmcc-entry.ts`
- Defaults: `AssignmentSheet.tsx`, `OpenCoveredCallSheet.tsx`, `CloseCcEarlySheet.tsx`, `PmccEntryForm.tsx`, `RollPmccShortCallSheet.tsx`, `RollPmccLeapsSheet.tsx`, `SellPmccShortSheet.tsx`, `ClosePmccSheet.tsx`
- Readers: `pages/CalendarPage.tsx`, `hooks/useCallChain.ts`, `CallContractPicker.tsx`, `lib/position-list-items.ts`, `lib/pmcc-card-display.ts`, `components/ui/date-picker.tsx`
- Tests:
  - `format.test.ts`;
  - new `src/renderer/src/lib/format.zones.test.ts` (runs in every zone of the matrix);
  - the sheet and form specs (`OpenCoveredCallSheet.test.tsx`, `CloseCcEarlySheet.test.tsx`, `AssignmentSheet.test.tsx`, `PmccEntryForm.test.tsx`);
  - `PmccLegReference.spec.tsx` and `NewWheelDerivedRow.test.tsx`: drop their local `localDate`;
  - `CalendarPage.test.tsx`, `position-list-items.test.ts`, `pmcc-card-display.test.ts`;
  - the cockpit spec that renders DTE (`RiskSnapshot`, `ContextStrip` or `VerdictBlock`).

**Red — tests to write:**

- `format.test.ts`: `computeDte('2027-07-23', '2027-07-16')` is `7`. With no second argument and `testClockNow` at `ET_EVENING`, it is also `7`; the UTC arithmetic gave `6`, which is the evening bug. `computeDteFromInput('2027-07-23', '2027-07-17')` is `6`, and a half-typed `'2027-07-2'` is `null`.
- `format.zones.test.ts`, run in every zone with `testClockNow` stubbed:
  - `computeDte('2027-07-23')` is `7` at `ET_EVENING` and `6` at `ET_PAST_MIDNIGHT`.
  - `computeDteFromInput('2027-07-23')` gives the same values.
  - These catch both classic leaks: a date-only string round-tripped through `toISOString()` slips a day in zones ahead of UTC, and `new Date('YYYY-MM-DD')` read as a local day slips a day in zones behind it.
- Cockpit (`RiskSnapshot`, `ContextStrip` or `VerdictBlock`, one spec, whichever already renders DTE): a CSP expiring `2027-07-23` reads `7` DTE with `testClockNow` at `ET_EVENING`.
- With `testClockNow` stubbed to `E2E_NOW` (`2027-07-14T16:00Z`):
  - `OpenCoveredCallSheet`'s fill date field reads `2027-07-14`;
  - `CloseCcEarlySheet` submits `fillDate: '2027-07-14'` when left blank;
  - `AssignmentSheet` shows no future warning for `2027-07-14` and shows it for `2027-07-15`;
  - `PmccEntryForm` defaults its dates to `2027-07-14`.
- `CalendarPage.test.tsx`: with `testClockNow` at `E2E_NOW`, the grid opens on July 2027 and marks the 14th as today.
- `position-list-items.test.ts`: `toWheelListItem(res, '2027-07-14')` gives `dte: 9` for `2027-07-23`.
- `pmcc-card-display.test.ts`: days to earnings for `2027-07-20` is `6` with `now = E2E_NOW`.
- `useCallChain` / `CallContractPicker`: the chain window starts from `appNow()`. Assert the window's first expiration with `testClockNow` pinned.

**Green — implementation:**

- Replace each read per `data-model.md` § 4.4. Afterwards, no component reads `new Date()` for a calendar day. `PositionDetailPage`'s quote age and `useStockQuotes` keep `Date.now()`: they read instants (research.md).

**Refactor — cleanup to consider:**

- `computeDte` and `computeDteFromInput` now differ only in the ISO guard; consider one function with the guard.
- `grep -rn "new Date()" src/renderer/src` should list only the instant readers named in research.md.
- Check for duplication and naming consistency.

**Acceptance criteria covered:**

- "The cockpit and the card agree on DTE in the evening": renderer half, the UTC fix.
- "Dates do not depend on the computer's time zone": renderer DTE.
- "The app's clock reaches every reader of today": forms, calendar, chain.
- "Wheel and PMCC actions agree on today": form defaults.

### 7. E2e infrastructure — a pinned default clock, literal anchors, no real-clock reads

**Files to create or modify:**

- `e2e/dates.ts` — `E2E_NOW`, `E2E_TODAY`, `e2eDate(n)`; delete `localToday`, `localDate` and `nyToday` (`data-model.md` § 5.3)
- `e2e/setup.ts` — `process.env.WHEELBASE_FAKE_NOW ??= E2E_NOW`
- `e2e/quote-clock.ts` (new) — `freshQuoteTimestamp()`. `e2e/market-data-fixtures.ts`, `option-pnl.spec.ts`, `position-cockpit.spec.ts` and `pmcc-helpers.ts` use it for quote and `now` stamps.
- The 46 files that import `./dates` (listed in research.md), plus `e2e/pmcc-cockpit.spec.ts`:
  - `localToday()` → `E2E_TODAY`, `localDate(n)` → `e2eDate(n)`, `nyToday()` → `E2E_TODAY`;
  - delete the "wheel services take today from the wall clock" workarounds in `backdated-leg-cost-basis.spec.ts`, `pmcc-assignment.spec.ts`, `pmcc-close-position.spec.ts` and `pmcc-cockpit.spec.ts`.
- `e2e/pmcc-roll-helpers.ts` — `dteOf` counts from `E2E_TODAY`
- `e2e/trading-day-fixtures.ts` — anchor on `E2E_TODAY` (a Wednesday); drop `mostRecentWeekday()` and its "derived rather than pinned" comment
- `e2e/calendar-helpers.ts`, `e2e/helpers.ts`, `e2e/cc-expiration.spec.ts`, `e2e/csp-assignment.spec.ts`, `e2e/open-covered-call.spec.ts` — month navigation and `getFullYear()` from `E2E_TODAY`
- Launch helpers with a `fakeNow: string | null` parameter (`pmcc-close-helpers.ts`, `pmcc-assignment-helpers.ts`, `pmcc-sell-short-helpers.ts`, `pmcc-timeline-helpers.ts`, `ivr-helpers.ts`, `screener-helpers.ts`, `pmcc-cockpit-helpers.ts`) — `fakeNow: string`, defaulting to `E2E_NOW`; no "leave the real clock" path. Helpers that already pin their own instant (e.g. `pmcc-close-helpers`' `JUL_19`) keep it.
- `eslint.config.mjs` — an override for `e2e/**/*.ts`: `no-restricted-syntax` for `NewExpression[callee.name='Date'][arguments.length=0]` and `CallExpression[callee.object.name='Date'][callee.property.name='now']`

**Red — tests to write:**

- Lint is the Red: add the ESLint override first. `pnpm lint` should report every real-clock read in `e2e/`: expect the 16 `new Date()` files plus `e2e/dates.ts`.
- Run `pnpm test:e2e` before the migration, with `WHEELBASE_FAKE_NOW` defaulted to `E2E_NOW`. Specs that still build fixtures from the real clock fail, because a 2026 expiration is "in the past" on 2027-07-14. Record the failing list in the phase notes.

**Green — implementation:**

- Migrate each file. Expected values stay the same expression with the anchor swapped, so a reviewer can check each hunk mechanically.
- `freshQuoteTimestamp()` carries the only disable comment: `// eslint-disable-next-line no-restricted-syntax -- quote staleness is an instant the renderer judges by the real clock`.

**Refactor — cleanup to consider:**

- Several specs define their own launch function with the same env. Fold them onto one helper only where the env is identical.
- Check for duplication and naming consistency.

**Acceptance criteria covered:**

- "The e2e suite does not depend on when it runs": no fixture or expected value comes from the real clock, and the lint rule keeps it that way.

### 8. E2e Tests

**Files to create or modify:**

- `e2e/one-clock.spec.ts` (new) — every date is a literal. Each test launches on a fresh DB with its own `TZ` and `WHEELBASE_FAKE_NOW` (`data-model.md` § 5.2). It seeds the story's background (TSLA $240.00 put expiring 2027-07-23; AAPL wheel to HOLDING_SHARES), then acts. The ten zone rows seed through `_test:` IPC to keep their runtime down; the other scenarios seed through the UI.
- `e2e/one-clock-helpers.ts` (new) — `launchAt({ tz, now })`, `seedBackground(page)`, `ZONE_ROWS` (the Scenario Outline's Examples as one table)

**Red — tests to write (one `it()` per AC; names mirror the AC):**

- AC-1 → `it('the cockpit and the card agree on DTE in the evening')`: `TZ=America/Chicago`, `now=ET_EVENING`. The dashboard's TSLA card reads `7d`; open TSLA, and the cockpit reads `7` DTE.
- AC-2 → `it('wheel and PMCC actions agree on today')`: `TZ=America/Chicago`, `now=ET_PAST_MIDNIGHT`. Seed a PMCC (LEAPS + short via `_test:pmcc-seed-position`). Record a covered call on AAPL and a PMCC short-call roll from the UI, each with the date left blank. Both legs read `2027-07-17` in their leg histories.
- AC-3 → `it.each(ZONE_ROWS)('dates do not depend on the computer\'s time zone: $zone at $instant', …)`: one row per line of the Scenario Outline's two Examples tables (five zones × two instants). Launch with `TZ=<zone>` and `now=<instant>`:
  - the covered-call sheet on AAPL defaults to `<today>`;
  - the TSLA card and cockpit read `<dte>`;
  - a fill dated `<tomorrow>` is rejected with `Fill date cannot be in the future`.
- AC-4 → `it('the app\'s clock reaches every reader of today')`: `TZ=America/Chicago`, `now=E2E_NOW`.
  - The covered-call sheet on AAPL defaults its fill date to `2027-07-14`.
  - The new-wheel form defaults its fill date to `2027-07-14`.
  - The renderer's default equals `positions:get`'s `valuationDate`.
  - The dashboard's TSLA card reads `9d`.
- AC-5 → `it('the e2e suite does not depend on when it runs')`: `TZ=America/Chicago`, `now=ET_PAST_MIDNIGHT`. The covered-call sheet's default (`2027-07-17`) equals `positions:get`'s `valuationDate`. This proves the renderer and main share one pinned clock across a New York midnight the host has not reached. The suite-wide half is Area 7's lint rule and pinned default.
- AC-6 → `it('daytime behaviour is unchanged')`: `TZ=America/Chicago`, `now=E2E_NOW`. A covered call recorded with the date blank is dated `2027-07-14`. TSLA reads `9d` on the card and `9` in the cockpit, the values the pre-US-128 app gives at 11:00 Central.

**Green — implementation:**

- Areas 1–7 make these pass; this area adds only the spec and its helpers.

**Refactor — cleanup to consider:**

- Share `launchAt` with Area 7's launch helpers if the env matches.

**Acceptance criteria covered:**

- AC audit: all six OPT-33 scenarios map one-to-one to AC-1 … AC-6 above, and AC-3 covers every Examples row.
