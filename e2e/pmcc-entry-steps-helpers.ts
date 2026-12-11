// [US-129] Helpers for the PMCC entry steps e2e spec (Linear OPT-34). The sheets count DTE and the
// default fill dates from the renderer's real clock, which `WHEELBASE_FAKE_NOW` does not reach, so
// the app launches on the real clock and the story's Background (today 2026-12-05) is moved by
// `T − 2026-12-05`, where `T` is today in New York — the approach US-115's helpers take. `shift` is
// the one place that offset is applied: the chain fixture, the seeded LEAPS and every displayed
// date a case expects go through it, so day counts (286 DTE) and money stay literal.
// Known gap: until US-128, the PMCC entry form's `today` is the computer's local day
// (`localToday()`), not New York's. On a host whose date differs from New York's (Chicago
// 23:00–24:00, London or Tokyo for hours a day) its DTE and fill-date expectations are a day off.
import { format, parseISO } from 'date-fns'
import { execFileSync } from 'node:child_process'
import type { ElectronApplication, Page } from 'playwright'
import { CLOSED_SESSION, buildLaunchEnv, getPage, launchElectron } from './assignment-helpers'
import { flatStockQuote, optionSnapshot } from './market-data-fixtures'
import {
  closePmcc,
  occSymbol,
  selectPmcc,
  sheet,
  shiftFrom,
  tempDbPath,
  typeAndBlur
} from './pmcc-helpers'

// ── Dates ────────────────────────────────────────────────────────────────────

/** The story's Background day. */
export const STORY_TODAY = '2026-12-05'

/** `iso` moved by as many days as today (New York) is from the story's 2026-12-05. */
export const shift = shiftFrom(STORY_TODAY)

/** `T`: the run day, the story's 2026-12-05. */
export const today = (): string => shift(STORY_TODAY)

/** `Sep 17 '27` — a story date, shifted, as the expiration buttons and step tabs name it. */
export const chip = (iso: string): string => format(parseISO(shift(iso)), "MMM d ''yy")

/** `Dec 4` — a story date, shifted, as the fees and fill dates line names it. */
export const day = (iso: string): string => format(parseISO(shift(iso)), 'MMM d')

// ── The Background chain (data-model § 6) ────────────────────────────────────

/** An XYZ call's OCC symbol at a story expiration, shifted to the run. */
export const contract = (expiration: string, strike: number): string =>
  occSymbol('XYZ', shift(expiration), 'C', strike)

type ChainRow = {
  expiration: string
  strike: number
  delta: string
  quote: [bid: string, ask: string, mid: string]
}

/** OPT-34's chain table, in its order. */
const CHAIN: readonly ChainRow[] = [
  { expiration: '2027-06-18', strike: 90, delta: '0.8000', quote: ['18.90', '19.50', '19.20'] },
  { expiration: '2027-09-17', strike: 85, delta: '0.8300', quote: ['24.45', '25.15', '24.80'] },
  { expiration: '2027-09-17', strike: 90, delta: '0.7800', quote: ['21.00', '21.60', '21.30'] },
  { expiration: '2027-09-17', strike: 95, delta: '0.7200', quote: ['17.90', '18.40', '18.15'] },
  { expiration: '2027-09-17', strike: 100, delta: '0.6500', quote: ['15.10', '15.60', '15.35'] },
  { expiration: '2027-01-15', strike: 107.5, delta: '0.4200', quote: ['3.20', '3.30', '3.25'] },
  { expiration: '2027-01-15', strike: 110, delta: '0.3400', quote: ['2.35', '2.45', '2.40'] },
  { expiration: '2027-01-15', strike: 112.5, delta: '0.2700', quote: ['1.70', '1.80', '1.75'] },
  { expiration: '2027-01-15', strike: 115, delta: '0.2000', quote: ['1.15', '1.25', '1.20'] }
]

const snapshotOf = ({ delta, quote: [bid, ask, mid] }: ChainRow): object =>
  optionSnapshot(bid, ask, mid, {
    greeks: { delta, gamma: '0.0100', theta: '-0.0200', vega: '0.3000', iv: '0.2500' }
  })

const chainOf = (rows: readonly ChainRow[]): Record<string, object> =>
  Object.fromEntries(rows.map((row) => [contract(row.expiration, row.strike), snapshotOf(row)]))

/** The § 6 chain as OCC-keyed snapshots, every expiration shifted to the run. */
export const stepsChain = (): Record<string, object> => chainOf(CHAIN)

/** A LEAPS-window chain of Δ 0.50 calls only: nothing in the LEAPS band (0.70–0.85). */
export const noLeapsInBandChain = (): Record<string, object> =>
  chainOf([
    { expiration: '2027-09-17', strike: 100, delta: '0.5000', quote: ['12.00', '12.40', '12.20'] }
  ])

// ── Launch ───────────────────────────────────────────────────────────────────

export type StepsApp = { app: ElectronApplication; page: Page; dbPath: string }

let launched: StepsApp | undefined

/**
 * Launches on a fresh DB with XYZ at $104.20 and `fixtures` (the § 6 chain by default); `env`
 * adds variables, such as a market-data fault or a chain delay.
 */
export async function launchSteps({
  fixtures = stepsChain(),
  env = {}
}: { fixtures?: Record<string, object>; env?: Record<string, string> } = {}): Promise<StepsApp> {
  const dbPath = tempDbPath('pmcc-steps')
  // A closed session keeps the interval jobs from racing a test. No broker is configured: a PMCC
  // is journal-only and must not need one.
  const app = await launchElectron({
    ...buildLaunchEnv(dbPath, { marketStatus: CLOSED_SESSION, withoutBrokerCredentials: true }),
    WHEELBASE_MOCK_OPTION_SNAPSHOTS: JSON.stringify(fixtures),
    WHEELBASE_MOCK_STOCK_QUOTES: JSON.stringify({ XYZ: flatStockQuote('104.20') }),
    ...env
  })
  launched = { app, page: await getPage(app), dbPath }
  return launched
}

/** Closes the app `launchSteps` opened and deletes its DB — register with `afterEach`. */
export async function disposeSteps(): Promise<void> {
  if (!launched) return
  await closePmcc(launched.app, launched.dbPath)
  launched = undefined
}

/** Opens New position in PMCC mode with the Background's ticker XYZ and one contract per leg. */
export async function openPmccEntry(page: Page): Promise<void> {
  await page.evaluate(() => {
    location.hash = '#/new'
  })
  await sheet(page).waitFor()
  await selectPmcc(page)
  await page.fill('#pmcc-ticker', 'XYZ')
  await typeAndBlur(page, '#pmcc-contracts', '1')
}

// ── Reading what was recorded ────────────────────────────────────────────────

export type LegRow = { legRole: string; strike: string; expiration: string; fillPrice: string }

/** Every leg row, straight from SQLite, in insertion order. */
export function legRows(dbPath: string): LegRow[] {
  const out = execFileSync('sqlite3', [
    '-json',
    dbPath,
    'SELECT leg_role AS legRole, strike, expiration, fill_price AS fillPrice FROM legs ORDER BY rowid;'
  ]).toString()
  return out.trim() === '' ? [] : (JSON.parse(out) as LegRow[])
}
