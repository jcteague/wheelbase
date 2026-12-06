# Dates and Time

## Overview

Wheelbase journals trades on the **US equity options market's calendar**. Almost every date in
the app is a _civil date_ — a day on the New York calendar with no time of day and no time zone —
and only a few fields are _instants_. This page states the rules in terms that do not depend on
JavaScript, `date-fns` or SQLite, so they survive a port to another language or database.

The governing decision is the [eastern-civil-dates ADR](../architecture/02-adrs/eastern-civil-dates.md).
"Current state" below records where the code does not yet follow it.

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
- **Defaults use it.** A fill date, assignment date or settlement date left blank defaults to
  Eastern today (or an earlier date the rule names, such as the short's expiration).
- **The renderer agrees.** A form's default date uses `newYorkToday()`
  (`src/renderer/src/lib/dates.ts`), so the date the trader sees is the date the main process
  will validate against.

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

## Current state (2026-12-05)

The code follows the rules above for PMCC actions, market data and alerts' Eastern helpers, and
departs from them in three places. A port should implement the rules, not these departures.

1. **Host-local "today" in wheel services and some PMCC defaults.** `localToday()`
   (`src/main/dates.ts`) formats the host's local date. It supplies `today` to the wheel's CSP,
   covered-call and position-creation services, the PMCC entry, and the default fill date of both
   PMCC rolls. Several renderer forms (`AssignmentSheet`, `OpenCoveredCallSheet`,
   `CloseCcEarlySheet`, `PmccEntryForm`) default with the renderer's own `localToday()`. Outside
   Eastern time, these disagree with the PMCC handlers' Eastern today near midnight. Tracked as a
   Linear story ("Use the Eastern date for today everywhere").
2. **DTE uses the host's calendar.** `computeDte(expiration, now)` (`src/main/core/dte.ts`) takes
   an instant and counts calendar days in the host's zone; the positions list calls it with no
   `now` at all. Same story.
3. **`snapshot_at` is not an instant.** `makeSnapshotAt(eventDate)` writes the civil trade date,
   then the host's local wall-clock time of recording, then a literal `Z`. Only its first ten
   characters mean anything; the rest orders nothing and must **not** be parsed as UTC
   ([cost basis](./cost-basis.md)). A port should store the trade date and the recording instant
   as separate columns.

## Sources

- [eastern-civil-dates ADR](../architecture/02-adrs/eastern-civil-dates.md)
- `src/main/core/trading-calendar.ts` — `etDateOf`, `etInstantAt`, `isIsoDay`
- `src/main/dates.ts`, `src/renderer/src/lib/dates.ts` — `localToday`, `newYorkToday`, `makeSnapshotAt`
- `src/main/core/dte.ts` — `computeDte`, `daysBetween`
- `src/main/services/snapshot-order-sql.ts` — snapshot ordering (US-126)
- [wheel lifecycle](./wheel-lifecycle.md), [cost basis](./cost-basis.md), [market data](./market-data.md)
