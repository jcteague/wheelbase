# Data Model: US-114 — IVR context inside the PMCC short-call roll sheet

No schema change and no migration. One IPC projection (`positions:get`) gains two read-only
fields, one store-only read is added to the earnings service, and one pure renderer module and
one presentational component are created. Nothing here changes what a roll records.

## 1. `PositionDetailResult` (amended) — `src/main/schemas.ts`

```ts
export interface PositionDetailResult extends GetPositionResult {
  pmccTimeline: PmccTimeline | null // unchanged
  /** [US-114] The underlying's freshness-assessed IV rank, or why there is none. Exactly one
   *  half of the pair is non-null. Carried for every strategy; only the PMCC Roll Short Call
   *  sheet renders it. Display-only: no rule, preview or validation reads it. */
  ivr: IvRankPair
  /** [US-114] The stored next earnings print on or after Eastern today, or null when the store
   *  has never seen the ticker, holds no date, or holds only a past one. Never fetched. */
  nextEarnings: string | null
}
```

`IvRankPair` is the existing union in `src/main/services/iv-rank-lookup.ts`
(`{ ivRank: AssessedIvRank; ivRankAbsence: null } | { ivRank: null; ivRankAbsence: IvRankAbsence }`),
imported as a type (`schemas.ts` already type-imports from `services/pmcc-ledger`).

Renderer side: `preload/index.d.ts` already imports `PositionDetailResult` from `schemas.ts`, and
`api/positions.ts` derives `PositionDetail = IpcSuccess<'getPosition'>`, so `PositionDetail.ivr`
is structurally the renderer's `IvRankPair` (`api/ivr.ts`) with no hand mirror. `IvrCell` accepts
it as is.

## 2. `getPositionDetail` options (amended) — `src/main/services/get-position.ts`

```ts
export type PositionDetailOptions = {
  valuationDate: string // unchanged — Eastern day of the injected clock
  now: Date // [US-114] the injected clock's instant; IVR age and earnings "today"
  runState: IvRunState // [US-114] the app's shared run state, so absences match the bench
}
export function getPositionDetail(
  db,
  positionId,
  options: PositionDetailOptions
): PositionDetailResult
```

Read path, appended after the existing timeline fold, all synchronous and store-only:

1. `ticker = position.ticker`
2. `calendar = readTradingCalendar(db, now)` (degrades to empty + WARN)
3. `lastEarnings = readStoredLastEarnings(db, [ticker], now)` (§3)
4. `ivr = lookupOf(readIvRankLookup(db, [ticker], { now, calendar, lastEarnings, runState }), ticker)`
5. `nextEarnings = readStoredNextEarnings(db, [ticker], now).get(ticker) ?? null`
6. DEBUG `position_ivr_joined { positionId, ticker, state: ivr.ivRank?.state ?? null, absence: ivr.ivRankAbsence?.reason ?? null }`
   and DEBUG `position_next_earnings_store_read { positionId, ticker, nextEarnings }`

`getPosition` (the write services' read) is unchanged. Only the `positions:get` read pays for IVR.

## 3. `readStoredLastEarnings` (new export) — `src/main/services/earnings-dates.ts`

```ts
/** Store-only last known print per ticker, for synchronous reads that must never fetch.
 *  A ticker with no row is absent (the freshness engine reads that as "no known print");
 *  a read failure degrades to an empty map (logged by `readRows`). */
export function readStoredLastEarnings(
  db: Database.Database,
  tickers: readonly string[],
  now: Date
): Map<string, string | null>
```

Each present ticker maps to `storedLastPrint(row, now)`, the same rule `getEarningsCalendar`'s
stored fallback uses: the later of `last_earnings` and a `next_earnings` already before Eastern
today.

## 4. `registerPositionsHandlers` deps (amended) — `src/main/ipc/positions.ts`

```ts
{ ivrOnDemand?: IvrOnDemand; getCurrentDate?: () => Date; runState?: IvRunState }
// runState defaults to createIvRunState() (empty; every absence then reads from the store alone)
```

`src/main/index.ts` passes the existing `ivRunState`. The `positions:get` handler stays one call:
`getPositionDetail(db, positionId, { valuationDate: easternToday(), now: getCurrentDate(), runState })`.
`easternToday()` and `now` are read from the same `getCurrentDate()` call so the two agree.

## 5. Renderer: `src/renderer/src/lib/ivr-context.ts` (new, pure)

```ts
export const IVR_THIN_BELOW = 30 // value <  30 → 'thin'
export const IVR_RICH_ABOVE = 60 // value >  60 → 'rich'; 30 and 60 are 'fair'
export type IvrZone = 'thin' | 'fair' | 'rich'
export function ivrZone(value: string): IvrZone // Decimal compare on the string

export type ContextTone = 'green' | 'gold' | 'neutral' | 'muted'
export const CONTEXT_TONE_CLASS = {
  green: 'text-wb-green',
  gold: 'text-wb-gold',
  neutral: 'text-wb-text-secondary',
  muted: 'text-wb-text-muted'
} as const satisfies Record<ContextTone, string>

export type ShortCallContextInput = {
  ivr: IvRankPair
  hasShortCall: boolean
  earningsBeforeShortExpiry: boolean
  nextEarnings: string | null
}

export type ContextReading =
  | {
      kind: 'read'
      zone: IvrZone
      status: string
      tone: Exclude<ContextTone, 'muted'>
      text: string
    }
  | { kind: 'withheld'; title: string; status: string; tone: 'muted'; text: string }

export function shortCallContext(input: ShortCallContextInput): ContextReading
export function earningsInsideWindow(nextEarnings: string | null, expiration: string): boolean
```

### Withheld readings (evaluated first, in this order)

| reading                             | title (face)        | status                  | text                                                      |
| ----------------------------------- | ------------------- | ----------------------- | --------------------------------------------------------- |
| `ivr.ivRank === null` (any absence) | `n/a`               | `n/a`                   | `no IV rank collected`                                    |
| `state: 'stale'`                    | `Stale`             | `Stale · —`             | `{age} old — collect a fresh reading before acting on it` |
| `state: 'expired'`                  | `Expired`           | `Expired · —`           | `last reading {age} ago — collection has been failing`    |
| `state: 'predates_earnings'`        | `Predates earnings` | `Predates earnings · —` | `observed before the last print — IV has re-priced since` |
| usable state, `value === null`      | `n/a`               | `n/a`                   | `rank withheld — flat 52-week window`                     |

`{age}` is `tradingDaysLabel(ageTradingDays)` from `lib/ivr-tooltip.ts`. The title for a state is
`TIER_TITLE[state]` from the same file, not retyped. Usability is `isUsableIvrState`.

### `SHORT_CALL_CONTEXT` (ordered; first match wins; `find` over the array)

| #   | status                | tone    | test                             | text                                                                      |
| --- | --------------------- | ------- | -------------------------------- | ------------------------------------------------------------------------- |
| 1   | `RICH · EVENT-DRIVEN` | gold    | rich ∧ earningsBeforeShortExpiry | `IV re-prices after the {nextEarnings} print — don't anchor on it`        |
| 2   | `RICH`                | green   | rich ∧ hasShortCall              | `premium is rich — a roll up-and-out collects more than usual`            |
| 3   | `RICH`                | green   | rich                             | `premium is rich — sell the next short call into it`                      |
| 4   | `THIN`                | gold    | thin ∧ hasShortCall              | `premium is thin — the next cycle pays less; consider a longer DTE`       |
| 5   | `THIN`                | gold    | thin                             | `premium is thin — wait, or go longer DTE, before selling the next short` |
| 6   | `FAIR`                | neutral | always                           | `premium is fair — run the usual cycle`                                   |

The zone **word** on the face is `ZONE_WORD[zone]` (`thin` / `fair` / `rich`) in the **row's** tone,
so an event-driven rich reading is gold on the face as well.

### `earningsInsideWindow`

`nextEarnings !== null && isIsoDay(expiration) && nextEarnings <= expiration` (inclusive; US-70).
`isIsoDay` is imported from `src/main/core/trading-calendar.ts`.

## 6. Renderer component — `src/renderer/src/components/pmcc/IvrRollContext.tsx` (new)

```ts
type IvrRollContextProps = {
  ivr: IvRankPair
  nextEarnings: string | null
  currentExpiration: string // the open short's expiration
  replacementExpiration: string // the form's live `newExpiration` value (may be '' or partial)
}
```

- The expiration it judges against is `isIsoDay(replacementExpiration) ? replacementExpiration : currentExpiration`.
- It calls `shortCallContext({ ivr, hasShortCall: true, earningsBeforeShortExpiry, nextEarnings })`.
- It renders a `SectionCard header="IV context"` with a two-column grid (mockup `IvrRollContext`):
  the left column holds the `IVR` eyebrow, `<IvrCell ivr={ivr} />`, and the face word
  (zone word, or the withheld title) in its tone class. The right column holds the status in
  its tone class (bold) and the text in `text-wb-text-secondary`. The mockup's grey
  "US-114 · judged against…" caption is a mockup annotation and is not built.
- Attributes on the grid: `data-testid="pmcc-roll-ivr-context"`, `data-status`, `data-tone`,
  `data-ivr-state` (the reading's `state`, or `empty` when absent).

## 7. Validation rules from the acceptance criteria

- Zone edges: 29.9 → thin, 30 → fair, 60 → fair, 60.1 → rich.
- Context sentence only for `fresh` / `aging` with a non-null value. Every other case uses the withheld table.
- The event-driven qualifier: an earnings date on the expiration day counts as inside (boundary inclusive). With no
  replacement expiration typed, or an unparseable one, the rule judges against the current short's expiration.
- The block never feeds the form: the Net preview, the label, the effective-share-cost warning,
  the US-102 rejection, `valid` and the payload are identical for every reading.
- The wheel `RollCcSheet` renders no IV context section.

## 8. Fixtures (story Background; unit and component tests use these literals)

Valuation 2026-11-06 ET. XYZ PMCC: LEAPS $80.00 · 2027-09-17, short $108.00 · 2026-11-20 sold at
$1.80, 1 contract, basis $21.20, effective share cost $101.20. IVR 62, observed the previous
session's close, 1 trading day old, fresh. No earnings unless stated.

| case                            | ivRank                          | nextEarnings | replacement | status                | tone    |
| ------------------------------- | ------------------------------- | ------------ | ----------- | --------------------- | ------- |
| rich                            | 62 fresh                        | —            | —           | RICH                  | green   |
| fair                            | 45 fresh                        | —            | —           | FAIR                  | neutral |
| thin                            | 22 fresh                        | —            | —           | THIN                  | gold    |
| print after current, none typed | 62 fresh                        | 2026-12-02   | ''          | RICH                  | green   |
| replacement before print        | 62 fresh                        | 2026-12-02   | 2026-11-27  | RICH                  | green   |
| replacement on print            | 62 fresh                        | 2026-12-02   | 2026-12-02  | RICH · EVENT-DRIVEN   | gold    |
| replacement after print         | 62 fresh                        | 2026-12-02   | 2026-12-18  | RICH · EVENT-DRIVEN   | gold    |
| print inside current            | 62 fresh (valuation 2026-11-16) | 2026-11-18   | ''          | RICH · EVENT-DRIVEN   | gold    |
| aging                           | 62 aging 2d                     | —            | —           | RICH                  | green   |
| stale                           | 62 stale 5d                     | —            | —           | Stale · —             | muted   |
| expired                         | 62 expired 12d                  | —            | —           | Expired · —           | muted   |
| predates                        | 62 predates_earnings            | —            | —           | Predates earnings · — | muted   |
| flat window                     | null value, fresh               | —            | —           | n/a                   | muted   |
| none                            | absence `not_collected`         | —            | —           | n/a                   | muted   |

## Type Design

| Type                                   | File                                                  | Construct                                                                                       | What it buys                                                                                                                                                                    |
| -------------------------------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PositionDetailResult.ivr: IvRankPair` | `src/main/schemas.ts`                                 | Reuses the existing discriminated union (on which half is null) as one nested field             | "Both null" and "both set" cannot be represented. Nesting keeps the correlation through prop passing, so `IvrCell` needs no cast and `PositionDetailResult` stays an interface. |
| `PositionDetail` (renderer)            | `src/renderer/src/api/positions.ts`                   | Derived: `IpcSuccess<'getPosition'>` (unchanged)                                                | The renderer's detail type cannot drift from the main-process result. No hand mirror.                                                                                           |
| `PositionDetailOptions`                | `src/main/services/get-position.ts`                   | Plain object type                                                                               | Plain type, no advanced construct needed.                                                                                                                                       |
| `IvrZone`                              | `src/renderer/src/lib/ivr-context.ts`                 | String-literal union                                                                            | `ZONE_WORD: Record<IvrZone, string>` is exhaustive by construction.                                                                                                             |
| `CONTEXT_TONE_CLASS`                   | `src/renderer/src/lib/ivr-context.ts`                 | `as const satisfies Record<ContextTone, string>` (the `RecordPmccAssignmentResultCard` pattern) | A missing or misspelled tone fails to compile, and the literal class strings are kept.                                                                                          |
| `ContextReading`                       | `src/renderer/src/lib/ivr-context.ts`                 | Discriminated union on `kind: 'read' \| 'withheld'`                                             | A withheld reading cannot carry a zone or a non-muted tone, and a read cannot be muted. That encodes the story's rule "unusable readings get no tone and no read word".         |
| `ShortCallContextInput`                | `src/renderer/src/lib/ivr-context.ts`                 | Plain object type                                                                               | Plain type, no advanced construct needed.                                                                                                                                       |
| `IvrRollContextProps`                  | `src/renderer/src/components/pmcc/IvrRollContext.tsx` | Plain object type                                                                               | Plain type. No PMCC-only prop, so US-89 can mount it in `RollCcSheet`.                                                                                                          |
