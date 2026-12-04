# US-123 — Data model and type design

Requirements: [OPT-29](https://linear.app/optionswheel/issue/OPT-29). Decisions:
[research.md](./research.md). Builds on US-107's PMCC evaluation path as shipped
(research § Starting point).

No migration, table, setting or IPC shape change. `alerts:list` gains a row filter and a new
`ruleCode` value ([contracts/alerts-list.md](./contracts/alerts-list.md)); `positions:list`
changes order only ([contracts/positions-list.md](./contracts/positions-list.md)).

## Entities touched

| Entity                 | Change                                                                                                                                                                  |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `RuleCode`             | `+ 'NO_SHORT_OPEN'`.                                                                                                                                                    |
| `AlertEvaluationInput` | `+ ticker: string` (summary only; OQ 1). Every other field unchanged.                                                                                                   |
| `RuleDefinition`       | `- leg: RuleLeg` (moves to `RULE_LEG`).                                                                                                                                 |
| `RULE_LEG` (new)       | Exported exhaustive `Readonly<Record<RuleCode, RuleLeg>>`; `RuleLeg` becomes exported.                                                                                  |
| `PositionOrderInput`   | `+ status: WheelStatus` (required).                                                                                                                                     |
| `EvaluableRow`         | Unchanged (already carries `ticker`, `instrumentType: … \| null`, `leapsStrike`).                                                                                       |
| `ManagementQueueItem`  | Unchanged shape; `ruleCode` may now be `'NO_SHORT_OPEN'`; items of non-`ACTIVE` positions are no longer listed.                                                          |
| `alerts` table         | Unchanged; `rule_code` is TEXT. Dismissal keyed `(position_id, rule_code)` as today.                                                                                    |

## Rule: NO_SHORT_OPEN

| Property     | Value                                                                                                   |
| ------------ | ------------------------------------------------------------------------------------------------------- |
| leg          | `leaps` (`RULE_LEG.NO_SHORT_OPEN`) — applicable iff `phase === 'PMCC_OPEN'`                              |
| urgency      | `medium`                                                                                                |
| test         | `!LEG_PRESENT.short(input)` ⇔ `input.instrumentType === null`                                           |
| missing      | short absent **and** `!isNumeric(leapsStrike)` → `missing_strike`; otherwise none                        |
| summary      | `` `No short call open — the ${ticker} ${formatStrike(leapsStrike)} LEAPS is uncovered.` ``              |
| quick action | `Review position` (registry default → `#/positions/<id>`)                                               |
| reads        | `phase`, `instrumentType`, `ticker`, `leapsStrike` — never `dte`, `strike`, `leapsDte` or market data    |

### Evaluation table

| Position state (engine input)                                   | NO_SHORT_OPEN            | Other rules                                                 |
| --------------------------------------------------------------- | ------------------------ | ----------------------------------------------------------- |
| Wheel `CSP_OPEN` / `CC_OPEN` (`instrumentType` set)              | inapplicable (no leg)    | unchanged                                                   |
| Wheel `HOLDING_SHARES`, no CC                                    | not evaluated (not selected by `EVALUABLE_QUERY`) | not evaluated                       |
| PMCC, LEAPS + short open (`instrumentType: 'CALL'`)              | applicable, no match, no skip (even with `leapsStrike: null`) | short-leg rules on the short; LEAPS window on the LEAPS |
| PMCC, short past expiration but not recorded (`'CALL'`, `dte < 0`) | no match (short is open by the ledger) | short-leg rules as today (`EXPIRATION_IMMINENT` no longer matches) |
| PMCC, LEAPS only (`instrumentType: null`), numeric strike        | **match** (MED)          | short-leg rules inapplicable; LEAPS window by `leapsDte`    |
| PMCC, LEAPS only, `leapsStrike` not numeric                      | skip `missing_strike` → key kept | as above                                             |
| PMCC, LEAPS DTE unreadable (`leapsDte: null`)                    | match (does not read DTE) | LEAPS window skips `missing_leaps_dte`                     |
| PMCC closed (`PMCC_CLOSED` / `CLOSED`), no LEAPS, or legs unreadable | not evaluated / held  | not evaluated / held                                        |

### Lifecycle (existing US-50 / US-59 machinery)

Issue Background: XYZ, `$80.0000` LEAPS `2027-09-17`, its last short expired.

| Step                                                     | Engine result                    | Persisted row                                                       | Queue           |
| -------------------------------------------------------- | -------------------------------- | ------------------------------------------------------------------- | --------------- |
| Evaluate, no short                                       | match                            | insert open MED; INFO `alert_opened`                                | listed          |
| Evaluate again, still no short                           | match                            | same id / `triggered_at`, summary refreshed                         | listed          |
| Sell a short (US-115), evaluate                          | applicable, no match             | `open` → `resolved`; INFO `alert_resolved` (`from: 'open'`)         | gone            |
| Close the PMCC (US-120)                                  | not evaluated                    | still `open` until the next run, then `resolved`                    | gone at once (status filter) |
| Dismiss, evaluate with still no short                    | match → `suppressed`, key kept   | stays `dismissed`                                                   | absent          |
| …then sell a short, evaluate                             | no match                         | `dismissed` → `resolved` (`clearStaleDismissals`)                   | absent          |
| …then that short expires (US-119 / seam), evaluate       | match                            | **new** open row, new id                                            | listed          |
| Selection of a PMCC throws                               | held                             | every row kept as is                                                | unchanged       |

## Ordering: `orderDte`

`sortPositionsByDte` is unchanged: ascending order key, `null` keys last, stable. Only the
key changes.

| Row                                                               | Order key before        | Order key after              |
| ----------------------------------------------------------------- | ----------------------- | ---------------------------- |
| Wheel                                                             | `item.dte`              | `item.dte` (unchanged)       |
| PMCC with ≥ 1 SHORT leg (any status)                              | nearest SHORT DTE       | nearest SHORT DTE (may be negative for an unrecorded expiry) |
| **ACTIVE** PMCC with no SHORT leg                                 | nearest LONG DTE        | **`NO_SHORT_ORDER_DTE` = 0** |
| CLOSED PMCC with no SHORT leg (US-120 close)                      | nearest LONG DTE        | nearest LONG DTE (unchanged) |

AC example (all ACTIVE): MSFT wheel CC at 7 DTE → 7; ABC PMCC short at 12 DTE → 12; XYZ
LEAPS-only (LEAPS ≈ 287 DTE) → 0; AAPL `HOLDING_SHARES` → `null`. Order: **XYZ, MSFT, ABC,
AAPL**. The XYZ card still prints the LEAPS DTE on its `L` leg, `LEAPS open · no short
call` on its state line, and `"{LEAPS DTE}d to next decision"` (`pmccNextDecisionDte`,
unchanged).

## Logging

| Where                                         | Level | Event                        | Fields                                                     |
| --------------------------------------------- | ----- | ---------------------------- | ---------------------------------------------------------- |
| `upsertOpenAlert` (insert)                    | INFO  | `alert_opened` (was DEBUG `alert_inserted`) | `positionId`, `ruleCode`, `urgency`, `alertId` |
| `resolveStaleRows` (per row)                  | INFO  | `alert_resolved`             | `alertId`, `positionId`, `ruleCode`, `from` (`open` / `dismissed`) |
| `resolveStaleRows` (count)                    | DEBUG | `alerts_resolved` / `alerts_dismissals_cleared` (unchanged) | `count` |
| `loadPmccEvaluableRows` (per candidate)       | DEBUG | `pmcc_alert_legs_selected`   | `positionId`, `leapsLegId`, `shortLegId` (`null` if none)  |
| `src/main/core/*`                             | —     | none                         | —                                                          |

## Type Design

Applied `/typescript-advanced-types`. Two constructs earn their place; the rest are plain
field additions.

| Type / value              | File                                        | Construct                                                                 | What it buys                                                                                                                                                                                                  |
| ------------------------- | ------------------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `RuleCode`                | `src/main/core/alerts.ts`                   | String-literal union member `'NO_SHORT_OPEN'`                             | Registry, persisted codes, `RULE_LEG` and the queue item stay checked against one list.                                                                                                                      |
| `RuleLeg`                 | `src/main/core/alerts.ts`                   | `export type RuleLeg = 'short' \| 'leaps'` (was module-private)          | The renderer's label map is keyed by the same union.                                                                                                                                                          |
| `RULE_LEG`                | `src/main/core/alerts.ts`                   | `export const RULE_LEG: Readonly<Record<RuleCode, RuleLeg>>`              | **Exhaustive over `RuleCode`**: a new code without a leg fails to compile (US-107's guarantee, now covering every persisted code, not only registry entries). One source for the engine filter and the badge. |
| `RuleDefinition`          | `src/main/core/alerts.ts`                   | Drops `leg`                                                              | No second statement of a rule's leg to drift from `RULE_LEG`.                                                                                                                                                 |
| `NoShortOpenInput`        | `src/main/core/alerts.ts`                   | `Pick<AlertEvaluationInput, 'ticker' \| 'leapsStrike'>`                  | The summary helper takes exactly what it reads (project convention, like `PmccLeapsRollWindowInput`); derived, so it cannot drift from the engine input.                                                      |
| `AlertEvaluationInput`    | `src/main/core/alerts.ts`                   | One plain field `ticker: string`                                          | Plain types — no advanced construct needed.                                                                                                                                                                   |
| `PositionOrderInput`      | `src/main/core/position-order.ts`           | Required `status: WheelStatus` (imported type from `./types`)             | A caller cannot omit status and have a closed PMCC read as idle; `PositionListItem` already satisfies it, so `sortPositionsByDte<T extends PositionOrderInput>` needs no cast at either call site.             |
| `NO_SHORT_ORDER_DTE`      | `src/main/core/position-order.ts`           | `export const NO_SHORT_ORDER_DTE = 0`                                     | Names the story's rule; the property-test oracle restates the literal `0`, not the constant.                                                                                                                   |
| `PMCC_LEG_LABEL`          | `src/renderer/src/components/ManagementQueueRow.tsx` | `Record<RuleLeg, string>`                                       | Exhaustive: a new leg kind without a label fails to compile.                                                                                                                                                  |

```ts
// src/main/core/alerts.ts
export type RuleLeg = 'short' | 'leaps'

export const RULE_LEG: Readonly<Record<RuleCode, RuleLeg>> = {
  EXPIRATION_IMMINENT: 'short',
  MANAGEMENT_WINDOW: 'short',
  PROFIT_TARGET: 'short',
  STRIKE_PROXIMITY: 'short',
  EARNINGS_PROXIMITY: 'short',
  COVERED_CALL_BREACH: 'short',
  PMCC_ASSIGNMENT_RISK: 'short',
  PMCC_LEAPS_ROLL_WINDOW: 'leaps',
  NO_SHORT_OPEN: 'leaps'
}

export type NoShortOpenInput = Pick<AlertEvaluationInput, 'ticker' | 'leapsStrike'>

function noShortOpenSummary(input: NoShortOpenInput): string {
  return `No short call open — the ${input.ticker} ${formatStrike(input.leapsStrike)} LEAPS is uncovered.`
}

// RULES entry
{
  code: 'NO_SHORT_OPEN',
  urgency: 'medium',
  // Only a LEAPS-only PMCC can match, so only it can be missing the strike its summary prints.
  missingData: (input) =>
    LEG_PRESENT.short(input) || isNumeric(input.leapsStrike) ? null : MISSING_STRIKE,
  test: (input) => !LEG_PRESENT.short(input),
  summary: noShortOpenSummary
}

// evaluatePosition
const applicable = RULES.filter((rule) => LEG_PRESENT[RULE_LEG[rule.code]](input))
```

```ts
// src/main/core/position-order.ts
import type { WheelStatus } from './types'

export const NO_SHORT_ORDER_DTE = 0

export interface PositionOrderInput {
  dte: number | null
  status: WheelStatus
  pmcc?: { legs: PmccOrderLegs } | null
}

const hasNoShort = (legs: PmccOrderLegs): boolean => legs.every((leg) => leg.side !== 'SHORT')

function orderDte(item: PositionOrderInput): number | null {
  if (!item.pmcc) return item.dte
  if (item.status === 'ACTIVE' && hasNoShort(item.pmcc.legs)) return NO_SHORT_ORDER_DTE
  return pmccNextDecisionDte(item.pmcc.legs)
}
```

```tsx
// src/renderer/src/components/ManagementQueueRow.tsx
import { RULE_LEG, type RuleLeg } from '../../../main/core/alerts'

const PMCC_LEG_LABEL: Record<RuleLeg, string> = {
  short: 'PMCC · short call',
  leaps: 'PMCC · LEAPS'
}

<PhaseBadge
  phase={item.phase}
  variant="short"
  label={item.phase === 'PMCC_OPEN' ? PMCC_LEG_LABEL[RULE_LEG[item.ruleCode]] : undefined}
/>
```
