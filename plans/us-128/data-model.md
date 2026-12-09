# Data Model: US-128 — One clock for "today" and DTE

No schema, migration or persisted field changes. The story changes **where "today" comes from**
and **how DTE is counted**. The "entities" are the clock values and the function signatures that
carry them.

## Values

| Name    | Kind (dates-and-time.md) | Form                                         | Source                                                                                                                                   |
| ------- | ------------------------ | -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `now`   | Instant                  | `Date`                                       | Main: `getCurrentDate()` — the fake clock when `WHEELBASE_FAKE_NOW` is set, else `new Date()`. Renderer: `appNow()`.                     |
| `today` | Civil date               | `YYYY-MM-DD` string                          | Main: `easternToday()` = `etDateOf(getCurrentDate())`, computed once per IPC call. Renderer: `marketToday()` = `newYorkToday(appNow())`. |
| `dte`   | Integer                  | `number` (`null` when no/invalid expiration) | `daysBetween(today, expiration)` — civil days; `0` on expiration day.                                                                    |

## Validation rules (from the acceptance criteria)

- A blank fill / assignment / settlement date defaults to `today` (Eastern), in every wheel and
  PMCC service and every renderer form default.
- A date after `today` is rejected with **"Fill date cannot be in the future"** (existing message
  and code `cannot_be_future`; only the `today` it is compared against changes).
- DTE shown on the dashboard card (`positions:list` → `dte`) and on the cockpit (renderer
  `computeDte`) are computed from the same `today` and the same `daysBetween`, so they agree at
  every instant.
- Results never depend on the host's `TZ`.

## Function signatures (before → after)

### Main process

| Function                                                                                                                                                                                                      | File                               | Before                                                 | After                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- | ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| `computeDte`                                                                                                                                                                                                  | `src/main/core/dte.ts`             | `(expiration: string \| null, now: Date = new Date())` | `(expiration: string \| null, today: string): number \| null`                                                     |
| `localToday`, `localDate`                                                                                                                                                                                     | `src/main/dates.ts`                | exported                                               | **deleted**                                                                                                       |
| `createPosition`                                                                                                                                                                                              | `services/positions.ts`            | `(db, payload, ivrOnDemand?)`                          | `(db, payload, { today }: ServiceToday, ivrOnDemand?)`                                                            |
| `createPmccPosition`                                                                                                                                                                                          | `services/create-pmcc-position.ts` | `(db, payload, ivrOnDemand?)`                          | `(db, payload, { today }: ServiceToday, ivrOnDemand?)`                                                            |
| `closeCspPosition`, `expireCspPosition`, `rollCspPosition`, `openCoveredCallPosition`, `closeCoveredCallPosition`, `expireCcPosition`, `rollCcPosition`, `rollPmccShortCallPosition`, `rollPmccLeapsPosition` | `services/*.ts`                    | `(db, positionId, payload)`                            | `(db, positionId, payload, { today }: ServiceToday)`                                                              |
| `listPositions`                                                                                                                                                                                               | `services/list-positions.ts`       | `(db)`                                                 | `(db, { now }: { now: Date })` — derives `today = etDateOf(now)` once; `now` still feeds `readStoredNextEarnings` |
| `readPmccListItem`                                                                                                                                                                                            | `services/list-positions.ts`       | `(db, positionId)`                                     | `(db, positionId, { now }: { now: Date })`                                                                        |
| `readPmccSummaries` / `toLegSummary`                                                                                                                                                                          | `services/list-positions-pmcc.ts`  | `now: Date`                                            | `today: string`                                                                                                   |
| `registerParsedPositionHandler` handler param                                                                                                                                                                 | `ipc/positions.ts`                 | `(db, positionId, payload)`                            | `(db, positionId, payload, clock: ServiceToday)`                                                                  |
| `screener.ts` / `pmcc-screener.ts` / `evaluate-alerts.ts`                                                                                                                                                     | core + service                     | `computeDte(x, currentDate \| now)`                    | `computeDte(x, etDateOf(currentDate \| now))` (computed once per run)                                             |

`isoDate(offsetDays)` in `src/main/test-utils.ts` becomes an offset from the literal
`TEST_TODAY = '2027-07-14'` (exported), so unit fixtures stop reading the real clock and pass
`{ today: TEST_TODAY }` to services.

### Renderer

| Function                  | File                            | Before                                    | After                                                                                                 |
| ------------------------- | ------------------------------- | ----------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `appNow`                  | `lib/app-clock.ts` (new)        | —                                         | `(): Date` — `window.api.testClockNow` when present, else `new Date()`                                |
| `marketToday`             | `lib/app-clock.ts` (new)        | —                                         | `(): string` — `newYorkToday(appNow())`                                                               |
| `newYorkToday`            | `lib/dates.ts`                  | `(now = new Date())`                      | `(now: Date)` — required                                                                              |
| `localToday`, `localDate` | `lib/dates.ts`                  | exported                                  | **deleted**                                                                                           |
| `computeDte`              | `lib/format.ts`                 | `(expiration: string): number` — UTC      | `(expiration: string, today: string = marketToday()): number` — `daysBetween`                         |
| `computeDteFromInput`     | `lib/format.ts`                 | `(expiration?, today: Date = new Date())` | `(expiration?, today: string = marketToday())`                                                        |
| `toWheelListItem`         | `lib/position-list-items.ts`    | `(res, now = new Date())`                 | `(res, today: string = marketToday())`                                                                |
| `derivePmccCardDisplay`   | `lib/pmcc-card-display.ts`      | `now = new Date()`                        | `today: string = marketToday()` (feeds `daysToEarnings` and tier-2 "opened Nd ago" via `daysBetween`) |
| `useToday`                | `hooks/useToday.ts`             | host-local midnight `Date`                | `parseISO(marketToday())`; rollover timer fires at the next Eastern midnight measured from `appNow()` |
| `chainWindow` caller      | `hooks/useCallChain.ts`         | `new Date()`                              | `parseISO(marketToday())`                                                                             |
| `DatePicker`              | `components/ui/date-picker.tsx` | library default today                     | passes `today={parseISO(marketToday())}` to the calendar                                              |

PMCC sheet/form `today = newYorkToday()` / `today = localToday()` defaults become
`today = marketToday()`; `AssignmentSheet`, `OpenCoveredCallSheet`, `CloseCcEarlySheet` use
`marketToday()`. `CalendarPage` uses `appNow()` for its opening month and "Today" button.

### Preload / IPC (test-only)

- `window.api.testClockNow?: () => string` — present only when `WHEELBASE_FAKE_NOW` is set; sync
  call to `_test:clock-now` (see `contracts/test-clock-now.md`).

## Type Design

Applied `/typescript-advanced-types`; the simplest types suffice except two derivations.

| Type                       | File                       | Construct                                                                          | What it buys                                                                                                                                                                                                                                                                                                                                                                  |
| -------------------------- | -------------------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ServiceToday`             | `src/main/dates.ts`        | `type ServiceToday = { readonly today: string }`                                   | One shape for every service's injected day. The existing PMCC option types (`ClosePmccPositionOptions`, `SellPmccShort…Options`, `ExpirePmccShort…Options`, `ClosePmccShortEarly…Options`, `AssignPmccShort…Options`) become `= ServiceToday` (or `ServiceToday & {…}` where they carry more), so the 16 services cannot drift apart. US-127 consumes it on `rollCcPosition`. |
| `HOST_ZONES` / `HostZone`  | `src/shared/host-zones.ts` | `const HOST_ZONES = [...] as const`; `type HostZone = (typeof HOST_ZONES)[number]` | The Vitest zone projects, the zone sentinel tests and the e2e outline derive from one tuple; adding a zone in one place reaches all three.                                                                                                                                                                                                                                    |
| `computeDte` `today` param | main `core/dte.ts`         | Plain `string` (required)                                                          | Removing the `Date` parameter makes the host-zone instant unrepresentable at the call site. Branding `IsoDate` is out of scope (story).                                                                                                                                                                                                                                       |
| `window.api.testClockNow`  | `src/preload/index.d.ts`   | Optional method `testClockNow?: () => string`                                      | Production builds expose no member; `appNow()` narrows with `?.` instead of a cast.                                                                                                                                                                                                                                                                                           |

Everything else: plain types — no advanced constructs needed.
