// [US-111] Helpers for recording a PMCC short call's assignment (Linear OPT-19): the launch with
// the story's clock and quotes, the Record Assignment sheet's locators and inputs, its readers and
// a straight read of the rows the assignment writes. The launch reuses US-120's `launchClose`
// (journal-only, closed session, `WHEELBASE_FAKE_NOW` pinned). Every step drives the UI; no
// expectations live here.
import { execFileSync } from 'node:child_process'
import type { Locator, Page } from 'playwright'
import { flatStockQuote, optionSnapshot } from './market-data-fixtures'
import {
  LEAPS_SYMBOL,
  type CloseApp,
  type Quotes,
  disposeClose,
  flatText,
  launchClose
} from './pmcc-close-helpers'
import { pickDate, typeAndBlur } from './pmcc-helpers'
import { describedError } from './pmcc-retire-helpers'

// ── Launch ───────────────────────────────────────────────────────────────────

/** Noon Eastern on the story's today, 2027-08-24: cycle 9's $118 short expired four days ago. */
export const AUG_24 = '2027-08-24T16:00:00Z'
/** Noon Eastern on 2027-08-23, the layout scenario's day (the LEAPS at 151 DTE). */
export const AUG_23 = '2027-08-23T16:00:00Z'

/** XYZ at $121.40 and the $85 · 2028-01-21 LEAPS at $37.00 × $37.40, mid $37.20. */
export const XYZ_ASSIGNED: Quotes = {
  stocks: { XYZ: flatStockQuote('121.40') },
  options: { [LEAPS_SYMBOL]: optionSnapshot('37.00', '37.40', '37.20') }
}

/** DGL at $99.40 and no quote for its LEAPS. */
export const DGL_LOSS: Quotes = { stocks: { DGL: flatStockQuote('99.40') }, options: {} }

/** Launches on a fresh DB at `fakeNow` (`null` leaves the real clock) quoting `quotes`. */
export const launchAssignment = ({
  fakeNow = AUG_24,
  quotes = XYZ_ASSIGNED
}: { fakeNow?: string | null; quotes?: Quotes } = {}): Promise<CloseApp> =>
  launchClose({ fakeNow, quotes })

/** Closes the app `launchAssignment` opened and deletes its DB — register with `afterEach`. */
export const disposeAssignment = disposeClose

// ── Header action and sheet ──────────────────────────────────────────────────

export const assignmentButton = (page: Page): Locator =>
  page.getByTestId('record-pmcc-assignment-btn')

/** The open Record Assignment sheet. */
export const assignmentSheet = (page: Page): Locator =>
  page.getByRole('dialog', { name: 'Record Assignment', exact: true })

/** Presses `Record Assignment →` and waits for the sheet. */
export async function openAssignmentSheet(page: Page): Promise<void> {
  await assignmentButton(page).click()
  await assignmentSheet(page).getByTestId('pmcc-assignment-sheet').waitFor()
}

/** A sheet button by its exact label (`Confirm Assignment`, `Cancel`, `Back to positions`). */
export const sheetButton = (page: Page, name: string): Locator =>
  assignmentSheet(page).getByRole('button', { name, exact: true })

export const confirmButton = (page: Page): Locator => sheetButton(page, 'Confirm Assignment')

/** The success title each settlement family lands on. */
export const CLOSED_TITLE = 'PMCC closed'
export const COVERED_TITLE = 'Short call covered'

/** Presses `Confirm Assignment` and waits for the success state titled `title`. */
export async function confirmAssignment(page: Page, title: string): Promise<void> {
  await confirmButton(page).click()
  await assignmentSheet(page).getByText(title, { exact: true }).waitFor()
}

// ── Settlement and inputs ────────────────────────────────────────────────────

export const EXERCISE = 'Exercise the LEAPS'
export const SELL_AND_COVER = 'Sell the LEAPS and buy shares to deliver'
export const COVER_AND_KEEP = 'Buy shares to deliver, keep the LEAPS'

/** A settlement's radio, by its exact label. */
export const settlementRadio = (page: Page, label: string): Locator =>
  assignmentSheet(page).getByRole('radio', { name: label, exact: true })

export async function pickSettlement(page: Page, label: string): Promise<void> {
  await settlementRadio(page, label).check()
}

/** The settlement radio group's labels, in order. */
export async function settlementLabels(page: Page): Promise<string[]> {
  return assignmentSheet(page)
    .getByRole('radio')
    .evaluateAll((radios) =>
      radios.map((radio) => {
        const id = radio.getAttribute('aria-labelledby') ?? ''
        return (document.getElementById(id)?.textContent ?? '').trim()
      })
    )
}

/** The label of the checked settlement. */
export async function checkedSettlement(page: Page): Promise<string> {
  const labels = await settlementLabels(page)
  const checked = await assignmentSheet(page)
    .getByRole('radio')
    .evaluateAll((radios) => radios.map((radio) => (radio as HTMLInputElement).checked))
  return labels[checked.indexOf(true)] ?? ''
}

/** The notes a settlement's radio is described by, in order. */
export async function settlementNotes(page: Page, label: string): Promise<string[]> {
  return settlementRadio(page, label).evaluate((radio) =>
    (radio.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .filter(Boolean)
      .map((id) => (document.getElementById(id)?.textContent ?? '').trim())
  )
}

/** The inline error beside the settlement group (`''` when none). */
export async function settlementError(page: Page): Promise<string> {
  const group = assignmentSheet(page).getByRole('radiogroup')
  const describedBy = await group.getAttribute('aria-describedby')
  if (!describedBy) return ''
  return flatText(page.locator(`[id="${describedBy}"]`))
}

export const ASSIGNMENT_DATE_INPUT = '#pmcc-assignment-date'
export const SETTLEMENT_DATE_INPUT = '#pmcc-assignment-settlement-date'
export const SALE_INPUT = '#pmcc-assignment-sale-price'
export const SHARE_INPUT = '#pmcc-assignment-share-price'

export const typeSalePrice = (page: Page, price: string): Promise<void> =>
  typeAndBlur(page, SALE_INPUT, price)

export const typeSharePrice = (page: Page, price: string): Promise<void> =>
  typeAndBlur(page, SHARE_INPUT, price)

export const pickAssignmentDate = (page: Page, iso: string): Promise<void> =>
  pickDate(page, ASSIGNMENT_DATE_INPUT, iso)

export const pickSettlementDate = (page: Page, iso: string): Promise<void> =>
  pickDate(page, SETTLEMENT_DATE_INPUT, iso)

/** A date picker's trigger text: the picked day. */
export const dateText = (page: Page, selector: string): Promise<string> =>
  flatText(page.locator(selector))

/** The inline error `Field` shows for an input, read through its `aria-describedby`. */
export const inputError = (page: Page, selector: string): Promise<string> =>
  describedError(page, selector)

// ── Readers ──────────────────────────────────────────────────────────────────

/** A labelled card body: `Assigned short call`, `Your LEAPS`, `Result`. */
export const sheetGroup = (page: Page, name: string): Locator =>
  assignmentSheet(page).getByRole('group', { name, exact: true })

/** A card's stats, label → value, and its trailing line (the delivery or value line). */
export async function cardStats(
  page: Page,
  name: 'Assigned short call' | 'Your LEAPS'
): Promise<{ stats: Record<string, string>; line: string | null }> {
  return sheetGroup(page, name).evaluate((group) => {
    const text = (el: Element): string => (el.textContent ?? '').trim()
    const stats = Object.fromEntries(
      Array.from(group.querySelectorAll('div.flex-col'), (stat) => Array.from(stat.children, text))
    )
    const last = group.lastElementChild
    return { stats, line: last && last !== group.firstElementChild ? text(last) : null }
  })
}

export const cashLine = (page: Page): Locator => page.getByTestId('pmcc-assignment-cash-line')
export const realizedLine = (page: Page): Locator => page.getByTestId('pmcc-assignment-realized')
export const cycleNetLine = (page: Page): Locator => page.getByTestId('pmcc-assignment-cycle-net')
export const basisAfterLine = (page: Page): Locator =>
  page.getByTestId('pmcc-assignment-basis-after')

/** The whole sheet's text, whitespace-normalised. */
export const sheetText = (page: Page): Promise<string> => flatText(assignmentSheet(page))

/** The save-failure alert inside the sheet. */
export const saveFailure = (page: Page): Locator =>
  assignmentSheet(page).getByRole('alert').filter({ hasText: 'Could not' })

// ── Database ─────────────────────────────────────────────────────────────────

export type AssignmentLegRow = {
  leg_role: string
  action: string
  instrument_type: string
  strike: string
  expiration: string
  contracts: number
  premium_per_contract: string
  fill_price: string | null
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
): { position: PositionRow; legs: AssignmentLegRow[]; snapshots: SnapshotRow[] } {
  const id = positionId.replace(/'/g, "''")
  const [position] = query<PositionRow>(
    dbPath,
    `SELECT phase, status, closed_date FROM positions WHERE id = '${id}';`
  )
  return {
    position,
    legs: query<AssignmentLegRow>(
      dbPath,
      `SELECT leg_role, action, instrument_type, strike, expiration, contracts,
              premium_per_contract, fill_price, fill_date, fees
       FROM legs WHERE position_id = '${id}' ORDER BY rowid;`
    ),
    snapshots: query<SnapshotRow>(
      dbPath,
      `SELECT basis_per_share, final_pnl, trigger_event FROM cost_basis_snapshots
       WHERE position_id = '${id}' ORDER BY rowid;`
    )
  }
}

/** The legs a settlement wrote: those of the US-111 roles, plus the LEAPS sale. */
export const SETTLEMENT_ROLES = [
  'SHORT_CALL_ASSIGNED',
  'LEAPS_EXERCISED',
  'LEAPS_CLOSE',
  'ASSIGNMENT_COVER'
]

export function settlementLegs(dbPath: string, positionId: string): AssignmentLegRow[] {
  return dbRows(dbPath, positionId).legs.filter((leg) => SETTLEMENT_ROLES.includes(leg.leg_role))
}

/** A `BEFORE INSERT ON cost_basis_snapshots` trigger that aborts: a storage failure inside the
 *  assignment's transaction, after its legs insert (research.md ADR "Storage-failure e2e"). */
export const FAIL_SNAPSHOT_TRIGGER = `CREATE TRIGGER fail_snapshot BEFORE INSERT ON cost_basis_snapshots
  BEGIN SELECT RAISE(ABORT, 'simulated storage failure'); END;`
