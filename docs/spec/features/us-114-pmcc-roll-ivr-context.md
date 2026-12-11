# US-114: IV rank context inside the PMCC Roll Short Call sheet

<!-- generated:from us-114 -->

## Summary

The PMCC Roll Short Call sheet ([US-104](./us-104-roll-pmcc-short-call.md)) has a read-only **IV
context** section between "Current short call" and "Replacement short call". It shows the
underlying's IV rank through the bench's `IvrCell`, a zone word (thin / fair / rich), and one status
line with a sentence from a shared short-call registry. An earnings qualifier is re-judged live
against the replacement expiration as the trader types it. Story: Linear OPT-22. Shipped to `main`
on 2026-12-11.

A trader deciding whether to roll up and out wants to know whether premium is rich or thin right
now, and whether an earnings print inside the window makes that richness event-driven. The bench
already knew the IV rank; the roll sheet did not.

`positions:get` now carries `ivr` (the `IvRankPair` from
[US-121](./us-121-iv-rank-from-own-iv-history.md)) and `nextEarnings`. Both are read from the store
only: no network call and no IVR collection. The context is display-only. It never feeds the net
preview, the roll label, validation or the IPC payload. No schema change and no migration.

## Acceptance criteria

The verbatim Gherkin lives in Linear OPT-22; the list below paraphrases the plan's scenario audit.

1. The roll sheet shows the underlying's IV rank as decision context — section in place, cell reads
   62 fresh, face word "rich" in green, status `RICH`.
2. The context reads the zone for the leg being rolled — 62 → `RICH` green; 45 → `FAIR` neutral;
   22 → `THIN` gold.
3. The card and the sheet say the same thing — **not yet verified end to end**; see Open questions.
4. Before a replacement expiration is entered, the qualifier follows the current short call's
   window.
5. Entering a replacement expiration re-judges the qualifier against the new window — before the
   print `RICH`; on the print `RICH · EVENT-DRIVEN` (boundary inclusive); after it
   `RICH · EVENT-DRIVEN`.
6. A print inside the current short call's window qualifies the reading before any input.
7. The context never alters the net preview, the label or the confirm state, and IV rank never
   reaches the payload or the recorded legs.
8. A thin reading does not block a debit roll, and a rich reading does not soften a rejection.
9. Only a usable reading gets a context sentence — aging is usable; stale, expired and
   predates-earnings read `<Tier> · —` with the reason.
10. No reading collected reads `n/a`, and the rest of the sheet is US-104's.
11. A reading that lands while the sheet is open refreshes the block, and a typed cost to close is
    kept.
12. A failed IV-rank read leaves the detail page and the sheet intact — the block reads `n/a` and
    the log holds exactly one IVR-freshness WARN.
13. The wheel covered-call roll sheet is unchanged — no IV context section.

## What was built

### The shared short-call registry

`src/renderer/src/lib/ivr-context.ts` is a pure module. `shortCallContext` turns an `IvRankPair`
plus three facts (has a short call, earnings before the short's expiry, the next earnings date)
into a `ContextReading`. Precedence:

```
1. no reading (any absence reason)            → n/a · "no IV rank collected"
2. unusable tier (stale / expired /
   predates earnings)                         → "<Tier> · —" and why it cannot be decided on
3. usable reading, no rank (flat 52-wk window)→ n/a · "rank withheld — flat 52-week window"
4. otherwise the six-row registry, first match wins
```

Zones (`ivrZone`, a `Decimal` compare): below 30 is thin, above 60 is rich, 30 and 60 are fair.

| #   | status                | tone    | when                                  |
| --- | --------------------- | ------- | ------------------------------------- |
| 1   | `RICH · EVENT-DRIVEN` | gold    | rich and earnings before short expiry |
| 2   | `RICH`                | green   | rich, has a short call                |
| 3   | `RICH`                | green   | rich                                  |
| 4   | `THIN`                | gold    | thin, has a short call                |
| 5   | `THIN`                | gold    | thin                                  |
| 6   | `FAIR`                | neutral | always                                |

Rows 3 and 5 cannot fire in the roll sheet (it always has a short call) but stay in the registry so
the PMCC card can reuse it without reshaping. The sentences live in the module; read them there.

`ContextReading` is a union on `kind: 'read' | 'withheld'`. A withheld reading cannot carry a zone
or a non-muted tone, and a read cannot be muted. That encodes "unusable readings get no tone and no
read word". The face word is rendered in the **row's** tone, so an event-driven rich reading is
gold on the face too. `CONTEXT_TONE_CLASS` maps tones to `wb-*` text classes. Tier titles and age
labels come from `src/renderer/src/lib/ivr-tooltip.ts`, not retyped.

`earningsInsideWindow(nextEarnings, expiration)` is an inclusive ISO-string compare
(`nextEarnings <= expiration`), true only when the expiration is a complete ISO day. It follows
[US-70](./us-70-earnings-in-window-warning.md)'s inclusive window.

The module holds only the short-call half. The LEAPS registry is left for US-112.

### The sheet

`IvrRollContext` (`src/renderer/src/components/pmcc/IvrRollContext.tsx`) takes `ivr`,
`nextEarnings`, the open short's expiration and the form's live replacement expiration. It judges
against the replacement once that is a complete ISO day, otherwise against the current short's
expiration. It renders a section card headed "IV context": the IVR cell and face word on the left,
status and sentence on the right. The grid carries `data-testid="pmcc-roll-ivr-context"`,
`data-status`, `data-tone` and `data-ivr-state` (`empty` when there is no reading).

`RollPmccShortCallForm` mounts it between the "Current short call" card and the replacement fields;
the props thread `PositionDetailPage` → `RollPmccShortCallSheet` → `RollPmccShortCallForm`. Section
order: Coverage → Current short call → IV context → Replacement short call. The component takes no
PMCC-only prop. The wheel `RollCcSheet` does not mount it.

### `positions:get` carries the reading

`getPositionDetail` (`src/main/services/get-position.ts`) takes `{ valuationDate, now, runState }`
and, after the existing timeline fold, reads synchronously from the store:

```
calendar      = readTradingCalendar(db, now)              degrades to empty + one WARN
lastEarnings  = readStoredLastEarnings(db, [ticker], now)
ivr           = lookupOf(readIvRankLookup(...), ticker)
nextEarnings  = readStoredNextEarnings(db, [ticker], now) → ticker's date or null
```

- The handler reads the clock **once**: `now` for the freshness engine and
  `valuationDate = etDateOf(now)` come from the same instant.
- `registerPositionsHandlers` takes the app's shared `IvRunState`, so a detail opened during a
  backfill reads `pending`, the same as the bench.
- `readStoredLastEarnings` (`src/main/services/earnings-dates.ts`) is the store-only sibling of
  `readStoredNextEarnings`. A reading observed before the last print is judged
  `predates_earnings` without a Finnhub call. A ticker with no row is absent from the map; a read
  failure returns an empty map and logs `earnings_date_read_failed`.
- Write paths that only need the PMCC timeline call `getPmccTimeline` (same file) instead of
  `getPositionDetail`, so a write never pays for an IV read or emits a calendar WARN. `getPosition`
  is unchanged.
- DEBUG logs: `position_ivr_joined`, `position_next_earnings_store_read`.

### Live refresh

`useIvrSnapshotUpdates` also invalidates `positionQueryKeys.all`, and `PositionDetailPage` mounts
the hook. A reading that lands while the sheet is open refreshes the block in place. React Hook
Form state lives in the still-mounted sheet, so typed values survive the refetch.

### Open questions

- **"The card and the sheet say the same thing" (AC 3)** needs the PMCC card's IV context row,
  which belongs to US-112 (Linear OPT-20). US-112 is in Backlog and is not implemented. The e2e
  case of that name in `e2e/pmcc-roll-ivr-context.spec.ts` is written and skipped, and OPT-20
  carries a note to enable it. Until then, parity is covered by unit tests: the registry's own, and
  a test that the sheet renders exactly what the registry returns.
- US-112 will reuse `shortCallContext` and `CONTEXT_TONE_CLASS` for the card and add the LEAPS half
  of the registry. The unusable-tier wording here (`Stale · —` and so on) is the wording the card
  inherits.
- Three places now assemble "calendar + last earnings → IV rank lookup" (`screener-shared.ts`,
  `watchlist-snapshot.ts`, `get-position.ts`). They differ in where the last print comes from. A
  shared helper is worth considering when a fourth caller appears.

## Architecture decisions

- **This story lands the short-call half of `ivr-context.ts`.** Whichever of US-112 / US-114
  shipped first owns the module. The six short-call rows stay together; the LEAPS registry is left
  out because nothing here reads it. Rejected: a roll-sheet-only registry in the component (the
  card and the sheet could then disagree).
- **`positions:get` carries the `IvRankPair` nested as `ivr`.** After US-121 the pair is the
  contract for every IVR surface, so a "both null" row cannot be represented. Nesting keeps the
  union intact without turning the whole detail result into a union. Rejected: sending a bare rank
  and synthesising `not_collected` in the renderer (a pending backfill would read differently from
  the bench).
- **The absence reason is on the wire but not in the context sentence.** Every absence reads the
  single `n/a` row; the cell's tooltip says why.
- **The detail read is store-only and never refreshes the trading calendar.** The handler is
  synchronous, and opening a detail page must not need market-data credentials. The collector, the
  bench and the screener keep the cache fresh. See
  [market data](../domain/market-data.md) and
  [trading-calendar-fetched-and-cached](../architecture/02-adrs/trading-calendar-fetched-and-cached.md).
- **No outer catch around the detail IVR read.** Each read already degrades to "unknown" and logs
  its own WARN. A second catch could only be reached by a test mock and would hide a real defect.
  A never-fetched calendar is not an error: the block reads `n/a` and the rest of the detail is
  unaffected.
- **The qualifier window is an ISO-string compare.** It never builds a `Date`, so it cannot depend
  on the host time zone. `earningsWithinHolding` was not reused because it took a `Date`. See
  [dates and time](../domain/dates-and-time.md).
- **Refresh by invalidating all position queries.** One prefix covers every open detail and the
  list. Rejected: passing a position id into the hook.
- **One clock read per `positions:get` request**, so a request that straddles midnight cannot pair
  one day's valuation date with another day's instant.
- **No property file and no mutation run.** `ivr-context.ts` is a renderer lookup table, not a core
  engine; zone edges and the inclusive window are covered by boundary examples.

## Contracts touched

- `positions:get` — request unchanged. The success result (`PositionDetailResult`) gains two fields
  for every strategy → [contracts/ipc-handlers.md](../contracts/ipc-handlers.md),
  [contracts/zod-schemas.md](../contracts/zod-schemas.md):

  | field          | type             | meaning                                                                         |
  | -------------- | ---------------- | ------------------------------------------------------------------------------- |
  | `ivr`          | `IvRankPair`     | Exactly one half is non-null: the assessed IV rank, or the reason there is none |
  | `nextEarnings` | `string \| null` | Stored next print on or after Eastern today (`YYYY-MM-DD`); never fetched       |

  A degraded read yields `ivr.ivRank: null` and/or `nextEarnings: null`. It never produces an error
  envelope. No new error codes.

- `ivr:snapshot-updated` — no payload change; the renderer subscription now also invalidates the
  position queries.
- `registerPositionsHandlers` deps gain an optional `runState` (defaults to an empty run state).
- Schema: none. Reads use the existing `iv30` series, `trading_session` and `earnings_date` stores.

Related: [US-104 roll PMCC short call](./us-104-roll-pmcc-short-call.md),
[US-121 IV rank from own IV history](./us-121-iv-rank-from-own-iv-history.md),
[US-128](./us-128-one-clock-for-today-and-dte.md) (pinned the e2e clock this spec runs on).

## Source files

- `src/main/schemas.ts`
- `src/main/services/get-position.ts`
- `src/main/services/earnings-dates.ts`
- `src/main/services/pmcc-short-retire-record.ts` (reads the timeline through `getPmccTimeline`)
- `src/main/ipc/positions.ts`
- `src/main/index.ts`
- `src/renderer/src/lib/ivr-context.ts` (new)
- `src/renderer/src/components/pmcc/IvrRollContext.tsx` (new)
- `src/renderer/src/components/RollPmccShortCallForm.tsx`
- `src/renderer/src/components/RollPmccShortCallSheet.tsx`
- `src/renderer/src/pages/PositionDetailPage.tsx`
- `src/renderer/src/hooks/useIvrSnapshotUpdates.ts`
- `src/renderer/src/pages/PositionDetailPage.ivr-refresh.test.tsx` (the live-refresh case, in its
  own file rather than a sibling test)
- `e2e/pmcc-roll-ivr-context.spec.ts` (new; one test per OPT-22 scenario, one skipped). It runs on
  the IVR fake clock. Its dates are calendar-day offsets from `BASE_DAY`, which is derived from the
  suite's pinned `E2E_TODAY`; one fixture block maps each offset to the story's literal date. The
  AC 6 case uses a short expiring 10 days out, not the story's 14, because the card's earnings flag
  needs the print within 10 days.
- `e2e/pmcc-roll-helpers.ts` (`ivrContextFacts` and related readers)

<!-- /generated -->

<!-- Hand-written notes below this line are preserved across regeneration. -->
