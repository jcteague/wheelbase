# Contract: positions:assign-pmcc-short

## Purpose

Records how the trader settled the assignment of a PMCC's open short call, in one transaction:
writes the short's `SHORT_CALL_ASSIGNED` leg and the settlement's legs, and either closes the
position (`EXERCISE`, `SELL_AND_COVER`: `PMCC_CLOSED`, terminal snapshot with `final_pnl`) or
keeps it open with no short call (`COVER_AND_KEEP`: a basis snapshot after the cover debit).
Journal only — no broker order is placed. Allowed only on a `PMCC_OPEN` position with an open
short call (including one past its expiration whose outcome is unrecorded).

## Request

```typescript
// AssignPmccShortPayloadSchema in src/main/schemas.ts — z.discriminatedUnion('settlement', …)
type AssignPmccShortPayload =
  | {
      positionId: string // PositionIdSchema (UUID)
      settlement: 'EXERCISE'
      assignmentDate?: string // IsoDateSchema; default min(short expiration, today)
      leapsFees?: number // default 0; on the LEAPS_EXERCISED leg
    }
  | {
      positionId: string
      settlement: 'SELL_AND_COVER'
      assignmentDate?: string
      settlementDate?: string // default = assignmentDate
      salePricePerShare: number // the LEAPS fill; > 0 checked by the engine
      sharePricePerShare: number // the share fill; > 0 checked by the engine
      leapsFees?: number
      shareFees?: number
    }
  | {
      positionId: string
      settlement: 'COVER_AND_KEEP'
      assignmentDate?: string
      settlementDate?: string
      sharePricePerShare: number
      shareFees?: number // recorded on the SHORT_CALL_ASSIGNED leg (enters the basis)
    }
```

Money crosses as numbers and is money4'd in the service; every positivity, non-negativity and
date rule is the engine's (`pmccAssignmentIssues`). Zod only checks shape.

Registered with `registerParsedPositionHandler(db, 'positions:assign-pmcc-short',
'positions_assign_pmcc_short_unhandled_error', AssignPmccShortPayloadSchema, (db, id, payload) =>
assignPmccShortPosition(db, id, payload, { today: etDateOf(getCurrentDate()) }))` — thin: one
parse, one service call, inside `handleIpcCall`.

Preload: `window.api.assignPmccShort(payload: AssignPmccShortPayload): Promise<IpcAssignPmccShortResult>`
(`src/preload/index.ts`, `src/preload/index.d.ts`).

## Response (success)

```typescript
// AssignPmccShortPositionResult in src/main/schemas.ts
type AssignPmccShortPositionResult = {
  ok: true
  assignedLeg: LegRecord /* SHORT_CALL_ASSIGNED */
} & (
  | {
      settlement: 'EXERCISE' | 'SELL_AND_COVER'
      position: {
        id: string
        ticker: string
        phase: 'PMCC_CLOSED'
        status: 'CLOSED'
        closedDate: string
      }
      settlementLegs: LegRecord[] // EXERCISE: [LEAPS_EXERCISED]; SELL_AND_COVER: [LEAPS_CLOSE, ASSIGNMENT_COVER]
      costBasisSnapshot: CostBasisSnapshotRecord & {
        triggerEvent: 'PMCC_ASSIGNMENT_CLOSED'
        finalPnl: string
      }
      figures: Extract<
        PmccAssignmentSettlementResult,
        { settlement: 'EXERCISE' | 'SELL_AND_COVER' }
      >
      ledger: PmccLedgerResult // the basis settled against (unchanged by the assignment)
    }
  | {
      settlement: 'COVER_AND_KEEP'
      position: {
        id: string
        ticker: string
        phase: 'PMCC_OPEN'
        status: 'ACTIVE'
        closedDate: null
      }
      settlementLegs: LegRecord[] // [ASSIGNMENT_COVER]
      costBasisSnapshot: CostBasisSnapshotRecord & {
        triggerEvent: 'PMCC_SHORT_ASSIGNED'
        finalPnl: null
      }
      figures: Extract<PmccAssignmentSettlementResult, { settlement: 'COVER_AND_KEEP' }>
      ledgerBefore: PmccLedgerResult
      ledger: PmccLedgerResult // after the cover debit
    }
)
```

XYZ examples (fees 0):

- `EXERCISE` (assignment 2027-08-20): `position.closedDate '2027-08-20'`,
  `figures.settlementCash '3300.0000'`, `figures.realizedPnl '2645.0000'`,
  `figures.extrinsicForfeited null` (the service has no quote), `costBasisSnapshot.finalPnl '2645.0000'`,
  `costBasisSnapshot.basisPerShare '6.5500'`; legs `SHORT_CALL_ASSIGNED ASSIGN 0.0000`,
  `LEAPS_EXERCISED EXERCISE fill_price 85.0000`.
- `SELL_AND_COVER` (37.20 / 121.40 on 2027-08-23): `position.closedDate '2027-08-23'`,
  `figures.settlementCash '3380.0000'`, `figures.realizedPnl '2725.0000'`,
  `figures.extrinsicCaptured '80.0000'`, `costBasisSnapshot.finalPnl '2725.0000'`.
- `COVER_AND_KEEP` (121.40 on 2027-08-23): `figures.coverPerShare '3.4000'`,
  `figures.coverCost '340.0000'`, `ledger.basisPerShare '9.9500'`,
  `ledger.effectiveShareCost '94.9500'`, `assignedLeg.action 'BUY'`,
  `assignedLeg.premiumPerContract '3.4000'`, `costBasisSnapshot.basisPerShare '9.9500'`.

Logging: INFO `pmcc_assignment_recorded` with `{ positionId, ticker, settlement, assignmentDate,
closingDate, realizedPnl | coverPerShare }`; INFO `pmcc_assignment_rejected` with
`{ positionId, field, code }` (via `logPmccRollRejection`); DEBUG for the parsed payload, the
settlement arithmetic and each transaction checkpoint.

## Error codes

| field                                      | code                                             | message                                                                                           | when                                                                                   |
| ------------------------------------------ | ------------------------------------------------ | ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `positionId`                               | `invalid_format`                                 | Zod's message                                                                                     | not a UUID                                                                             |
| `settlement`                               | `invalid_union` (Zod v4's discriminator failure) | Zod's message                                                                                     | missing or not one of the three                                                        |
| `salePricePerShare` / `sharePricePerShare` | `invalid_type`                                   | Zod's message                                                                                     | missing or not a number where the member requires it                                   |
| `assignmentDate` / `settlementDate`        | `invalid_format`                                 | Zod's message                                                                                     | not `YYYY-MM-DD`                                                                       |
| `__root__`                                 | `not_found`                                      | `Position not found`                                                                              | no such position                                                                       |
| `__phase__`                                | `invalid_phase`                                  | `Position is not in PMCC_OPEN phase`                                                              | a wheel, or a PMCC already `PMCC_CLOSED`                                               |
| `__root__`                                 | `no_active_leg`                                  | `Position has no active leg`                                                                      | PMCC with no LEAPS (`requirePmccOpenLegs`)                                             |
| `__root__`                                 | `no_open_short_call`                             | `This PMCC has no open short call to assign.`                                                     | only the LEAPS is open                                                                 |
| `assignmentDate`                           | `assignment_before_open`                         | `Assignment date cannot be before the short call was sold (2027-07-23)`                           | < the short's fill date                                                                |
| `assignmentDate`                           | `cannot_be_future`                               | `Assignment date cannot be in the future`                                                         | > today (New York); checked before the expiration rule                                 |
| `assignmentDate`                           | `assignment_after_expiration`                    | `Assignment date cannot be after the expiration (2027-08-20)`                                     | > the short's expiration                                                               |
| `settlementDate`                           | `before_assignment`                              | `Settlement date cannot be before the assignment date`                                            | `SELL_AND_COVER` / `COVER_AND_KEEP`; < assignment date                                 |
| `settlementDate`                           | `cannot_be_future`                               | `Settlement date cannot be in the future`                                                         | `SELL_AND_COVER` / `COVER_AND_KEEP`; > today                                           |
| `settlementDate`                           | `before_last_trade`                              | `Settlement date cannot be before the last recorded trade (YYYY-MM-DD)`                           | `SELL_AND_COVER` / `COVER_AND_KEEP`; < latest leg fill date                            |
| `assignmentDate`                           | `before_last_trade`                              | `Assignment date cannot be before the last recorded trade (YYYY-MM-DD)`                           | `EXERCISE`; < latest leg fill date                                                     |
| `salePricePerShare`                        | `must_be_positive`                               | `LEAPS sale price must be greater than zero`                                                      | `SELL_AND_COVER`; ≤ 0                                                                  |
| `sharePricePerShare`                       | `must_be_positive`                               | `Share purchase price must be greater than zero`                                                  | `SELL_AND_COVER` / `COVER_AND_KEEP`; ≤ 0                                               |
| `leapsFees`                                | `must_be_non_negative`                           | `Fees cannot be negative.`                                                                        | < 0                                                                                    |
| `shareFees`                                | `must_be_non_negative`                           | `Fees cannot be negative.`                                                                        | < 0                                                                                    |
| `settlement`                               | `leaps_cannot_cover`                             | `1 LEAPS contract cannot deliver 200 shares — sell and cover, or cover from the market`           | `EXERCISE`; LEAPS contracts < short contracts (plural form for > 1 contract)           |
| `settlement`                               | `exercise_leaves_leaps_open`                     | `Exercising 1 of 2 LEAPS contracts would leave 1 open — sell and cover, or cover from the market` | `EXERCISE`; LEAPS contracts > short contracts                                          |
| `__root__`                                 | `internal_error`                                 | `An unexpected error occurred`                                                                    | any other throw (e.g. a storage failure); the transaction rolled back, nothing written |

Every rejection leaves the database unchanged: no leg, no snapshot, position still `PMCC_OPEN` /
`ACTIVE` with `closed_date NULL`, the short still open, basis still $6.55. The renderer shows
`Could not record the assignment. Your entries are preserved. Try again.` for `internal_error`
(via `useRollSheetSubmit`'s save-failed message).

## Source

- Handler: `src/main/ipc/positions.ts`
- Service: `assignPmccShortPosition` in `src/main/services/assign-pmcc-short-position.ts`
- Engines: `assignPmccShort` (`src/main/core/lifecycle.ts`), `pmccAssignmentIssues` /
  `pmccClosingDate` / `NO_OPEN_SHORT_TO_ASSIGN` (`src/main/core/pmcc-rules.ts`),
  `settlePmccAssignment` (`src/main/core/costbasis.ts`), `projectPmccLedger`,
  `extendCycleNet` (`src/main/core/pmcc-cycle.ts`)
- Snapshot: `appendPmccSnapshot` (`src/main/services/pmcc-ledger.ts`)
- Context: `loadPmccRollContext`, `logPmccRollRejection` (`src/main/services/pmcc-roll-record.ts`); `latestFillDate` (`pmcc-rules.ts`)
