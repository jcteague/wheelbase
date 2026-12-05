// [US-126] The shared "current snapshot" subquery reads through the snapshots index: one SEARCH on
// position_id, no scan of the table (plans/us-126/research.md, "No migration or new index").

import { describe, expect, it } from 'vitest'
import { makeTestDb } from '../test-utils'
import { latestSnapshotSubquery } from './snapshot-order-sql'

describe('latestSnapshotSubquery', () => {
  it('searches cost_basis_snapshots through idx_snapshots_position_at and never scans it', () => {
    const db = makeTestDb()

    const plan = db
      .prepare(
        `EXPLAIN QUERY PLAN SELECT p.id, (${latestSnapshotSubquery()}) FROM positions p WHERE p.id = ?`
      )
      .all('any-id') as Array<{ detail: string }>
    const details = plan.map((row) => row.detail)

    expect(details).toContainEqual(
      expect.stringMatching(
        /^SEARCH cost_basis_snapshots USING INDEX idx_snapshots_position_at \(position_id=\?\)/
      )
    )
    expect(details.filter((detail) => detail.startsWith('SCAN cost_basis_snapshots'))).toEqual([])
  })
})
