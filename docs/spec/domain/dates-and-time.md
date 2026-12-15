# Dates and Time

## Overview

Wheelbase journals trades on the **US equity options market's calendar**. Almost every date in
the app is a _civil date_ — a day on the New York calendar with no time of day and no time zone —
and only a few fields are _instants_. This page states the rules in terms that do not depend on
JavaScript, `date-fns` or SQLite, so they survive a port to another language or database.

The governing decision is the [eastern-civil-dates ADR](../architecture/02-adrs/eastern-civil-dates.md).
Since [US-128](../features/us-128-one-clock-for-today-and-dte.md) the code follows these rules in
the main process, the renderer and the e2e suite. "Current state" below records the one remaining
departure.

## Two kinds of value

| Kind           | Meaning                                                     | Wire / storage form                       | Examples                                                                                                 |
| -------------- | ----------------------------------------------------------- | ----------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| **Civil date** | A day on the `America/New_York` calendar. No time, no zone. | `YYYY-MM-DD`, exactly 10 characters       | `fill_date`, `expiration`, `closed_date`, assignment and settlement dates, `session`, the valuation date |
| **Instant**    | One moment in time.                                         | ISO 8601 UTC with `Z` (`…T20:00:00.000Z`) | `created_at`, `detected_at`, a session's `close_at`, IV30 `observed_at`                                  |

Rules:

1. **A civil date is never converted to an instant to be compared, stored or displayed.** Parsing
   `2027-07-16` as an instant gives midnight UTC, which is 8 PM on 2027-07-15 in New York. Use the
   target language's date-only type (`LocalDate`, `datetime.date`, `DateOnly`) or keep the string.
2. **Civil dates compare by value.** Because the form is fixed-width and zero-padded, plain string
   comparison is chronological, and the engines rely on that (`assignmentDate > today`). A port may
   use a date type instead, but must never compare a civil date with a timestamp string:
   `'2027-07-16T15:00' > '2027-07-16'` is true for the same day.
3. **An instant becomes a civil date only through the Eastern calendar.** The day an instant falls
   on is its date in `America/New_York` (`etDateOf`), never its UTC date and never the host's local
   date.
4. **Eastern wall-clock times become instants through the Eastern zone**, including daylight
   saving time (`etInstantAt('2027-07-16', '16:00')` → `2027-07-16T20:00:00.000Z`; in January the
   same close is `21:00Z`).

## "Today"

**Today is the Eastern civil date of the current instant: `etDateOf(now)`.** It does not depend on
the host's time zone. A desktop in Los Angeles at 10 PM Pacific and a server in UTC both see the
next day once it is midnight in New York, and neither sees it before.

- **Injected, never read.** Engines in `src/main/core/` take `today` (or `referenceDate` /
  `valuationDate`) as an argument. The IPC layer computes it once per request from an injectable
  clock (`getCurrentDate`, `easternToday()` in `src/main/ipc/positions.ts`), so tests and e2e pin
  it.
- **One shape for every service.** Every wheel and PMCC write service takes the day as its last
  argument, typed `ServiceToday` (`{ today }`), or `ServiceClock` when it also accepts the
  recording instant (`src/main/dates.ts`). No service reads the clock for a calendar day.
  Readers that hold an instant derive the day once with `etDateOf(now)`: `listPositions`, alert
  evaluation, the earnings calendar and both screeners (once per ticker run)
  ([US-128](../features/us-128-one-clock-for-today-and-dte.md)).
- **Defaults use it.** A fill date, assignment date or settlement date left blank defaults to
  Eastern today (or an earlier date the rule names, such as the short's expiration).
- **A blank date is judged as today.** A rule that bounds a fill date applies to the defaulted
  value too. A covered-call roll with a blank fill date is refused when Eastern today is after
  the open call's expiration, in the service and in the form alike
  ([US-127](../features/us-127-cc-roll-fill-date-window.md),
  [wheel lifecycle](./wheel-lifecycle.md)).
- **The renderer has one clock.** `src/renderer/src/lib/app-clock.ts` is the only renderer reader
  of "now": `appNow()` is the instant, `marketToday()` is its Eastern day (`newYorkToday(appNow())`)
  and `marketTodayDate()` is that day as a `Date` for calendar arithmetic. Form and sheet defaults,
  DTE, `useToday` (which rolls over at New York's midnight), the calendar page, the call-chain
  window and the date picker all read it, so the date the trader sees is the date the main
  process will validate against. `newYorkToday(now)` (`src/renderer/src/lib/dates.ts`) takes a
  required instant and is not called with the system clock.
- **Instants stay on the system clock.** Quote and chain staleness, market status and the
  `created_at` recording instant compare moments, not calendar days, and are not routed through
  "today".

## Date rules every port must keep

- **No future dates.** A trade, assignment or settlement date after Eastern today is rejected
  (`cannot_be_future`).
- **No dates before the last recorded trade** where a rule says so (for example, a PMCC
  assignment's closing date may not precede the latest fill among its legs).
- **Expiration day.**
  - The wheel's `expireCsp` and `expireCc` accept the expiration date itself
    (`referenceDate >= expiration`).
  - The PMCC's `expirePmccShort` requires the valuation date to be **strictly after** the
    expiration, because exercise is decided after that day's close
    ([wheel lifecycle](./wheel-lifecycle.md)).
- **DTE** is the number of civil days from today to the expiration
  (`expiration − today`), not a difference between instants. It is `0` on expiration day and
  `null` when there is no open option
  ([server-side-dte-and-derived-fields](../architecture/02-adrs/server-side-dte-and-derived-fields.md)).
  `computeDte(expiration, today)` and `daysBetween(from, to)` (`src/main/core/dte.ts`) take civil
  days only and have no default `today`, so a caller cannot pass an instant. The renderer's
  `computeDte` (`src/renderer/src/lib/format.ts`) uses the same `daysBetween` with
  `marketToday()`, so the dashboard card and the cockpit agree at every instant
  ([US-128](../features/us-128-one-clock-for-today-and-dte.md)).
- **Weekends and holidays are not special** for trade dates. The journal records the date the
  trader gives, and only market-data features consult the exchange calendar.

## Sessions and the exchange calendar

- A **session** is a civil date on which the exchange traded. Its `close_at` is an instant, so an
  early close is just a different instant
  ([trading-calendar-fetched-and-cached](../architecture/02-adrs/trading-calendar-fetched-and-cached.md)).
- Sessions are fetched from the market-data provider and cached; they are never derived from
  holiday rules. A day outside the cached window is _unknown_, not _closed_.
- A reading that describes a session (IV30, IV rank freshness) is stamped with that session's
  close instant (`observed_at`), and its age is counted in completed sessions
  ([ivr-freshness-in-completed-sessions](../architecture/02-adrs/ivr-freshness-in-completed-sessions.md)).
- The live market-status pill derives pre / regular / post from fixed Eastern hours
  (4:00, 9:30, 16:00, 20:00) and does not consult the calendar
  ([market-session-derivation](../architecture/02-adrs/market-session-derivation.md)).

## Ordering

Trade dates have no time of day, so **within one date, recording order is the only order the
journal knows.**

- **Legs** read in `fill_date ASC, created_at ASC` order.
- **Cost-basis history** reads in trade-date order, then recording order.
- **The current cost-basis snapshot** is the most recently _recorded_ one, whatever its trade date
  ([cost basis](./cost-basis.md), US-126).

A port needs a monotonic recording sequence for these rules: an auto-increment key or an insertion
timestamp with a tiebreak. SQLite's `rowid` is how this implementation gets one; it is not part of
the rule.

## Proving host-zone independence

The rules above must hold on a computer set to any time zone
([US-128](../features/us-128-one-clock-for-today-and-dte.md)).

- **Zone matrix.** Files named `*.zones.test.*` run once per zone in `HOST_ZONES`
  (`src/shared/host-zones.ts`): Los Angeles, Chicago, London, Tokyo and UTC, so both sides of UTC
  are covered. `vitest.config.ts` generates a `main-zones:<zone>` and a `renderer-zones:<zone>`
  project per zone with `TZ` set, and `pnpm test` runs them all. A sentinel test in each project
  (`host-zone.zones.test.ts`) fails if the zone did not take effect.
- **Pinned e2e clock.** `e2e/setup.ts` defaults `WHEELBASE_FAKE_NOW` to `E2E_NOW`
  (`e2e/dates.ts`): Wednesday 2027-07-14 at noon Eastern. Specs write dates as `E2E_TODAY` or
  `e2eDate(offsetDays)`. The renderer follows the main process's fake clock through the test-only
  synchronous channel `_test:clock-now` (`window.api.testClockNow`, exposed only when
  `WHEELBASE_FAKE_NOW` is set), so a spec that moves the clock moves both processes.
- **E2e zone outline.** `e2e/host-time-zones.spec.ts` launches the app once per zone and instant
  and checks the default fill date, DTE and the future-date refusal.
- **Lint guard.** `eslint.config.mjs` rejects an argument-less `new Date()` and `Date.now()` in
  `e2e/`. Quote timestamps and elapsed-time measurements carry a reasoned
  `eslint-disable-next-line`; a `Date.now()` inside a template literal (a temp-file name) is
  allowed.

## Current state (2026-12-11)

The code follows the rules above, with one departure. A port should implement the rules, not this
departure.

1. **`snapshot_at` is not an instant.** `makeSnapshotAt(eventDate)` writes the civil trade date,
   then the host's local wall-clock time of recording, then a literal `Z`. Only its first ten
   characters mean anything; the rest orders nothing and must **not** be parsed as UTC
   ([cost basis](./cost-basis.md)). A port should store the trade date and the recording instant
   as separate columns.

Two earlier departures were removed by
[US-128](../features/us-128-one-clock-for-today-and-dte.md): host-local "today" in the wheel
services, PMCC defaults and renderer forms (`localToday()` / `localDate()` no longer exist in the
main process, the renderer or `e2e/`), and a DTE counted on the host's calendar from an instant.

## Sources

- [eastern-civil-dates ADR](../architecture/02-adrs/eastern-civil-dates.md)
- `src/main/core/trading-calendar.ts` — `etDateOf`, `etInstantAt`, `isIsoDay`
- `src/main/dates.ts` — `ServiceToday`, `ServiceClock`, `makeSnapshotAt`
- `src/main/ipc/positions.ts` — `easternToday`
- `src/renderer/src/lib/app-clock.ts` — `appNow`, `marketToday`, `marketTodayDate`;
  `src/renderer/src/lib/dates.ts` — `newYorkToday`
- `src/main/core/dte.ts` — `computeDte`, `daysBetween`
- `src/main/core/fill-date-window.ts` — `fillDateWindowIssues`, `ccRollFillDateIssues` (US-127)
- `src/shared/host-zones.ts` — `HOST_ZONES`; `e2e/dates.ts` — `E2E_NOW`, `E2E_TODAY`, `e2eDate`
- [US-128 — one clock for today and DTE](../features/us-128-one-clock-for-today-and-dte.md),
  [US-127 — covered-call roll fill-date window](../features/us-127-cc-roll-fill-date-window.md)
- `src/main/services/snapshot-order-sql.ts` — snapshot ordering (US-126)
- [wheel lifecycle](./wheel-lifecycle.md), [cost basis](./cost-basis.md), [market data](./market-data.md)
