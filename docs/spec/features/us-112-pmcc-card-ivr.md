# US-112: Display IVR on the PMCC position card for the LEAPS and short-call contexts

<!-- generated:from us-112 -->

## Summary

The PMCC card on the dashboard shows the underlying's IV rank once and reads it twice. The face
carries one compact cell between the header's tags and the price: the eyebrow `IVR`, the bench's
`IvrCell` (numeral, freshness ring, the existing tooltip) and one word, the short-call reading's
zone (`thin` / `fair` / `rich`). Tier 2 gains a second row with two cells, **Short-call IV
context** and **LEAPS IV context**, which read the same number in opposite directions: rich IV is
good for the leg sold and dear for the leg bought.

The data rides on `positions:list`. Every list item, wheel and PMCC alike, now carries
`ivr: IvRankPair`, read store-only and once per distinct ticker. The wheel card renders nothing
new (US-88 decides). The created PMCC's list row carries the same `ivr` a refetch would, and the
dashboard refreshes in place when a reading lands out of band. No schema change, no migration.
Story: Linear OPT-20.

## Acceptance criteria

The fifteen Linear scenarios, one e2e test each in `e2e/pmcc-card-ivr.spec.ts`:

- The card face shows the underlying's IV rank with its freshness and a one-word read
- Tier 2 shows the two context readings
- The short-call context reads the zone for the income leg
- The LEAPS context reads the same number the other way
- Zone edges (29.9 → thin, 30 → fair, 60 → fair, 60.1 → rich)
- The roll window sharpens the LEAPS reading
- An event-driven rich reading is qualified
- LEAPS only — the short-call context speaks to the next sale
- Only a usable reading gets a context sentence
- A PMCC with no IV rank collected reads n/a
- A reading that lands out of band refreshes the card without a reload
- A closed PMCC shows no IVR
- The IVR tooltip is the existing freshness tooltip
- Every position list item carries the underlying's IV rank; wheel cards are unchanged
- A failed IV-rank read leaves the dashboard intact

Carried over from US-114 and now enabled: "the card and the sheet say the same thing"
(`e2e/pmcc-roll-ivr-context.spec.ts`).

## What was built

**Main process.** `PositionListItemBase.ivr: IvRankPair` in `src/main/schemas.ts`; preload and the
renderer adapter import the type. `listPositions(db, read)` and `readPmccListItem(db, id, read)`
take `ListIvrRead = { now, runState }` and derive `today = etDateOf(now)`. The join is
`readStoredIvRanks(db, tickers, read)` in the new `src/main/services/stored-iv-ranks.ts`: the cached
trading calendar, the stored last earnings print and the app's shared `IvRunState`, fed to
`readIvRankLookup`. US-114's detail read (`get-position.ts`) now calls the same helper, so the list
and the roll sheet cannot drift. There is no outer `try/catch`: each store read degrades to
"unknown" and logs its own WARN, so with the calendar never fetched every item reads
`not_collected` and the list still returns in full. DEBUG `list_positions_ivr_joined
{ tickers, withReading }`.

`positions:list` passes `{ now: getCurrentDate(), runState }`. `positions:create-pmcc` reads the
clock once and passes `{ today: etDateOf(now), now, runState }`; `createPmccPosition` keeps
US-128's `{ today }` for its date rules and hands `{ now, runState }` to `readPmccListItem`.

**Context readings** (`src/renderer/src/lib/ivr-context.ts`). US-114 built the short-call
registry; this story adds `leapsContext({ ivr, leapsInRollWindow })` and a five-row LEAPS
registry (ordered, first match wins):

| Status                 | Tone    | When                     |
| ---------------------- | ------- | ------------------------ |
| `PRICEY · WINDOW OPEN` | gold    | rich ∧ ◆ (60-day window) |
| `PRICEY TO ROLL`       | gold    | rich                     |
| `ROLL NOW`             | green   | thin ∧ ◆                 |
| `CHEAP TO ROLL`        | green   | thin                     |
| `FAIR`                 | neutral | otherwise                |

Zones are the existing `ivrZone` (`IVR_THIN_BELOW = 30`, `IVR_RICH_ABOVE = 60`, both edges fair).
Both resolvers share one private withheld gate (absent → unusable tier → flat 52-week window), so a
stale, expired or predates-earnings reading reads `Stale · —` / `Expired · —` /
`Predates earnings · —` in both cells, and an absent one reads `n/a` · "no IV rank collected".
Each registry is `{ rows, otherwise }`, where `otherwise` is its `FAIR` read. For any usable rank
the two tones are opposite (green ↔ gold, or both neutral), except the short-call
`RICH · EVENT-DRIVEN` row, gold beside a gold LEAPS cell; a fast-check property pins this.

**Card display** (`src/renderer/src/lib/pmcc-card-display.ts`). The open display alone gains
`ivrContext: { short, leaps }`. The flags come from the signals the card already raised: ⚑ (the
`EARNINGS` awareness tag) qualifies a rich short reading as `RICH · EVENT-DRIVEN`; ◆ (the
`ROLL WINDOW` action) sharpens the LEAPS reading; `hasShortCall` is an open `SHORT` leg. Nothing
re-derives either predicate.

**Components** (`src/renderer/src/components/position-card/`):

- `IvrFaceCell` — `role="group"`, `aria-label="IV rank"`, `data-testid="pmcc-ivr-face"`,
  `data-zone` (`thin|fair|rich|none`). The word is the short-call reading's zone in its tone
  (gold when event-driven), or the withheld title muted. A closed or neutral card shows `—`
  with no numeral and no word.
- `IvrContextRow` — its own `role="list"` (`aria-label="IV context"`) under the seven US-108
  tier-2 cells, which stay seven. Cells `pmcc-ivr-context-short` / `-leaps` carry `data-status`
  and `data-tone`.
- `Tier2CellBox` — the label / value / note cell `Tier2Panel` and `IvrContextRow` share.
- `CardHeader` takes an optional `context` node after the `ml-auto` spacer and before the price;
  its first three children (ticker, badge, tags) are unchanged.
- The Detail bar reads `Detail · breakeven · max if called · Δ · extrinsic · IV`.
- `PositionsListPage` mounts `useIvrSnapshotUpdates`, which already invalidates `['positions']`.

Wheel items carry `ivr` and render nothing new. The renderer's optimistic wheel row
(`toWheelListItem`) carries `not_collected` until the next list fetch. The e2e "Zone edges" test
uses ranks 29 / 30 / 60 / 61 because the collector publishes IV rank as an integer; 29.9 and 60.1
are covered by unit tests.

## Architecture decisions

- **The IVR reading rides on `positions:list` for every item, assessed once per underlying.** The
  join is by underlying, not strategy, mirroring `nextEarnings`; one read serves the grid. A
  separate channel or per-card reads were rejected.
- **Carry the `IvRankPair` as `ivr`, not `ivRank: AssessedIvRank | null`.** The pair is the
  contract for every IVR surface since [US-121](us-121-iv-rank-from-own-iv-history.md); a bare
  reading would force the renderer to invent an absence reason.
- **`positions:list` stays synchronous and offline.** Earnings and the trading calendar come from
  the store; the list never fetches, so the home screen never waits on credentials the journal
  does not need ([trading-calendar-fetched-and-cached](../architecture/02-adrs/trading-calendar-fetched-and-cached.md)).
- **No outer catch around the list's IVR read.** Each store read degrades on its own and logs its
  own WARN; a second catch would be unreachable
  ([alert-evaluation-failure-isolation](../architecture/02-adrs/alert-evaluation-failure-isolation.md)
  states the boundary rule).
- **One shared store-only read for list and detail.** `readStoredIvRanks` was lifted out once the
  list became the fourth caller assembling calendar + last print → IV rank lookup. The screener
  and watchlist, which read live earnings, keep their own assembly.
- **The created PMCC's list row carries the same join.** The create response's `listItem` is
  inserted into the cached list without a refetch, so it must equal the row a refetch returns.
  One clock read per handler keeps `today` and the freshness instant in step.
- **The context readings live in the renderer's `lib/ivr-context.ts`; this story adds only the
  LEAPS half.** Nothing in main reads the zone or the copy, so wording stays out of the IPC
  contract.
- **The card's flags come from the signals it already evaluated** (⚑, ◆), so the qualifier and the
  glyph never disagree. Known divergence: a rich reading with a print 11+ days out but before the
  short's expiry reads `RICH · EVENT-DRIVEN` in the roll sheet and `RICH` on the card (the card's ⚑
  has a 10-day limit).
- **One number, two readings.** IV rank is per underlying; per-leg contract IV (term structure) is
  US-113's and not on the card.
- **The face carries the number and the short-call word; tier 2 carries both sentences.** The
  short-call question is weekly, the LEAPS read quarterly. Placement preserves US-108's header and
  tier-2 reader contracts
  ([position-card-primitives-shared-across-strategies](../architecture/02-adrs/position-card-primitives-shared-across-strategies.md)).
- **An event-driven rich reading is qualified, not celebrated** (Epic 12's earnings-proximity rule).
- **Only a decision-usable reading gets a context sentence** — the bench's rule
  ([usable-ivr-only-reaches-the-engine](../architecture/02-adrs/usable-ivr-only-reaches-the-engine.md)).
- **The dashboard refreshes when a reading lands out of band** by mounting the existing hook.

Topic pages touched: [market data](../domain/market-data.md),
[IPC handlers](../contracts/ipc-handlers.md), [Zod schemas](../contracts/zod-schemas.md).

## Contracts touched

- [`positions:list`](../contracts/ipc-handlers.md#positionslist) — every item gains
  `ivr: IvRankPair`; the handler passes `{ now, runState }`.
- [`positions:create-pmcc`](../contracts/ipc-handlers.md#positionscreate-pmcc) — `listItem`
  carries `ivr`; the handler reads the clock once and passes `{ today, now, runState }`.
- [`ivr:snapshot-updated`](../contracts/ipc-handlers.md#ivrsnapshot-updated) — new consumer,
  `PositionsListPage`.

## Source files

- `src/main/schemas.ts`
- `src/main/services/stored-iv-ranks.ts`, `src/main/services/list-positions.ts`,
  `src/main/services/create-pmcc-position.ts`, `src/main/services/get-position.ts`
- `src/main/ipc/positions.ts`
- `src/renderer/src/lib/ivr-context.ts`, `src/renderer/src/lib/pmcc-card-display.ts`,
  `src/renderer/src/lib/position-list-items.ts`
- `src/renderer/src/components/position-card/IvrFaceCell.tsx`, `IvrContextRow.tsx`,
  `Tier2CellBox.tsx`, `Tier2Panel.tsx`, `CardHeader.tsx`, `DetailBar.tsx`, `PmccCard.tsx`
- `src/renderer/src/pages/PositionsListPage.tsx`, `src/renderer/src/hooks/useIvrSnapshotUpdates.ts`
- `src/renderer/src/test-fixtures/wheel-cards.ts`
- `e2e/pmcc-card-ivr.spec.ts`, `e2e/pmcc-ivr-helpers.ts`, `e2e/pmcc-roll-ivr-context.spec.ts`,
  `e2e/pmcc-position-card.spec.ts`, `e2e/pmcc-card-readers.ts`
- Implementation notes: `docs/us-112-implementation.md`

<!-- /generated -->

<!-- Hand-written notes below this line are preserved across regeneration. -->
