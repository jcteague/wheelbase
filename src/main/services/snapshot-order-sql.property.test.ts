// [US-126] Order agreement: when snapshots are recorded in date order (strictly increasing
// snapshot_at, inserted in that order), the recording-order reads give the same answer the old
// snapshot_at order gave. Oracle: a plain ORDER BY snapshot_at query run here.

import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { orderedDays } from '../core/test-fixtures/arbitraries'
import { makeTestDb } from '../test-utils'
import { getPosition } from './get-position'
import { insertBareWheel, insertSnapshotRows } from './test-fixtures/snapshot-rows'

const MINUTES_PER_DAY = 24 * 60

/** `count` strictly increasing minutes of the day. */
const increasingMinutes = (count: number): fc.Arbitrary<number[]> =>
  fc
    .uniqueArray(fc.integer({ min: 0, max: MINUTES_PER_DAY - 1 }), {
      minLength: count,
      maxLength: count
    })
    .map((minutes) => [...minutes].sort((a, b) => a - b))

const clock = (minute: number): string =>
  `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`

/** Strictly increasing snapshot_at values: non-decreasing days, each with a later clock time. */
const inOrderStamps = fc
  .integer({ min: 1, max: 6 })
  .chain((count) => fc.tuple(orderedDays(count), increasingMinutes(count)))
  .map(([days, minutes]) => days.map((day, i) => `${day}T${clock(minutes[i])}:00.000Z`))

describe('snapshot order — property', () => {
  it('reads the last-recorded row as current and history in recording order, as snapshot_at order does', () => {
    fc.assert(
      fc.property(inOrderStamps, (stamps) => {
        const db = makeTestDb()
        const positionId = insertBareWheel(db, '2027-01-01')
        const ids = insertSnapshotRows(
          db,
          positionId,
          stamps.map((snapshotAt, i) => ({
            snapshotAt,
            basisPerShare: `${100 + i}.0000`,
            totalPremiumCollected: `${i}.0000`
          }))
        )
        const oracle = (
          db
            .prepare(
              'SELECT id FROM cost_basis_snapshots WHERE position_id = ? ORDER BY snapshot_at ASC'
            )
            .all(positionId) as Array<{ id: string }>
        ).map((row) => row.id)

        const detail = getPosition(db, positionId)!

        expect(detail.costBasisSnapshot!.id).toBe(ids[ids.length - 1])
        expect(detail.allSnapshots.map((s) => s.id)).toEqual(ids)
        expect(oracle).toEqual(ids)
      })
    )
  })
})
