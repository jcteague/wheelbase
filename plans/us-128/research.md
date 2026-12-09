# Research: US-128 — One clock for "today" and DTE, and an e2e suite that never reads the real clock

Story: Linear [OPT-33](https://linear.app/optionswheel/issue/OPT-33) (no comments; no mockup).
Governing rules: [Dates and Time](../../docs/spec/domain/dates-and-time.md) and the
[eastern-civil-dates ADR](../../docs/spec/architecture/02-adrs/eastern-civil-dates.md). This story
removes the three-item "Current state" list on that page, except `snapshot_at` (out of scope).

## Verified current state (2026-12-09, `main` @ 916e852)

Every claim in the story was checked against `src/` and `e2e/`.

| Story claim                                                                                         | Verified | Detail                                                                                                                                                                                                                                                                                                                                        |
| --------------------------------------------------------------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PMCC actions use `etDateOf(getCurrentDate())` via `easternToday()`                                  | ✅       | `src/main/ipc/positions.ts:77`; used by `positions:get` and the five PMCC action handlers (close, sell short, expire short, close short early, assign short).                                                                                                                                                                                 |
| Wheel services, position creation, PMCC entry and both PMCC roll defaults use `localToday()`        | ✅       | 11 services: `positions.ts` (createPosition), `close-csp`, `expire-csp`, `roll-csp`, `open-covered-call`, `close-covered-call`, `expire-cc`, `roll-cc`, `create-pmcc`, `roll-pmcc-short-call`, `roll-pmcc-leaps`. `assign-csp` and `record-call-away` take no `today` (they date from the payload / the call's expiration) and are untouched. |
| Main `computeDte(expiration, now)` counts in the host zone; positions list passes real `new Date()` | ✅       | `src/main/core/dte.ts:13` (`differenceInCalendarDays(parseISO(exp), now)` — host-local day of `now`). `list-positions.ts:154,163` pass `new Date()`; `toWheelItem` calls `computeDte(row.expiration)` with the default `now`.                                                                                                                 |
| Renderer `computeDte` counts in UTC                                                                 | ✅       | `src/renderer/src/lib/format.ts:57` (`Date.UTC` of the host's UTC date). Used by the cockpit (`ContextStrip`, `RiskSnapshot`, `VerdictBlock`, `lib/verdict.ts`), `RollCcForm`, `RollCspForm`, both roll success panels and `PositionDetailPage`.                                                                                              |
| Renderer form defaults use `localToday()` or `newYorkToday()`, both on the real clock               | ✅       | `localToday`: `AssignmentSheet`, `OpenCoveredCallSheet`, `CloseCcEarlySheet`, `PmccEntryForm`. `newYorkToday`: `RollPmccShortCallSheet`, `RollPmccLeapsSheet`, `ClosePmccSheet`, `SellPmccShortSheet`.                                                                                                                                        |
| `WHEELBASE_FAKE_NOW` reaches only handlers that take `getCurrentDate`                               | ✅       | `createFakeClock()` (`src/main/integrations/fake-clock.ts`) feeds positions (`easternToday` only), watchlist, screener, IVR on-demand/collector and the alert job. `positions:list`, `positions:create`, `positions:create-pmcc` and the wheel handlers ignore it.                                                                            |
| 47 e2e files use `localToday()` / `localDate(n)`                                                    | ≈        | **49** files match today (48 plus `e2e/dates.ts` itself); 3 also use `nyToday()`. 57 e2e files read the real clock in some form (`new Date()` / `Date.now()` included).                                                                                                                                                                       |

**Readers the story does not name** (found while verifying; all in scope because the story says
"every screen"):

- `src/renderer/src/lib/position-list-items.ts:11` — `toWheelListItem(res, now = new Date())`
  computes the optimistic list row's DTE after `positions:create` (via main `computeDte`).
- `src/renderer/src/lib/pmcc-card-display.ts:209` — `now = new Date()`; drives the card's
  `daysToEarnings` and, via `pmcc-card-tier2.ts:114`, "opened Nd ago".
- `computeDteFromInput` (`format.ts:80`) defaults `today = new Date()` (host-local). Callers:
  `NewWheelForm`, `NewWheelDerivedRow`, `PmccLegReference`; the PMCC roll forms already pass
  `parseISO(today)` from `newYorkToday()`.
- `src/renderer/src/hooks/useToday.ts` and `CalendarPage.tsx:28,73` (`startOfMonth(new Date())`).
- `useCallChain.ts:56` — `chainWindow(preset, new Date(), bounds)`.
- `ui/date-picker.tsx` — react-day-picker's highlighted "today" defaults to `new Date()`.
- `src/main/core/screener.ts:449`, `pmcc-screener.ts:567`, `services/evaluate-alerts.ts:226,235,237`
  pass an instant to `computeDte` (host-zone day of that instant).
- `src/main/test-utils.ts:21` — `isoDate(n)` wraps `localDate` (24 test files), so deleting
  `localDate` touches main unit fixtures.
- `e2e/trading-day-fixtures.ts:27` — `mostRecentWeekday()` reads `new Date()`.

Not clock readers for this story (left alone): quote-staleness and market-status (`market-status.ts`
`computeNYSESession`, `deriveChainNotice({ now: new Date() })`) — instants judged against the real
clock, as the story's lint exception says; `makeSnapshotAt`'s time portion (out of scope);
`created_at` / `detected_at` instants.

## Architecture Decisions

### ADR: Services take `{ today }` from the handler; `easternToday()` is the only source

- **Decision:** Each of the 11 `localToday()` services gains an options argument typed
  `ServiceToday` (`{ readonly today: string }`, `src/main/dates.ts`). Handlers in
  `src/main/ipc/positions.ts` pass `{ today: easternToday() }`, as the PMCC actions already do.
  `registerParsedPositionHandler`'s handler signature gains a fourth `ServiceToday` argument so every
  parsed handler receives it the same way (services that ignore it simply don't declare it).
  `localToday()` and `localDate()` are deleted from `src/main/dates.ts`.
- **Why:** One injected clock per request (ADR eastern-civil-dates). Matches US-115/119/120's
  existing `{ today }` shape, so the PMCC option types can become aliases of one shared type.
  **US-127 seam:** `rollCcPosition(db, positionId, payload, { today })` is the signature US-127's
  fill-date floor and future-date check compare against; US-127's plan should consume it, not
  re-derive today.
- **Alternatives considered:** a module-level clock singleton read inside services (hidden
  dependency, defeats test pinning); passing `now: Date` and deriving today inside each service
  (duplicates `etDateOf` in 11 places).

### ADR: DTE is `daysBetween(today, expiration)` everywhere

- **Decision:** Main `computeDte(expiration: string | null, today: string): number | null` — no
  default; it validates the ISO day and returns `daysBetween(today, expiration)`. Callers holding an
  instant pass `etDateOf(now)` (alerts, both screeners, list positions). The renderer's
  `computeDte(expiration, today = marketToday())` and `computeDteFromInput(expiration, today =
marketToday())` both take a civil-date **string** and count with the shared `daysBetween`.
- **Why:** `daysBetween` parses both days with `parseISO` (host-local midnight) and diffs with
  `differenceInCalendarDays`, which corrects for the offset change — host-zone independent for any
  pair of civil days. Removing the instant argument removes the bug class rather than patching each
  caller. Making `today` required in main forces every caller to choose (compile errors list them).
- **Alternatives considered:** keep `now: Date` and convert with `etDateOf` inside `computeDte`
  (still lets a caller pass a host-local midnight `Date`); UTC epoch-day arithmetic (correct, but a
  second implementation of what `daysBetween` already does).

### ADR: The renderer reads the app clock through `app-clock.ts`

- **Decision:** New `src/renderer/src/lib/app-clock.ts`: `appNow(): Date` returns
  `new Date(window.api.testClockNow())` when the preload exposes `testClockNow`, else `new Date()`;
  `marketToday(): string` returns `newYorkToday(appNow())`. The preload exposes `testClockNow` **only
  when `process.env.WHEELBASE_FAKE_NOW` is set** (the window runs with `sandbox: false`, so the
  preload sees the main process's env), implemented as `ipcRenderer.sendSync('_test:clock-now')`.
  Main registers `ipcMain.on('_test:clock-now')` only when `createFakeClock()` returned a clock;
  it answers `fakeClock.now().toISOString()`, so `_test:ivr-set-now` moves the renderer too.
- **Why:** The story requires a synchronous read (form defaults render synchronously). Gating on
  the env var means production never pays for a sync IPC round trip and never exposes the channel.
  Asking main each call (rather than copying the env value) keeps one clock when a spec moves it.
- **Alternatives considered:** `additionalArguments` / env copy in the preload (cannot follow
  `_test:ivr-set-now`); an async `invoke` plus React state (every default would render blank first);
  a build-time flag (e2e runs the production build).

### ADR: `newYorkToday` stays the renderer's Eastern formatter; `localToday`/`localDate` go

- **Decision:** Keep `newYorkToday(now)` in `src/renderer/src/lib/dates.ts` (it is `Intl` +
  `America/New_York`, already zone-safe) and make its `now` parameter required; `marketToday()` is
  the only caller that supplies the app clock. Delete renderer `localToday()` / `localDate()`.
  Every form default and sheet `today = …` default becomes `marketToday()`.
- **Why:** One formatter, one clock entry point. The four PMCC sheets that already default to
  `newYorkToday()` change only their default expression.
- **Alternatives considered:** importing main's `etDateOf` into the renderer (works — the renderer
  already imports `main/core/dte` — but `newYorkToday` is already tested and renderer-local).

### ADR: Zone matrix via Vitest projects that set `TZ`

- **Decision:** `vitest.config.ts` gains generated projects: for each zone in
  `HOST_ZONES = ['America/Los_Angeles', 'America/Chicago', 'Europe/London', 'Asia/Tokyo', 'UTC']`,
  a `main-zones:<zone>` project (`include: ['src/{main,shared}/**/*.zones.test.ts']`) and a
  `renderer-zones:<zone>` project (renderer include globs with `.zones.` + jsdom + setup file), each
  with `test.env: { TZ: zone }`. The existing `main` / `renderer` projects exclude `**/*.zones.test.*`.
  A sentinel `src/shared/host-zone.zones.test.ts` (and a renderer twin) asserts
  `Intl.DateTimeFormat().resolvedOptions().timeZone === process.env.TZ` and an offset fact per zone
  (e.g. Tokyo's July offset is −540), so a project whose `TZ` did not take effect fails loudly
  instead of passing vacuously. `HOST_ZONES` lives in `src/shared/host-zones.ts` so the e2e outline
  and the config share one list.
- **Why:** Node applies `process.env.TZ` at runtime, and Vitest's default `forks` pool gives each
  worker its own process, so one project's zone cannot leak into another's. The sentinel is what
  makes that assumption checked rather than trusted.
- **Alternatives considered:** a `TZ=… pnpm test` shell loop (not part of `pnpm test`; the story
  requires it to be); `vi.stubEnv('TZ')` per test (changes zone mid-process after modules cached
  formatters).

### ADR: The e2e suite runs on one pinned instant — Wednesday 2027-07-14, noon Eastern

- **Decision:** `e2e/setup.ts` sets `process.env.WHEELBASE_FAKE_NOW ??= '2027-07-14T16:00:00.000Z'`
  (12:00 EDT; a mid-cycle Wednesday, two days before the 2027-07-16 monthly expiration). Every spec
  already spreads `process.env` into `electron.launch`, so the default reaches all 22 launch sites;
  helpers that set their own `WHEELBASE_FAKE_NOW` keep overriding it. `e2e/dates.ts` replaces
  `localToday()` / `localDate(n)` / `nyToday()` with `E2E_TODAY = '2027-07-14'` and
  `e2eDate(offsetDays)` (offset from the literal via `addDays(parseISO(E2E_TODAY))` + `format`);
  call sites are renamed mechanically. `trading-day-fixtures.ts`'s `mostRecentWeekday()` derives
  from `E2E_TODAY`.
- **Why:** The story's chosen instant; a non-expiration weekday keeps 0-DTE and expiration-boundary
  rules off the default path. Renaming (rather than re-implementing `localToday` with a pinned
  body) stops the helper name from claiming it reads the local clock.
- **Alternatives considered:** keeping relative-to-real-clock fixtures (the bug being fixed);
  pinning per spec only (47+ specs would each need it; a forgotten one silently reads the real clock).

### ADR: ESLint bans argument-less `new Date()` and `Date.now()` in `e2e/`

- **Decision:** An `eslint.config.mjs` override for `e2e/**/*.ts` with `no-restricted-syntax`
  selectors `NewExpression[callee.name='Date'][arguments.length=0]` and
  `CallExpression[callee.object.name='Date'][callee.property.name='now']`, message naming
  `E2E_TODAY`. Quote-staleness timestamps (instants judged against the real clock) use
  `// eslint-disable-next-line no-restricted-syntax -- quote timestamp is an instant` at each site.
- **Why:** The "suite does not depend on when it runs" scenario cannot be proven by one run; the
  lint rule is the durable guard, enforced by `pnpm lint`.
- **Alternatives considered:** a grep script in CI (duplicates lint; easier to bypass).

### ADR: The e2e zone outline launches Electron with `TZ`, verified by a sentinel

- **Decision:** `e2e/host-time-zones.spec.ts` launches once per outline row with
  `env: { ...process.env, TZ: zone, WHEELBASE_FAKE_NOW: instant }`. Each launch first asserts the
  zone took effect in both processes: `app.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone)`
  and the same in `window.evaluate`. If the renderer ignores `TZ` on a platform, the spec sets it
  with CDP `Emulation.setTimezoneOverride` (`window.context().newCDPSession(window)`) before
  navigating, and the sentinel still asserts the result.
- **Why:** Chromium honours `TZ` on Linux and macOS in practice, but the outline is only meaningful
  if the zone is real; a sentinel turns a silent no-op into a failure. The rest of the suite runs
  once on the pinned clock (story: out of scope to run all of e2e per zone).
- **Alternatives considered:** only unit-level zone tests (would miss the preload/IPC wiring and the
  real Chromium `Intl`).

## Open Questions

None blocking. Two notes for the implementer:

- **Fixture conversion volume.** ~49 e2e files change from real-clock helpers to `E2E_TODAY`
  offsets. Most are a mechanical rename, but specs whose expected copy embeds a weekday or month
  name derived from the real date (calendar, expiring-soon flags) need their literals re-derived
  for 2027-07-14. Specs with comments saying "the wheel's services take today from the wall clock,
  not WHEELBASE_FAKE_NOW" (`pmcc-assignment`, `pmcc-cockpit`, `pmcc-retire-short-call`,
  `pmcc-close-position`, `backdated-leg-cost-basis`, `pmcc-sell-short-helpers`) can now pin their
  dates — simplify them and delete the workaround comments.
- **`snapshot_at`** keeps its host-local time portion (story Out of Scope); its date portion is
  already the trade date, which now comes from Eastern today.
