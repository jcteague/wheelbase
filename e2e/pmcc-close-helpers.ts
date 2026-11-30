// [US-120] Helpers for closing a PMCC by selling its LEAPS (Linear OPT-26): the launch with the
// story's clock and quotes, the Close Position sheet's locators and inputs, and a straight read of
// the rows the close writes. The sheet takes its default fill date, its DTE and its future bound
// from `pmccTimeline.valuationDate`, which `WHEELBASE_FAKE_NOW` pins, so the story's dates are used
// as they are. Every step drives the UI; no expectations live here.
import { execFileSync } from 'node:child_process'
import type { ElectronApplication, Locator, Page } from 'playwright'
import { CLOSED_SESSION, buildLaunchEnv, getPage, launchElectron } from './assignment-helpers'
import { flatStockQuote, optionSnapshot } from './market-data-fixtures'
import { closePmcc, pickDate, tempDbPath, typeAndBlur } from './pmcc-helpers'

// ── Launch ───────────────────────────────────────────────────────────────────

/** Noon Eastern on the story's close date, 2027-07-19. */
export const JUL_19 = '2027-07-19T16:00:00Z'
/** Noon Eastern on US-109's valuation date, 2027-08-13. */
export const AUG_13 = '2027-08-13T16:00:00Z'

/** The held $85 · 2028-01-21 LEAPS' OCC symbol. */
export const LEAPS_SYMBOL = 'XYZ280121C00085000'

/** What the fake market-data provider quotes: stocks by ticker, options by OCC symbol. */
export type Quotes = { stocks: Record<string, object>; options: Record<string, object> }

const leapsQuote = (bid: string, ask: string, mid: string, delta: string): object =>
  optionSnapshot(bid, ask, mid, {
    greeks: { delta, gamma: '0.0100', theta: '-0.0200', vega: '0.3000', iv: '0.2500' }
  })

/** XYZ at $103.10 and the LEAPS at $23.80 × $24.40, mid $24.10, Δ 0.81. */
export const XYZ_HEALTHY: Quotes = {
  stocks: { XYZ: flatStockQuote('103.10') },
  options: { [LEAPS_SYMBOL]: leapsQuote('23.80', '24.40', '24.10', '0.8100') }
}

/** XYZ broken to $83.10 and the LEAPS at $6.10 × $6.70, mid $6.40, Δ 0.42. */
export const XYZ_BROKEN: Quotes = {
  stocks: { XYZ: flatStockQuote('83.10') },
  options: { [LEAPS_SYMBOL]: leapsQuote('6.10', '6.70', '6.40', '0.4200') }
}

/** XYZ quoted, the LEAPS not. */
export const NO_LEAPS_QUOTE: Quotes = { stocks: { XYZ: flatStockQuote('103.10') }, options: {} }

export type CloseApp = { app: ElectronApplication; page: Page; dbPath: string }

let launched: CloseApp | undefined

/**
 * Launches on a fresh DB with the clock pinned at `fakeNow` (`null` leaves the real clock) and the
 * fake provider quoting `quotes`. No broker is configured: the close is journal-only.
 */
export async function launchClose({
  fakeNow = JUL_19,
  quotes = XYZ_HEALTHY
}: { fakeNow?: string | null; quotes?: Quotes } = {}): Promise<CloseApp> {
  const dbPath = tempDbPath('pmcc-close')
  // A closed session keeps the interval jobs (alert evaluation among them) from racing a test.
  const env: Record<string, string> = {
    ...buildLaunchEnv(dbPath, { marketStatus: CLOSED_SESSION, withoutBrokerCredentials: true }),
    WHEELBASE_MOCK_STOCK_QUOTES: JSON.stringify(quotes.stocks),
    WHEELBASE_MOCK_OPTION_SNAPSHOTS: JSON.stringify(quotes.options)
  }
  if (fakeNow !== null) env.WHEELBASE_FAKE_NOW = fakeNow
  const app = await launchElectron(env)
  launched = { app, page: await getPage(app), dbPath }
  return launched
}

/** Closes the app `launchClose` opened and deletes its DB — register with `afterEach`. */
export async function disposeClose(): Promise<void> {
  if (!launched) return
  await closePmcc(launched.app, launched.dbPath)
  launched = undefined
}

// ── Header action and sheet ──────────────────────────────────────────────────

export const closeButton = (page: Page): Locator => page.getByTestId('close-pmcc-btn')

/** The open Close Position sheet. */
export const closeSheet = (page: Page): Locator =>
  page.getByRole('dialog', { name: 'Close Position', exact: true })

/** Presses `Close Position →` and waits for the sheet. */
export async function openCloseSheet(page: Page): Promise<void> {
  await closeButton(page).click()
  await closeSheet(page).waitFor()
}

/** A sheet button by its exact label (`Confirm Close`, `Cancel`, `Back to positions`). */
export const sheetButton = (page: Page, name: string): Locator =>
  closeSheet(page).getByRole('button', { name, exact: true })

export const confirmButton = (page: Page): Locator => sheetButton(page, 'Confirm Close')

/** Presses `Confirm Close` and waits for the success state. */
export async function confirmClosePosition(page: Page): Promise<void> {
  await confirmButton(page).click()
  await closeSheet(page).getByText('PMCC closed', { exact: true }).waitFor()
}

// ── Inputs ───────────────────────────────────────────────────────────────────

export const SALE_INPUT = '#pmcc-close-sale-price'
export const FILL_DATE_INPUT = '#pmcc-close-leaps-fill-date'
export const FEES_INPUT = '#pmcc-close-leaps-fees'

export const saleInput = (page: Page): Locator => page.locator(SALE_INPUT)

/** The fill-date trigger's text: the picked day. */
export const fillDateText = async (page: Page): Promise<string> =>
  ((await page.locator(FILL_DATE_INPUT).textContent()) ?? '').trim()

export const typeSale = (page: Page, price: string): Promise<void> =>
  typeAndBlur(page, SALE_INPUT, price)

export const typeFees = (page: Page, fees: string): Promise<void> =>
  typeAndBlur(page, FEES_INPUT, fees)

export const pickFillDate = (page: Page, iso: string): Promise<void> =>
  pickDate(page, FILL_DATE_INPUT, iso)

// ── Readers ──────────────────────────────────────────────────────────────────

/** A text's content with its whitespace runs collapsed. */
export async function flatText(locator: Locator): Promise<string> {
  return ((await locator.textContent()) ?? '').replace(/\s+/g, ' ').trim()
}

/** A labelled card body: `Your LEAPS`, `This position`, `Result`. */
export const sheetGroup = (page: Page, name: string): Locator =>
  closeSheet(page).getByRole('group', { name, exact: true })

/** The `Your LEAPS` card's stats, label → value. */
export async function leapsCardStats(page: Page): Promise<Record<string, string>> {
  return sheetGroup(page, 'Your LEAPS').evaluate((group) =>
    Object.fromEntries(
      Array.from(group.querySelectorAll('div.flex-col'), (stat) => {
        const [label, value] = Array.from(stat.children, (el) => (el.textContent ?? '').trim())
        return [label, value]
      })
    )
  )
}

/** The `This position` card: its line and each summary row, label → value. */
export async function positionCard(
  page: Page
): Promise<{ line: string; rows: Record<string, string> }> {
  return sheetGroup(page, 'This position').evaluate((group) => {
    const [line, ...rows] = Array.from(group.children)
    return {
      line: (line.textContent ?? '').trim(),
      rows: Object.fromEntries(
        rows.map((row) => Array.from(row.children, (el) => (el.textContent ?? '').trim()))
      )
    }
  })
}

export const cashLine = (page: Page): Locator => page.getByTestId('close-pmcc-cash-line')

/** The Result card's Final P&L figure, whose class carries its tone. */
export const finalPnlFigure = (page: Page): Locator =>
  sheetGroup(page, 'Result')
    .getByText('Final P&L', { exact: true })
    .locator('xpath=following-sibling::span[1]/span[1]')

/** The `% of basis` beside the Final P&L. */
export const percentOfBasis = (page: Page): Locator =>
  sheetGroup(page, 'Result')
    .getByText('Final P&L', { exact: true })
    .locator('xpath=following-sibling::span[1]/span[2]')

// ── Database ─────────────────────────────────────────────────────────────────

export type LegRow = {
  id: string
  leg_role: string
  action: string
  premium_per_contract: string
  fill_date: string
  fees: string
}

export type PositionRow = { phase: string; status: string; closed_date: string | null }

export type SnapshotRow = {
  basis_per_share: string
  final_pnl: string | null
  trigger_event: string
}

function query<T>(dbPath: string, sql: string): T[] {
  const output = execFileSync('sqlite3', ['-json', dbPath, sql], { encoding: 'utf8' })
  // `sqlite3 -json` prints nothing at all, not `[]`, for an empty result.
  return output.trim() === '' ? [] : (JSON.parse(output) as T[])
}

/** The position's row, its legs and its snapshots (oldest first), straight from SQLite. */
export function dbRows(
  dbPath: string,
  positionId: string
): { position: PositionRow; legs: LegRow[]; snapshots: SnapshotRow[] } {
  const id = positionId.replace(/'/g, "''")
  const [position] = query<PositionRow>(
    dbPath,
    `SELECT phase, status, closed_date FROM positions WHERE id = '${id}';`
  )
  return {
    position,
    legs: query<LegRow>(
      dbPath,
      `SELECT id, leg_role, action, premium_per_contract, fill_date, fees FROM legs
       WHERE position_id = '${id}' ORDER BY rowid;`
    ),
    snapshots: query<SnapshotRow>(
      dbPath,
      `SELECT basis_per_share, final_pnl, trigger_event FROM cost_basis_snapshots
       WHERE position_id = '${id}' ORDER BY rowid;`
    )
  }
}
