# US-128 — Research: one clock for "today" and DTE

Source: Linear [OPT-33](https://linear.app/optionswheel/issue/OPT-33) (`US-128`), written by John on
2026-12-05 after a full e2e run failed at 23:12 Central. Linear is the source; there is no story file.
Everything below was checked against `main` at `3ab99e2` (US-111 merged) on 2026-12-06. The plan was
then rebased onto `ff3be8a`, where US-118 and the dates spec page are also merged.

## Scope change (2026-12-06)

OPT-33 was trimmed after an options-expert review of the first plan. The bug is that clocks disagree,
not which time zone the app uses. For a single user in Central time, the Eastern and local dates differ
only from 23:00 to midnight. The UTC arithmetic in the renderer's DTE, however, is wrong from 18:00
Central until midnight, every evening.

- **Kept:** one injected clock, Eastern as the zone, DTE computed from two civil dates, the renderer
  reading main's clock, a pinned e2e suite and the lint guard.
- **Dropped:** multi-zone runs of the whole e2e suite (`test:e2e:zones`).
- **Out of scope:**
  - defaulting a fill date to the most recent session. The review found that "Eastern today" is the
    right upper limit but a poor overnight default for an evening journal. It only bites west of
    Central, though.
  - making the wheel and PMCC expiration-day rules consistent.

**Revised 2026-12-07: international-ready.** Version 1 targets US users, but John wants the app ready
for traders anywhere. Nothing in the design changes, because the app never reads the host zone. What
changes is the proof:

- OPT-33 gains a Scenario Outline, "Dates do not depend on the computer's time zone": five zones × two
  instants, with the same expected values in every row.
- The unit tests gain a zone matrix: Vitest projects that run `*.zones.test.*` once per zone
  (data-model.md § 6).

The story now has six scenarios (data-model.md § 5.2 holds their instants).

## Story facts, checked against the code

| OPT-33 claim | What the code says |
| --- | --- |
| PMCC actions pass `etDateOf(getCurrentDate())` as `today` | True. `registerPositionsHandlers` builds `easternToday()` (`src/main/ipc/positions.ts:77`) and passes it to `closePmccPosition`, `sellPmccShortPosition`, `expirePmccShortPosition`, `closePmccShortEarlyPosition`, `assignPmccShortPosition`, and as `valuationDate` to `getPositionDetail`. |
| `localToday()` supplies `today` to the wheel services, position creation, PMCC entry and both PMCC roll defaults | True. Eleven call sites: `createPosition` (`positions.ts`), `closeCspPosition`, `rollCspPosition`, `expireCspPosition`, `openCoveredCallPosition`, `closeCoveredCallPosition`, `expireCcPosition`, `rollCcPosition`, `createPmccPosition`, and the `fillDate ?? localToday()` defaults in `rollPmccShortCallPosition` and `rollPmccLeapsPosition`. |
| `computeDte(expiration, now)` counts in the computer's zone; the positions list passes no `now` | True. `differenceInCalendarDays(parseISO(expiration), now)` reads `now`'s local calendar day. `listPositions` and `readPmccListItem` pass `new Date()` (`list-positions.ts:154,163`), so the fake clock never reaches them. |
| Renderer forms default with the renderer's `localToday()` | True for `AssignmentSheet`, `OpenCoveredCallSheet`, `CloseCcEarlySheet`, `PmccEntryForm`. PMCC roll, sell, close sheets default to `newYorkToday()`, which reads the renderer's real clock. |
| 47 e2e files build dates from `localToday()` / `localDate(n)` | 46 files import from `e2e/dates.ts`, plus `dates.ts` itself: 47. 30 use `localToday`, 37 `localDate`, 2 `nyToday`. |
| `pmcc-leaps-roll.spec.ts` failed on `dteOf` counting from the local day | True. `dteOf` in `e2e/pmcc-roll-helpers.ts:51` is `differenceInCalendarDays(…, parseISO(localToday()))`; `RollPmccLeapsSheet` counts from `newYorkToday()`. At 23:12 Central on Saturday 2026-12-05 it was already Sunday in New York. |
| `bail: 1` stopped the other 46 files | True (`vitest.e2e.config.ts`). |
| `WHEELBASE_FAKE_NOW` reaches only handlers that take `getCurrentDate` | True: positions:get, the PMCC actions, watchlist, screener, the IV collector and on-demand path, and `evaluateAlerts` (`index.ts:308`). Not the wheel services, not `positions:list`, not the renderer. |
| The rule is written up in `docs/spec/domain/dates-and-time.md` and the `eastern-civil-dates` ADR | Both merged to `main` on 2026-12-06 (#39, `ff3be8a`). The page's "Current state" section lists the three departures this story removes; the build updates it (tasks.md, Docs). |

Every AC figure checks out. TSLA's put expires 2027-07-23:

- From Eastern 2027-07-14 it is 9 days, from 07-16 it is 7, and from 07-17 it is 6.
- 19:30 CDT on 2027-07-16 is 00:30Z on the 17th and 20:30 EDT on the 16th. The renderer's UTC DTE reads
  6 there; the card reads 7.
- 23:30 CDT on 2027-07-16 is 04:30Z on the 17th and 00:30 EDT on the 17th.

## What the story leaves out, found in the survey

The first version of the story listed only the main-process callers. The survey found more renderer
places that read the computer's day; two of them would break the e2e suite once its clock is pinned. The
trimmed story now names them in its Technical Notes:

1. **The renderer's own `computeDte` counts in UTC.** `src/renderer/src/lib/format.ts:57` compares
   `Date.UTC(expiration)` with today's UTC date. After 19:00 local (20:00 EDT; 18:00 while Chicago is
   on standard time), a Chicago trader is already on tomorrow's UTC date, so the cockpit reads one DTE
   too few every evening. This is now the story's first scenario. It feeds the
   cockpit (`RiskSnapshot`, `ContextStrip`, `VerdictBlock`), `lib/verdict.ts`, the CSP and CC roll forms
   and their success screens, and `PositionDetailPage`'s "CC expired" check. A dashboard card (server
   DTE) and the cockpit next to it can already disagree by a day.
2. **`computeDteFromInput(expiration, today = new Date())`** counts in local days for the new-wheel
   form, `PmccLegReference`, `PmccLegSection` and `pmcc-entry.ts`.
3. **`useToday()`** (local midnight) drives the expiration calendar's "today" cell; `CalendarPage` also
   opens on `startOfMonth(new Date())`. With the e2e clock pinned to 2027 and the real clock in 2026,
   the calendar spec would open on the wrong month.
4. **`useCallChain`** windows the chain from `new Date()`, and `CallContractPicker` labels contracts
   from `new Date()`. With pinned fixtures, the chain window would be computed from the real date.
5. **`toWheelListItem`** and **`pmcc-card-display`** call the core `computeDte` with a real `Date`.
6. **The date picker** (`components/ui/date-picker.tsx`) lets react-day-picker pick its own "today",
   which highlights the computer's day.

The plan brings all six onto the same clock.

Out of scope and left alone, each checked:

- `computeNYSESession` (market-status pill) — already Eastern; story says out of scope.
- Quote staleness (`useStockQuotes`, `PositionDetailPage`'s quote age) compares instants with
  `Date.now()`. An instant is not a calendar day, so the time zone does not touch it, and e2e quote
  fixtures stamped with the real instant must stay real for the same reason.
- `makeSnapshotAt` writes the local time of day with a `Z` suffix. The date half is the literal event
  date and the time half orders nothing (US-126), so it is harmless; splitting `snapshot_at` is out of
  scope per the story.
- `assignCspPosition` and `recordCallAwayPosition` have no "today" rule to move (assignment takes the
  date given; call-away takes the call's expiration). `AssignmentSheet`'s soft "date is in the future"
  warning does read the local day and is moved.
- Earnings, IV history, the trading calendar store and the watchlist signal already use `etDateOf`.

## Architecture Decisions

### ADR: The market's day is the Eastern civil date of one injected clock

- **Decision:** "Today" is `etDateOf(now)`, the `America/New_York` calendar day of an instant, where `now`
  comes from one clock: `getCurrentDate` in the main process (`WHEELBASE_FAKE_NOW` in e2e, the wall clock
  otherwise). Nothing reads the host time zone to decide a calendar day. Services take the day as a
  `today: string` option; engines in `src/main/core/` take civil dates or instants and never read the clock.
- **Why:** The market's day does not move with the trader. PMCC actions already work this way (US-119),
  and one clock is the only way an e2e run can pin every reader of "today".
- **Alternatives considered:** A user-selectable zone (out of scope: the market calendar is fixed).
  Keeping `localToday()` and documenting it (the bug). Branding dates as `IsoDate` (worth doing, separate
  refactor per the story).

### ADR: Services take `{ today }`; handlers pass `easternToday()`

- **Decision:** Every wheel service that judged a date against `localToday()` takes a final
  `{ today }: TodayOption` argument, as the PMCC services take `{ today, now? }`. `createPosition`,
  `createPmccPosition` and both PMCC roll services do the same. `registerPositionsHandlers` passes
  `{ today: easternToday() }` to each. `localToday()` and `localDate()` leave `src/main/dates.ts`.
- **Why:** Handlers stay thin (one service call), and the fake clock reaches every service through the
  value the handler already computes. A required parameter makes a missed caller a type error, not a
  silent local date.
- **Alternatives considered:** A module-level clock singleton the services read (hidden global; tests
  would need to reset it). A `Clock` passed to each service (the services need a day, not an instant;
  passing the day keeps them free of time-zone knowledge).

### ADR: DTE is whole days between two civil dates

- **Decision:** `computeDte(expiration: string | null, today: string): number | null` counts
  `daysBetween(today, expiration)`. Callers that hold an instant pass `etDateOf(now)`: the alert
  evaluator, both screeners (`etDateOf(currentDate)` inside the pure engine is fine; it uses a fixed
  zone, not the host's), the PMCC list summary. `listPositions(db, { today })` and
  `readPmccListItem(db, id, { today })` take the day from the handler. The renderer's UTC `computeDte`
  becomes `computeDte(expiration, today = marketToday())` on the same `daysBetween`.
- **Why:** With both ends civil dates there is no zone in the arithmetic at all, and the renderer and
  the server can no longer disagree.
- **Alternatives considered:** Keep `now: Date` and convert inside `computeDte` (an engine that silently
  picks a zone; every test still needs an instant). Keep the renderer's UTC arithmetic (the bug in item 1).

### ADR: The renderer reads the main process's clock in test builds

- **Decision:** `src/renderer/src/lib/app-clock.ts` exports `appNow(): Date` and
  `marketToday(): string` (`newYorkToday(appNow())`). `appNow()` returns
  `new Date(window.api.testClockNow())` when that returns a value, else `new Date()`. The preload's
  `testClockNow()` returns `null` without any IPC unless `WHEELBASE_FAKE_NOW` is set, in which case it
  calls `ipcRenderer.sendSync('_test:clock-now')`, which main answers from the same fake clock
  (registered only when the fake clock exists). Every renderer read of the day goes through these two.
- **Why:** Form defaults are synchronous (`useState(...)`, React Hook Form `defaultValues`), so the value
  must be available on first render. A synchronous read of main's clock means `_test:ivr-set-now` moves
  the renderer too, with no second clock to keep in step. Production pays nothing: no IPC, no env read
  beyond the preload's one check.
- **Alternatives considered:** Playwright's `page.clock` in the renderer plus `WHEELBASE_FAKE_NOW` in main
  (two clocks that can drift; does not move when a spec calls `testIvrSetNow`). An async `clock:today`
  IPC with a TanStack query (first render shows the wall-clock day, so form defaults are wrong until it
  settles). Preload caching the env value once (misses runtime moves).

### ADR: The e2e suite runs on one pinned instant by default

- **Decision:** `e2e/setup.ts` sets `process.env.WHEELBASE_FAKE_NOW ??= E2E_NOW`
  (`2027-07-14T16:00:00.000Z`, noon EDT on Wednesday, two days before the July monthly expiration). Every launch already spreads `process.env`, so
  every app starts pinned; a spec that needs another instant overrides it. `e2e/dates.ts` replaces
  `localToday` / `localDate` / `nyToday` with the literal `E2E_TODAY = '2027-07-14'` and
  `e2eDate(offsetDays)`, an offset from that literal. The launch helpers' `fakeNow: null` ("leave the
  real clock") option goes away. `trading-day-fixtures.ts` anchors on `E2E_TODAY`.
- **Why:** Noon Eastern is the same calendar day in every US zone and in UTC, so the default instant
  never exercises a zone gap by accident; the dedicated spec does that on purpose. A mid-cycle weekday
  keeps expiration-day rules off the default path. On 2027-07-16, the third Friday, every short that
  expires that day would sit at DTE 0, between "expiring" and "expired". That boundary is what broke the
  US-126 buyback tests during the US-118 merge (`6d4da76`). An offset from
  a literal is deterministic: it changes neither by day nor by zone, which is what the AC asks. It also
  keeps the 46-file migration to a rename at most call sites. `trading-day-fixtures.ts` was derived from
  the real clock only because position creation judged expirations by the real clock; once it takes
  Eastern today from the fake clock, the anchor can be pinned.
- **Alternatives considered:**
  - Rewrite every date in 46 files as a literal: the same determinism, but far more churn and harder to
    review.
  - Pin per spec only: 46 launch sites to touch, and one forgotten spec reads the real clock again.
  - Pin 2027-07-16 noon (Friday): that is an expiration day (see Why).
  - Pin a cross-midnight instant: the default would then sit in a closed overnight session.

### ADR: The e2e folder may not read the real clock, by lint

- **Decision:** An ESLint override for `e2e/**/*.ts` bans `new Date()` with no arguments and `Date.now()`
  (`no-restricted-syntax`), and bans importing `localToday` / `localDate` anywhere. The one exception is
  `e2e/quote-clock.ts`'s `freshQuoteTimestamp()`, with a disable comment saying why: quote staleness is an
  instant the renderer judges against the real clock.
- **Why:** "No e2e expected value is derived from the real clock" is a property of the folder, not of
  one test. A lint rule fails the moment someone writes `new Date()` in a new spec, before the spec ever
  runs at the wrong hour.
- **Alternatives considered:** A vitest test that greps `e2e/` (works, but lint is where the repo already
  enforces code rules and it reports the line). Code review only (how we got here).

### ADR: A zone matrix proves the host zone is never read

- **Decision:** Tests that prove host-zone independence are named `*.zones.test.ts(x)`. Vitest projects
  run each one once per zone in `TEST_ZONES`: `America/Los_Angeles`, `America/Chicago`,
  `Europe/London`, `Asia/Tokyo` and `UTC` (data-model.md § 6). Each project sets `test.env.TZ`, so
  each zone gets its own workers. The tests assert **the same Eastern literals in every zone**.
- **The four zone files:**
  - `dte.zones.test.ts`: the DTE inverse property across DST changes;
  - `positions.zones.test.ts`: handler today, the future-date rule and list DTE;
  - `app-clock.zones.test.ts`: `marketToday()`;
  - `format.zones.test.ts`: renderer DTE.
- **E2e:** the one-clock spec's Scenario Outline launches Electron once per zone and instant. The rest
  of the suite runs once, on its pinned clock.
- **Why:**
  - The two sides of UTC catch different leaks. Behind UTC, `new Date('YYYY-MM-DD')` is the previous
    local day. Ahead of UTC, `parseISO(day).toISOString().slice(0, 10)` is the previous day. A single
    test zone sees only one of them.
  - Tokyo puts the whole US session across local midnight.
  - UTC is what a server backend would run in.
  - Running it inside `pnpm test` keeps the matrix from going stale, and only four small files
    multiply by five.
- **Risk to check in Red:** whether `test.env.TZ` applies before the file's imports run. Node re-reads
  `TZ` when `process.env.TZ` is assigned, but each zone file still opens with a canary that compares
  `Intl`'s resolved zone with `process.env.TZ`. If the canary fails, fall back to a
  `pnpm test:zones` script that runs the zone files under each `TZ` in turn.
- **Alternatives considered:**
  - One hard-coded `TZ` per file, as `earnings-dates.timezone.test.ts` does: one zone per file, so
    covering five zones means five copies.
  - `describe.each` over zones that flips `process.env.TZ` in `beforeEach`: ICU caches can make that
    order-dependent within one process.
  - Running the whole e2e suite in every zone: about five times the runtime for no extra coverage,
    since every expected value is pinned.

### ADR: Unit-test dates anchor on a literal `TEST_TODAY`

- **Decision:** `src/main/test-utils.ts` exports `TEST_TODAY = '2026-06-15'` (a Monday),
  `TEST_NOW = new Date('2026-06-15T16:00:00.000Z')` (noon EDT that day) and
  `isoDate(offsetDays)` becomes `addDays(TEST_TODAY, offsetDays)`. Service tests pass
  `{ today: TEST_TODAY }`; a file that uses `isoDate` and also reaches a `now` default (the alert
  evaluator, `getPositionDetail`) pins `vi.setSystemTime(TEST_NOW)` or passes it. `lifecycle.test.ts`, `dates.test.ts` and the two PMCC roll service tests drop
  `localToday` for literals.
- **Why:** 255 `isoDate(n)` calls across 22 files keep their meaning (n days from today) and become
  deterministic in one line.
- **Alternatives considered:** Rewriting 255 call sites as literals (no behavioural gain).

## Domain note

Reviewed with the options-expert persona on 2026-12-06:

- **The trading day is the exchange's day** (`America/New_York`). OCC expirations, broker DTE and the
  exchange calendar all count Eastern days, so "not after the Eastern date" is the right future-date
  rule.
- **As a default fill date, "Eastern today" is imperfect overnight.** Between midnight Eastern and the
  next open, no session for that date has opened. For a Central-time user that window starts at 23:00
  local and costs one overwritten default, so the story leaves it out of scope.
- **East of New York, "Eastern today" is the right default.** A London or Tokyo trader journaling after
  their local midnight is still on the New York trade date, so they get the day the trade actually
  happened. A local date would give tomorrow. Only zones west of New York (US-west, Hawaii) see a
  next-day default late at night.
- **The evening DTE mismatch matters to traders.** A cockpit one DTE behind the card moves the 21- and
  5-DTE decision points during the hours positions are reviewed.

## Overlap with open work

- **US-118** (merged, `f55d2a4`) added `e2e/pmcc-cockpit.spec.ts`, which imports `localDate` with the
  same "wheel services read the wall clock" comment; Area 7 migrates it. During the merge, two buyback
  tests in `e2e/backdated-leg-cost-basis.spec.ts` were pinned to 2027-07-16 (`6d4da76`); they keep
  that pin.
- **US-129** (in progress, uncommitted on 2026-12-06) changes `PmccEntryForm.tsx`, `PmccLegSection.tsx`,
  `CallContractPicker.tsx`, `lib/pmcc-entry.ts` and `e2e/pmcc-helpers.ts`. Area 6 touches the first
  four, so whichever story lands second rebases onto the other.
- **US-127** (OPT-32, backlog): adds a covered-call roll date rule. Whichever lands second compares
  against the same `{ today }` that `rollCcPosition` receives.

## Resolved Questions

Settled on 2026-12-06 with the story's trim.

1. **Scope beyond the first Technical Notes.** In scope: the six renderer items above. OPT-33 now names
   them, and items 3 and 4 would break the pinned e2e suite.
2. **E2e dates as offsets from a literal, not literals everywhere.** `e2eDate(n)` from `E2E_TODAY` in
   migrated files; the new spec writes every date as a literal.
3. **Running the suite in several zones.** The whole e2e suite runs once, on its pinned clock. Zone
   independence is proved by the unit zone matrix and by the one-clock spec's Scenario Outline, which
   launches in each of the five zones (revised 2026-12-07).
4. **The cited spec page and ADR.** Both exist on `main` (#39). The build updates the page's "Current
   state" section instead of writing new pages.
5. **The default e2e instant.** `2027-07-14T16:00Z`, noon Eastern on a Wednesday: far from any real date,
   so a spec that still reads the real clock fails loudly, and not an expiration day.
