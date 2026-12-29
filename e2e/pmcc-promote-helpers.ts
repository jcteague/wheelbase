// [US-122] Helpers for the PMCC promote-to-trade spec (Linear OPT-28): the US-110 PMCC bench,
// XLF's watchlist note, and readers for the promoted PMCC entry form.
//
// Dates: the fixtures are US-110's day offsets from the screener's fixture day, so every DTE
// (490, 35) and money figure is literal while every calendar label is derived from its offset.
import { format, parseISO } from 'date-fns'
import type { ElectronApplication, Locator, Page } from 'playwright'
import { cleanupDb, tmpDb } from './assignment-helpers'
import { occSymbol, sheet } from './pmcc-helpers'
import {
  BENCH_DIAGONALS,
  LEAPS_FAR_OFFSET,
  PMCC_BENCH_EARNINGS,
  PMCC_BENCH_QUOTES,
  SHORT_OFFSET,
  selectStrategy
} from './pmcc-screener-helpers'
import {
  BENCH_CONDITIONS,
  BENCH_IVR,
  BENCH_PUTS,
  FRESH_QUOTE_TIMESTAMP,
  launchScreener,
  screenerDate,
  selectCard,
  waitForBenchCard,
  type CallFixtureSpec,
  type ScreenerLaunchOpts
} from './screener-helpers'

export const XLF_NOTE = 'Core financials ETF — run a PMCC while IVR stays under 50'

const xlfLeg = (strike: number): CallFixtureSpec => {
  const spec = BENCH_DIAGONALS.find((leg) => leg.ticker === 'XLF' && leg.strike === strike)
  if (!spec) throw new Error(`no XLF $${strike} fixture`)
  return spec
}

/** XLF's diagonal as US-110 quotes it: the $42 LEAPS and the $53 short call. */
export const XLF_LONG = xlfLeg(42)
export const XLF_SHORT = xlfLeg(53)

/** The $54 short call the replacement scenario adds to XLF's chain. */
export const XLF_SHORT_54: CallFixtureSpec = {
  ticker: 'XLF',
  strike: 54,
  expirationOffset: SHORT_OFFSET,
  bid: '0.46',
  ask: '0.50',
  mid: '0.48',
  delta: '0.26',
  openInterest: 1800
}

/** Each promoted leg's OCC symbol. */
export const LONG_ID = occSymbol('XLF', screenerDate(LEAPS_FAR_OFFSET), 'C', 42)
export const SHORT_ID = occSymbol('XLF', screenerDate(SHORT_OFFSET), 'C', 53)
export const SHORT_54_ID = occSymbol('XLF', screenerDate(SHORT_OFFSET), 'C', 54)

/** `Jan 21 '28` — an offset's expiration as the step tabs and expiration buttons name it. */
export const chipDate = (offset: number): string =>
  format(parseISO(screenerDate(offset)), "MMM d ''yy")

/** XLF's diagonal re-quoted at new mids and a later time. */
export function xlfAt(longMid: string, shortMid: string): CallFixtureSpec[] {
  return [
    { ...XLF_LONG, mid: longMid, quotedAt: FRESH_QUOTE_TIMESTAMP },
    { ...XLF_SHORT, mid: shortMid, quotedAt: FRESH_QUOTE_TIMESTAMP }
  ]
}

/** OPT-28's Background: the US-110 PMCC bench with XLF's note. */
export function pmccBench(overrides: ScreenerLaunchOpts = {}): ScreenerLaunchOpts {
  return {
    fixtures: BENCH_PUTS,
    callFixtures: BENCH_DIAGONALS,
    conditions: BENCH_CONDITIONS,
    ivr: BENCH_IVR,
    earnings: PMCC_BENCH_EARNINGS,
    stockQuotes: PMCC_BENCH_QUOTES,
    watchlistNotes: { XLF: XLF_NOTE },
    ...overrides
  }
}

export type PromoteApp = { app: ElectronApplication; page: Page; dbPath: string }

/** Launches the bench, waits for XLF to meet criteria and switches to the PMCC lens. */
export async function launchPmccBench(
  prefix: string,
  overrides: ScreenerLaunchOpts = {}
): Promise<PromoteApp> {
  const dbPath = tmpDb(prefix)
  const { app, page } = await launchScreener(dbPath, pmccBench(overrides))
  await waitForBenchCard(page, 'XLF', 'meets')
  await selectStrategy(page, 'PMCC')
  await waitForBenchCard(page, 'XLF', 'meets')
  return { app, page, dbPath }
}

export async function disposePmccBench(harness: PromoteApp | undefined): Promise<void> {
  await harness?.app.close()
  if (harness) cleanupDb(harness.dbPath)
}

/** Selects XLF on the PMCC lens and clicks its diagonal's Review trade. */
export async function reviewDiagonal(page: Page): Promise<void> {
  await selectCard(page, 'XLF')
  await page.click('[data-testid="bench-review-XLF"]')
  await page.waitForSelector('[data-testid="promote-provenance"]')
}

export const banner = (page: Page): Locator => page.getByTestId('promote-banner')

/** The banner once it has settled on `kind`. */
export async function bannerOf(page: Page, kind: string): Promise<Locator> {
  const settled = page.locator(`[data-testid="promote-banner"][data-kind="${kind}"]`)
  await settled.waitFor()
  return settled
}

export const text = async (locator: Locator): Promise<string> =>
  ((await locator.textContent()) ?? '').replace(/\s+/g, ' ').trim()

/** A row of side-by-side spans as a trader reads it: each span's text, space-separated. */
export async function cellsText(row: Locator): Promise<string> {
  return row.evaluate((node) =>
    Array.from(node.children)
      .map((child) => child.textContent?.trim() ?? '')
      .join(' ')
  )
}

/** A Fills row's `side contract hint` header line. */
export async function fillRowHeader(page: Page, leg: 'long' | 'short'): Promise<string> {
  const group = sheet(page).getByRole('group', {
    name: leg === 'long' ? 'Buy LEAPS call' : 'Sell short call',
    exact: true
  })
  return cellsText(group.locator('div').first())
}
