// [US-126] Helpers for the backdated-leg spec (Linear OPT-31): set the clock time a snapshot was
// recorded at, and read the position's current snapshot and list item over IPC. No expectations
// live here.
import type { Page } from 'playwright'
import { execFileSync } from 'node:child_process'
import { sqlite } from './pmcc-helpers'

/**
 * Rewrites the time part of `positionId`'s `triggerEvent` snapshot to `hhmm` (`'18:00'`), as if
 * it had been recorded at that time of day. The trade date (the first ten characters), the row's
 * recording order and its legs stay as recorded. The only place e2e edits `snapshot_at`.
 */
export function setRecordedTime(
  dbPath: string,
  positionId: string,
  triggerEvent: string,
  hhmm: string
): void {
  if (!/^\d{2}:\d{2}$/.test(hhmm)) throw new Error(`setRecordedTime: bad time ${hhmm}`)
  const id = positionId.replace(/'/g, "''")
  const trigger = triggerEvent.replace(/'/g, "''")
  const where = `position_id = '${id}' AND trigger_event = '${trigger}'`
  const [{ n }] = JSON.parse(
    execFileSync('sqlite3', [
      '-json',
      dbPath,
      `SELECT count(*) AS n FROM cost_basis_snapshots WHERE ${where};`
    ]).toString()
  ) as Array<{ n: number }>
  if (n !== 1) throw new Error(`setRecordedTime: ${n} ${triggerEvent} snapshots, expected 1`)
  sqlite(
    dbPath,
    `UPDATE cost_basis_snapshots
     SET snapshot_at = substr(snapshot_at, 1, 10) || 'T${hhmm}:00.000Z'
     WHERE ${where};`
  )
}

type PositionDetail = Extract<Awaited<ReturnType<typeof window.api.getPosition>>, { ok: true }>
type ListItem = Awaited<ReturnType<typeof window.api.listPositions>>[number]

/** The position's current cost-basis snapshot, as `positions:get` returns it. */
export async function currentSnapshot(
  page: Page,
  positionId: string
): Promise<NonNullable<PositionDetail['costBasisSnapshot']>> {
  const result = await page.evaluate((id) => window.api.getPosition(id), positionId)
  if (!result.ok) throw new Error(`getPosition failed: ${JSON.stringify(result)}`)
  if (!result.costBasisSnapshot) throw new Error(`position ${positionId} has no snapshot`)
  return result.costBasisSnapshot
}

/** The position's item in `positions:list`. */
export async function listItem(page: Page, positionId: string): Promise<ListItem> {
  const items = await page.evaluate(() => window.api.listPositions())
  const item = items.find((position) => position.id === positionId)
  if (!item) throw new Error(`position ${positionId} is not listed`)
  return item
}
