# ADR: `appendPmccSnapshot` is the one writer, called inside the caller's transaction

<!-- generated:from us-103,us-120,us-111 -->

## Decision

`src/main/services/pmcc-ledger.ts` exports `appendPmccSnapshot(db, positionId, { triggerEvent, eventDate, now, finalPnl? }) → { ledger, snapshot }`. It is the only code that writes a PMCC `cost_basis_snapshots` row.

- **What it does:**
  1. Reads every leg of the position through the shared `readLegs`.
  2. Builds contributions and runs `calculatePmccLedger`.
  3. Inserts one snapshot with these columns:
     - `basis_per_share = ledger.basisPerShare`
     - `total_premium_collected = ledger.shortCreditsTotal`
     - `final_pnl = NULL`, or the caller's `finalPnl` for a terminal trigger (US-120)
     - `snapshot_at = makeSnapshotAt(eventDate)`
     - `created_at = now`
  4. Returns the ledger and the snapshot.
- **It opens no transaction.** A consumer inserts its leg(s) and calls the writer inside its own `db.transaction(...)`, so a throw anywhere rolls back the leg and the snapshot together.
- **It is generic over the trigger event.** `snapshot` narrows to `CostBasisSnapshotRecord & { triggerEvent: T; finalPnl: … }`.
- **A terminal trigger carries the final P&L (US-120).** `PmccTerminalTriggerEvent` (`src/main/schemas.ts`) names the triggers that close a PMCC: `PMCC_LEAPS_CLOSED` (US-120) and `PMCC_ASSIGNMENT_CLOSED` (US-111). A lookup table over `PmccTriggerEvent`, `PmccFinalPnlByTrigger`, types both ends per trigger: for a terminal trigger the options require `finalPnl: string` and the result's `finalPnl` is `string`; for every other trigger `finalPnl` is forbidden and the result's is `null`. An implementation overload typed for the whole union builds the row with no cast. The existing callers compile unchanged. US-111 widened `PmccTerminalTriggerEvent` without changing the writer.
- It throws `PMCC position <id> has no LEAPS leg` when the ledger is `null`. That guard exists to type `ledger` as non-null and is not test-driven.
- **`createPmccPosition` now calls it** with `triggerEvent: 'PMCC_OPEN'` and `eventDate: long.fillDate`, after it inserts its two legs. The row written is the same as before ([pmcc-opening-snapshot-ledger-convention](./pmcc-opening-snapshot-ledger-convention.md)). Its local basis, premium and `snapshot_at` arithmetic and its inline INSERT are gone. `openingDebit` is still computed for the response and the INFO log.

- **`closePmccPosition` (US-120)** calls it last in its transaction, after inserting the `LEAPS_CLOSE` leg and closing the `positions` row, with `triggerEvent: 'PMCC_LEAPS_CLOSED'`, `eventDate` = the fill date and `finalPnl` from `settlePmccClose`. The ledger skips the sale, so the terminal row's `basis_per_share` equals the basis before the sale.
- **`assignPmccShortPosition` (US-111)** calls it last in its transaction, after inserting `SHORT_CALL_ASSIGNED` and the settlement legs (and, for a closing settlement, closing the `positions` row). The trigger comes from `PMCC_ASSIGNMENT_SETTLEMENT`. Exercise and sell and cover write `PMCC_ASSIGNMENT_CLOSED` with `finalPnl` = the settlement's realized P&L. Cover and keep writes `PMCC_SHORT_ASSIGNED` with no `finalPnl`, at the basis the cover raised. `eventDate` is the closing date (`pmccClosingDate`).

## Context / Why

- The story requires the recalculation to run "inside the same service-layer SQLite transaction as the leg event that triggered it, so a failed event leaves neither a leg nor a snapshot."
- With a single writer, US-104/105/111/115/119/120 cannot restate the formula or the column mapping. They pass a `PmccTriggerEvent` and nothing else, plus the final P&L for a terminal trigger.
- Writing the terminal snapshot last (US-120) lets the storage-failure test fail the transaction's last write with a `RAISE(ABORT)` trigger, so a passing "no leg, still open" proves the whole close rolled back ([storage-failure-e2e-via-sqlite-trigger](./storage-failure-e2e-via-sqlite-trigger.md)).
- better-sqlite3 is synchronous and uses one connection, so re-reading legs inside the transaction sees the leg that was just inserted.

## Alternatives considered

- **Pass the new leg(s) in memory and merge them with the prior ledger.** Rejected: two code paths for the same number.
- **Let the writer own the transaction.** Rejected: it nests a savepoint the consumer did not ask for and hides the atomicity contract.
- **A hand-written terminal `INSERT` in the close service, as US-4 does for the wheel** (US-120). Rejected: a second PMCC writer.

## Consequences

- Snapshots stay append-only ([append-only-cost-basis-snapshots](./append-only-cost-basis-snapshots.md)) and are now the audit chain, not what the screen displays ([pmcc-ledger-recomputed-from-legs](./pmcc-ledger-recomputed-from-legs.md)).
- The writer logs INFO `pmcc_basis_recalculated` and DEBUG `pmcc_snapshot_insert`.
- The e2e seam calls this same writer ([dev-only-pmcc-leg-event-ipc](./dev-only-pmcc-leg-event-ipc.md)).

## Sources

- [extract: us-103](../../.extracts/us-103.md)
- [extract: us-120](../../.extracts/us-120.md)
- [extract: us-111](../../.extracts/us-111.md)
- [feature: us-103-pmcc-cost-basis](../../features/us-103-pmcc-cost-basis.md)
- [feature: us-120-close-pmcc-position](../../features/us-120-close-pmcc-position.md)
- [feature: us-111-pmcc-short-call-assignment](../../features/us-111-pmcc-short-call-assignment.md)
<!-- /generated -->
