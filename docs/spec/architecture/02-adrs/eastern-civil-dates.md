# ADR: Business dates are Eastern civil dates; "today" is the Eastern date of an injected clock

## Decision

- Every business date — fill, expiration, closed, assignment, settlement, session, valuation — is a
  **civil date on the `America/New_York` calendar**, carried as a 10-character `YYYY-MM-DD` value
  and never as an instant.
- **"Today" is `etDateOf(now)`**: the Eastern date of the current instant, independent of the
  host's time zone. It is computed once at the IPC boundary from an injectable clock and passed
  into services and engines, which never read the clock themselves.
- Instants (`created_at`, `close_at`, `observed_at`) are ISO 8601 UTC. An instant becomes a civil
  date only through the Eastern calendar.
- DTE is a difference of civil dates (`expiration − today`).
- Within one civil date, the only order is **recording order**, provided by a monotonic sequence.

See [Dates and Time](../../domain/dates-and-time.md) for the full rules.

## Context / Why

- **The exchange defines the trading day.** Expirations settle, sessions close and assignments
  happen on the New York calendar. A trader in California recording a trade at 10 PM Pacific is
  recording it on the Eastern date, which is already tomorrow.
- **Host-local dates are wrong as soon as the host moves.** A desktop outside Eastern time, or a
  server running in UTC, disagrees with the exchange for several hours every day. Rules such as
  "cannot be in the future" and "expiration has passed" then flip near midnight.
- **Instants turn dates into off-by-one bugs.** `2027-07-16` read as an instant is midnight UTC,
  which is 2027-07-15 in New York. A civil date has no zone to get wrong.
- **One injected clock keeps rules testable.** Engines stay pure, and tests and e2e pin today with
  a literal instead of reading the real clock.
- **The rule must survive a port.** Stating it in terms of civil dates, the Eastern zone and a
  recording sequence avoids depending on `date-fns`, JavaScript `Date` or SQLite `rowid`.

## Alternatives considered

- **Host-local today** (`localToday()`, the original wheel convention, deleted by US-128) —
  rejected: correct only when the host is in Eastern time.
- **UTC today** — rejected: the UTC date changes at 7 PM or 8 PM Eastern, mid-evening, when traders
  journal.
- **A user-configurable time zone** — rejected: the market's calendar does not change with the
  trader's location, so there is nothing to configure.
- **Instants everywhere, converted for display** — rejected: business dates have no time of day,
  so an instant invents one, and every comparison then needs a zone.

## Consequences

- `localToday()` and the host-zone default `now` in `computeDte` were departures from this
  decision. [US-128](../../features/us-128-one-clock-for-today-and-dte.md) removed both: every
  service takes `{ today }` (`ServiceToday` in `src/main/dates.ts`) from `easternToday()`,
  `computeDte` takes a civil `today` with no default, and the renderer reads one clock
  (`src/renderer/src/lib/app-clock.ts`). `localToday` / `localDate` no longer exist.
- Host-zone independence is tested, not assumed: `*.zones.test.*` files run once per zone in
  `HOST_ZONES`, and the e2e suite runs on a pinned instant. See
  [Dates and Time § Proving host-zone independence](../../domain/dates-and-time.md#proving-host-zone-independence).
- `snapshot_at` keeps its existing format until a migration splits it into a trade date and a
  recording instant. Readers use only its first ten characters. It is the one remaining departure
  ([Dates and Time § Current state](../../domain/dates-and-time.md#current-state-2026-12-11)).
- New date fields declare whether they are civil dates or instants, and new rules take `today` as
  an argument.

## Sources

- `src/main/core/trading-calendar.ts` (`etDateOf`, `etInstantAt`)
- `src/main/ipc/positions.ts` (`easternToday`)
- US-119, US-120, US-115: the PMCC actions that first injected Eastern today
- [US-128](../../features/us-128-one-clock-for-today-and-dte.md): Eastern today in every service,
  civil-day DTE, the renderer's one clock and the host-zone test matrix
- US-126: recording order for the current snapshot
