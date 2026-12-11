// [US-126] The AAPL wheel chain of plans/us-126/data-model.md § 5.6, recorded through the real
// services with the clock pinned to each step's recording time, so every snapshot_at clock time
// is a literal.

import type Database from 'better-sqlite3'
import { vi } from 'vitest'
import { assignCspPosition } from '../assign-csp-position'
import { openCoveredCallPosition } from '../open-covered-call-position'
import { createPosition } from '../positions'

/** When each of the chain's first three steps was recorded (local time). */
export interface AaplWheelRecordedAt {
  cspOpen: Date
  assign: Date
  ccOpen: Date
}

/**
 * Rows 1-3 of § 5.6: a $180 · 2027-03-19 put sold at $3.50 on 2027-03-01, assigned 2027-03-19,
 * and a $182 · 2027-04-16 call sold at $2.30 on 2027-03-22. Basis $174.20 / share, premium
 * $580.00. Leaves the clock at `recordedAt.ccOpen`. Returns the position id.
 */
export function recordAaplWheelThroughCcOpen(
  db: Database.Database,
  recordedAt: AaplWheelRecordedAt
): string {
  vi.setSystemTime(recordedAt.cspOpen)
  const positionId = createPosition(
    db,
    {
      ticker: 'AAPL',
      strike: 180,
      expiration: '2027-03-19',
      contracts: 1,
      premiumPerContract: 3.5,
      fillDate: '2027-03-01'
    },
    { today: '2027-03-01' }
  ).position.id

  vi.setSystemTime(recordedAt.assign)
  assignCspPosition(db, positionId, { positionId, assignmentDate: '2027-03-19' })

  vi.setSystemTime(recordedAt.ccOpen)
  openCoveredCallPosition(
    db,
    positionId,
    {
      positionId,
      strike: 182,
      expiration: '2027-04-16',
      contracts: 1,
      premiumPerContract: 2.3,
      fillDate: '2027-03-22'
    },
    { today: '2027-03-22' }
  )
  return positionId
}
