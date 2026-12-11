# US-114 — IV rank context inside the PMCC short-call roll sheet

The PMCC **Roll Short Call** sheet gains an **IV context** section between _Current short
call_ and _Replacement short call_. It shows XYZ's IV rank (the bench's `IvrCell`), the zone
word (thin / fair / rich), and one status line with a sentence from the shared short-call
registry. The context is read-only. It never feeds the net preview, the roll label, validation
or the IPC payload.

Story: Linear OPT-22 · Plan: `plans/us-114/plan.md` · Contract:
`plans/us-114/contracts/positions-get.md` · Data model: `plans/us-114/data-model.md`

## Why

A trader deciding whether to roll the short call up and out wants to know whether premium is
rich or thin _right now_, and whether an earnings print inside the window makes that richness
event-driven. The bench already knew the IV rank; the roll sheet did not.

## What changed

### `positions:get` carries the reading

`PositionDetailResult` gains two fields, read **store-only** (no network, no IVR collection):

| Field          | Type             | Source                                                                                                                |
| -------------- | ---------------- | --------------------------------------------------------------------------------------------------------------------- |
| `ivr`          | `IvRankPair`     | `readIvRankLookup` over the stored IV30 history, the cached trading calendar, the run state and the stored last print |
| `nextEarnings` | `string \| null` | `readStoredNextEarnings` — the stored next print, `null` once it has passed                                           |

- The handler reads the clock **once** (`getCurrentDate()`): `now` for the freshness engine
  and `valuationDate = etDateOf(now)` for the PMCC timeline come from the same instant.
- `registerPositionsHandlers` takes the app's shared `IvRunState`, so a detail opened during a
  backfill reads `pending`, just like the bench.
- `readStoredLastEarnings(db, tickers, now)` (new, `earnings-dates.ts`) is the store-only twin
  of the calendar's last-print read, so a reading observed before the last print is judged
  `predates_earnings` without a Finnhub call.
- A never-fetched trading calendar is not an error: `readTradingCalendar` logs its one WARN
  and returns an empty calendar, the reading assesses as unusable/absent, and the rest of the
  detail (basis, ledger, timeline) is unaffected.
- Write paths that only need the PMCC timeline (`retiredCycleFor`) call the new
  `getPmccTimeline(db, positionId, valuationDate)` instead of `getPositionDetail`, so a
  write never pays for an IV read or emits a calendar WARN.

### The shared short-call registry (`lib/ivr-context.ts`)

`shortCallContext({ ivr, hasShortCall, earningsBeforeShortExpiry, nextEarnings })` returns
either a **read** (`zone`, `status`, non-muted `tone`, `text`) or a **withheld** reading
(`title`, `status`, `tone: 'muted'`, `text`). Order of precedence:

1. No reading → `n/a` · "no IV rank collected".
2. Unusable tier (stale / expired / predates earnings) → `<Tier> · —` and why it cannot be
   decided on. This wording is canonical for US-112's card.
3. Usable reading with no rank (flat 52-week window) → `n/a` · "rank withheld".
4. Otherwise the six-row registry, first match wins:

| Status                | Tone    | When                               |
| --------------------- | ------- | ---------------------------------- |
| `RICH · EVENT-DRIVEN` | gold    | rich and a print inside the window |
| `RICH`                | green   | rich with a short call open        |
| `RICH`                | green   | rich                               |
| `THIN`                | gold    | thin with a short call open        |
| `THIN`                | gold    | thin                               |
| `FAIR`                | neutral | anything else                      |

Zones: below 30 thin, above 60 rich, 30–60 inclusive fair (`Decimal` compare).
`earningsInsideWindow(next, expiration)` is US-70's inclusive window on ISO day strings, so
it cannot depend on the host time zone, and a partial expiration is not a window yet.

### The sheet

`IvrRollContext` judges the window against the replacement expiration once it parses as an ISO
day, otherwise against the open short's expiration. Typing a replacement re-judges live
without a submit. The component takes no PMCC-only prop; the wheel covered-call roll sheet
does **not** mount it (AC-13).

### Live refresh

`useIvrSnapshotUpdates` now also invalidates `positionQueryKeys.all`, and `PositionDetailPage`
subscribes to it. A reading that lands while the sheet is open refreshes the block in place;
React Hook Form state (a typed cost to close) survives the refetch.

## Flow

```mermaid
sequenceDiagram
  participant Page as PositionDetailPage
  participant IPC as positions:get
  participant Svc as getPositionDetail
  participant Store as SQLite (iv30, trading_session, earnings_date)
  participant Sheet as RollPmccShortCallSheet / IvrRollContext
  participant Batch as IVR batch / on-demand

  Page->>IPC: getPosition(id)
  IPC->>IPC: now = getCurrentDate() (once)
  IPC->>Svc: { valuationDate: etDateOf(now), now, runState }
  Svc->>Store: readTradingCalendar, readStoredLastEarnings
  Svc->>Store: readIvRankLookup → lookupOf(ticker)
  Svc->>Store: readStoredNextEarnings
  Svc-->>Page: { ...detail, pmccTimeline, ivr, nextEarnings }
  Page->>Sheet: ivr, nextEarnings
  Sheet->>Sheet: shortCallContext(judged against replacement ?? current expiry)
  Batch-->>Page: ivr:snapshot-updated
  Page->>IPC: refetch (positionQueryKeys.all invalidated)
```

## Tests

- **Unit / integration (Vitest):** `earnings-dates.test.ts` (`readStoredLastEarnings`),
  `get-position.test.ts` (IV context on the detail), `positions.test.ts` (one clock read, run
  state passed through), `ivr-context.test.ts` (zones at 29.9 / 30 / 60 / 60.1,
  registry rows, withheld tiers, inclusive window), `IvrRollContext.test.tsx`,
  `RollPmccShortCallForm.test.tsx` / `RollPmccShortCallSheet.test.tsx` (the context never
  changes net, label, confirm or payload), `useIvrSnapshotUpdates.test.ts`,
  `PositionDetailPage.ivr-refresh.test.tsx` (live refresh keeps typed input).
- **E2E:** `e2e/pmcc-roll-ivr-context.spec.ts`, one `it` per OPT-22 scenario. All date
  offsets live in one commented fixture block keyed to the story's literal dates. AC-3 ("the
  card and the sheet say the same thing") is `it.skip` until US-112 ships the card's
  `pmcc-ivr-context-short` row.

## Notes and follow-ups

- **AC-6 fixture:** the card's ⚑ needs the print within 10 days
  (`EARNINGS_PROXIMITY_MAX_DAYS`). The story's print is 12 days out, so the card would show no
  ⚑. The spec keeps the story's shape (a print two days before the open short's expiration) on
  a short expiring 10 days out.
- **US-112** reuses `shortCallContext` and `CONTEXT_TONE_CLASS` for the card, and adds the
  LEAPS half of the registry.
- Three places now assemble "calendar + last earnings → IV rank lookup":
  `screener-shared.ts`, `watchlist-snapshot.ts` and `get-position.ts`. They differ in where the
  last print comes from (live calendar knowledge vs. store-only). A shared helper is worth
  considering once a fourth caller appears.
