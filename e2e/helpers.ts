import { parseISO } from 'date-fns'
import type { Page } from 'playwright'
import { E2E_TODAY } from './dates'

export async function selectDate(page: Page, triggerSelector: string, iso: string): Promise<void> {
  const [year, month, day] = iso.split('-').map(Number)

  await page.locator(triggerSelector).scrollIntoViewIfNeeded()
  await page.click(triggerSelector)

  // Radix Popover: trigger gets aria-controls pointing to the popover content id
  const popoverId = await page.locator(triggerSelector).getAttribute('aria-controls')
  const popover = page.locator(`#${popoverId}`)
  await popover.waitFor({ state: 'visible' })

  const targetHeading = new Date(year, month - 1, 1).toLocaleString('en-US', {
    month: 'long',
    year: 'numeric'
  })

  for (let i = 0; i < 36; i++) {
    const heading = await popover.locator('.rdp-month_caption').textContent()
    if (heading?.includes(targetHeading)) break
    const currentDate = heading ? new Date(`${heading} 1`) : parseISO(E2E_TODAY)
    const targetDate = new Date(year, month - 1, 1)
    const next = targetDate > currentDate
    const btn = popover.locator(
      next ? 'button[aria-label*="next month" i]' : 'button[aria-label*="previous month" i]'
    )
    await btn.click()
  }

  await popover.locator(`.rdp-day:not(.rdp-outside) .rdp-day_button:text-is("${day}")`).click()
  await page.waitForSelector(`${triggerSelector}:has-text("${iso}")`)
}

export async function openPosition(
  page: Page,
  opts: {
    ticker: string
    strike: string
    contracts: string
    premium: string
    year: number
    month: number
    day: number
  }
): Promise<void> {
  await page.evaluate(() => {
    location.hash = '#/'
  })
  await page.waitForFunction(() => location.hash === '#/')
  await page.evaluate(() => {
    location.hash = '#/new'
  })
  await page.waitForSelector('label:has-text("Ticker")')
  await page.fill('#ticker', opts.ticker)
  await page.fill('#strike', opts.strike)
  await page.fill('#contracts', opts.contracts)
  await page.fill('#premiumPerContract', opts.premium)
  await selectDate(
    page,
    '#expiration',
    `${opts.year}-${String(opts.month).padStart(2, '0')}-${String(opts.day).padStart(2, '0')}`
  )
  await page.click('button[type="submit"]')
  await page.waitForSelector('#ticker', { state: 'detached' })
}

export async function openDetailFor(page: Page, ticker: string): Promise<void> {
  await page.evaluate(() => {
    location.hash = '#/'
  })
  await page.waitForSelector(`text=${ticker}`)
  await page.click(`text=${ticker}`)
  await page.waitForSelector('[data-testid="position-detail"]')
}

/** Seed a position through to HOLDING_SHARES state, return today's ISO date */
export async function reachHoldingSharesState(
  page: Page,
  opts: {
    ticker?: string
    strike?: string
    contracts?: string
    premium?: string
    year?: number
    month?: number
    day?: number
  } = {}
): Promise<string> {
  const today = E2E_TODAY
  const {
    ticker = 'AAPL',
    strike = '180',
    contracts = '1',
    premium = '3.50',
    year = 2028,
    month = 1,
    day = 17
  } = opts

  await openPosition(page, { ticker, strike, contracts, premium, year, month, day })
  await openDetailFor(page, ticker)

  await page.click('[data-testid="record-assignment-btn"]')
  await page.waitForSelector('text=Assign CSP to Shares')
  await selectDate(page, '#assignment-date', today)
  await page.click('button:has-text("Confirm Assignment")')
  await page.waitForSelector('text=HOLDING 100 SHARES')
  await page.click('text=View full position history')
  await page.waitForSelector('[data-testid="position-detail"]')

  return today
}

/** Seed a position through to CC_OPEN state, return today's ISO date */
export async function reachCcOpenState(
  page: Page,
  ccStrike: string,
  ccPremium: string,
  ccExpiration: string
): Promise<string> {
  const today = await reachHoldingSharesState(page)

  await page.click('[data-testid="open-covered-call-btn"]')
  await page.waitForSelector('text=Open Covered Call')
  await page.fill('[data-testid="cc-strike"]', ccStrike)
  await page.fill('[data-testid="cc-premium"]', ccPremium)
  await selectDate(page, '[data-testid="cc-expiration"]', ccExpiration)
  await selectDate(page, '[data-testid="cc-fill-date"]', today)
  await page.click('[data-testid="cc-submit"]')
  await page.waitForSelector('text=CC OPEN')
  await page.click('text=View full position history')
  await page.waitForSelector('[data-testid="position-detail"]')

  return today
}

const POSITIONS_LIST_HEADING = 'h1:has-text("Active Positions")'

/** Remounts PositionsListPage so usePositions() refetches data seeded over raw IPC. */
export async function reloadPositionsList(page: Page): Promise<void> {
  // `#/new` is the list route with the sheet open, so hopping there remounts nothing.
  // The watchlist is a separate route that does not observe the positions query.
  await page.evaluate(() => {
    location.hash = '#/watchlist'
  })
  await page.waitForSelector(POSITIONS_LIST_HEADING, { state: 'detached' })
  await page.evaluate(() => {
    location.hash = '#/'
  })
  await page.waitForFunction(() => location.hash === '#/')
  await page.waitForSelector(POSITIONS_LIST_HEADING)
}
