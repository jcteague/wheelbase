# US-128 — Use the Eastern date for "today" everywhere — Tasks

## How to Use

- Check off tasks as they complete: change `[ ]` to `[x]`
- Tasks within each area run **sequentially**: Red → Green → Refactor
- Areas in the same layer run **in parallel** — dispatch separate agents for each
- Cross-area dependencies are noted inline; do not start a task until its dependency is checked off
- Every instant and literal named below is in `plans/us-128/data-model.md` § 5

---

## Layer 1 — Foundation (no dependencies)

> These areas can be started immediately and run in parallel.

### Core DTE on civil dates (plan Area 1)

- [ ] **[Red]** Write failing tests — `src/main/core/dte.test.ts`, `src/main/core/dte.property.test.ts`, `src/main/core/screener.test.ts`, `src/main/core/pmcc-screener.test.ts`, `src/main/core/screener.timezone.test.ts` (new)
  - Test cases: `computeDte('2027-07-23', '2027-07-17')` → `6`; `'2027-07-16'` → `7`; same day → `0`; one day past → `-1`; `null`, `''`, `'2027-13-40'` → `null`
  - Property cases: inverse `computeDte(addDays(t, n), t) === n` for n in −800..800; oracle `computeDte(e, t) === daysBetween(t, e)`; guard non-ISO → `null` — `src/main/core/dte.property.test.ts`
  - `screener.timezone.test.ts` (`process.env.TZ = 'America/Los_Angeles'` first line): CSP and PMCC screeners report a `2027-07-23` expiration at DTE `6` at `WEST_EVENING`, `7` at `UTC_AHEAD`
  - Run `pnpm test src/main/core` — all new tests must fail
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

- [ ] **[Red]** Write failing tests — each service's `*.test.ts`, `src/main/services/wheel-today.timezone.test.ts` (new)
  - Test cases: accept/reject pair (`{ today: '2027-07-17' }` accepts fill `2027-07-17`; `{ today: '2027-07-16' }` throws `fillDate` / `cannot_be_future` / `Fill date cannot be in the future`) for `createPosition`, `closeCspPosition`, `rollCspPosition`, `openCoveredCallPosition`, `closeCoveredCallPosition`, `rollCcPosition`, `createPmccPosition`
  - Blank fill date takes `today` (`2027-07-17`) in every fill-date service and in `rollPmccShortCallPosition`, `rollPmccLeapsPosition`
  - `expireCspPosition` / `expireCcPosition`: a `2027-07-16` expiration expires with `{ today: '2027-07-16' }`, is refused with `{ today: '2027-07-15' }`
  - `wheel-today.timezone.test.ts` (`TZ = 'America/Los_Angeles'`, `vi.setSystemTime(WEST_EVENING)`): `openCoveredCallPosition` with `{ today: '2027-07-17' }` accepts `2027-07-17`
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

- [ ] **[Red]** Write failing tests — `src/renderer/src/lib/app-clock.test.ts` (new), `src/renderer/src/lib/app-clock.timezone.test.ts` (new), `src/renderer/src/lib/dates.test.ts`, `src/renderer/src/hooks/useMarketToday.test.ts` (renamed from `useToday.test.ts`)
  - Test cases: `testClockNow` → `'2027-07-17T05:30:00.000Z'` gives `appNow()` that instant and `marketToday()` `'2027-07-17'`; `testClockNow` → `null` with `vi.setSystemTime(UTC_AHEAD)` gives `'2027-07-16'`
  - `app-clock.timezone.test.ts` (`TZ = 'America/Los_Angeles'`, `WEST_EVENING`, stub `null`): `marketToday()` is `'2027-07-17'`
  - `useMarketToday`: `'2027-07-16'` at `2027-07-17T03:59:00Z`, `'2027-07-17'` two minutes later; no change across Pacific midnight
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

- [ ] **[Red]** Write failing tests — `src/main/services/list-positions.test.ts`, `src/main/services/evaluate-alerts.test.ts`, `src/main/services/evaluate-alerts-pmcc.test.ts`, `src/main/services/dte-reads.timezone.test.ts` (new) _(depends on: Core DTE Green ✓, Services Green ✓)_
  - Test cases: wheel CSP `2027-07-23` lists `dte: 6` with `{ today: '2027-07-17' }`, `7` with `'2027-07-16'`
  - PMCC list: LEAPS `2028-01-21` → `188`, short `2027-08-20` → `34` with `{ today: '2027-07-17' }`
  - `evaluateAlerts`: CC `2027-07-23` evaluated at `7` with `now = UTC_AHEAD`, `6` with `now = WEST_EVENING` (observe through the expiration-imminent threshold)
  - `dte-reads.timezone.test.ts` (`TZ = 'UTC'`): `evaluateAlerts({ now: UTC_AHEAD })` counts `7`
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

- [ ] **[Red]** Write failing tests — `src/renderer/src/lib/format.test.ts`, `src/renderer/src/components/eastern-defaults.timezone.spec.tsx` (new), `OpenCoveredCallSheet.test.tsx`, `CloseCcEarlySheet.test.tsx`, `AssignmentSheet.test.tsx`, `PmccEntryForm.test.tsx`, `pages/CalendarPage.test.tsx`, `lib/position-list-items.test.ts`, `lib/pmcc-card-display.test.ts`, the cockpit DTE spec, the call-chain/picker test _(depends on: Core DTE Green ✓, App clock Green ✓)_
  - Test cases: `computeDte('2027-07-23', '2027-07-17')` → `6`; no second argument at `UTC_AHEAD` → `7`; `computeDteFromInput('2027-07-23', '2027-07-17')` → `6`, `'2027-07-2'` → `null`
  - Host Los Angeles at `WEST_EVENING`: covered-call fill date reads `2027-07-17`; close-CC-early submits `2027-07-17` when blank; assignment warns for `2027-07-18` only; PMCC entry dates default to `2027-07-17`
  - Cockpit reads `6d` for `2027-07-23` at `WEST_EVENING`
  - Calendar opens on July 2027 with the 16th as today at `E2E_NOW`
  - `toWheelListItem(res, '2027-07-17')` → `dte: 6`; card days-to-earnings for `2027-07-20` → `3`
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

- [ ] **[Red]** Write failing tests — `src/main/ipc/positions.test.ts`, `src/main/ipc/test-clock.test.ts` (new) _(depends on: Services Green ✓, List reads Green ✓)_
  - Test cases at `getCurrentDate = WEST_EVENING`: `positions:open-cc` with fill `2027-07-17` → `{ ok: true }`, leg fill `2027-07-17`; at `UTC_AHEAD` → `{ ok: false }`, `fillDate` / `cannot_be_future`
  - `positions:list`: TSLA `2027-07-23` → `dte: 6` at `WEST_EVENING`, `7` at `UTC_AHEAD`
  - `positions:open-cc` and `positions:roll-pmcc-short`, blank dates, at `WEST_EVENING` → both `2027-07-17`
  - `positions:create`, `positions:create-pmcc` accept a `2027-07-17` fill at `WEST_EVENING`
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
  - Set `process.env.WHEELBASE_FAKE_NOW ??= E2E_NOW` in `e2e/setup.ts`; `TZ=America/Los_Angeles pnpm test:e2e` — record the failing specs (fixtures still built from the real clock)
- [ ] **[Green]** Migrate — `e2e/dates.ts`, `e2e/quote-clock.ts` (new), the 46 files importing `./dates`, `e2e/pmcc-cockpit.spec.ts`, `e2e/pmcc-roll-helpers.ts`, `e2e/trading-day-fixtures.ts`, `e2e/calendar-helpers.ts`, `e2e/helpers.ts`, the launch helpers, `package.json` _(depends on: E2e infra Red ✓)_
  - `E2E_NOW`, `E2E_TODAY`, `e2eDate(n)`; `localToday()` → `E2E_TODAY`, `localDate(n)` → `e2eDate(n)`, `nyToday()` → `E2E_TODAY`
  - Delete the "wheel services take today from the wall clock" workarounds (`backdated-leg-cost-basis`, `pmcc-assignment`, `pmcc-close-position`, `pmcc-cockpit`)
  - `dteOf` from `E2E_TODAY`; trading-day fixtures anchored on `E2E_TODAY`; launch helpers take `fakeNow: string = E2E_NOW`
  - Quote and `now` stamps via `freshQuoteTimestamp()` (the one lint-disabled line)
  - `"test:e2e:zones"` script over `America/Los_Angeles`, `America/Chicago`, `America/New_York`, `UTC`
  - Run `pnpm lint && pnpm test:e2e` — clean and green; then `pnpm test:e2e:zones` — green in all four
- [ ] **[Refactor]** `/refactor` e2e helpers _(depends on: E2e infra Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Fold identical launch functions onto one helper
  - Run `pnpm lint && pnpm typecheck`

---

## Layer 5 — E2E Tests

**Requires:** All Green tasks from previous layers ✓

### E2E Tests (plan Area 8)

- [ ] **[Red]** Write failing e2e tests — `e2e/eastern-today.spec.ts`, `e2e/eastern-today-helpers.ts` _(depends on: all Green tasks ✓)_
  - One `it()` per AC bullet; every date a literal; each test launches with its own `TZ` and `WHEELBASE_FAKE_NOW`
  - AC coverage:
    - AC-1: West of Eastern, a trade dated on the market's day is accepted → `it('west of Eastern, a trade dated on the market\'s day is accepted')` (LA, `WEST_EVENING`, CC fill `2027-07-17` recorded)
    - AC-2: West of Eastern, a blank fill date defaults to the market's day → `it('west of Eastern, a blank fill date defaults to the market\'s day')` (field reads `2027-07-17`)
    - AC-3: West of Eastern, DTE counts from the market's day → `it('west of Eastern, DTE counts from the market\'s day')` (TSLA card `6d`)
    - AC-4: A UTC computer does not run a day ahead → `it('a UTC computer does not run a day ahead')` (UTC, `UTC_AHEAD`, rejected with `Fill date cannot be in the future`, TSLA `7d`)
    - AC-5: Wheel and PMCC actions agree on today → `it('wheel and PMCC actions agree on today')` (CC and PMCC short roll, both blank, both `2027-07-17`)
    - AC-6: The e2e suite passes at any hour in any time zone → `it('the e2e suite passes at any hour in any time zone')` (renderer default equals `valuationDate` `2027-07-17` across a New York midnight; suite-wide half is the lint rule and `test:e2e:zones`)
    - AC-7: A computer in Eastern time behaves exactly as before → `it('a computer in Eastern time behaves exactly as before')` (New York, `E2E_NOW`, fill default `2027-07-16`, TSLA `7d`)
  - Run the spec — with Areas 1–7 done these should pass on first run; to see each fail for the right reason, run it once against `main` with only Area 7's fixtures applied, or revert one area at a time
- [ ] **[Green]** Make e2e tests pass _(depends on: E2E Red ✓)_
  - Run `pnpm test:e2e` and `pnpm test:e2e:zones` — all tests must pass
- [ ] **[Refactor]** `/refactor` e2e tests _(depends on: E2E Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review

---

## Docs (after Layer 5)

- [ ] `/update-spec us-128` — create `docs/spec/domain/dates-and-time.md` and `docs/spec/architecture/02-adrs/eastern-civil-dates.md` from `research.md`'s ADRs (OPT-33 cites both; neither exists yet); update `docs/spec/contracts/ipc-handlers.md` for `_test:clock-now` and the services' `{ today }`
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
- [ ] `pnpm test:e2e:zones` — green in all four zones
