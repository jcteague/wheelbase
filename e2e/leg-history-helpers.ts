// Readers for the wheel position's leg history table (the `Cost basis & history` drawer), shared
// by the US-11 leg-chain spec and US-126's backdated-leg spec.
import type { Locator, Page } from 'playwright'

export function normalize(text: string | null): string {
  return (text ?? '').replace(/\s+/g, ' ').trim()
}

/** Column of the `Running Basis / Share` cell in a leg row. */
export const RUNNING_BASIS_COLUMN = 7

export async function getLegHistoryTable(page: Page): Promise<Locator> {
  // Cost basis & history drawer is collapsed by default when an active leg is present
  const drawerBtn = page.locator('button:has-text("Cost basis & history")')
  const expanded = await drawerBtn.getAttribute('aria-expanded')
  if (expanded !== 'true') {
    await drawerBtn.click()
  }
  await page.waitForSelector('text=Running Basis / Share')
  return page
    .locator('table')
    .filter({ has: page.locator('text=Running Basis / Share') })
    .first()
}

/**
 * The first leg row whose role cell contains `roleLabel`; with `exact`, the row whose role cell
 * reads exactly `roleLabel` (so `Roll` finds the ROLL_TO row, not `Roll From` or `Roll #1`).
 */
export async function getLegHistoryRowByRole(
  page: Page,
  roleLabel: string,
  { exact = false }: { exact?: boolean } = {}
): Promise<Locator> {
  const table = await getLegHistoryTable(page)
  const rows = table.locator('tbody tr')
  const count = await rows.count()

  for (let index = 0; index < count; index += 1) {
    const row = rows.nth(index)
    const roleText = normalize(await row.locator('td').nth(0).textContent())

    if (exact ? roleText === roleLabel : roleText.includes(roleLabel)) {
      return row
    }
  }

  throw new Error(`Could not find leg history row for role: ${roleLabel}`)
}

export async function getCellText(row: Locator, columnIndex: number): Promise<string> {
  return normalize(await row.locator('td').nth(columnIndex).textContent())
}
