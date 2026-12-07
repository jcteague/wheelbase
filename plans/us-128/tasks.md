# US-128 — One clock for "today" and DTE — Tasks

## How to Use

- Check off tasks as they complete: change `[ ]` to `[x]`
- Tasks within each area run **sequentially**: Red → Green → Refactor
- Areas in the same layer run **in parallel** — dispatch separate agents for each
- Cross-area dependencies are noted inline; do not start a task until its dependency is checked off
- Every instant and literal named below is in `plans/us-128/data-model.md` § 5

---

## Layer 1 — Foundation (no dependencies)

> These areas can be started immediately and run in parallel.

### Core DTE on civil dates; zone matrix (plan Area 1)

- [ ] **[Red]** Add the zone matrix and write failing tests — `vitest.config.ts`, `src/shared/test-zones.ts` (new), `src/main/core/dte.test.ts`, `src/main/core/dte.property.test.ts`, `src/main/core/dte.zones.test.ts` (new), `src/main/core/screener.test.ts`, `src/main/core/pmcc-screener.test.ts`
  - Zone projects `main@<zone>` / `renderer@<zone>` for `TEST_ZONES` (`data-model.md` § 6); `main` and `renderer` exclude `**/*.zones.test.*`
  - `dte.zones.test.ts`: canary (`Intl` resolved zone === `process.env.TZ`) passes in all five `main@` projects — if not, switch to the `pnpm test:zones` fallback and note it in research.md
  - `dte.zones.test.ts`: inverse property `computeDte(addDays(t, n), t) === n` in every zone, days spanning every month (DST changes)
  - Test cases: `computeDte('2027-07-23', '2027-07-17')` → `6`; `'2027-07-16'` → `7`; same day → `0`; one day past → `-1`; `null`, `''`, `'2027-13-40'` → `null`
  - Property cases: inverse `computeDte(addDays(t, n), t) === n` for n in −800..800; oracle `computeDte(e, t) === daysBetween(t, e)`; guard non-ISO → `null` — `src/main/core/dte.property.test.ts`
  - CSP and PMCC screeners report a `2027-07-23` expiration at DTE `6` at `ET_PAST_MIDNIGHT` and `7` at `ET_EVENING`
  - Run `pnpm test src/main/core` — all new tests must fail (the canary passes)
- [ ] **[Green]** Implement — `src/main/core/dte.ts`, `src/main/core/screener.ts`, `src/main/core/pmcc-screener.ts` _(depends on: Core DTE Red ✓)_
  - `computeDte(expiration: string | null, today: string): number | null` = null guard + `daysBetween(today, expiration)`; no default
  - Screeners: `const today = etDateOf(currentDate)` once per run
  - Other callers (`list-positions.ts`, `list-positions-pmcc.ts`, `evaluate-alerts.ts`, renderer `position-list-items.ts`, `pmcc-card-display.ts`) will not compile until Area 3; give them `etDateOf(now)` / `newYorkToday(now)` stand-ins here so the tree stays green, and let Area 3 replace them
  - Run `pnpm test src/main/core` — all tests must pass
- [ ] **[Refactor]** `/refactor` — `src/main/core/dte.ts` _(depends on: Core DTE Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - `pnpm test:mutation --mutate src/main/core/dte.ts` — kill or justify every survivor
  - Run `pnpm test && pnpm lint && pnpm typecheck`

### Services take `{ today }` (plan Area 2)

- [ ] **[Red]** Write failing tests — each service's `*.test.ts`
  - Test cases: accept/reject pair (`{ today: '2027-07-17' }` accepts fill `2027-07-17`; `{ today: '2027-07-16' }` throws `fillDate` / `cannot_be_future` / `Fill date cannot be in the future`) for `createPosition`, `closeCspPosition`, `rollCspPosition`, `openCoveredCallPosition`, `closeCoveredCallPosition`, `rollCcPosition`, `createPmccPosition`
  - Blank fill date takes `today` (`2027-07-17`) in every fill-date service and in `rollPmccShortCallPosition`, `rollPmccLeapsPosition`
  - `expireCspPosition` / `expireCcPosition`: a `2027-07-16` expiration expires with `{ today: '2027-07-16' }`, is refused with `{ today: '2027-07-15' }`
  - Run `pnpm test src/main/services` — all new tests must fail
- [ ] **[Green]** Implement — `src/main/dates.ts`, the eleven services in `data-model.md` § 2.2, `src/main/test-utils.ts`, `src/main/services/test-fixtures/wheel-chain.ts`, `src/main/services/test-fixtures/pmcc-legs.ts` _(depends on: Services Red ✓)_
  - `TodayOption` in `src/main/dates.ts`; delete `localToday`, `localDate`
  - Each service takes a final `options: TodayOption`; creators take `TodayOption & { ivrOnDemand?: IvrOnDemand }`; log `today` in the existing `*_inputs` DEBUG line
  - `TEST_TODAY = '2026-06-15'`, `TEST_NOW`, `isoDate(n)` = `TEST_TODAY` + n; the 22 `isoDate` files pass `{ today: TEST_TODAY }` or pin `TEST_NOW`; `lifecycle.test.ts`, `dates.test.ts`, the two PMCC roll tests use literals
  - IPC call sites get a temporary `{ today: easternToday() }` so the tree compiles; Area 4 owns them
  - Run `pnpm test src/main` — all tests must pass
- [ ] **[Refactor]** `/refactor` — the eleven services _(depends on: Services Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - PMCC options types → `TodayOption & { now?: string }`
  - Run `pnpm test && pnpm lint && pnpm typecheck`

### Renderer app clock (plan Area 5)

- [ ] **[Red]** Write failing tests — `src/renderer/src/lib/app-clock.test.ts` (new), `src/renderer/src/lib/app-clock.zones.test.ts` (new), `src/renderer/src/lib/dates.test.ts`, `src/renderer/src/hooks/useMarketToday.test.ts` (renamed from `useToday.test.ts`)
  - Test cases: `testClockNow` → `'2027-07-17T04:30:00.000Z'` gives `appNow()` that instant and `marketToday()` `'2027-07-17'`; `testClockNow` → `null` with `vi.setSystemTime(ET_EVENING)` gives `'2027-07-16'`
  - `app-clock.zones.test.ts` (every zone, stub `null`): `marketToday()` is `'2027-07-16'` at `ET_EVENING` (London, Tokyo, UTC already on the 17th) and `'2027-07-17'` at `ET_PAST_MIDNIGHT` (Los Angeles, Chicago still on the 16th)
  - `useMarketToday`: `'2027-07-16'` at `2027-07-17T03:59:00Z`, `'2027-07-17'` two minutes later
  - Run `pnpm test src/renderer/src/lib/app-clock src/renderer/src/hooks` — all new tests must fail
- [ ] **[Green]** Implement — `src/preload/index.ts`, `src/preload/index.d.ts`, `src/renderer/src/lib/app-clock.ts` (new), `src/renderer/src/lib/dates.ts`, `src/renderer/src/hooks/useMarketToday.ts`, `src/renderer/src/test-setup.ts` _(depends on: App clock Red ✓)_
  - `testClockNow(): string | null` — `null` with no IPC unless `WHEELBASE_FAKE_NOW` is set, then `ipcRenderer.sendSync('_test:clock-now')` (`contracts/test-clock-now.md`)
  - `appNow()`, `marketToday()`; `newYorkToday(now: Date)` without a default; delete `localToday`, `localDate`
  - `useMarketToday()` times out at `etInstantAt(nextDay, '00:00')`
  - `test-setup.ts` stubs `window.api.testClockNow` → `null`
  - Run `pnpm test src/renderer/src/lib/app-clock src/renderer/src/hooks` — all tests must pass
- [ ] **[Refactor]** `/refactor` — `src/renderer/src/lib/app-clock.ts`, `src/renderer/src/lib/dates.ts` _(depends on: App clock Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Decide whether `newYorkToday` gives way to the core `etDateOf`
  - Run `pnpm test && pnpm lint && pnpm typecheck`

---

## Layer 2 — Reads and renderer readers (depends on Layer 1)

> These areas can run in parallel with each other after their Layer 1 dependencies are complete.

### List and alert reads on Eastern today (plan Area 3)

**Requires:** Core DTE Green ✓, Services Green ✓

- [ ] **[Red]** Write failing tests — `src/main/services/list-positions.test.ts`, `src/main/services/evaluate-alerts.test.ts`, `src/main/services/evaluate-alerts-pmcc.test.ts` _(depends on: Core DTE Green ✓, Services Green ✓)_
  - Test cases: wheel CSP `2027-07-23` lists `dte: 6` with `{ today: '2027-07-17' }`, `7` with `'2027-07-16'`
  - PMCC list: LEAPS `2028-01-21` → `188`, short `2027-08-20` → `34` with `{ today: '2027-07-17' }`
  - `evaluateAlerts`: CC `2027-07-23` evaluated at `7` with `now = ET_EVENING`, `6` with `now = ET_PAST_MIDNIGHT` (observe through the expiration-imminent threshold)
  - Run `pnpm test src/main/services` — all new tests must fail
- [ ] **[Green]** Implement — `src/main/services/list-positions.ts`, `src/main/services/list-positions-pmcc.ts`, `src/main/services/create-pmcc-position.ts`, `src/main/services/evaluate-alerts.ts` _(depends on: List reads Red ✓)_
  - `listPositions(db, { today })`, `readPmccListItem(db, id, { today })`, `toListItems(db, rows, today)`, `toLegSummary(leg, side, today)`
  - `evaluateAlerts`: `const today = etDateOf(now)`; log it in `alert_evaluation_start`
  - Run `pnpm test src/main/services` — all tests must pass
- [ ] **[Refactor]** `/refactor` _(depends on: List reads Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Run `pnpm test && pnpm lint && pnpm typecheck`

### Renderer DTE and default dates (plan Area 6)

**Requires:** Core DTE Green ✓, App clock Green ✓

- [ ] **[Red]** Write failing tests — `src/renderer/src/lib/format.test.ts`, `src/renderer/src/lib/format.zones.test.ts` (new), `OpenCoveredCallSheet.test.tsx`, `CloseCcEarlySheet.test.tsx`, `AssignmentSheet.test.tsx`, `PmccEntryForm.test.tsx`, `pages/CalendarPage.test.tsx`, `lib/position-list-items.test.ts`, `lib/pmcc-card-display.test.ts`, the cockpit DTE spec, the call-chain/picker test _(depends on: Core DTE Green ✓, App clock Green ✓)_
  - Test cases: `computeDte('2027-07-23', '2027-07-16')` → `7`; no second argument with `testClockNow` at `ET_EVENING` → `7` (the UTC arithmetic gave `6`); `computeDteFromInput('2027-07-23', '2027-07-17')` → `6`, `'2027-07-2'` → `null`
  - `format.zones.test.ts` (every zone): `computeDte('2027-07-23')` and `computeDteFromInput('2027-07-23')` → `7` at `ET_EVENING`, `6` at `ET_PAST_MIDNIGHT`
  - Cockpit reads `7` DTE for `2027-07-23` with `testClockNow` at `ET_EVENING`
  - `testClockNow` at `E2E_NOW`: covered-call fill date reads `2027-07-14`; close-CC-early submits `2027-07-14` when blank; assignment warns for `2027-07-15` only; PMCC entry dates default to `2027-07-14`
  - Calendar opens on July 2027 with the 14th as today at `E2E_NOW`
  - `toWheelListItem(res, '2027-07-14')` → `dte: 9`; card days-to-earnings for `2027-07-20` → `6`
  - Chain window starts from `appNow()`
  - Drop the local `localDate` helpers in `PmccLegReference.spec.tsx` and `NewWheelDerivedRow.test.tsx` for literals
  - Run `pnpm test src/renderer` — all new tests must fail
- [ ] **[Green]** Implement — `src/renderer/src/lib/format.ts` and every file in `data-model.md` §§ 4.3–4.4 _(depends on: Renderer DTE Red ✓)_
  - `computeDte(expiration, today = marketToday())` on `daysBetween`; `computeDteFromInput(expiration, today: string = marketToday())`; callers pass the string, not `parseISO(today)`
  - Sheet and form defaults → `marketToday()`; `CalendarPage` → `useMarketToday()`; `useCallChain` / `CallContractPicker` → `appNow()`; date picker `today` prop
  - Run `pnpm test src/renderer` — all tests must pass
- [ ] **[Refactor]** `/refactor` _(depends on: Renderer DTE Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - `grep -rn "new Date()" src/renderer/src` lists only instant readers (quote age, `useStockQuotes`, market-status pill, the app-clock fallback)
  - Run `pnpm test && pnpm lint && pnpm typecheck`

---

## Layer 3 — IPC (depends on Layer 2)

### Handlers pass `easternToday()`; test clock channel (plan Area 4)

**Requires:** Services Green ✓, List reads Green ✓

- [ ] **[Red]** Write failing tests — `src/main/ipc/positions.test.ts`, `src/main/ipc/positions.zones.test.ts` (new), `src/main/ipc/test-clock.test.ts` (new) _(depends on: Services Green ✓, List reads Green ✓)_
  - Test cases at `getCurrentDate = ET_PAST_MIDNIGHT`: `positions:open-cc` with fill `2027-07-17` → `{ ok: true }`, leg fill `2027-07-17`; at `ET_EVENING` → `{ ok: false }`, `fillDate` / `cannot_be_future`
  - `positions:list`: TSLA `2027-07-23` → `dte: 6` at `ET_PAST_MIDNIGHT`, `7` at `ET_EVENING`
  - `positions:open-cc` and `positions:roll-pmcc-short`, blank dates, at `ET_PAST_MIDNIGHT` → both `2027-07-17`
  - `positions:create`, `positions:create-pmcc` accept a `2027-07-17` fill at `ET_PAST_MIDNIGHT`
  - `positions.zones.test.ts` (every zone): at `ET_EVENING` blank `positions:open-cc` → `2027-07-16`, fill `2027-07-17` rejected, list TSLA `dte: 7`; at `ET_PAST_MIDNIGHT` → `2027-07-17`, `2027-07-18` rejected, `dte: 6` — identical in every zone
  - `_test:clock-now` returns the clock's ISO instant and follows `setFakeNow`
  - Run `pnpm test src/main/ipc` — all new tests must fail
- [ ] **[Green]** Implement — `src/main/ipc/positions.ts`, `src/main/ipc/test-clock.ts` (new), `src/main/index.ts` _(depends on: IPC Red ✓)_
  - `registerParsedPositionHandler` handler type gains `options: TodayOption`; registrar passes `{ today: easternToday() }`; `positions:list`, `create`, `create-pmcc`, `expire-cc` pass it; the five PMCC lambdas collapse onto the registrar
  - `registerTestClockIpc(fakeClock)` in the `NODE_ENV === 'test'` block when `fakeClock` exists
  - Run `pnpm test src/main/ipc` — all tests must pass
- [ ] **[Refactor]** `/refactor` — `src/main/ipc/positions.ts` _(depends on: IPC Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Move `positions:expire-cc` onto the registrar if nothing blocks
  - Run `pnpm test && pnpm lint && pnpm typecheck`

---

## Layer 4 — E2e infrastructure (depends on Layer 3)

### Pinned default clock, literal anchors, lint guard (plan Area 7)

**Requires:** all Green tasks in Layers 1–3 ✓ (the pinned clock must reach services and renderer before fixtures can be pinned)

- [ ] **[Red]** Add the guard and see it fail — `eslint.config.mjs`, `e2e/setup.ts` _(depends on: IPC Green ✓, Renderer DTE Green ✓)_
  - ESLint override for `e2e/**/*.ts`: `no-restricted-syntax` on `new Date()` (no args) and `Date.now()`
  - `pnpm lint` — reports every real-clock read in `e2e/`; record the list
  - Set `process.env.WHEELBASE_FAKE_NOW ??= E2E_NOW` (`2027-07-14T16:00:00.000Z`) in `e2e/setup.ts`; `pnpm test:e2e` — record the failing specs (fixtures still built from the real clock)
- [ ] **[Green]** Migrate — `e2e/dates.ts`, `e2e/quote-clock.ts` (new), the 46 files importing `./dates`, `e2e/pmcc-cockpit.spec.ts`, `e2e/pmcc-roll-helpers.ts`, `e2e/trading-day-fixtures.ts`, `e2e/calendar-helpers.ts`, `e2e/helpers.ts`, the launch helpers _(depends on: E2e infra Red ✓)_
  - `E2E_NOW`, `E2E_TODAY`, `e2eDate(n)`; `localToday()` → `E2E_TODAY`, `localDate(n)` → `e2eDate(n)`, `nyToday()` → `E2E_TODAY`
  - Delete the "wheel services take today from the wall clock" workarounds (`backdated-leg-cost-basis`, `pmcc-assignment`, `pmcc-close-position`, `pmcc-cockpit`)
  - `dteOf` from `E2E_TODAY`; trading-day fixtures anchored on `E2E_TODAY`; launch helpers take `fakeNow: string = E2E_NOW` (helpers that pin their own instant, e.g. `JUL_19`, keep it)
  - Quote and `now` stamps via `freshQuoteTimestamp()` (the one lint-disabled line)
  - Run `pnpm lint && pnpm test:e2e` — clean and green
- [ ] **[Refactor]** `/refactor` e2e helpers _(depends on: E2e infra Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Fold identical launch functions onto one helper
  - Run `pnpm lint && pnpm typecheck`

---

## Layer 5 — E2E Tests

**Requires:** All Green tasks from previous layers ✓

### E2E Tests (plan Area 8)

- [ ] **[Red]** Write failing e2e tests — `e2e/one-clock.spec.ts`, `e2e/one-clock-helpers.ts` _(depends on: all Green tasks ✓)_
  - One `it()` per AC bullet, and one `it.each` row per Examples line; every date a literal; each test launches with its own `TZ` and `WHEELBASE_FAKE_NOW`
  - AC coverage:
    - AC-1: The cockpit and the card agree on DTE in the evening → `it('the cockpit and the card agree on DTE in the evening')` (Chicago, `ET_EVENING`; TSLA card `7d`, cockpit `7` DTE)
    - AC-2: Wheel and PMCC actions agree on today → `it('wheel and PMCC actions agree on today')` (Chicago, `ET_PAST_MIDNIGHT`; CC and PMCC short roll, both blank, both `2027-07-17`)
    - AC-3: Dates do not depend on the computer's time zone → `it.each(ZONE_ROWS)('dates do not depend on the computer\'s time zone: $zone at $instant')` (Los Angeles, Chicago, London, Tokyo, UTC × `ET_EVENING` / `ET_PAST_MIDNIGHT`; default fill date, card and cockpit DTE, tomorrow rejected — `data-model.md` § 5.2)
    - AC-4: The app's clock reaches every reader of today → `it('the app\'s clock reaches every reader of today')` (`E2E_NOW`; covered-call and new-wheel defaults `2027-07-14`, equal to `valuationDate`; TSLA card `9d`)
    - AC-5: The e2e suite does not depend on when it runs → `it('the e2e suite does not depend on when it runs')` (Chicago, `ET_PAST_MIDNIGHT`; renderer default equals `valuationDate` `2027-07-17`; suite-wide half is the lint rule and the pinned default)
    - AC-6: Daytime behaviour is unchanged → `it('daytime behaviour is unchanged')` (Chicago, `E2E_NOW`; blank CC dated `2027-07-14`, TSLA `9d` card and `9` cockpit)
  - Run the spec. With Areas 1–7 done, these should pass on the first run. To see each one fail for the right reason, run it against `main` with only Area 7's fixtures applied, or revert one area at a time.
- [ ] **[Green]** Make e2e tests pass _(depends on: E2E Red ✓)_
  - Run `pnpm test:e2e` — all tests must pass
- [ ] **[Refactor]** `/refactor` e2e tests _(depends on: E2E Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review

---

## Docs (after Layer 5)

- [ ] `/update-spec us-128` — update `docs/spec/domain/dates-and-time.md` (on `main` since #39): drop the "Current state" departures this story removes (host-local today, host-calendar DTE; `snapshot_at` stays) and add the renderer's `marketToday()`; update `docs/spec/contracts/ipc-handlers.md` for `_test:clock-now` and the services' `{ today }`
- [ ] CLAUDE.md § Date Handling: one line — "today" is `etDateOf` of the injected clock (`marketToday()` in the renderer), never the host's local date

---

## Completion Checklist

- [ ] All Red tasks complete (tests written and failing for right reason)
- [ ] Core-engine areas have property tests, or a stated "no property" reason
- [ ] All Green tasks complete (all tests passing)
- [ ] All Refactor tasks complete (lint + typecheck clean)
- [ ] E2E tests cover every AC
- [ ] `grep -rn "localToday\|localDate" src e2e` returns nothing
- [ ] `pnpm test && pnpm lint && pnpm typecheck` — all clean
- [ ] `pnpm test` — every `main@<zone>` and `renderer@<zone>` project green
- [ ] `pnpm test:e2e` — green on the pinned clock, all ten zone rows included
