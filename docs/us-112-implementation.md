# US-112 — IV rank on the PMCC position card

The PMCC card on the dashboard now shows the underlying's IV rank. The face carries one compact
cell between the header's tags and the price: the eyebrow `IVR`, the bench's `IvrCell` (numeral,
freshness ring, tooltip) and one word, the short-call reading's zone (`thin` / `fair` / `rich`).
Tier 2 gains a second row with two cells, **Short-call IV context** and **LEAPS IV context**.
They read the same number in opposite directions: rich IV is good for the leg sold and dear for
the leg bought.

Story: Linear OPT-20 · Plan: `plans/us-112/plan.md` · Contracts:
`plans/us-112/contracts/positions-list.md`, `plans/us-112/contracts/positions-create-pmcc.md` ·
Data model: `plans/us-112/data-model.md`

## What changed

### `positions:list` carries the reading on every item

`PositionListItemBase` gains `ivr: IvRankPair`, the same pair `positions:get` carries since
US-114. The list reads it **store-only**, once per distinct ticker:

- `listPositions(db, read)` and `readPmccListItem(db, id, read)` take
  `ListIvrRead = { now, runState }`. DTE still counts from `etDateOf(now)`.
- The join is `readStoredIvRanks(db, tickers, read)` (new, `services/stored-iv-ranks.ts`):
  the cached trading calendar, the stored last print and the shared `IvRunState`. US-114's
  detail read (`get-position.ts`) now calls the same helper, so the two cannot drift.
- There is no outer `try/catch`. Each store read degrades on its own and logs its own WARN
  (`Trading calendar has never been fetched; …`), and every item reads `not_collected`.
- `positions:list` passes `{ now: getCurrentDate(), runState }`. `positions:create-pmcc`
  reads the clock once and passes `{ today: etDateOf(now), now, runState }`, so the created
  PMCC's `listItem` (inserted into the cached list without a refetch) carries the same `ivr` a
  refetch would.
- Wheel items carry `ivr` too, and the wheel card renders nothing new (US-88 decides).
  The renderer's optimistic wheel row (`toWheelListItem`) carries `not_collected` until the next
  list fetch.

### The LEAPS half of `lib/ivr-context.ts`

US-114 built the short-call registry. This story adds `leapsContext({ ivr, leapsInRollWindow })`
and a five-row LEAPS registry:

| Status                 | Tone    | When                     |
| ---------------------- | ------- | ------------------------ |
| `PRICEY · WINDOW OPEN` | gold    | rich ∧ ◆ (60-day window) |
| `PRICEY TO ROLL`       | gold    | rich                     |
| `ROLL NOW`             | green   | thin ∧ ◆                 |
| `CHEAP TO ROLL`        | green   | thin                     |
| `FAIR`                 | neutral | otherwise                |

Both resolvers share one private `withheldOrZone` gate (absent → unusable tier → flat window),
so a stale, expired or predates-earnings reading reads `Stale · —` / `Expired · —` /
`Predates earnings · —` in both cells. Each registry is `{ rows, otherwise }`, where `otherwise`
is its `FAIR` read. `ContextTone` and `CONTEXT_TONE_CLASS` are unchanged.

### The card derives both readings from the signals it already raised

`derivePmccCardDisplay` adds `ivrContext: { short, leaps }` to the **open** display only. The
flags come from `signals`: ⚑ (`EARNINGS` awareness tag) qualifies a rich short-call reading as
`RICH · EVENT-DRIVEN`, and ◆ (`ROLL WINDOW` action) sharpens the LEAPS reading. Nothing
re-derives either predicate.

### Components

- `IvrFaceCell` (`role="group"`, `aria-label="IV rank"`, `data-testid="pmcc-ivr-face"`,
  `data-zone`). A closed or neutral card shows `—` with no numeral and no word.
- `IvrContextRow`: its own `role="list"` (`aria-label="IV context"`), so US-108's seven
  `tier2-cell`s stay seven. The cells are `pmcc-ivr-context-short` / `-leaps`, with
  `data-status` and `data-tone`.
- `Tier2CellBox`: the label / value / note cell that `Tier2Panel` and `IvrContextRow` share.
- `CardHeader` takes an optional `context` node, placed after the `ml-auto` spacer and before
  the price. The header's first three children (ticker, badge, tags) are unchanged.
- The Detail bar reads `Detail · breakeven · max if called · Δ · extrinsic · IV`.
- `PositionsListPage` mounts `useIvrSnapshotUpdates`, so a collection that lands out of band
  refreshes the card in place.

```mermaid
flowchart LR
  subgraph main[Main process]
    H[positions:list handler<br/>now + runState] --> L[listPositions]
    L --> S[readStoredIvRanks<br/>calendar · last print · run state]
    S --> I[(iv30 store)]
    L --> R[PositionListItem.ivr]
  end
  subgraph renderer[Renderer]
    R --> D[derivePmccCardDisplay]
    D -->|signals ⚑ ◆| C[shortCallContext / leapsContext]
    C --> F[IvrFaceCell<br/>IVR · numeral · word]
    C --> T[IvrContextRow<br/>Short-call · LEAPS]
    P[ivr:snapshot-updated] --> Q[useIvrSnapshotUpdates] -->|invalidate positions| H
  end
```

## Tests

- Service: `list-positions.test.ts` › "IV rank on the list (US-112)", plus
  `create-pmcc-position.test.ts` and `ipc/positions.test.ts`.
- Renderer: `ivr-context.test.ts` (LEAPS rows, zone edges 29.9 / 30 / 60 / 60.1, withheld
  parity), `ivr-context.property.test.ts` (opposite tones for any usable rank),
  `pmcc-card-display.test.ts`, `IvrFaceCell.test.tsx`, `IvrContextRow.test.tsx`,
  `PmccCard.test.tsx`, `PositionsListPage.ivr-refresh.test.tsx`.
- E2e: `e2e/pmcc-card-ivr.spec.ts` (one test per OPT-20 scenario) and US-114's
  "the card and the sheet say the same thing", now enabled. The two IV specs share
  `e2e/pmcc-ivr-helpers.ts`.

The e2e "Zone edges" test uses ranks 29 / 30 / 60 / 61, because the collector publishes IV
rank as an integer. The story's 29.9 and 60.1 are covered by the unit tests.
