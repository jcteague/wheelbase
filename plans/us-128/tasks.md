# US-128 — One clock for "today" and DTE, and an e2e suite that never reads the real clock — Tasks

Story: Linear [OPT-33](https://linear.app/optionswheel/issue/OPT-33). Plan: `plans/us-128/plan.md`.
Supporting docs: `research.md`, `data-model.md`, `contracts/test-clock-now.md`, `quickstart.md`.

## How to Use

- Check off tasks as they complete: change `[ ]` to `[x]`
- Tasks within each area run **sequentially**: Red → Green → Refactor
- Areas in the same layer run **in parallel** — dispatch separate agents for each
- Cross-area dependencies are noted inline; do not start a task until its dependency is checked off

**Layering notes**

- Area 3 and Area 4 both edit `src/main/ipc/positions.ts` and
  `src/main/services/create-pmcc-position.ts`, so Area 4 waits for Area 3 Green rather than running
  beside it.
- Every `*.zones.test.*` file only runs once per host zone after Area 1 Green, so each area that
  adds one depends on Area 1 Green.
- `pnpm test` needs the Node ABI (`pnpm rebuild:node`); `pnpm test:e2e` needs the Electron ABI
  (`pnpm rebuild:electron`). Switch before Layer 4.

---

## Layer 1 — Foundation (no dependencies)

> These areas can be started immediately and run in parallel.

### Area 1 — Shared zone list and the Vitest zone matrix

- [x] **[Red]** Write failing tests — `src/shared/host-zone.zones.test.ts`, `src/renderer/src/lib/host-zone.zones.test.ts`
  - Test cases:
    - `Intl.DateTimeFormat().resolvedOptions().timeZone` equals `process.env.TZ`, and
      `process.env.TZ` is one of `HOST_ZONES`
    - July offset matches a literal table per zone: `new Date(2027, 6, 17).getTimezoneOffset()` is
      `420` (America/Los_Angeles), `300` (America/Chicago), `-60` (Europe/London), `-540`
      (Asia/Tokyo), `0` (UTC) — fails if `TZ` did not take effect
    - Renderer twin: the same two assertions under jsdom
  - Property cases: no property — not a core engine (test infrastructure)
  - Run `pnpm test src/shared/host-zone.zones.test.ts src/renderer/src/lib/host-zone.zones.test.ts` — all new tests must fail
- [x] **[Green]** Implement — `src/shared/host-zones.ts`, `vitest.config.ts` _(depends on: Area 1 Red ✓)_
  - `export const HOST_ZONES = ['America/Los_Angeles', 'America/Chicago', 'Europe/London', 'Asia/Tokyo', 'UTC'] as const`;
    `export type HostZone = (typeof HOST_ZONES)[number]`
  - `vitest.config.ts`: generate `main-zones:<zone>` projects from `HOST_ZONES` (`environment: 'node'`,
    `include: ['src/main/**/*.zones.test.ts', 'src/shared/**/*.zones.test.ts']`, `env: { TZ: zone }`)
    and `renderer-zones:<zone>` projects (jsdom, `globals`, `setupFiles`, react plugin, `@` alias,
    `include: ['src/renderer/**/*.zones.test.{ts,tsx}']`, `env: { TZ: zone }`)
  - Add `exclude: ['**/*.zones.test.*']` to the existing `main` and `renderer` projects
  - Pool stays the default `forks`
  - Run `pnpm test src/shared/host-zone.zones.test.ts src/renderer/src/lib/host-zone.zones.test.ts` — all tests must pass in all 10 zone projects
- [x] **[Refactor]** `/refactor` — `vitest.config.ts` _(depends on: Area 1 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Consider: extract the renderer project's shared settings (plugins, alias, setup file, timeout)
    into one object used by both `renderer` and `renderer-zones:*` so they cannot drift
  - Run `pnpm test && pnpm lint && pnpm typecheck`

### Area 2 — Main `computeDte` counts civil days from a civil `today`

- [x] **[Red]** Write failing tests — `src/main/core/dte.test.ts`, `src/main/core/dte.property.test.ts`, `src/main/core/dte.zones.test.ts`
  - Test cases (`dte.test.ts`):
    - `computeDte('2027-07-23', '2027-07-16')` → `7`; `computeDte('2027-07-16', '2027-07-16')` → `0`;
      `computeDte('2027-07-15', '2027-07-16')` → `-1` (at, above and below expiration day)
    - `computeDte(null, '2027-07-16')` → `null`; `computeDte('2027-7-2', '2027-07-16')` → `null`;
      `computeDte('not a date', '2027-07-16')` → `null`
    - DST: `computeDte('2027-03-15', '2027-03-13')` → `2` (spring-forward 2027-03-14);
      `computeDte('2027-11-08', '2027-11-06')` → `2` (fall-back 2027-11-07)
  - Property cases — `dte.property.test.ts`:
    - **Oracle:** for `fc.tuple(isoDay, isoDay)`, `daysBetween(a, b)` equals
      `(Date.UTC(b) − Date.UTC(a)) / 86_400_000` computed from the split year/month/day
      (independent epoch-day formula)
    - **Invariant:** `computeDte(e, t) === daysBetween(t, e)` for valid days
    - **Inverse:** `daysBetween(a, b) === −daysBetween(b, a)`
  - `dte.zones.test.ts`: the oracle property and the two DST examples (runs once per zone after
    Area 1 Green; until then it runs once in the `main` project)
  - Run `pnpm test src/main/core/dte` — all new tests must fail
- [x] **[Green]** Implement — `src/main/core/dte.ts` _(depends on: Area 2 Red ✓)_
  - `computeDte(expiration: string | null, today: string): number | null` — `null` unless
    `expiration` passes `isIsoDay` (`trading-calendar.ts`), else `daysBetween(today, expiration)`
  - No default parameter (compile errors list every caller; callers are fixed in Area 3 and Area 7)
  - Run `pnpm test src/main/core/dte` — all tests must pass
- [x] **[Refactor]** `/refactor` — `src/main/core/dte.ts` _(depends on: Area 2 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Update the module doc comment (it currently says "Calendar days from `now`")
  - Run `pnpm test src/main/core/dte && pnpm lint` (full `pnpm typecheck` goes green once Area 3 and
    Area 7 update the callers)

### Area 5 — Test-only clock channel and preload exposure

- [x] **[Red]** Write failing tests — `src/main/ipc/test-clock.test.ts`
  - Test cases:
    - With a stubbed `ipcMain.on` capturing the listener and a fake clock at
      `2027-07-14T16:00:00.000Z`, invoking the listener sets `event.returnValue` to
      `'2027-07-14T16:00:00.000Z'`
    - After `setFakeNow('2027-07-17T04:30:00.000Z')`, the next call sets
      `'2027-07-17T04:30:00.000Z'` (follows `_test:ivr-set-now` moves)
  - Property cases: no property — not a core engine
  - Run `pnpm test src/main/ipc/test-clock.test.ts` — all new tests must fail
- [x] **[Green]** Implement — `src/main/ipc/test-clock.ts`, `src/main/index.ts`, `src/preload/index.ts`, `src/preload/index.d.ts` _(depends on: Area 5 Red ✓)_
  - `registerTestClockIpc(clock: Clock)`:
    `ipcMain.on('_test:clock-now', (event) => { event.returnValue = clock.now().toISOString() })`
    per `contracts/test-clock-now.md`; DEBUG log `test_clock_now_registered` once
  - `src/main/index.ts`: `if (fakeClock) registerTestClockIpc(fakeClock)`
  - Preload: `...(process.env.WHEELBASE_FAKE_NOW !== undefined ? { testClockNow: (): string => ipcRenderer.sendSync('_test:clock-now') as string } : {})` on `api`
  - `index.d.ts`: `testClockNow?: () => string`
  - Run `pnpm test src/main/ipc/test-clock.test.ts` — all tests must pass
- [x] **[Refactor]** `/refactor` — `src/main/ipc/test-clock.ts` _(depends on: Area 5 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Consider: co-locate with `test-iv-history.ts`'s `_test:ivr-set-now` if that reads better
  - Run `pnpm test && pnpm lint && pnpm typecheck`

---

## Layer 2 — Main DTE callers + renderer app clock (depends on Layer 1)

> These areas can run in parallel with each other **after** their Layer 1 dependencies are complete.

### Area 3 — Main DTE callers pass Eastern `today`; `positions:list` uses the injected clock

**Requires:** Area 2 Green ✓, Area 1 Green ✓

- [x] **[Red]** Write failing tests — `src/main/services/list-positions.test.ts`, `list-positions-pmcc.test.ts`, `evaluate-alerts.test.ts`, `src/main/core/screener.test.ts`, `src/main/core/pmcc-screener.test.ts`, `src/main/services/list-positions.zones.test.ts`, `src/main/ipc/positions.test.ts` _(depends on: Area 2 Green ✓, Area 1 Green ✓)_
  - Test cases:
    - `list-positions.test.ts`: wheel with a put expiring `2027-07-23`;
      `listPositions(db, { now: new Date('2027-07-17T00:30:00.000Z') })` → item `dte` `7` (Eastern
      day 2027-07-16); with `now` `2027-07-17T04:30:00.000Z` → `6`
    - `list-positions-pmcc.test.ts`: LEAPS and short `dte` use the Eastern day of `now` at the same
      two instants
    - `evaluate-alerts.test.ts`: `now = 2027-07-17T00:30:00.000Z`, CC expiring `2027-07-21` → rule
      `dte: 5`, not `4` — pinned with a 5/6 DTE-window boundary rule so a UTC/host-day count
      changes the outcome
    - `screener.test.ts` / `pmcc-screener.test.ts`: candidate `dte` at
      `currentDate = 2027-07-17T00:30Z` equals `daysBetween('2027-07-16', expiration)`
    - `list-positions.zones.test.ts`: the two `listPositions` cases under every zone
    - `positions.test.ts` (IPC): with `getCurrentDate` pinned, `positions:list` returns the DTE for
      the Eastern day of that clock
  - Property cases (`screener.ts`, `pmcc-screener.ts`): no property — call-site change only; the
    DTE invariant is covered by `dte.property.test.ts`
  - Run `pnpm test src/main/services/list-positions src/main/services/evaluate-alerts.test.ts src/main/core/screener.test.ts src/main/core/pmcc-screener.test.ts src/main/ipc/positions.test.ts` — all new tests must fail
- [x] **[Green]** Implement — `src/main/services/list-positions.ts`, `list-positions-pmcc.ts`, `evaluate-alerts.ts`, `create-pmcc-position.ts`, `src/main/core/screener.ts`, `src/main/core/pmcc-screener.ts`, `src/main/ipc/positions.ts` _(depends on: Area 3 Red ✓)_
  - `listPositions(db, { now }: { now: Date })` derives `const today = etDateOf(now)` once;
    `toWheelItem` takes `today`; `now` still feeds `readStoredNextEarnings`
  - `readPmccListItem(db, positionId, { now }: { now: Date })`; `readPmccSummaries` / `toLegSummary`
    take `today: string`
  - `evaluate-alerts.ts`: `today = etDateOf(now)` once, passed to the three `computeDte` calls
  - `screener.ts` / `pmcc-screener.ts`: `computeDte(x, etDateOf(currentDate))`, computed once per run
  - `create-pmcc-position.ts`: `readPmccListItem(db, positionId, { now })`
  - `positions:list` handler: `listPositions(db, { now: getCurrentDate() })`
  - DEBUG log `{ today }` on `list_positions_query_start`
  - Run the Red command — all tests must pass
- [x] **[Refactor]** `/refactor` — files above _(depends on: Area 3 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Check `sortPositionsByDte` and any other consumer for leftover `new Date()`
  - Run `pnpm test && pnpm lint && pnpm typecheck` (renderer `position-list-items.ts` typecheck may
    stay red until Area 7)

### Area 6 — Renderer app clock

**Requires:** Area 5 Green ✓, Area 1 Green ✓

- [x] **[Red]** Write failing tests — `src/renderer/src/lib/app-clock.test.ts`, `src/renderer/src/lib/app-clock.zones.test.ts`, `src/renderer/src/lib/dates.test.ts` _(depends on: Area 5 Green ✓, Area 1 Green ✓)_
  - Test cases:
    - `app-clock.test.ts`: with `window.api.testClockNow` stubbed to return
      `'2027-07-14T16:00:00.000Z'`, `appNow().toISOString()` is that string and `marketToday()` is
      `'2027-07-14'`
    - Without `testClockNow`, under `vi.useFakeTimers({ toFake: ['Date'] })` +
      `vi.setSystemTime(new Date('2027-07-17T00:30:00.000Z'))`, `marketToday()` is `'2027-07-16'`
    - `app-clock.zones.test.ts`: at `2027-07-17T00:30Z` → `'2027-07-16'`; at `2027-07-17T04:30Z` →
      `'2027-07-17'` in every zone
    - `dates.test.ts`: `newYorkToday(new Date('2027-03-14T06:30:00.000Z'))` → `'2027-03-14'` (EDT
      starts that day); `newYorkToday(new Date('2027-03-14T04:30:00.000Z'))` → `'2027-03-13'`;
      delete the `localToday` / `localDate` tests
  - Property cases: no property — not a core engine
  - Run `pnpm test src/renderer/src/lib/app-clock src/renderer/src/lib/dates.test.ts` — all new tests must fail
- [x] **[Green]** Implement — `src/renderer/src/lib/app-clock.ts`, `src/renderer/src/lib/dates.ts` _(depends on: Area 6 Red ✓)_
  - `appNow(): Date` → `window.api.testClockNow ? new Date(window.api.testClockNow()) : new Date()`
  - `marketToday(): string` → `newYorkToday(appNow())`
  - `newYorkToday(now: Date)` — parameter required
  - Delete renderer `localToday` / `localDate` (their callers move in Areas 7–9; if a caller still
    imports them when this task runs, finish the deletion in Area 8's Refactor so typecheck stays
    green)
  - Run `pnpm test src/renderer/src/lib/app-clock src/renderer/src/lib/dates.test.ts` — all tests must pass
- [x] **[Refactor]** `/refactor` — `src/renderer/src/lib/app-clock.ts`, `src/renderer/src/test-setup.ts` _(depends on: Area 6 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Make `test-setup.ts`'s `window.api` stub type-check against the optional `testClockNow` member
    without casts
  - Run `pnpm test && pnpm lint && pnpm typecheck`

---

## Layer 3 — Services, renderer DTE, defaults and calendar (depends on Layer 2)

> These areas can run in parallel with each other **after** their Layer 2 dependencies are complete.

### Area 4 — Services take `{ today }`; handlers pass `easternToday()`; `localToday` deleted

**Requires:** Area 3 Green ✓ (shared files `ipc/positions.ts`, `create-pmcc-position.ts`), Area 1 Green ✓

- [x] **[Red]** Write failing tests — the 11 service tests (`positions.test.ts`, `close-csp-position.test.ts`, `expire-csp-position.test.ts`, `roll-csp-position.test.ts`, `open-covered-call-position.test.ts`, `close-covered-call-position.test.ts`, `expire-cc-position.test.ts`, `roll-cc-position.test.ts`, `create-pmcc-position.test.ts`, `roll-pmcc-short-call-position.test.ts`, `roll-pmcc-leaps-position.test.ts`), `src/main/ipc/positions.test.ts`, `src/main/ipc/positions.zones.test.ts`, `src/main/dates.test.ts`, `src/main/core/lifecycle.test.ts` _(depends on: Area 3 Green ✓, Area 1 Green ✓)_
  - Test cases:
    - Each of the 11 services: omit the payload date and assert the recorded leg's `fillDate` (or
      `openedDate` / expiration reference) is the injected `today`, e.g.
      `openCoveredCallPosition(db, id, { …, fillDate: undefined }, { today: '2027-07-17' })` → leg
      `fillDate` `'2027-07-17'`
    - Services that reject future dates (`createPosition`, `openCoveredCall`, `closeCsp`,
      `closeCoveredCall`, `rollCsp`, `rollCc`, `createPmcc`, both PMCC rolls): fill date
      `'2027-07-18'` with `today '2027-07-17'` throws `ValidationError` field `fillDate`, code
      `cannot_be_future`, message `Fill date cannot be in the future`; `'2027-07-17'` accepted
      (boundary at and either side)
    - `expireCcPosition` / `expireCspPosition`: `today` before expiration → rejected; on
      expiration day → accepted (`referenceDate >= expiration`)
    - `positions.test.ts` (IPC): `getCurrentDate = () => new Date('2027-07-17T04:30:00.000Z')`;
      `positions:open-cc` with no fill date records `2027-07-17`, and `positions:sell-pmcc-short`
      with no fill date records the same day
    - `positions.zones.test.ts`: the IPC case above under every zone — recorded day `2027-07-17` in
      all five
    - `dates.test.ts`: delete the `localToday` / `localDate` tests; keep `makeSnapshotAt`
  - Property cases: no property — services and handlers, not core engines (`lifecycle.test.ts`
    changes are fixture updates only)
  - Run `pnpm test src/main/services src/main/ipc/positions src/main/dates.test.ts` — all new tests must fail
- [x] **[Green]** Implement — `src/main/dates.ts`, the 11 services, PMCC option types, `src/main/ipc/positions.ts`, `src/main/test-utils.ts` _(depends on: Area 4 Red ✓)_
  - `export type ServiceToday = { readonly today: string }` in `src/main/dates.ts`; delete
    `localToday`, `localDate`
  - Each of the 11 services replaces `const today = localToday()` with a `{ today }: ServiceToday`
    parameter and adds `today` to its existing `*_inputs` DEBUG log;
    `createPosition(db, payload, { today }, ivrOnDemand)` and `createPmccPosition(...)` likewise;
    `rollCcPosition(db, positionId, payload, { today }: ServiceToday)` is the US-127 seam
  - PMCC option types in `close-pmcc-position.ts`, `sell-pmcc-short-position.ts`,
    `expire-pmcc-short-position.ts`, `close-pmcc-short-early-position.ts`,
    `assign-pmcc-short-position.ts` alias `ServiceToday`
  - `registerParsedPositionHandler`'s handler type becomes
    `(db, positionId, payload, clock: ServiceToday) => object` and calls
    `handler(db, parsed.positionId, parsed, { today: easternToday() })`; move `easternToday` above
    it (or pass it in); the five PMCC wrappers collapse to direct references;
    `positions:create`, `positions:create-pmcc`, `positions:expire-cc` pass `{ today: easternToday() }`
  - `test-utils.ts`: `export const TEST_TODAY = '2027-07-14'`;
    `isoDate(n) = format(addDays(parseISO(TEST_TODAY), n), 'yyyy-MM-dd')`; service tests pass
    `{ today: TEST_TODAY }`
  - Run the Red command — all tests must pass
- [x] **[Refactor]** `/refactor` — files above _(depends on: Area 4 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Remove the per-PMCC options type names that are pure aliases (keep an export name only if
    other modules import it)
  - Check every service for a second `new Date()` that derives a civil date (`created_at` instants
    stay)
  - Run `pnpm test && pnpm lint && pnpm typecheck`

### Area 7 — Renderer DTE on `daysBetween` and the app clock

**Requires:** Area 2 Green ✓, Area 6 Green ✓, Area 1 Green ✓

- [x] **[Red]** Write failing tests — `src/renderer/src/lib/format.test.ts`, `src/renderer/src/lib/format.zones.test.ts`, `position-list-items.test.ts`, `pmcc-card-display.test.ts`, `pmcc-card-tier2.test.ts`, `ContextStrip` / `RiskSnapshot` / `VerdictBlock` specs _(depends on: Area 2 Green ✓, Area 6 Green ✓, Area 1 Green ✓)_
  - Test cases:
    - `format.test.ts`: `computeDte('2027-07-23', '2027-07-16')` → `7`;
      `computeDteFromInput('2027-07-23', '2027-07-16')` → `7`;
      `computeDteFromInput('2027-07', '2027-07-16')` → `null`
    - `format.zones.test.ts`: system time pinned to `2027-07-17T00:30Z`, no explicit `today`,
      `computeDte('2027-07-23')` → `7` in every zone (the UTC bug returned `6`); at
      `2027-07-17T04:30Z` → `6`
    - `ContextStrip` / `RiskSnapshot` / `VerdictBlock`: clock pinned to `2027-07-17T00:30Z`, a put
      expiring `2027-07-23` renders `7 DTE` (query by visible text)
    - `position-list-items.test.ts`: `toWheelListItem(res, '2027-07-16')` → `dte: 7`
    - `pmcc-card-display.test.ts` / `pmcc-card-tier2.test.ts`: `today '2027-07-16'`, earnings
      `2027-07-20` → `daysToEarnings: 4`; opened `2027-07-01` → `opened 2027-07-01 · 15d ago`
  - Property cases: no property — renderer formatting; the counting invariant is
    `daysBetween`'s, covered in `dte.property.test.ts`
  - Run `pnpm test src/renderer/src/lib/format src/renderer/src/lib/position-list-items.test.ts src/renderer/src/lib/pmcc-card` plus the three cockpit specs — all new tests must fail
- [x] **[Green]** Implement — `src/renderer/src/lib/format.ts`, `position-list-items.ts`, `pmcc-card-display.ts`, `pmcc-card-tier2.ts`, and the `computeDteFromInput` callers _(depends on: Area 7 Red ✓)_
  - `computeDte(expiration: string, today: string = marketToday()): number` →
    `daysBetween(today, expiration)` (import from `../../../main/core/dte`)
  - `computeDteFromInput(expiration: string | undefined, today: string = marketToday()): number | null`
    → ISO guard, then `daysBetween`
  - `toWheelListItem(res, today: string = marketToday())`
  - `derivePmccCardDisplay`: `today: string = marketToday()` drives `daysToEarnings`;
    `pmcc-card-tier2.ts` "opened Nd ago" uses `daysBetween(pmcc.openedAt, today)`
  - `PmccCard.tsx` passes nothing (default `marketToday()`)
  - Callers passing `parseISO(today)` pass the string instead: `RollPmccShortCallForm`,
    `RollPmccLeapsForm`, `PmccCoverageRuler`, `PmccLegSection`, `lib/pmcc-leaps-roll-view.ts`,
    `lib/pmcc-entry.ts`, `lib/pmcc-roll-coverage.ts`
  - Run the Red command — all tests must pass
- [x] **[Refactor]** `/refactor` — `src/renderer/src/lib/format.ts` and callers _(depends on: Area 7 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Delete the doc comment on `computeDteFromInput` that contrasts the UTC basis
  - Consider whether `computeDte` and `computeDteFromInput` can share one guarded implementation
    without changing `computeDte`'s non-null return type for existing callers
  - Run `pnpm test && pnpm lint && pnpm typecheck`

### Area 8 — Renderer form and sheet defaults use `marketToday()`

**Requires:** Area 6 Green ✓, Area 1 Green ✓

- [x] **[Red]** Write failing tests — `OpenCoveredCallSheet.test.tsx`, `AssignmentSheet.test.tsx`, `CloseCcEarlySheet.test.tsx`, `PmccEntryForm.test.tsx`, `SellPmccShortSheet.test.tsx`, `OpenCoveredCallSheet.zones.test.tsx` _(depends on: Area 6 Green ✓, Area 1 Green ✓)_
  - Test cases:
    - `OpenCoveredCallSheet.test.tsx`: `window.api.testClockNow` returns
      `'2027-07-17T00:30:00.000Z'` → Fill Date field reads `2027-07-16` (query by label)
    - `AssignmentSheet.test.tsx`, `CloseCcEarlySheet.test.tsx`, `PmccEntryForm.test.tsx`: same
      pinned clock → default date `2027-07-16`
    - `OpenCoveredCallSheet.zones.test.tsx`: at `2027-07-17T04:30Z`, Fill Date reads `2027-07-17`
      in every zone
    - `SellPmccShortSheet.test.tsx`: `testClockNow` and system time set to different days → the
      default follows `testClockNow`
  - Property cases: no property — not a core engine
  - Run `pnpm test` on the six files above — all new tests must fail
- [x] **[Green]** Implement — sheet/form defaults _(depends on: Area 8 Red ✓)_
  - `localToday()` → `marketToday()`: `AssignmentSheet.tsx`, `OpenCoveredCallSheet.tsx`,
    `CloseCcEarlySheet.tsx`, `PmccEntryForm.tsx`
  - `today = newYorkToday()` → `today = marketToday()`: `RollPmccShortCallSheet.tsx`,
    `RollPmccLeapsSheet.tsx`, `ClosePmccSheet.tsx`, `SellPmccShortSheet.tsx`
  - `OpenCoveredCallSheet` keeps its current state handling (React Hook Form conversion is out of
    scope); only the initial value changes
  - `RollCcForm`, `RollCspForm`, `RollCcSuccess`, `RollCspSuccess`, `PositionDetailPage`,
    `lib/verdict.ts`, `NewWheelForm`, `NewWheelDerivedRow`, `PmccLegReference`: no change beyond
    Area 7's default unless they pass a `Date`
  - Run the Red command — all tests must pass
- [x] **[Refactor]** `/refactor` — changed sheets/forms _(depends on: Area 8 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Remove now-unused `../lib/dates` imports (and finish deleting renderer `localToday` /
    `localDate` if Area 6 deferred it)
  - Run `pnpm test && pnpm lint && pnpm typecheck`

### Area 9 — Calendar, `useToday`, call-chain window and the date picker

**Requires:** Area 6 Green ✓

- [x] **[Red]** Write failing tests — `useToday.test.ts`, `CalendarPage.test.tsx`, `useCallChain.test.ts`, `date-picker.test.tsx` _(depends on: Area 6 Green ✓)_
  - Test cases:
    - `useToday.test.ts`: `testClockNow` at `2027-07-17T00:30Z` → hook returns local midnight of
      `2027-07-16` (`format(result, 'yyyy-MM-dd')` → `'2027-07-16'`)
    - `CalendarPage.test.tsx`: pinned to `2027-07-14T16:00Z`, the page opens on July 2027 and the
      2027-07-14 cell is marked today (`aria-current="date"` or the existing today marker)
    - `useCallChain.test.ts`: requested `expirationFrom` is `today + dteMin` from `'2027-07-14'`
    - `date-picker.test.tsx`: opening the picker highlights 2027-07-14 as today under the pinned
      app clock
  - Property cases: no property — not a core engine
  - Run `pnpm test` on the four files above — all new tests must fail
- [x] **[Green]** Implement — `src/renderer/src/hooks/useToday.ts`, `src/renderer/src/pages/CalendarPage.tsx`, `src/renderer/src/hooks/useCallChain.ts`, `src/renderer/src/components/ui/date-picker.tsx` _(depends on: Area 9 Red ✓)_
  - `useToday`: initial state `parseISO(marketToday())`; rollover timeout = ms from `appNow()` to
    the next Eastern midnight (`etInstantAt(nextDay, '00:00')` from `main/core/trading-calendar`),
    re-read via `marketToday()` when it fires
  - `CalendarPage`: `startOfMonth(parseISO(marketToday()))` for the initial month and the Today
    button
  - `useCallChain`: `chainWindow(preset, parseISO(marketToday()), bounds)`
  - `DatePicker`: `today={parseISO(marketToday())}` on the calendar; the `parse` reference date may
    stay `new Date()`
  - Run the Red command — all tests must pass
- [x] **[Refactor]** `/refactor` — files above _(depends on: Area 9 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Check that `expiration-calendar.ts`'s "frozen `new Date()`" comment still applies
  - Run `pnpm test && pnpm lint && pnpm typecheck`

---

## Layer 4 — E2e clock infrastructure and the lint guard (depends on Layers 1–3)

> Requires every Green task in Areas 1–9: the e2e fixture conversion only passes once the app reads
> one clock end to end. Switch to the Electron ABI (`pnpm rebuild:electron`).

### Area 10 — E2e clock infrastructure and the lint guard

**Requires:** Areas 1–9 Green ✓

- [x] **[Red]** Add the lint rule as the failing test — `eslint.config.mjs` _(depends on: Areas 1–9 Green ✓)_
  - `e2e/**/*.ts` override: `no-restricted-syntax` with selectors
    `NewExpression[callee.name='Date'][arguments.length=0]` and
    `CallExpression[callee.object.name='Date'][callee.property.name='now']`, message naming
    `E2E_TODAY`
  - Run `pnpm lint` — must report every argument-less `new Date()` / `Date.now()` in `e2e/`
  - (The `e2eDate(0) === E2E_TODAY` / `e2eDate(9) === '2027-07-23'` check lives in the Area 11
    guard spec)
- [x] **[Green]** Implement — `e2e/dates.ts`, `e2e/setup.ts`, `e2e/trading-day-fixtures.ts`, ~49 e2e specs/helpers _(depends on: Area 10 Red ✓)_
  - `e2e/dates.ts`: `export const E2E_NOW = '2027-07-14T16:00:00.000Z'`,
    `export const E2E_TODAY = '2027-07-14'`, `export function e2eDate(offsetDays: number): string`;
    delete `localToday`, `localDate`, `nyToday`
  - `e2e/setup.ts`: `process.env.WHEELBASE_FAKE_NOW ??= E2E_NOW`
  - `trading-day-fixtures.ts`: `mostRecentWeekday()` derives from `E2E_TODAY`
  - Mechanical rename `localToday()` / `nyToday()` → `E2E_TODAY`, `localDate(n)` → `e2eDate(n)`;
    then run the suite and re-derive literals that encode a weekday, month name or a
    0-DTE/expiration-day assumption
  - Remove the wall-clock workaround comments and pin the dates in `pmcc-assignment.spec.ts`,
    `pmcc-cockpit.spec.ts`, `pmcc-retire-short-call.spec.ts`, `pmcc-close-position.spec.ts`,
    `backdated-leg-cost-basis.spec.ts`, `pmcc-sell-short-helpers.ts`
  - Quote-staleness sites get
    `// eslint-disable-next-line no-restricted-syntax -- quote timestamp is an instant`
  - Run `pnpm lint` — passes; `pnpm test:e2e` — existing suite passes
- [x] **[Refactor]** `/refactor` — e2e helpers _(depends on: Area 10 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Helpers that conditionally set `env.WHEELBASE_FAKE_NOW` (`pmcc-close-helpers`,
    `pmcc-timeline-helpers`, `pmcc-cockpit-helpers`) may drop the `null` branch
  - `ivr-helpers.ts`'s `DEFAULT_FAKE_NOW` stays, but check it no longer derives from the real clock
  - Run `pnpm lint && pnpm typecheck && pnpm test:e2e`

---

## Layer 5 — E2E Tests

**Requires:** All Green tasks from previous layers ✓ (including Area 10 Green)

### E2E Tests

Fixture: a TSLA wheel with a $240.00 put expiring 2027-07-23 and an AAPL wheel holding 100 shares
in `HOLDING_SHARES`, created through the UI/IPC at launch. Each zone launch first asserts its
sentinel (`app.evaluate` and `window.evaluate` of `Intl.DateTimeFormat().resolvedOptions().timeZone`);
if the renderer ignores `TZ`, set it with CDP `Emulation.setTimezoneOverride`.

- [x] **[Red]** Write failing e2e tests — `e2e/host-time-zones.spec.ts`, `e2e/app-clock.spec.ts` _(depends on: all Green tasks ✓)_
  - _Note: written after the production change had landed, so the failure against the old code was
    not observed; the host-zone unit tests (`*.zones.test.*`) carry the observed Red for the same rules._
  - One `it()` per AC bullet from the user story — test names mirror AC language
  - AC coverage:
    - AC-1: The cockpit and the card agree on DTE in the evening → `host-time-zones.spec.ts` ›
      `it('The cockpit and the card agree on DTE in the evening')` — `TZ=America/Chicago`,
      `WHEELBASE_FAKE_NOW=2027-07-17T00:30:00.000Z`; TSLA card reads `7d to expiration`, cockpit
      reads `7 DTE`
    - AC-2: Wheel and PMCC actions agree on today → `host-time-zones.spec.ts` ›
      `it('Wheel and PMCC actions agree on today')` — `TZ=America/Chicago`,
      `WHEELBASE_FAKE_NOW=2027-07-17T04:30:00.000Z`; open a covered call on AAPL and sell a short
      call on a seeded PMCC (`_test:pmcc-seed-position`, no open short), each with the fill date
      cleared; both legs record `2027-07-17` (if a form will not submit a blank date, send that
      action through `window.api` with `fillDate` omitted)
    - AC-3: Scenario Outline: Dates do not depend on the computer's time zone (10 rows) →
      `host-time-zones.spec.ts` › `describe('Dates do not depend on the computer\'s time zone')`
      with `it.each` over `HOST_ZONES` × the two instants (`2027-07-17T00:30Z`,
      `2027-07-17T04:30Z`), named `` `${zone} at ${instant}` ``: AAPL covered-call Fill Date reads
      `<today>`; TSLA card and cockpit read `<dte>`; submitting Fill Date `<tomorrow>` shows
      `Fill date cannot be in the future`
    - AC-4: The app's clock reaches every reader of today → `app-clock.spec.ts` ›
      `it('The app\'s clock reaches every reader of today')` — default `WHEELBASE_FAKE_NOW`
      (`2027-07-14T16:00Z`); the AAPL covered-call sheet and a new wheel's fill date both read
      `2027-07-14`; the dashboard TSLA card reads `9d to expiration`
    - AC-5: The e2e suite does not depend on when it runs → `app-clock.spec.ts` ›
      `it('The e2e suite does not depend on when it runs')` —
      `process.env.WHEELBASE_FAKE_NOW === E2E_NOW`, `e2eDate(0) === '2027-07-14'`,
      `e2eDate(9) === '2027-07-23'`, and `positions:get` `valuationDate` for a seeded position is
      `2027-07-14` (the Area 10 lint rule is the durable half)
    - AC-6: Daytime behaviour is unchanged → `host-time-zones.spec.ts` ›
      `it('Daytime behaviour is unchanged')` — `TZ=America/Chicago`,
      `WHEELBASE_FAKE_NOW=2027-07-14T17:00:00.000Z`; covered-call Fill Date reads `2027-07-14`,
      TSLA card reads `9d to expiration` (plus the full suite passing)
  - Run `pnpm test:e2e` — all new tests must fail
- [x] **[Green]** Make e2e tests pass _(depends on: E2E Red ✓)_
  - Launch helper `launchInZone({ zone, now })` in `e2e/host-time-zones.spec.ts` (or
    `e2e/helpers.ts` if reused), spreading `process.env` and overriding `TZ` and
    `WHEELBASE_FAKE_NOW`
  - Seed through existing helpers (`createWheel`, assignment helpers, `_test:pmcc-seed-position`)
  - Run `pnpm test:e2e` — all tests must pass
- [x] **[Refactor]** `/refactor` e2e tests _(depends on: E2E Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Share the TSLA/AAPL fixture builder between the two new specs

---

## Completion Checklist

- [x] All Red tasks complete (tests written and failing for right reason)
- [x] Core-engine areas have property tests, or a stated "no property" reason (`dte.property.test.ts`
      oracle/invariant/inverse; screeners: call-site change only)
- [x] All Green tasks complete (all tests passing)
- [x] All Refactor tasks complete (lint + typecheck clean)
- [x] Zone projects green: `main-zones:*` and `renderer-zones:*` for all five `HOST_ZONES`
- [x] `localToday` / `localDate` no longer exist in `src/main/dates.ts`, `src/renderer/src/lib/dates.ts` or `e2e/dates.ts`
- [x] E2E tests cover every AC (6 ACs; the outline as 10 `it.each` rows)
- [x] `pnpm test && pnpm lint && pnpm typecheck` — all clean
