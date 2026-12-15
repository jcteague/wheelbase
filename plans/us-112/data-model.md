# Data Model: US-112 — IVR on the PMCC position card

No schema change, no migration. This story adds one field to the positions list projection, the
LEAPS half of an existing pure renderer module, and two card components. Fixture numbers at the
bottom are the ones the Linear scenarios and the mockup use.

Refreshed 2026-12-11. Everything marked **exists** was verified in `src/` at `cd16353`.

## 1. `PositionListItemBase` (amended) — `src/main/schemas.ts`

```ts
import type { IvRankPair } from './services/iv-rank-lookup' // exists (already imported for PositionDetailResult)

export interface PositionListItemBase {
  // …id, ticker, status, premiumCollected, effectiveCostBasis, profitTargetPercent, nextEarnings — unchanged…
  /** [US-112] The underlying's freshness-assessed IV rank, or why there is none, joined once
   *  per ticker from the store. Carried on every item; only the PMCC card renders it until US-88.
   *  Display-only. */
  ivr: IvRankPair
}
```

`IvRankPair` (**exists**, `src/main/services/iv-rank-lookup.ts`):

```ts
type IvRankPair =
  | { ivRank: AssessedIvRank; ivRankAbsence: null }
  | { ivRank: null; ivRankAbsence: IvRankAbsence }
// AssessedIvRank = { value: string | null; percentile; low; high; observedAt; ageTradingDays; state }
// IvRankAbsence.reason: 'pending' | 'no_market_data' | 'failed' | 'insufficient_history' | 'not_collected'
```

No hand mirrors: `src/preload/index.d.ts` and `src/renderer/src/api/positions.ts` import
`PositionListItem` from `src/main/schemas.ts`, and the renderer's `IvRankPair`
(`src/renderer/src/api/ivr.ts`) is structurally identical.

## 2. List read context — `src/main/services/list-positions.ts`

```ts
/** The clock and run state the list's IVR join reads. Derived, so it cannot drift from the lookup. */
export type ListIvrRead = Pick<IvRankLookupOptions, 'now' | 'runState'>

export function listPositions(db, read: ListIvrRead): PositionListItem[] // was { now: Date }
export function readPmccListItem(db, positionId, read: ListIvrRead): PmccListItem | null // was { today }: ServiceToday
```

Read path inside `toListItems` (synchronous, store-only), after the existing earnings join:

1. `today = etDateOf(read.now)` (unchanged derivation for `listPositions`; new for `readPmccListItem`).
2. `tickers = rows.map(r => r.ticker)` (the lookup de-duplicates and upper-cases).
3. `lookups = readIvRankLookup(db, tickers, { now, runState, calendar: readTradingCalendar(db, now), lastEarnings: readStoredLastEarnings(db, tickers, now) })` — all **exist**.
4. Each item: `ivr: lookupOf(lookups, row.ticker)` (**exists**; an unknown ticker → `not_collected`).
5. DEBUG `list_positions_ivr_joined` `{ tickers: n, withReading: n }`.

No outer `try/catch` (research ADR). Sort order unchanged.

`createPmccPosition(db, payload, clock: ServiceToday & ListIvrRead, ivrOnDemand?)` — `today`
for the referenceDate rules as today; `{ now, runState }` passed to `readPmccListItem`.

## 3. Renderer: `src/renderer/src/lib/ivr-context.ts` (exists — LEAPS half added)

**Exists (US-114), reused unchanged:** `IVR_THIN_BELOW = 30`, `IVR_RICH_ABOVE = 60`,
`IvrZone = 'thin' | 'fair' | 'rich'`, `ivrZone(value)` (Decimal; 30 and 60 are `fair`),
`ContextTone`, `CONTEXT_TONE_CLASS`, `ContextReading` (`{ kind: 'read'; zone; status; tone: non-muted; text }`
| `{ kind: 'withheld'; title; status; tone: 'muted'; text }`), `ShortCallContextInput`,
`SHORT_CALL_CONTEXT` (six rows), `shortCallContext`, `earningsInsideWindow`.

**Added:**

```ts
export type LeapsContextInput = {
  ivr: IvRankPair
  /** The card's ◆ — US-107's 60-day LEAPS roll window. */
  leapsInRollWindow: boolean
}

export function leapsContext(input: LeapsContextInput): ContextReading
```

**Refactored (private):** the withheld gate inside `shortCallContext` becomes a shared
`withheldOrZone(ivr: IvRankPair): Withheld | IvrZone` used by both resolvers, and `RegistryRow`
becomes generic over its input so both registries share one row shape.

### Withheld readings (exists — shared by both resolvers, evaluated first)

| `ivr`                               | status                  | tone  | title               | text                                                      |
| ----------------------------------- | ----------------------- | ----- | ------------------- | --------------------------------------------------------- |
| `ivRank: null` (any absence reason) | `n/a`                   | muted | `n/a`               | `no IV rank collected`                                    |
| `state: 'stale'`                    | `Stale · —`             | muted | `Stale`             | `{age} old — collect a fresh reading before acting on it` |
| `state: 'expired'`                  | `Expired · —`           | muted | `Expired`           | `last reading {age} ago — collection has been failing`    |
| `state: 'predates_earnings'`        | `Predates earnings · —` | muted | `Predates earnings` | `observed before the last print — IV has re-priced since` |
| usable, `value: null` (flat window) | `n/a`                   | muted | `n/a`               | `rank withheld — flat 52-week window`                     |

`{age}` is `tradingDaysLabel(ageTradingDays)` from `lib/ivr-tooltip.ts`.

### `SHORT_CALL_CONTEXT` (exists; ordered, first match wins)

| #   | status                | tone    | test                             | text                                                                      |
| --- | --------------------- | ------- | -------------------------------- | ------------------------------------------------------------------------- |
| 1   | `RICH · EVENT-DRIVEN` | gold    | rich ∧ earningsBeforeShortExpiry | `IV re-prices after the {nextEarnings} print — don't anchor on it`        |
| 2   | `RICH`                | green   | rich ∧ hasShortCall              | `premium is rich — a roll up-and-out collects more than usual`            |
| 3   | `RICH`                | green   | rich                             | `premium is rich — sell the next short call into it`                      |
| 4   | `THIN`                | gold    | thin ∧ hasShortCall              | `premium is thin — the next cycle pays less; consider a longer DTE`       |
| 5   | `THIN`                | gold    | thin                             | `premium is thin — wait, or go longer DTE, before selling the next short` |
| 6   | `FAIR`                | neutral | always                           | `premium is fair — run the usual cycle`                                   |

### `LEAPS_CONTEXT` (new; ordered, first match wins)

| #   | status                 | tone    | test                     | text                                                                 |
| --- | ---------------------- | ------- | ------------------------ | -------------------------------------------------------------------- |
| 1   | `PRICEY · WINDOW OPEN` | gold    | rich ∧ leapsInRollWindow | `the window beats IV — roll on DTE, not on price`                    |
| 2   | `PRICEY TO ROLL`       | gold    | rich                     | `IV inflates the LEAPS mark and any roll — some of this P&L is vega` |
| 3   | `ROLL NOW`             | green   | thin ∧ leapsInRollWindow | `cheap time inside the 60-day window — a roll locks in low IV`       |
| 4   | `CHEAP TO ROLL`        | green   | thin                     | `extending the LEAPS is cheap while IV is low`                       |
| 5   | `FAIR`                 | neutral | always                   | `no IV edge either way on the LEAPS`                                 |

`60` in row 3's text is `PMCC_LEAPS_ROLL_WINDOW_MAX_DTE` from `src/main/core/alerts.ts` (exists),
interpolated rather than typed, so the copy follows the threshold.

### The face word

No new function. The face reads the **short-call** reading: `read` → `zone` (`thin` / `fair` /
`rich`) in `CONTEXT_TONE_CLASS[tone]` (gold when event-driven); `withheld` → `title` muted. This
is exactly what `IvrRollContext` already renders under its `IvrCell`.

## 4. Card display — `src/renderer/src/lib/pmcc-card-display.ts` (exists — amended)

```ts
export type PmccIvrContext = { short: ContextReading; leaps: ContextReading }

export type OpenPmccDisplay = {
  // …existing fields…
  ivrContext: PmccIvrContext // new — open variant only
}
```

`deriveOpen` builds it from the item and the `signals` it already evaluates:

| input                       | source                                                                    |
| --------------------------- | ------------------------------------------------------------------------- |
| `ivr`                       | `item.ivr`                                                                |
| `hasShortCall`              | `pmcc.legs` has a `SHORT` leg                                             |
| `earningsBeforeShortExpiry` | `signals.awareness.some(tag => tag.glyph === '⚑')`                        |
| `nextEarnings`              | `item.nextEarnings`                                                       |
| `leapsInRollWindow`         | `signals.actions.some(action => action.statusWord === 'ROLL WINDOW')` (◆) |

## 5. Renderer components (new) — `src/renderer/src/components/position-card/`

- `IvrFaceCell({ ivr, reading })` — `reading: ContextReading | null` (null = closed / neutral
  card). `data-testid="pmcc-ivr-face"`, `data-zone="thin|fair|rich|none"`. Eyebrow `IVR`,
  `<IvrCell ivr={ivr} />`, sub-line per §3. Closed / neutral: `—` muted, no `IvrCell`, no sub-line.
- `IvrContextRow({ context })` — `context: PmccIvrContext`. A second tier-2 grid row of two cells,
  `Short-call IV context` / `LEAPS IV context`, each `data-testid="pmcc-ivr-context-short" |
"pmcc-ivr-context-leaps"`, `data-status`, `data-tone`; value = status in
  `CONTEXT_TONE_CLASS[tone]`, note = text. Not `data-testid="tier2-cell"`.
- `CardHeader` gains optional `context?: ReactNode`, rendered after the `ml-auto` spacer and
  before `price`.
- `DetailBar` closed label → `Detail · breakeven · max if called · Δ · extrinsic · IV`.

## 6. Validation rules from the acceptance criteria

- Zone edges: 29.9 → thin, 30 → fair, 60 → fair, 60.1 → rich (existing `ivrZone`).
- Context sentences only for `fresh` / `aging` with a non-null value; everything else is a
  withheld row, identical in both cells.
- The event-driven qualifier and the roll-window rows fire only from the card's ⚑ / ◆ signals;
  nothing re-derives either predicate.
- LEAPS tone is opposite the short-call tone for the same usable reading (green ↔ gold, or both
  neutral), except the short-call `RICH · EVENT-DRIVEN` row, which is gold beside a gold LEAPS
  cell.
- A closed card shows `—` on the face and has no tier 2.
- Wheel items carry `ivr` and render nothing new.

## 7. Type Design

Chosen with `/typescript-advanced-types`. Most types reuse what US-121 and US-114 built.

| Type                                   | File                                        | Construct                                                                                        | What it buys                                                                                                                                                        |
| -------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PositionListItemBase.ivr: IvRankPair` | `src/main/schemas.ts`                       | Existing discriminated union, nested                                                             | A row with neither a reading nor an absence reason is unrepresentable; the renderer types follow by import, so no mirror can drift.                                 |
| `ListIvrRead`                          | `src/main/services/list-positions.ts`       | `Pick<IvRankLookupOptions, 'now' \| 'runState'>`                                                 | Derived from the lookup's options, so the list cannot hand the lookup a differently-shaped clock.                                                                   |
| `createPmccPosition` clock             | `src/main/services/create-pmcc-position.ts` | `ServiceToday & ListIvrRead` (intersection)                                                      | Keeps US-128's `{ today }` contract and adds the read context without a second positional argument.                                                                 |
| `LeapsContextInput`                    | `src/renderer/src/lib/ivr-context.ts`       | Plain object type                                                                                | Plain types — no advanced construct needed; the LEAPS read takes only the reading and ◆.                                                                            |
| `RegistryRow<I>`                       | `src/renderer/src/lib/ivr-context.ts`       | Generic over `I`, rows typed `RegistryRow<I & { zone: IvrZone }>`; `tone: Read['tone']` (exists) | One row shape for both registries; a registry row still cannot be `muted` (the existing `Exclude<ContextTone, 'muted'>`), so only the withheld path produces muted. |
| `ContextReading`                       | `src/renderer/src/lib/ivr-context.ts`       | Existing discriminated union on `kind`                                                           | A withheld reading cannot carry a zone word, so an unusable number cannot anchor a decision on the face.                                                            |
| `PmccIvrContext` on `OpenPmccDisplay`  | `src/renderer/src/lib/pmcc-card-display.ts` | Field on one variant of the existing `PmccCardDisplay` union                                     | A closed or neutral card cannot carry context cells, mirroring how `signals` and `tier2` are already open-only.                                                     |

## 8. Fixtures (Linear scenarios + mockup)

Background is US-108's: valuation 2026-11-06 ET, XYZ at $104.20, LEAPS $80 2027-09-17, short
$108 2026-11-20 (14 DTE), basis $21.20, no earnings known unless stated. In e2e these dates are
offsets from `BASE_DAY` (see quickstart); the relationships, not the literals, are what each test
asserts.

| preset            | value   | age | state             | extra                                  | face sub          | data-zone | short status          | LEAPS status          |
| ----------------- | ------- | --- | ----------------- | -------------------------------------- | ----------------- | --------- | --------------------- | --------------------- |
| rich-fresh        | 62      | 1   | fresh             |                                        | rich (green)      | rich      | RICH                  | PRICEY TO ROLL        |
| fair-fresh        | 45      | 1   | fresh             |                                        | fair              | fair      | FAIR                  | FAIR                  |
| thin-fresh        | 22      | 1   | fresh             |                                        | thin (gold)       | thin      | THIN                  | CHEAP TO ROLL         |
| edge-29.9 / 30    | 29.9/30 | 1   | fresh             |                                        | thin / fair       | thin/fair | THIN / FAIR           | CHEAP TO ROLL / FAIR  |
| edge-60 / 60.1    | 60/60.1 | 1   | fresh             |                                        | fair / rich       | fair/rich | FAIR / RICH           | FAIR / PRICEY TO ROLL |
| rich-earnings     | 62      | 1   | fresh             | valuation 2026-11-16, print 11-18 (⚑)  | rich (gold)       | rich      | RICH · EVENT-DRIVEN   | PRICEY TO ROLL        |
| rich-print-after  | 62      | 1   | fresh             | print 2026-11-21, after the short      | rich (green)      | rich      | RICH                  | PRICEY TO ROLL        |
| thin-roll-window  | 22      | 1   | fresh             | valuation 2027-07-20, LEAPS 59 DTE (◆) | thin              | thin      | THIN                  | ROLL NOW              |
| rich-roll-window  | 62      | 1   | fresh             | same (◆)                               | rich              | rich      | RICH                  | PRICEY · WINDOW OPEN  |
| fair-roll-window  | 45      | 1   | fresh             | same (◆)                               | fair              | fair      | FAIR                  | FAIR                  |
| leaps-only-rich   | 62      | 1   | fresh             | no short call                          | rich              | rich      | RICH (sell the next…) | PRICEY TO ROLL        |
| leaps-only-thin   | 22      | 1   | fresh             | no short call                          | thin              | thin      | THIN (wait, or go…)   | CHEAP TO ROLL         |
| aging             | 62      | 2   | aging             |                                        | rich              | rich      | RICH                  | PRICEY TO ROLL        |
| stale             | 62      | 5   | stale             |                                        | Stale (muted)     | none      | Stale · —             | Stale · —             |
| expired           | 62      | 12  | expired           |                                        | Expired (muted)   | none      | Expired · —           | Expired · —           |
| predates-earnings | 62      | 1   | predates_earnings | last print after the observation       | Predates earnings | none      | Predates earnings · — | Predates earnings · — |
| none              | —       | —   | absent            | `not_collected`                        | n/a               | none      | n/a                   | n/a                   |
| closed            | 62      | 1   | fresh             | status CLOSED                          | `—`               | none      | (no tier 2)           | (no tier 2)           |
