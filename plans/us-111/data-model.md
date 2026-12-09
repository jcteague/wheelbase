# Data Model: US-111 — Handle PMCC short call assignment

No migration. Every column used exists: `legs.leg_role` (free TEXT), `legs.instrument_type`
(CHECK IN ('PUT','CALL','STOCK')), `legs.strike` / `expiration` (NOT NULL), `legs.fill_price`,
`legs.fees` (017), `positions.phase` / `status` / `closed_date`,
`cost_basis_snapshots.final_pnl` (001) and `trigger_event` (004, free TEXT).

## 1. Vocabulary changes (`src/main/core/types.ts`, `src/main/schemas.ts`)

| Name                                               | Change         | Value                                                                                                                                                                                                          |
| -------------------------------------------------- | -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `LegRole` (Zod enum)                               | add            | `'LEAPS_EXERCISED'`, `'ASSIGNMENT_COVER'` — Assumption (pending John)                                                                                                                                          |
| `PMCC_LEG_ROLE_VALUES`                             | add            | the same two                                                                                                                                                                                                   |
| `PMCC_SETTLEMENT_ROLE_VALUES`                      | new const list | `['LEAPS_CLOSE', 'LEAPS_EXERCISED', 'ASSIGNMENT_COVER'] as const satisfies readonly PmccLegRole[]`                                                                                                             |
| `PmccSettlementLegRole`                            | widen          | `(typeof PMCC_SETTLEMENT_ROLE_VALUES)[number]`                                                                                                                                                                 |
| `PmccBasisLegRole`                                 | unchanged      | `Exclude<PmccLegRole, PmccSettlementLegRole>` (so `PMCC_LEG_SIDE` stays the same six-minus-one map)                                                                                                            |
| `isPmccBasisLegRole(role)`                         | rewrite        | `isPmccLegRole(role) && !PMCC_SETTLEMENT_ROLES.has(role)`                                                                                                                                                      |
| `isPmccSettlementLegRole(role)`                    | new guard      | `PMCC_SETTLEMENT_ROLES.has(role)`                                                                                                                                                                              |
| `PmccTriggerEvent` (Zod enum)                      | add            | `'PMCC_ASSIGNMENT_CLOSED'`, `'PMCC_SHORT_ASSIGNED'` — Assumption (pending John)                                                                                                                                |
| `PmccTerminalTriggerEvent`                         | widen          | `Extract<PmccTriggerEvent, 'PMCC_LEAPS_CLOSED' \| 'PMCC_ASSIGNMENT_CLOSED'>`                                                                                                                                   |
| `PmccAssignmentSettlement`                         | new            | `z.enum(['EXERCISE', 'SELL_AND_COVER', 'COVER_AND_KEEP'])`                                                                                                                                                     |
| `PMCC_ASSIGNMENT_SETTLEMENT`                       | new map        | below                                                                                                                                                                                                          |
| `LEG_ROLE_LABEL` (`src/renderer/src/lib/phase.ts`) | add            | `SHORT_CALL_ASSIGNED: 'Short call assigned'`, `LEAPS_EXERCISED: 'LEAPS exercised'`, `ASSIGNMENT_COVER: 'Shares bought to deliver'`, `LEAPS_CLOSE: 'LEAPS sold to close'` (the last if US-120 has not added it) |

```typescript
// src/main/schemas.ts — the one place a settlement is paired with its outcome
export const PMCC_ASSIGNMENT_SETTLEMENT = {
  EXERCISE: {
    closes: true,
    phase: 'PMCC_CLOSED',
    triggerEvent: 'PMCC_ASSIGNMENT_CLOSED',
    leapsRole: 'LEAPS_EXERCISED'
  },
  SELL_AND_COVER: {
    closes: true,
    phase: 'PMCC_CLOSED',
    triggerEvent: 'PMCC_ASSIGNMENT_CLOSED',
    leapsRole: 'LEAPS_CLOSE'
  },
  COVER_AND_KEEP: {
    closes: false,
    phase: 'PMCC_OPEN',
    triggerEvent: 'PMCC_SHORT_ASSIGNED',
    leapsRole: null
  }
} as const satisfies Record<PmccAssignmentSettlement, PmccAssignmentOutcome>
```

## 2. Engine inputs and outputs

### 2.1 Rule list (`src/main/core/pmcc-rules.ts`)

```typescript
export type PmccAssignmentField =
  | 'assignmentDate'
  | 'settlementDate'
  | 'salePricePerShare'
  | 'sharePricePerShare'
  | 'leapsFees'
  | 'shareFees'
  | 'settlement'

export interface PmccAssignmentValues {
  settlement: PmccAssignmentSettlement
  openShort: PmccShortCallTerms // strike, expiration, contracts, fillDate
  leapsContracts: number
  lastTradeDate: string // latestFillDate(legs)
  today: string // New York
  assignmentDate: string
  settlementDate: string // = assignmentDate for EXERCISE
  salePricePerShare?: string // SELL_AND_COVER only; undefined = not yet typed
  sharePricePerShare?: string // SELL_AND_COVER, COVER_AND_KEEP
  leapsFees?: string // EXERCISE, SELL_AND_COVER
  shareFees?: string // SELL_AND_COVER, COVER_AND_KEEP
}

export function pmccAssignmentIssues(v: PmccAssignmentValues): PmccIssue<PmccAssignmentField>[]
export const NO_OPEN_SHORT_TO_ASSIGN: PmccRule // no_open_short_call
export function pmccClosingDate(
  v: Pick<PmccAssignmentValues, 'settlement' | 'assignmentDate' | 'settlementDate'>
): string
```

`pmccClosingDate` is the date the snapshot is written for: `assignmentDate` for `EXERCISE`,
`settlementDate` otherwise. The renderer's schema imports both functions.

### 2.2 Lifecycle engine (`src/main/core/lifecycle.ts`)

```typescript
export interface AssignPmccShortInput extends Omit<PmccAssignmentValues, 'openShort'> {
  currentPhase: WheelPhase
  openShort: PmccShortCallTerms | null
}

export type AssignPmccShortAccepted =
  | {
      settlement: 'EXERCISE' | 'SELL_AND_COVER'
      phase: PmccClosedPhase
      closes: true
      closingDate: string
    }
  | { settlement: 'COVER_AND_KEEP'; phase: PmccOpenPhase; closes: false; closingDate: string }

export function assignPmccShort(input: AssignPmccShortInput): AssignPmccShortAccepted
```

Order: `requirePmccOpenPhase` → `requireOpenShort(openShort, NO_OPEN_SHORT_TO_ASSIGN)` → first
issue of `pmccAssignmentIssues` → outcome from `PMCC_ASSIGNMENT_SETTLEMENT`. Throws
`ValidationError`. No I/O, no logging.

### 2.3 Settlement engine (`src/main/core/costbasis.ts`)

```typescript
interface AssignmentCommon {
  shortStrike: string
  shortContracts: number
}

/** The LEAPS quote that names the extrinsic; null when there is none. */
export interface LeapsMark {
  midPerShare: string
  underlyingPrice: string
}

export type PmccAssignmentSettlementInput =
  | (AssignmentCommon & {
      settlement: 'EXERCISE'
      leapsStrike: string
      fees: string // on the LEAPS_EXERCISED leg
      basisTotal: string // the US-103 ledger before the assignment
      leapsMark: LeapsMark | null
    })
  | (AssignmentCommon & {
      settlement: 'SELL_AND_COVER'
      leapsStrike: string
      leapsContracts: number
      salePricePerShare: string
      sharePricePerShare: string
      leapsFees: string
      shareFees: string
      basisTotal: string
    })
  | (AssignmentCommon & {
      settlement: 'COVER_AND_KEEP'
      sharePricePerShare: string
      shareFees: string
    })

export type PmccAssignmentSettlementResult =
  | {
      settlement: 'EXERCISE'
      exerciseCost: string // leapsStrike × 100 × shortContracts
      deliveryCash: string // shortStrike × 100 × shortContracts
      fees: string
      settlementCash: string // deliveryCash − exerciseCost − fees
      realizedPnl: string // settlementCash − basisTotal
      extrinsicForfeited: string | null // (mid − max(0, underlying − leapsStrike)) × 100 × S; null with no mark
    }
  | {
      settlement: 'SELL_AND_COVER'
      saleProceeds: string // sale × 100 × leapsContracts
      shareCost: string // sharePrice × 100 × shortContracts
      deliveryCash: string
      fees: string // leapsFees + shareFees
      settlementCash: string // saleProceeds + deliveryCash − shareCost − fees
      realizedPnl: string
      extrinsicCaptured: string // (sale − (sharePrice − leapsStrike)) × 100 × leapsContracts
    }
  | {
      settlement: 'COVER_AND_KEEP'
      shareCost: string
      deliveryCash: string
      coverCost: string // shareCost − deliveryCash, signed (+ debit, − credit)
      coverPerShare: string // sharePrice − shortStrike, signed
      coverDirection: NetDirection
      contribution: PmccContribution // { side: 'SHORT', cashPerShare: coverPerShare, contracts: S, fees: shareFees }
    }

export function settlePmccAssignment<I extends PmccAssignmentSettlementInput>(
  input: I
): Extract<PmccAssignmentSettlementResult, { settlement: I['settlement'] }>
```

All `decimal.js`, `ROUND_HALF_UP`, 4 dp via `money4`; inputs are money4'd strings. Throws
`RangeError` on a non-finite input or a contract count that is not a positive integer (the
existing `parseFinite` / `assertPositiveContracts` guards). `extrinsicCaptured` is the sale's
premium over exercise parity: equal to the LEAPS extrinsic when it is in the money at the share
price, and exactly `realizedPnl(SELL_AND_COVER) − realizedPnl(EXERCISE)` when
`leapsContracts = shortContracts` and fees are 0.

Cycle net and basis-after for cover-and-keep (service and renderer alike):

```typescript
const cycleNetAfter = extendCycleNet(openCycle.net, result.contribution /* … */) // pmcc-cycle.ts
const ledgerAfter = projectPmccLedger({
  leapsContracts,
  longStrike,
  ledger,
  contributions: [result.contribution]
})
```

## 3. Rows written by `assignPmccShortPosition` (one `db.transaction`, in this order)

### 3.1 `legs` — the assigned short (always first)

| Column                                | Closing settlements     | Cover-and-keep                                         | XYZ                                |
| ------------------------------------- | ----------------------- | ------------------------------------------------------ | ---------------------------------- |
| `leg_role`                            | `'SHORT_CALL_ASSIGNED'` | same                                                   |                                    |
| `action`                              | `'ASSIGN'`              | `'BUY'` if cover > 0, `'SELL'` if < 0, `'ASSIGN'` if 0 | `ASSIGN` / `BUY`                   |
| `instrument_type`                     | `'CALL'`                | same                                                   |                                    |
| `strike` / `expiration` / `contracts` | the open short's        | same                                                   | `118.0000` / `2027-08-20` / `1`    |
| `premium_per_contract`                | `'0.0000'`              | `abs(coverPerShare)`                                   | `0.0000` / `3.4000`                |
| `fill_price`                          | the short strike        | same                                                   | `118.0000`                         |
| `fill_date`                           | `assignmentDate`        | same                                                   | `2027-08-20` (early: `2027-08-11`) |
| `fees`                                | `'0.0000'`              | `money4(shareFees)`                                    | `0.0000`                           |
| `roll_chain_id`                       | `NULL`                  | `NULL`                                                 |                                    |

### 3.2 `legs` — settlement legs (after 3.1)

| Settlement       | `leg_role`         | `action`   | `instrument_type` | `strike` / `expiration`                 | `contracts`           | `premium_per_contract` | `fill_price`           | `fill_date`      | `fees`                       |
| ---------------- | ------------------ | ---------- | ----------------- | --------------------------------------- | --------------------- | ---------------------- | ---------------------- | ---------------- | ---------------------------- |
| `EXERCISE`       | `LEAPS_EXERCISED`  | `EXERCISE` | `CALL`            | the LEAPS' (`85.0000` / `2028-01-21`)   | short contracts (`1`) | `0.0000`               | LEAPS strike `85.0000` | `assignmentDate` | `leapsFees`                  |
| `SELL_AND_COVER` | `LEAPS_CLOSE`      | `SELL`     | `CALL`            | the LEAPS'                              | LEAPS contracts (`1`) | `37.2000`              | `37.2000`              | `settlementDate` | `leapsFees`                  |
| `SELL_AND_COVER` | `ASSIGNMENT_COVER` | `BUY`      | `STOCK`           | the short's (`118.0000` / `2027-08-20`) | short contracts (`1`) | `0.0000`               | `121.4000`             | `settlementDate` | `shareFees`                  |
| `COVER_AND_KEEP` | `ASSIGNMENT_COVER` | `BUY`      | `STOCK`           | the short's                             | short contracts       | `0.0000`               | `121.4000`             | `settlementDate` | `0.0000` (its fee is on 3.1) |

### 3.3 `positions` (closing settlements only)

```sql
UPDATE positions
   SET phase = 'PMCC_CLOSED', status = 'CLOSED', closed_date = ?, updated_at = ?
 WHERE id = ?
```

`closed_date` = `pmccClosingDate(...)`: `2027-08-20` (exercise), `2027-08-23` (sell and cover).
Cover-and-keep leaves the row untouched (`PMCC_OPEN`, `ACTIVE`, `closed_date NULL`).

### 3.4 `cost_basis_snapshots` — via `appendPmccSnapshot`, last

| Column                    | Closing                                              | Cover-and-keep          | XYZ                                 |
| ------------------------- | ---------------------------------------------------- | ----------------------- | ----------------------------------- |
| `basis_per_share`         | `pmccLedgerFromLegs(legs).basisPerShare` — unchanged | after the cover         | `6.5500` / `9.9500`                 |
| `total_premium_collected` | `.shortCreditsTotal`                                 | same                    | `1595.0000` / `1255.0000`           |
| `final_pnl`               | `realizedPnl`                                        | `NULL`                  | `2645.0000` (EX) / `2725.0000` (SC) |
| `trigger_event`           | `'PMCC_ASSIGNMENT_CLOSED'`                           | `'PMCC_SHORT_ASSIGNED'` |                                     |
| `snapshot_at`             | `makeSnapshotAt(closingDate, now)`                   | same                    | `2027-08-20` / `2027-08-23`         |

## 4. State transitions

```
PMCC_OPEN, short open (or expired and unrecorded)
  ├─ EXERCISE        → PMCC_CLOSED / CLOSED   short ASSIGNED · LEAPS EXERCISED          final_pnl
  ├─ SELL_AND_COVER  → PMCC_CLOSED / CLOSED   short ASSIGNED · LEAPS sold · shares bought  final_pnl
  └─ COVER_AND_KEEP  → PMCC_OPEN   / ACTIVE   short ASSIGNED (cover debit) · shares bought
                         = "LEAPS open · no short call" → US-115 Sell Short Call; US-123 alert
PMCC_OPEN, no short  → rejected __root__ no_open_short_call
PMCC_CLOSED / wheel  → rejected __phase__ invalid_phase
```

After any settlement `currentShortCallLeg(legs)` is `null`, so US-106's `PMCC_ASSIGNMENT_RISK`
alert resolves on its next evaluation, and `lastShortRetiredOn(legs)` = the assignment date
(US-115's sell floor).

## 5. Validation rules (from the acceptance criteria), checked in this order

| #   | Field                     | Code                          | Message (XYZ)                                                                                     | When                                                                        |
| --- | ------------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| 1   | `assignmentDate`          | `assignment_before_open`      | `Assignment date cannot be before the short call was sold (2027-07-23)`                           | < short `fillDate`                                                          |
| 2   | `assignmentDate`          | `cannot_be_future`            | `Assignment date cannot be in the future`                                                         | > today                                                                     |
| 3   | `assignmentDate`          | `assignment_after_expiration` | `Assignment date cannot be after the expiration (2027-08-20)`                                     | > short `expiration`                                                        |
| 4   | `settlementDate`          | `before_assignment`           | `Settlement date cannot be before the assignment date`                                            | not EXERCISE; < `assignmentDate`                                            |
| 5   | `settlementDate`          | `cannot_be_future`            | `Settlement date cannot be in the future`                                                         | not EXERCISE; > today (Open Question 5)                                     |
| 6   | closing date's field      | `before_last_trade`           | `Settlement date cannot be before the last recorded trade (2027-08-01)` / `Assignment date …`     | closing date < `lastTradeDate` (Open Question 4)                            |
| 7   | `salePricePerShare`       | `must_be_positive`            | `LEAPS sale price must be greater than zero`                                                      | SELL_AND_COVER; ≤ 0                                                         |
| 8   | `sharePricePerShare`      | `must_be_positive`            | `Share purchase price must be greater than zero`                                                  | SELL_AND_COVER / COVER_AND_KEEP; ≤ 0                                        |
| 9   | `leapsFees` / `shareFees` | `must_be_non_negative`        | `Fees cannot be negative.`                                                                        | < 0 (`FEES_NOT_NEGATIVE`)                                                   |
| 10  | `settlement`              | `leaps_cannot_cover`          | `1 LEAPS contract cannot deliver 200 shares — sell and cover, or cover from the market`           | EXERCISE; L < S (plural: `2 LEAPS contracts cannot deliver 300 shares — …`) |
| 11  | `settlement`              | `exercise_leaves_leaps_open`  | `Exercising 1 of 2 LEAPS contracts would leave 1 open — sell and cover, or cover from the market` | EXERCISE; L > S (Open Question 3)                                           |

The future rule (2) leads the expiration rule (3) on purpose: the AC's `2027-08-25` is past both
and expects the future message. This differs from US-119's close-early order. `DatePicker` has
no min / max props, so the story's "floor" and "ceiling" are these field errors, not disabled
days. Before the guards: `__root__` / `not_found`, `__phase__` / `invalid_phase`, `__root__` /
`no_active_leg`, `__root__` / `no_open_short_call` (`This PMCC has no open short call to assign.`).

## 6. Renderer view model (`src/renderer/src/lib/pmcc-assignment-view.ts`)

```typescript
export interface PmccAssignmentContext {
  // captured when the sheet opens
  positionId: string
  ticker: string
  openShort: PmccShortCallTerms & { pricePerShare: string } // sold at
  leaps: { strike: string; expiration: string; contracts: number }
  ledger: PmccLedgerResult
  openCycle: { number: number; net: PmccNet; openedOn: string } | null
  lastTradeDate: string
  today: string
}

export interface AssignedShortCard {
  title: string
  stats: Record<'Strike' | 'Expiration' | 'Sold' | 'Contracts' | 'Held', string>
  deliveryLine: string
}
export interface AssignmentLeapsCard {
  stats: Record<'Strike' | 'Expiration' | 'DTE' | 'Contracts' | 'Mid', string>
  valueLine: string | null
}
export interface SettlementOptionView {
  settlement: PmccAssignmentSettlement
  label: string
  note: string
  disabledReason: string | null
}
export type AssignmentResultView =
  | {
      kind: 'CLOSING'
      cashLine: string
      realizedLine: string
      realizedTone: 'gain' | 'loss' | 'even'
      forfeitNote: string | null
      belowCostNote: string | null
    }
  | {
      kind: 'COVER'
      cashLine: string
      cycleNetLine: string
      cycleNetTone: 'gain' | 'loss' | 'even'
      basisAfterLine: string
    }
  | null // a required price is missing

export function assignedShortCard(ctx, assignmentDate): AssignedShortCard
export function assignmentLeapsCard(ctx, mark: LeapsMark | null, bidAsk): AssignmentLeapsCard
export function settlementOptions(ctx, mark: LeapsMark | null): SettlementOptionView[]
export function preselectedSettlement(ctx, mark: LeapsMark | null): PmccAssignmentSettlement
export function assignmentResultView(
  ctx,
  values: AssignPmccFormValues,
  mark: LeapsMark | null
): AssignmentResultView
```

Every figure comes from `settlePmccAssignment`, `extendCycleNet`, `projectPmccLedger` and
`shortExtrinsic`; the view only formats (`signedMoneyGrouped`, `minusMoneyGrouped`, U+2212).
DTE from `ctx.today`.

## 7. Reference figures (verified by hand)

XYZ Background: L = S = 1, LEAPS $85 · 2028-01-21, short $118 · 2027-08-20 sold 2027-07-23 at
$1.95, basis `655.0000` (`6.5500`/sh), credits `15.9500`/sh (`1595.0000`), effective share cost
`91.5500`. Quote: XYZ `121.40`; LEAPS `37.00 × 37.40`, mid `37.20`, intrinsic `36.40`,
extrinsic `0.80`.

| Case                 | Inputs                                                                                    | Cash lines                                                       | Settlement cash           | Realized / result                                                                                                                                        |
| -------------------- | ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Exercise             | fees 0                                                                                    | exercise `8500.0000`, delivery `11800.0000`                      | `3300.0000`               | realized `2645.0000`; extrinsic forfeited `80.0000`; = max if called (118 − 91.55) × 100                                                                 |
| Sell and cover       | sale 37.20, share 121.40, 2027-08-23                                                      | proceeds `3720.0000`, shares `12140.0000`, delivery `11800.0000` | `3380.0000`               | realized `2725.0000`; extrinsic captured `80.0000` = 2725 − 2645                                                                                         |
| Sell and cover, fees | + LEAPS fee 0.65, share fee 1.00                                                          | same                                                             | `3378.3500`               | realized `2723.3500`                                                                                                                                     |
| Cover and keep       | share 121.40, 2027-08-23                                                                  | shares `12140.0000`, delivery `11800.0000`                       | cover `340.0000` (debit)  | cover/sh `3.4000`; cycle 9 net 1.95 − 3.40 = `−1.4500`/sh (`−145.0000`); basis after `9.9500` (`995.0000`); effective `94.9500`; credits after `12.5500` |
| Cover and keep, fee  | share fee 1.00                                                                            | same                                                             | cover `340.0000` + fee    | contribution `341.0000`; basis after `9.9600`; cycle net `−146.0000` (`−1.4600`/sh)                                                                      |
| Cover below strike   | share 117.50                                                                              | shares `11750.0000`, delivery `11800.0000`                       | cover `−50.0000` (credit) | leg `SELL` `0.5000`; cycle net `2.4500`/sh; basis after `6.0500`                                                                                         |
| Loss (own PMCC)      | $80 LEAPS bought 21.20, $99 short sold 1.55; XYZ 99.40; exercise                          | exercise `8000.0000`, delivery `9900.0000`                       | `1900.0000`               | basis `1965.0000` (`19.65`), effective `99.65`; realized `−65.0000` = (99 − 99.65) × 100                                                                 |
| Rounding             | cover-and-keep share 118.00005 → `118.0001` (`ROUND_HALF_UP`; HALF_EVEN gives `118.0000`) |                                                                  | cover `0.0100`            | cover/sh `0.0001`                                                                                                                                        |
| 1 LEAPS / 2 short    | exercise                                                                                  | —                                                                | —                         | `settlement` / `leaps_cannot_cover`                                                                                                                      |

Day counts: early assignment 2027-07-23 → 2027-08-11 = **19** days held; DTE 2027-08-24 →
2028-01-21 = **150**, 2027-08-23 → 2028-01-21 = **151** (research Open Question 6).

## Type Design

| Type                                                        | File                                           | Construct                                                                                            | What it buys                                                                                                                                                                                                                         |
| ----------------------------------------------------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `PMCC_SETTLEMENT_ROLE_VALUES` / `PmccSettlementLegRole`     | `src/main/core/types.ts`                       | `as const satisfies readonly PmccLegRole[]`, indexed-access type                                     | One list names every settlement role; `PmccBasisLegRole` shrinks with it, so `PMCC_LEG_SIDE: Record<PmccBasisLegRole, …>` and `legContribution` cannot take a settlement leg, and adding a role without listing it fails `satisfies` |
| `PmccAssignmentSettlement`                                  | `src/main/schemas.ts`                          | `z.enum` + `z.infer`                                                                                 | The settlement name is one union shared by payload, engines, map and form                                                                                                                                                            |
| `PMCC_ASSIGNMENT_SETTLEMENT`                                | `src/main/schemas.ts`                          | `as const satisfies Record<PmccAssignmentSettlement, PmccAssignmentOutcome>`                         | A settlement without an outcome, or a closing one with a non-terminal trigger, fails to compile; literal types flow to the service                                                                                                   |
| `PmccTerminalTriggerEvent`                                  | `src/main/schemas.ts`                          | `Extract<PmccTriggerEvent, …>` widened                                                               | `appendPmccSnapshot`'s conditional `finalPnl` now requires one for `PMCC_ASSIGNMENT_CLOSED` and forbids one for `PMCC_SHORT_ASSIGNED`                                                                                                |
| `AssignPmccShortPayloadSchema` / `AssignPmccShortPayload`   | `src/main/schemas.ts`                          | `z.discriminatedUnion('settlement', [...])`                                                          | A sell-and-cover without a sale price, or an exercise with a share price, is unrepresentable at the IPC boundary                                                                                                                     |
| `PmccAssignmentSettlementInput` / `…Result`                 | `src/main/core/costbasis.ts`                   | Discriminated unions + generic `Extract<…, { settlement: I['settlement'] }>` return                  | A caller reads `realizedPnl` only from a closing result and `contribution` only from cover-and-keep, without narrowing twice                                                                                                         |
| `AssignPmccShortAccepted`                                   | `src/main/core/lifecycle.ts`                   | Discriminated union with literal `phase` / `closes`                                                  | The service's `if (accepted.closes)` narrows `phase` to `PmccClosedPhase`, so the close update cannot run for cover-and-keep                                                                                                         |
| `PmccAssignmentField`                                       | `src/main/core/pmcc-rules.ts`                  | String-literal union                                                                                 | The renderer's `Record<PmccAssignmentField, FieldPath<AssignPmccFormValues>>` routing fails to compile on a missing field                                                                                                            |
| `AssignPmccShortPositionResult`                             | `src/main/schemas.ts`                          | Discriminated on `settlement`, literal `phase` / `status` and `finalPnl: string` for closing members | The success views read a non-null final P&L or a basis-after without fallbacks                                                                                                                                                       |
| `PmccShortEnd` `ASSIGNED` member                            | `src/main/core/pmcc-timeline-types.ts`         | Adds `cover: PmccNet \| null`                                                                        | The assigned row can say "delivered" or "cover debit" without re-deriving from the leg                                                                                                                                               |
| `PmccLeapsRow` `CLOSE` / `LEAPS_CLOSE` event                | `src/main/core/pmcc-timeline-types.ts`         | Adds `disposal: 'SOLD' \| 'EXERCISED'`                                                               | `leapsEventLabel` switches exhaustively                                                                                                                                                                                              |
| `AssignmentResultView`                                      | `src/renderer/src/lib/pmcc-assignment-view.ts` | Discriminated on `kind`, `\| null`                                                                   | The result card renders one shape per settlement family; unpriced is one null check                                                                                                                                                  |
| `PmccAssignmentContext`, card views, `AssignPmccFormValues` | renderer                                       | Plain object types                                                                                   | Plain types — no advanced constructs needed                                                                                                                                                                                          |
