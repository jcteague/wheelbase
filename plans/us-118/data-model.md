# Data Model: US-118 — PMCC detail cockpit

No migration, no table, no IPC channel. Everything here is a pure input/output shape or a
renderer view model, derived from what `positions:get` already returns (`pmccLedger`,
`pmccOpenLegs`, `pmccTimeline`, `allSnapshots`, `position.phase`) plus the stock quote and the
per-leg option snapshots.

## 1. Exported predicates (Area 2) — one home each

| Export                                                                        | File                             | Body (moved, not new)                                                                           | New callers                             |
| ----------------------------------------------------------------------------- | -------------------------------- | ----------------------------------------------------------------------------------------------- | --------------------------------------- |
| `isShortBelowBreakeven({ shortStrike, leapsStrike, basisPerShare }): boolean` | `src/main/core/pmcc-card.ts`     | `shortStrike < pmccBreakeven(leapsStrike, basisPerShare)` (today inside `belowBreakevenMatch`)  | `belowBreakevenMatch`, short lane       |
| `isLeapsDeltaBelowFloor(delta: string \| null): boolean`                      | `pmcc-card.ts`                   | finite `delta < LEAPS_DELTA_FLOOR` (today `deltaBelowFloor`)                                    | `deltaBelowFloor`, LEAPS lane           |
| `shortCapturedPercent({ entryPremium, mid, contracts }): Decimal \| null`     | `pmcc-card.ts`                   | `computeUnrealizedPnl(...).pnlPercent`; `null` when `mid` is not numeric or `entryPremium <= 0` | short lane, `shortTrailing`             |
| `isProfitTargetReached(captured: Decimal, targetPercent: number): boolean`    | `src/main/core/profit-target.ts` | `captured.gte(targetPercent)` (today in `alerts.ts` `PROFIT_TARGET` and `shortTrailing`)        | alert rule, `shortTrailing`, short lane |

## 2. Shared money text (Area 1)

`src/shared/money-text.ts`: `fmtMoneyGrouped(value)`, `signedMoneyGrouped(value)` (`+` / U+2212),
`minusMoneyGrouped(value)`. Moved verbatim; `lib/format.ts` and `lib/money-format.ts` re-export.

## 3. Lane engine (`src/main/core/pmcc-cockpit.ts`)

### 3.1 Vocabulary

```ts
export type LaneTone = 'red' | 'gold' | 'green' | 'muted'

export const SHORT_LANE_STATUSES = [
  'BELOW BREAKEVEN',
  'ASSIGNMENT RISK',
  'EXPIRED · RECORD IT',
  'TAKE PROFIT',
  'EXPIRING',
  'MANAGEMENT WINDOW',
  'HOLD',
  'NO SHORT CALL'
] as const
export type ShortLaneStatus = (typeof SHORT_LANE_STATUSES)[number]

export const LEAPS_LANE_STATUSES = ['BROKEN', 'DELTA DECAYING', 'ROLL WINDOW', 'HEALTHY'] as const
export type LeapsLaneStatus = (typeof LEAPS_LANE_STATUSES)[number]

export type PmccLaneStatus = ShortLaneStatus | LeapsLaneStatus | 'CLOSED'

export interface LaneVerdict<S extends PmccLaneStatus> {
  status: S
  tone: LaneTone
  reason: string
}

export const CLOSED_LANE: LaneVerdict<'CLOSED'> = { status: 'CLOSED', tone: 'muted', reason: '' }
export function worseTone(a: LaneTone, b: LaneTone): LaneTone // red › gold › green › muted
```

### 3.2 Inputs

```ts
export interface OpenShortFacts {
  strike: string // 4 dp text
  expiration: string // ISO date
  dte: number // daysBetween(valuationDate, expiration); negative once passed
  entryPremium: string // the open short leg's fill per share (a short ROLL_TO's credit)
  contracts: number
  mid: string | null // usableSnapshot(...)?.mid
}

export type ShortLaneInput =
  | { kind: 'NONE'; uncoveredDays: number }
  | {
      kind: 'OPEN'
      short: OpenShortFacts
      price: string | null // stock
      leapsStrike: string
      basisPerShare: string // pmccLedger.basisPerShare
      profitTargetPercent: number // resolved: override ?? default (50)
      managementWindowDte: number // resolved: override ?? default (21)
    }

export interface LeapsLaneInput {
  strike: string
  dte: number
  delta: string | null
  price: string | null
}
```

`uncoveredDays` for `NONE` is the `days` of the timeline's last gap when it is `TRAILING` or
`WHOLE_WINDOW`, else `0` (`currentUncoveredDays(timeline)`, Area 3).

### 3.3 Rule shape

```ts
interface LaneRule<I, M extends object, S extends PmccLaneStatus> {
  status: S
  match: (input: I) => M | null
  tone: (match: M) => LaneTone
  reason: (match: M) => string
}
// defineLaneRule<I, M, S>(rule) closes over M, as US-108's defineAction does.
```

### 3.4 Short lane — precedence and copy

`expired = dte < 0`; `atOrAbove = price !== null && priceDirection({ strike, currentUnderlyingPrice: price }) === 'above'`.
`captured = shortCapturedPercent(...)` (1 dp, signed with U+2212); `below = percentBelowStrike(...)` (1 dp).

| #   | Status              | Fires when                                              | Tone  | Reason                                                                                                                                            |
| --- | ------------------- | ------------------------------------------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| —   | NO SHORT CALL       | `kind === 'NONE'`                                       | gold  | `{n} days uncovered · sell one to resume income` (`1 day uncovered` at 1, `0 days` at 0)                                                          |
| 1   | BELOW BREAKEVEN     | `isShortBelowBreakeven` and (`!expired` or `atOrAbove`) | red   | `strike {K} is {gap} under your effective share cost · call-away locks in {lockIn}` + ` · stock is through the strike` when `atOrAbove`           |
| 2a  | ASSIGNMENT RISK     | `!expired`, `isPmccAssignmentRisk`, `atOrAbove`         | red   | `in the money by {price − K}` (or `at the {K} strike`) ` · {captured}% of max · LEAPS would have to cover`; the captured clause drops when `null` |
| 2b  | ASSIGNMENT RISK     | `!expired`, `isPmccAssignmentRisk`, below the strike    | gold  | `{below}% below strike · {captured}% of max captured`; captured clause drops when `null`                                                          |
| 2c  | ASSIGNMENT RISK     | `expired` and `atOrAbove`                               | red   | `expired {expiration} at or above the strike · record the assignment`                                                                             |
| 3   | EXPIRED · RECORD IT | `expired`                                               | gold  | `expired {expiration} below the strike · record the expiration`; price `null`: `expired {expiration} · record the expiration or the assignment`   |
| 4   | TAKE PROFIT         | captured not `null` and `isProfitTargetReached`         | gold  | `{captured}% of max captured · {below}% below strike` (price clause drops when `null`)                                                            |
| 5   | EXPIRING            | `isExpirationImminent(dte)` (0..5)                      | gold  | `{dte}d left · roll, close or let it expire`                                                                                                      |
| 6   | MANAGEMENT WINDOW   | `isInManagementWindow(dte, window)`                     | gold  | `{dte}d left · inside the {window}-day management window`                                                                                         |
| 7   | HOLD                | always                                                  | green | clauses joined by `·`: `{captured}% of max captured`, `{below}% below strike`, then `let theta work`                                              |

`gap = breakeven − K` via `minusMoneyGrouped`-style `$0.65`; `lockIn = signedMoneyGrouped(pmccMaxIfCalled(...))`.
Rows 2a–3 are separate rules so each match type carries only what its copy reads.

### 3.5 LEAPS lane — precedence and copy

| #   | Status         | Fires when                                                                | Tone  | Reason                                                                                                                                                                                            |
| --- | -------------- | ------------------------------------------------------------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | BROKEN         | `isLeapsBroken({ strike, price })`: price not `null` and `price ≤ strike` | red   | `stock {strike − price} below the {K} strike · the LEAPS is all extrinsic`; at the strike `stock at the {K} strike · the LEAPS is all extrinsic`                                                  |
| 2   | DELTA DECAYING | `isLeapsDeltaBelowFloor(delta)`                                           | gold  | `Δ {delta 2dp} below {floor 2dp} · no longer tracking as synthetic stock`                                                                                                                         |
| 3   | ROLL WINDOW    | `isInLeapsRollWindow(dte)`                                                | gold  | `{dte}d · roll while it still has time value to sell`                                                                                                                                             |
| 4   | HEALTHY        | always                                                                    | green | clauses: `tracking as synthetic stock` (only when `delta !== null`), `{above}% above strike` (only when `price !== null`, `above = percentBelowStrike(...).neg()`); neither: `no quote this poll` |

## 4. Action map (`src/main/core/pmcc-actions.ts`)

```ts
export const PMCC_ACTION_ORDER = [
  'sellShort',
  'recordExpiration',
  'rollShort',
  'closeShortEarly',
  'recordAssignment',
  'rollLeaps',
  'closePosition'
] as const
export type PmccActionId = (typeof PMCC_ACTION_ORDER)[number]
export type PmccShortState = 'NONE' | 'OPEN' | 'EXPIRED'

const ACTIONS_BY_SHORT: Record<PmccShortState, ReadonlySet<PmccActionId>> = {
  NONE: new Set(['sellShort', 'rollLeaps', 'closePosition']),
  OPEN: new Set(['rollShort', 'closeShortEarly', 'recordAssignment', 'rollLeaps']),
  EXPIRED: new Set(['recordExpiration', 'recordAssignment', 'rollLeaps'])
}

export function pmccShortState(
  short: { expiration: string } | null,
  valuationDate: string
): PmccShortState
export function pmccActionsFor(input: {
  phase: string
  short: PmccShortState
}): readonly PmccActionId[]
// phase !== 'PMCC_OPEN' (PMCC_CLOSED or unknown) → []
```

| State                   | Result                                                          |
| ----------------------- | --------------------------------------------------------------- |
| `OPEN`                  | `rollShort`, `closeShortEarly`, `recordAssignment`, `rollLeaps` |
| `EXPIRED`               | `recordExpiration`, `recordAssignment`, `rollLeaps`             |
| `NONE`                  | `sellShort`, `rollLeaps`, `closePosition`                       |
| `PMCC_CLOSED` / unknown | `[]`                                                            |

Renderer (`src/renderer/src/lib/pmcc-action-buttons.ts`):

| Id                 | Label                 | Testid                       | Owner                   |
| ------------------ | --------------------- | ---------------------------- | ----------------------- |
| `sellShort`        | `Sell Short Call →`   | `sell-pmcc-short-btn`        | US-115                  |
| `recordExpiration` | `Record Expiration →` | `record-pmcc-expiration-btn` | US-119                  |
| `rollShort`        | `Roll Short Call →`   | `roll-pmcc-short-btn`        | US-104                  |
| `closeShortEarly`  | `Close Short Early →` | `close-pmcc-short-early-btn` | US-119                  |
| `recordAssignment` | `Record Assignment →` | `record-pmcc-assignment-btn` | US-111 (no handler yet) |
| `rollLeaps`        | `Roll LEAPS →`        | `roll-pmcc-leaps-btn`        | US-105                  |
| `closePosition`    | `Close Position →`    | `close-pmcc-btn`             | US-120                  |

`PmccActionHandlers = Partial<Record<PmccActionId, () => void>>`. Rendered ids =
`pmccActionsFor(...).filter((id) => handlers[id] !== undefined)`.

## 5. Renderer view model (`src/renderer/src/lib/pmcc-cockpit-display.ts`)

### 5.1 Input

```ts
export interface PmccCockpitInput {
  phase: string // position.phase
  ticker: string
  ledger: PmccLedgerWithStrike | null // pmccLedger
  openLegs: { long: PmccLegSummary; short: PmccLegSummary | null } | null
  timeline: PmccTimeline | null
  terminalFinalPnl: string | null // allSnapshots.findLast(finalPnl !== null)
  price: string | null
  snapshots: { leaps: OptionSnapshot | null; short: OptionSnapshot | null }
  thresholds: { profitTargetPercent: number; managementWindowDte: number }
}
```

### 5.2 Output

```ts
export type LaneView = {
  title: string // 'SHORT CALL · Cycle 9' | 'SHORT CALL' | 'LEAPS'
  facts: string // 'Cycle 9 · $118.00 · 7d' | '$85.00 · 161d · Δ 0.82'
  verdict: LaneVerdict<PmccLaneStatus>
}

export type NetPnlView =
  | { kind: 'valued'; amount: string; tone: PnlTone; percentLine: string; wide: boolean }
  | { kind: 'unavailable'; amount: '—'; percentLine: 'unavailable — a leg has no mark' }
  | { kind: 'final'; label: 'Final P&L'; amount: string; tone: PnlTone }

export type GuardrailCell = {
  label: 'EFFECTIVE SHARE COST' | 'COVERAGE' | 'PREMIUM RECOVERED' | 'CYCLES'
  value: string
  sub: string
  tone: 'green' | 'red' | 'gold' | 'muted' | 'default'
  meter?: { fraction: number; tone: 'green' | 'gold' }
}

export type PmccCockpitModel =
  | {
      kind: 'open'
      short: LaneView
      leaps: LaneView
      heroTone: LaneTone
      pnl: NetPnlView
      guardrails: GuardrailCell[]
    }
  | {
      kind: 'closed'
      short: LaneView
      leaps: LaneView
      pnl: Extract<NetPnlView, { kind: 'final' }>
      guardrails: GuardrailCell[]
    }
  | { kind: 'neutral'; phaseLabel: string; guardrails: GuardrailCell[] }
```

`percentLine` for `valued` is US-108's line plus ` · cost basis {basisPerShare} / share`:
`+271.0% of basis · cost basis $6.55 / share`, or `basis not positive · cost basis $0.00 / share`.
`wide` is `isWideSpread(leaps snapshot)`; the ⚠ title is `WIDE_PNL_TOOLTIP`.

### 5.3 Guardrail cells

| Cell                 | Open, short open                                                                                                                                                               | Open, no short                                                       | Closed / neutral                                                                      |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| EFFECTIVE SHARE COST | `$91.55`; sub `short $118.00 is +$26.45 above · call-away locks in +$2,645.00` (green when lock-in ≥ 0, else red: `short $99.00 is −$0.65 below · call-away locks in −$65.00`) | sub `$85.00 strike + $6.55 basis · no short call open`, default tone | sub `$85.00 strike + $6.55 basis · at close` (neutral: `· no live comparison`), muted |
| COVERAGE             | `154 days slack` (green) / `−29 days` (red, sub `short outlasts the LEAPS · US-102 rejects new legs in this shape`); sub `short {exp} · LEAPS {exp}`                           | `—`, sub `LEAPS {exp} · nothing to cover`                            | `—`, sub `position closed` (neutral: `no live comparison`)                            |
| PREMIUM RECOVERED    | `70.9%`, meter `0.709` green (gold ≥ 1); sub `$15.95 of $22.50`                                                                                                                | same                                                                 | same, muted                                                                           |
| CYCLES               | `9 · 8 closed · 1 open`; sub `+$1.75 avg net · 44d uncovered` (no average: `no closed cycle yet · {n}d uncovered`)                                                             | same                                                                 | same, open count `0`                                                                  |

The cycles value always prints `· {open?.count ?? 0} open` (research Open Question 12). With no
timeline every cell that needs it reads `—`.

## 6. Reference figures (verified; see research § Reconciling)

| Fixture                                                    | Valuation  | Quotes                                               | Expected                                                                                                                                                                                                               |
| ---------------------------------------------------------- | ---------- | ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Background (`seedXyz`)                                     | 2027-08-13 | XYZ 104.20; LEAPS 24.20×24.80 Δ0.82; short 0.15×0.25 | short TAKE PROFIT `89.7% of max captured · 11.7% below strike`; LEAPS HEALTHY `tracking as synthetic stock · 22.6% above strike`; Net `+$1,775.00`, `+271.0% of basis · cost basis $6.55 / share`; guardrails as § 5.3 |
| Disagree                                                   | 2027-08-13 | XYZ 121.40; LEAPS 37.00×37.40 Δ0.90; short 3.50×3.70 | short red `in the money by $3.40 · −84.6% of max · LEAPS would have to cover`; LEAPS HEALTHY green; Net `+$2,705.00`                                                                                                   |
| Gold                                                       | 2027-08-13 | XYZ 116.10; short 1.15×1.25                          | gold `1.6% below strike · 38.5% of max captured`                                                                                                                                                                       |
| Below breakeven (`BELOW_BREAKEVEN`, XYZ)                   | 2027-08-13 | XYZ 99.40                                            | red `strike $99.00 is $0.65 under your effective share cost · call-away locks in −$65.00 · stock is through the strike`; ESC `$99.65`, red sub `short $99.00 is −$0.65 below · call-away locks in −$65.00`             |
| Roll window + coverage (`OUTLASTING_SHORT`, IMPT)          | 2027-08-13 | IMPT 104.00; LEAPS Δ0.85                             | LEAPS ROLL WINDOW `35d · roll while it still has time value to sell`; COVERAGE `−29 days` red                                                                                                                          |
| Delta                                                      | 2027-08-13 | XYZ 86.50; LEAPS Δ0.54                               | `Δ 0.54 below 0.60 · no longer tracking as synthetic stock`                                                                                                                                                            |
| Broken                                                     | 2027-08-13 | XYZ 83.10; LEAPS Δ0.42                               | `stock $1.90 below the $85.00 strike · the LEAPS is all extrinsic`                                                                                                                                                     |
| LEAPS only (`VARIANTS.withoutCycle9`)                      | 2027-07-19 | `XYZ_HEALTHY`                                        | NO SHORT CALL `3 days uncovered · sell one to resume income`; Net `+$1,560.00` (2,410 − 850)                                                                                                                           |
| Expired (`seedXyz` background)                             | 2027-08-23 | XYZ 104.20 / 118.00                                  | gold `expired 2027-08-20 below the strike · record the expiration` / red `expired 2027-08-20 at or above the strike · record the assignment`                                                                           |
| Closed (`VARIANTS.c9Expired`, closed via US-120 at $33.80) | 2027-08-23 | XYZ 112.00; LEAPS 33.50×34.10                        | lanes CLOSED; `Final P&L +$2,725.00`; ESC `$91.55`; PREMIUM `70.9%`; CYCLES `9 · 9 closed · 0 open`, `+$1.77 avg net` (15.95 / 9)                                                                                      |

`BELOW_BREAKEVEN` (new, `e2e/pmcc-cockpit-helpers.ts`): ticker `XYZ`, `LEAPS_OPEN` BUY $80.00 ·
2028-01-21 at $21.20 on 2027-06-01; `SHORT_CALL_OPEN` SELL $99.00 · 2027-09-17 at $1.55 on
2027-08-02. Basis 21.20 − 1.55 = $19.65.

`VARIANTS.c9Expired` (new, `e2e/pmcc-timeline-helpers.ts`): `{ append: [expire('118.0000', '2027-08-20')] }`.

## Type Design

| Type                                   | File                      | Construct                                                    | What it buys                                                                                                                                                |
| -------------------------------------- | ------------------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ShortLaneStatus`, `LeapsLaneStatus`   | `pmcc-cockpit.ts`         | `as const` tuple → indexed access                            | One list drives the type and the renderer's tone/label tests; a misspelled status does not compile                                                          |
| `PmccLaneStatus`                       | `pmcc-cockpit.ts`         | Union incl. `'CLOSED'`                                       | The lane component renders every status; `CLOSED` cannot come out of a live engine                                                                          |
| `LaneVerdict<S>`                       | `pmcc-cockpit.ts`         | Generic over the status union                                | `shortLaneStatus` returns `LaneVerdict<ShortLaneStatus>`, so a LEAPS status cannot appear in the short lane                                                 |
| `ShortLaneInput`                       | `pmcc-cockpit.ts`         | Discriminated union on `kind`                                | `NO SHORT CALL` reads only `uncoveredDays`; an open-short rule cannot run without a short                                                                   |
| `LaneRule<I, M, S>` / `defineLaneRule` | `pmcc-cockpit.ts`         | Generic closed over the match type, erased into the registry | `tone` and `reason` take only what `match` found — no `!`, no re-checks                                                                                     |
| `PmccActionId`                         | `pmcc-actions.ts`         | `(typeof PMCC_ACTION_ORDER)[number]`                         | The order is the type; a new action is one tuple entry, and `PMCC_ACTION_BUTTONS: Record<PmccActionId, …>` fails to compile until it has a label and testid |
| `PmccShortState`                       | `pmcc-actions.ts`         | String-literal union                                         | `Record<PmccShortState, …>` is exhaustive                                                                                                                   |
| `PmccActionHandlers`                   | renderer                  | `Partial<Record<PmccActionId, () => void>>`                  | A sibling story's action is absent until it supplies a handler — no `landed` flags                                                                          |
| `PmccCockpitModel`                     | `pmcc-cockpit-display.ts` | Discriminated union on `kind`                                | The component switches once; a closed hero cannot read a live mark, a neutral one has no lanes to fall back on                                              |
| `NetPnlView`                           | `pmcc-cockpit-display.ts` | Discriminated union                                          | `—` and `Final P&L` are separate members, so a closed position cannot render a live P&L                                                                     |
| `GuardrailCell['label']`               | `pmcc-cockpit-display.ts` | Literal union                                                | Four cells, named once                                                                                                                                      |
