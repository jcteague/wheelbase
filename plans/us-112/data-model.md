# Data Model: US-112 — IV rank on the PMCC position card

No migration. No new table, column or index. Every change is a type, a read or a pure function.

## 1. `PositionListItemBase` (amended) — `src/main/schemas.ts`

```ts
export interface PositionListItemBase {
  id: string
  ticker: string
  status: string
  premiumCollected: string
  effectiveCostBasis: string
  profitTargetPercent: number | null
  nextEarnings: string | null
  /** [US-112] The underlying's IV rank, read from the store only. Every item carries it,
   *  wheel and PMCC, open and closed; only the PMCC card renders it today (US-88 owns the
   *  wheel's badge). Same field and type as `PositionDetailResult.ivr`. */
  ivr: IvRankPair
}
```

`IvRankPair` is type-imported from `./services/iv-rank-lookup`, as `PositionDetailResult` already
does. `WheelListItem` and `PmccListItem` extend the base, so both gain it. The renderer's
`PositionListItem` is imported from `main/schemas` (no hand mirror), and the preload's
`IpcIvRankPair` already describes the shape, so no preload change is needed beyond the type
flowing through.

## 2. `readStoredIvRankPairs` (new) — `src/main/services/stored-iv-ranks.ts`

```ts
export type StoredIvRankReadOptions = {
  now: Date
  runState: IvRunState
}

/** Every ticker's IV rank pair from the store alone: one calendar read, one last-print
 *  read, one lookup. Never fetches; every read underneath degrades with its own WARN. */
export function readStoredIvRankPairs(
  db: Database.Database,
  tickers: readonly string[],
  { now, runState }: StoredIvRankReadOptions
): Map<string, IvRankPair>
```

Body, in order:

1. `const calendar = readTradingCalendar(db, now)`
2. `const lastEarnings = readStoredLastEarnings(db, tickers, now)`
3. `return readIvRankLookup(db, tickers, { now, calendar, lastEarnings, runState })`

`readIvRankLookup` already upper-cases and de-duplicates, and `lookupOf(map, ticker)` gives the
`not_collected` default for a ticker the map lacks. No `try/catch` (research ADR "No outer catch").

`getPositionDetail`'s private `readIvContext` becomes
`lookupOf(readStoredIvRankPairs(db, [ticker], { now, runState }), ticker)` with its two DEBUG lines
unchanged.

## 3. List reads (amended) — `src/main/services/list-positions.ts`

```ts
/** The clock and run state every list-row read takes. `today` is derived: etDateOf(now). */
export type ListReadClock = { now: Date; runState: IvRunState }

export function listPositions(db: Database.Database, clock: ListReadClock): PositionListItem[]
export function readPmccListItem(
  db: Database.Database,
  positionId: string,
  clock: ListReadClock
): PmccListItem | null
```

- `toListItems(db, rows, clock)` (private) reads, once per call: PMCC summaries (as today), next
  earnings (`readStoredNextEarnings(db, tickers, etDateOf(now))`, as today) and
  `readStoredIvRankPairs(db, tickers, clock)`, where `tickers` is the distinct tickers of `rows`.
- `toListItemBase(row, { nextEarnings, ivr })` takes the two joined values as one object.
- `ivr = lookupOf(pairs, row.ticker)`.
- New DEBUG after the join: `list_positions_ivr_joined { tickers, readings, absences }`, where
  `readings` counts pairs with `ivRank !== null` and `absences` counts the rest.
- `readPmccListItem` previously took `ServiceToday`; it now takes `ListReadClock` and derives
  `today`. Its 7 test calls change to spread `TEST_IVR_READ` (§ 5).

## 4. `createPmccPosition` clock (amended) — `src/main/services/create-pmcc-position.ts`

```ts
export type PmccCreateClock = ServiceToday & ListReadClock // { today, now, runState }

export function createPmccPosition(
  db: Database.Database,
  payload: CreatePmccPositionPayload,
  clock: PmccCreateClock,
  ivrOnDemand?: IvrOnDemand
): CreatePmccPositionResult
```

- `today` keeps its current uses (snapshot dates, validation). `now` and `runState` feed
  `readPmccListItem(db, positionId, { now, runState })`.
- Order after the transaction commits: `void ivrOnDemand?.collect(ticker)` **then**
  `readPmccListItem(...)`, so a ticker with no reading has already been marked `pending`
  (`collect` marks pending synchronously before its first `await`). Product call 2.

## 5. Handler and test clock — `src/main/ipc/positions.ts`, `src/main/test-utils.ts`

- `positions:list` → `listPositions(db, { now: getCurrentDate(), runState })`.
- `positions:create-pmcc` → one `const now = getCurrentDate()` then
  `{ today: etDateOf(now), now, runState }`.
- `registerPositionsHandlers`'s deps already hold `runState` (US-114); `src/main/index.ts` already
  passes the app's `ivRunState`. No change there.
- `test-utils.ts` gains:

```ts
/** The IV read every list-row service takes in tests: the pinned instant and an empty run
 *  state, so no ticker reads pending unless a test marks it. */
export const TEST_IVR_READ: ListReadClock = { now: TEST_NOW, runState: createIvRunState() }
```

  A test that needs its own clock spreads it: `{ ...PMCC_TODAY, ...TEST_IVR_READ }`. A test that
  asserts IVR builds its own `runState` and never mutates the shared one.

## 6. Renderer registry (amended) — `src/renderer/src/lib/ivr-context.ts`

### New exports

```ts
export type LeapsContextInput = {
  ivr: IvRankPair
  /** The LEAPS is inside the 60-day roll window: the predicate behind the ◆ action. */
  leapsInRollWindow: boolean
}

export function leapsContext(input: LeapsContextInput): ContextReading

/** The card face's one word: the zone in the short-call reading's tone, or the withheld
 *  title in muted. */
export type IvrFaceWord = { word: string; tone: ContextTone }
export function ivrFaceWord(short: ContextReading): IvrFaceWord
```

`ivrFaceWord` maps `{ kind: 'read', zone, tone }` → `{ word: zone, tone }` and
`{ kind: 'withheld', title }` → `{ word: title, tone: 'muted' }`.

### Shared withheld resolution (private)

`shortCallContext`'s first three checks move to `withheldReading(ivr): Withheld | AssessedRank`,
called by both resolvers, evaluated in this order:

| Case | title | status | text |
| --- | --- | --- | --- |
| absence (any reason) | `n/a` | `n/a` | `no IV rank collected` |
| `stale` | `Stale` | `Stale · —` | `{N} trading days old — collect a fresh reading before acting on it` |
| `expired` | `Expired` | `Expired · —` | `last reading {N} trading days ago — collection has been failing` |
| `predates_earnings` | `Predates earnings` | `Predates earnings · —` | `observed before the last print — IV has re-priced since` |
| usable, `value: null` (flat window) | `n/a` | `n/a` | `rank withheld — flat 52-week window` |

The titles come from `TIER_TITLE`; the texts from the existing `UNUSABLE_TEXT`. Only a usable
reading with a value reaches a registry.

### `LEAPS_CONTEXT` (ordered; first match wins; `find` over the array; `LEAPS_FAIR_ROW` closes it)

| # | status | tone | test | text |
| --- | --- | --- | --- | --- |
| 1 | `PRICEY · WINDOW OPEN` | gold | rich ∧ in window | `the window beats IV — roll on DTE, not on price` |
| 2 | `PRICEY TO ROLL` | gold | rich | `IV inflates the LEAPS mark and any roll — some of this P&L is vega` |
| 3 | `ROLL NOW` | green | thin ∧ in window | `cheap time inside the 60-day window — a roll locks in low IV` |
| 4 | `CHEAP TO ROLL` | green | thin | `extending the LEAPS is cheap while IV is low` |
| 5 | `FAIR` | neutral | always | `no IV edge either way on the LEAPS` |

The row type is the short registry's `RegistryRow` made generic over its input
(`RegistryRow<I>`), so both tables share one shape and one `resolve(rows, fair, input)`.

### `SHORT_CALL_CONTEXT`

Unchanged (six rows, US-114). Its inputs on the card come from § 7.

## 7. Card display (amended) — `src/renderer/src/lib/pmcc-card-display.ts`

```ts
export type PmccIvrDisplay = {
  pair: IvRankPair // passed to IvrCell as-is
  face: IvrFaceWord
  short: ContextReading
  leaps: ContextReading
}

export type OpenPmccDisplay = {
  // …existing fields…
  ivr: PmccIvrDisplay
}
```

`deriveOpen` builds it from values it already has:

| Input | Source |
| --- | --- |
| `hasShortCall` | `shorts.length > 0` |
| `earningsBeforeShortExpiry` | `shorts.length > 0 && earningsInsideWindow(item.nextEarnings, shorts[0].leg.expiration)` (`shorts` is sorted by DTE, so `shorts[0]` is the nearest; Product call 1) |
| `leapsInRollWindow` | `isInLeapsRollWindow(leaps.leg.dte)`, imported from `main/core/alerts` as `pmcc-card.ts` does |
| `nextEarnings` | `item.nextEarnings` |

`short = shortCallContext({ ivr: item.ivr, hasShortCall, earningsBeforeShortExpiry, nextEarnings })`,
`leaps = leapsContext({ ivr: item.ivr, leapsInRollWindow })`, `face = ivrFaceWord(short)`.

`ClosedPmccDisplay` and `NeutralPmccDisplay` are unchanged and carry no `ivr`.

## 8. Components

### `src/renderer/src/components/pmcc/IvrFaceCell.tsx` (new)

```ts
type IvrFaceCellProps = { ivr: PmccIvrDisplay | null } // null → closed or neutral card
```

- Wrapper `data-testid="pmcc-ivr-face"`; `data-zone` is the zone for a read, `withheld` for a
  withheld reading, `none` for `null`.
- Open: eyebrow `IVR`, `<IvrCell ivr={ivr.pair} />` (numeral, ring, tooltip, `· 2d`, `exp`, `n/a`,
  `…` all from `IvrCell`), then the word in `CONTEXT_TONE_CLASS[face.tone]`. The word is omitted
  when it is `n/a`, since `IvrCell` already reads `n/a`.
- `null`: eyebrow `IVR` and `—` in `text-wb-text-muted`, no `IvrCell`, no word.

### `src/renderer/src/components/pmcc/IvrContextRow.tsx` (new)

```ts
type IvrContextRowProps = { short: ContextReading; leaps: ContextReading }
```

- A two-column row in `Tier2Panel`'s cell styling, `role="list"`, `aria-label="IV context"`.
- Each cell: `data-testid="pmcc-ivr-context-short"` or `"pmcc-ivr-context-leaps"`, `data-status`,
  `data-tone`; eyebrow `Short-call IV context` / `LEAPS IV context`; the status in bold in
  `CONTEXT_TONE_CLASS[tone]`; the text in `text-wb-text-secondary`.

### `PmccCard.tsx`, `DetailBar.tsx` (amended)

- `CardHeader` children: `<Badge>PMCC</Badge>`, `<SignalTags …/>`, then
  `<IvrFaceCell ivr={open?.ivr ?? null} />`.
- The tier-2 region renders `<Tier2Panel cells={open.tier2} />` then
  `<IvrContextRow short={open.ivr.short} leaps={open.ivr.leaps} />`.
- `DetailBar` collapsed label: `Detail · breakeven · max if called · Δ · extrinsic · IV`.

## 9. Client-built wheel row (amended) — `src/renderer/src/lib/position-list-items.ts`

`toWheelListItem` adds `ivr: NOT_COLLECTED_PAIR`, a module constant
`{ ivRank: null, ivRankAbsence: { reason: 'not_collected' } }`. The wheel card never reads it; the
next list fetch replaces the row.

## 10. Validation rules from the acceptance criteria

- Zone edges: 29.9 → thin, 30 → fair, 60 → fair, 60.1 → rich (unchanged `ivrZone`; unit level). Stored ranks are whole numbers, so end to end the edges are 29 thin, 30 fair, 60 fair, 61 rich.
- Advice only for `fresh` / `aging` with a non-null value; everything else uses the withheld table
  for **both** cells.
- The LEAPS cell's tone is the opposite of the short cell's for rich and thin readings, and both
  are neutral at fair.
- ◆ inclusive at 60 DTE and at 0 (`isInLeapsRollWindow`). 59 is inside; 61 is outside.
- Event-driven: a print on the nearest short's expiration counts as inside. A LEAPS-only card has
  no window, so it never reads event-driven.
- The face word's tone is the short-call reading's tone (gold rich when event-driven).
- Closed and neutral cards: `—` face, no Detail bar, no context row.
- Wheel items carry `ivr`; the wheel card renders no IVR.
- No figure outside the IVR cell and the context row changes with the reading.

## 11. Fixtures (story Background; unit and component tests use these literals)

Valuation 2026-11-06 ET (`today = '2026-11-06'` injected into `derivePmccCardDisplay`). XYZ PMCC:
LEAPS $80.00 · 2027-09-17, short $108.00 · 2026-11-20, basis $21.20, XYZ $104.20. IVR 62, 1 trading
day old, fresh. No earnings unless stated.

| case | ivr | other input | face word / tone | short status / tone | LEAPS status / tone |
| --- | --- | --- | --- | --- | --- |
| rich | 62 fresh | — | rich / green | RICH / green | PRICEY TO ROLL / gold |
| fair | 45 fresh | — | fair / neutral | FAIR / neutral | FAIR / neutral |
| thin | 22 fresh | — | thin / gold | THIN / gold | CHEAP TO ROLL / green |
| window thin | 22 fresh | today 2027-07-20, LEAPS 2027-09-17 (59 DTE) | thin / gold | THIN / gold | ROLL NOW / green |
| window rich | 62 fresh | same | rich / green | RICH / green | PRICEY · WINDOW OPEN / gold |
| window fair | 45 fresh | same | fair / neutral | FAIR / neutral | FAIR / neutral |
| window edge | 22 fresh | LEAPS at 60 DTE / 61 DTE | — | — | ROLL NOW / CHEAP TO ROLL |
| event | 62 fresh | today 2026-11-16, earnings 2026-11-18 | rich / gold | RICH · EVENT-DRIVEN / gold, "IV re-prices after the 2026-11-18 print — don't anchor on it" | PRICEY TO ROLL / gold |
| earnings on expiry | 62 fresh | earnings 2026-11-20 | rich / gold | RICH · EVENT-DRIVEN | PRICEY TO ROLL |
| earnings after expiry | 62 fresh | earnings 2026-11-21 | rich / green | RICH / green | PRICEY TO ROLL / gold |
| LEAPS only rich | 62 fresh | no open short | rich / green | RICH, "premium is rich — sell the next short call into it" | PRICEY TO ROLL |
| LEAPS only thin | 22 fresh | no open short | thin / gold | THIN, "premium is thin — wait, or go longer DTE, before selling the next short" | CHEAP TO ROLL |
| LEAPS only, earnings | 62 fresh | no open short, earnings 2026-11-18 | rich / green | RICH (no window to qualify) | PRICEY TO ROLL |
| aging | 62 aging 2d | — | rich / green | RICH / green | PRICEY TO ROLL / gold |
| stale | 62 stale 5d | — | Stale / muted | Stale · —, "5 trading days old — collect a fresh reading before acting on it" | same |
| expired | 62 expired 12d | — | Expired / muted | Expired · —, "last reading 12 trading days ago — collection has been failing" | same |
| predates | 62 predates_earnings | — | Predates earnings / muted | Predates earnings · —, "observed before the last print — IV has re-priced since" | same |
| flat window | value null, fresh | — | n/a / muted | n/a, "rank withheld — flat 52-week window" | same |
| none | absence `not_collected` | — | n/a / muted | n/a, "no IV rank collected" | same |
| pending | absence `pending` | — | n/a / muted (`IvrCell` shows `…`) | n/a, "no IV rank collected" | same |
| closed | any | status CLOSED | `—`, no word | no row | no row |

## Type Design

| Type | File | Construct | What it buys |
| --- | --- | --- | --- |
| `PositionListItemBase.ivr: IvRankPair` | `src/main/schemas.ts` | Reuses the existing union (exactly one half non-null) as one required field | "Both null" cannot be represented, so the card never invents an absence; the list and detail share one shape. |
| `StoredIvRankReadOptions`, `ListReadClock` | `src/main/services/stored-iv-ranks.ts`, `list-positions.ts` | Plain object types | Plain types, no advanced construct needed. `ListReadClock` has no `today`, so a caller cannot pass a day that disagrees with `now`. |
| `PmccCreateClock` | `src/main/services/create-pmcc-position.ts` | Intersection `ServiceToday & ListReadClock` | The create path keeps `today` for its snapshot dates and gains the read clock without a second parameter. |
| `LeapsContextInput` | `src/renderer/src/lib/ivr-context.ts` | Plain object type | Plain type; narrower than the short input, so the LEAPS read cannot depend on the short or the earnings date. |
| `RegistryRow<I>` | `src/renderer/src/lib/ivr-context.ts` | Generic over the registry's input | One row shape and one resolver for both registries, each typed to its own input. |
| `IvrFaceWord` | `src/renderer/src/lib/ivr-context.ts` | Plain object type with `tone: ContextTone` | Reuses the existing tone union, so `CONTEXT_TONE_CLASS` indexes it without a cast. |
| `PmccIvrDisplay` / `OpenPmccDisplay.ivr` | `src/renderer/src/lib/pmcc-card-display.ts` | Field on the `open` variant of the existing `kind` union only | A closed or neutral card cannot carry a read, so "closed shows —" holds by type. |
| `IvrFaceCellProps.ivr: PmccIvrDisplay \| null` | `src/renderer/src/components/pmcc/IvrFaceCell.tsx` | Nullable field | `null` is the closed and neutral face; the component cannot render a word without a reading. |
