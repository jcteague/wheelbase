// [US-126] Raw cost_basis_snapshots rows for the read tests: each row carries an explicit
// snapshot_at, so a test chooses the recording (insertion) order and the stamped time apart.

import type Database from 'better-sqlite3'
import { randomUUID } from 'node:crypto'
import { insertPosition } from '../position-rows'

/** A wheel position row in HOLDING_SHARES with no legs or snapshots. Returns its id. */
export function insertBareWheel(db: Database.Database, openedDate: string): string {
  return insertPosition(db, {
    id: randomUUID(),
    ticker: 'AAPL',
    strategyType: 'WHEEL',
    phase: 'HOLDING_SHARES',
    openedDate,
    accountId: null,
    notes: null,
    thesis: null,
    now: `${openedDate}T12:00:00.000Z`
  }).id
}

export interface RawSnapshotRow {
  snapshotAt: string
  basisPerShare: string
  totalPremiumCollected: string
  triggerEvent?: string
  finalPnl?: string | null
  createdAt?: string
}

/** Inserts `rows` for `positionId` in array order (array order = recording order). Returns their ids. */
export function insertSnapshotRows(
  db: Database.Database,
  positionId: string,
  rows: RawSnapshotRow[]
): string[] {
  const insert = db.prepare(
    `INSERT INTO cost_basis_snapshots
       (id, position_id, basis_per_share, total_premium_collected, final_pnl, trigger_event,
        snapshot_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  )
  return rows.map((row) => {
    const id = randomUUID()
    insert.run(
      id,
      positionId,
      row.basisPerShare,
      row.totalPremiumCollected,
      row.finalPnl ?? null,
      row.triggerEvent ?? 'UNKNOWN',
      row.snapshotAt,
      row.createdAt ?? row.snapshotAt
    )
    return id
  })
}
