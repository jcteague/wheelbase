// [US-126] One definition of snapshot order for every read of cost_basis_snapshots.
//
// The current snapshot is the most recently recorded row (highest rowid): rows are only ever
// appended, so rowid order is recording order, and a leg dated before one already recorded still
// becomes the current basis. snapshot_at orders nothing within a day: its time part is the
// wall-clock time of recording, not of the trade.

/** The current snapshot of `p.id`: the most recently recorded row. */
export function latestSnapshotSubquery(): string {
  return `SELECT id FROM cost_basis_snapshots
    WHERE position_id = p.id
    ORDER BY rowid DESC
    LIMIT 1`
}

/**
 * History order: trade date, then recording order. The first ten characters of snapshot_at are
 * the trade date makeSnapshotAt wrote literally (not an instant), so no time-zone conversion applies.
 */
export const SNAPSHOT_HISTORY_ORDER = 'ORDER BY substr(snapshot_at, 1, 10) ASC, rowid ASC'
