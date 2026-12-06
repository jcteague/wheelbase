// [US-118] Helpers for the PMCC detail cockpit e2e spec (Linear OPT-24): the launch with the
// story's clock and quotes, the quote presets each scenario needs, the one new seed, and readers
// for the hero's lanes, its Net P&L line, the guardrail cells and the header's PMCC actions. The
// launch follows US-120's `launchClose` env (journal-only, closed session, `WHEELBASE_FAKE_NOW`
// pinned) and can relaunch on the same DB with other quotes, since the fake provider's quotes are
// fixed for the life of a launch. Every step drives the UI; no expectations live here.
import type { ElectronApplication, Locator, Page } from 'playwright'
import { CLOSED_SESSION, buildLaunchEnv, getPage, launchElectron } from './assignment-helpers'
import { flatStockQuote, optionSnapshot } from './market-data-fixtures'
import { AUG_13, LEAPS_SYMBOL, type CloseApp, type Quotes } from './pmcc-close-helpers'
import { closePmcc, tempDbPath } from './pmcc-helpers'
import { openDetail } from './pmcc-timeline-helpers'

// ── Launch ───────────────────────────────────────────────────────────────────

/** Cycle 9's $118 · 2027-08-20 short call's OCC symbol. */
export const SHORT_SYMBOL = 'XYZ270820C00118000'

/** `fakeNow: null` leaves the real clock, which the wheel's services read. */
type Launch = { fakeNow?: string | null; quotes?: Quotes }

let launched: (CloseApp & { fakeNow: string | null }) | undefined

async function start(dbPath: string, fakeNow: string | null, quotes: Quotes): Promise<CloseApp> {
  // A closed session keeps the interval jobs (alert evaluation among them) from racing a test.
  const env: Record<string, string> = {
    ...buildLaunchEnv(dbPath, { marketStatus: CLOSED_SESSION, withoutBrokerCredentials: true }),
    WHEELBASE_MOCK_STOCK_QUOTES: JSON.stringify(quotes.stocks),
    WHEELBASE_MOCK_OPTION_SNAPSHOTS: JSON.stringify(quotes.options)
  }
  if (fakeNow !== null) env.WHEELBASE_FAKE_NOW = fakeNow
  const app: ElectronApplication = await launchElectron(env)
  launched = { app, page: await getPage(app), dbPath, fakeNow }
  return launched
}

/** Launches on a fresh DB with the clock pinned at `fakeNow` and the provider quoting `quotes`. */
export function launchCockpit({
  fakeNow = AUG_13,
  quotes = BACKGROUND_QUOTES
}: Launch = {}): Promise<CloseApp> {
  return start(tempDbPath('pmcc-cockpit'), fakeNow, quotes)
}

/**
 * Closes the app and launches again on the same DB, quoting `quotes` (and at `fakeNow`, which
 * defaults to the current launch's), then reopens `positionId`'s detail page.
 */
export async function relaunchCockpit(
  positionId: string,
  { fakeNow, quotes = BACKGROUND_QUOTES }: Launch
): Promise<CloseApp> {
  if (!launched) throw new Error('relaunchCockpit: nothing launched')
  const { app, dbPath } = launched
  await app.close()
  const next = await start(dbPath, fakeNow === undefined ? launched.fakeNow : fakeNow, quotes)
  await openDetail(next.page, positionId)
  return next
}

/** Closes the app and deletes its DB — register with `afterEach`. */
export async function disposeCockpit(): Promise<void> {
  if (!launched) return
  await closePmcc(launched.app, launched.dbPath)
  launched = undefined
}

// ── Quote presets ────────────────────────────────────────────────────────────

const greeks = (delta: string): object => ({
  greeks: { delta, gamma: '0.0100', theta: '-0.0200', vega: '0.3000', iv: '0.2500' }
})

const call = (bid: string, ask: string, mid: string, delta: string): object =>
  optionSnapshot(bid, ask, mid, greeks(delta))

const xyz = (price: string, options: Record<string, object>): Quotes => ({
  stocks: { XYZ: flatStockQuote(price) },
  options
})

const BACKGROUND_LEAPS = call('24.20', '24.80', '24.50', '0.8200')
const BACKGROUND_SHORT = call('0.15', '0.25', '0.20', '0.0800')

/** XYZ $104.20; LEAPS $24.20 × $24.80 (mid $24.50, Δ 0.82); short $0.15 × $0.25 (mid $0.20). */
export const BACKGROUND_QUOTES: Quotes = xyz('104.20', {
  [LEAPS_SYMBOL]: BACKGROUND_LEAPS,
  [SHORT_SYMBOL]: BACKGROUND_SHORT
})

/** XYZ $121.40 through the $118 short: LEAPS $37.00 × $37.40 (Δ 0.90); short $3.50 × $3.70. */
export const DISAGREE: Quotes = xyz('121.40', {
  [LEAPS_SYMBOL]: call('37.00', '37.40', '37.20', '0.9000'),
  [SHORT_SYMBOL]: call('3.50', '3.70', '3.60', '0.6000')
})

/** XYZ $116.10, 1.6% under the $118 strike; short $1.15 × $1.25 (mid $1.20). */
export const GOLD: Quotes = xyz('116.10', {
  [LEAPS_SYMBOL]: BACKGROUND_LEAPS,
  [SHORT_SYMBOL]: call('1.15', '1.25', '1.20', '0.4000')
})

/** XYZ $99.40, through `BELOW_BREAKEVEN`'s $99 short. Neither leg quoted. */
export const BELOW_BREAKEVEN_QUOTES: Quotes = xyz('99.40', {})

/** IMPT $104.00 and its $90 · 2027-09-17 LEAPS at Δ 0.85. */
export const IMPT_QUOTES: Quotes = {
  stocks: { IMPT: flatStockQuote('104.00') },
  options: { IMPT270917C00090000: call('14.00', '14.40', '14.20', '0.8500') }
}

/** XYZ $86.50 and the LEAPS at Δ 0.54, under the 0.60 floor; the short as the Background. */
export const DELTA_DECAYING: Quotes = xyz('86.50', {
  [LEAPS_SYMBOL]: call('8.20', '8.60', '8.40', '0.5400'),
  [SHORT_SYMBOL]: BACKGROUND_SHORT
})

/** The stock and the short quoted as the Background; no snapshot for the LEAPS. */
export const NO_LEAPS_MARK: Quotes = xyz('104.20', { [SHORT_SYMBOL]: BACKGROUND_SHORT })

/** The Background with the LEAPS quoted wide: $23.00 × $26.00 (mid $24.50). */
export const WIDE_LEAPS: Quotes = xyz('104.20', {
  [LEAPS_SYMBOL]: call('23.00', '26.00', '24.50', '0.8200'),
  [SHORT_SYMBOL]: BACKGROUND_SHORT
})

/** Nothing quoted at all. */
export const NO_QUOTES: Quotes = { stocks: {}, options: {} }

/** XYZ at `price` and nothing else: the expired short's scenarios read only the stock. */
export const stockOnly = (price: string): Quotes => xyz(price, {})

/** XYZ $112.00 and the LEAPS at $33.50 × $34.10 (mid $33.80): the closed scenario's sale. */
export const CLOSING_LEAPS: Quotes = xyz('112.00', {
  [LEAPS_SYMBOL]: call('33.50', '34.10', '33.80', '0.9500')
})

// ── Seed ─────────────────────────────────────────────────────────────────────

type SeedPayload = Parameters<typeof window.api.testPmccSeedPosition>[0]

/**
 * The $80 · 2028-01-21 LEAPS bought 2027-06-01 at $21.20 and a $99 · 2027-09-17 short sold
 * 2027-08-02 at $1.55. Basis $19.65 / share, effective share cost $99.65 — above the strike.
 */
export const BELOW_BREAKEVEN: SeedPayload = {
  ticker: 'XYZ',
  legs: [
    {
      legRole: 'LEAPS_OPEN',
      action: 'BUY',
      strike: '80.0000',
      expiration: '2028-01-21',
      premiumPerContract: '21.2000',
      fillDate: '2027-06-01',
      rollChainId: null,
      contracts: 1
    },
    {
      legRole: 'SHORT_CALL_OPEN',
      action: 'SELL',
      strike: '99.0000',
      expiration: '2027-09-17',
      premiumPerContract: '1.5500',
      fillDate: '2027-08-02',
      rollChainId: null,
      contracts: 1
    }
  ]
}

// ── Readers ──────────────────────────────────────────────────────────────────

/** The hero region. */
export const hero = (page: Page): Locator =>
  page.getByRole('region', { name: 'PMCC status', exact: true })

export type LaneName = 'Short call lane' | 'LEAPS lane'

export type LaneView = {
  title: string
  facts: string
  status: string
  /** The status pill's `data-tone`. */
  tone: string
  /** The status pill's class, which carries the tone's `text-wb-*`. */
  statusClass: string
  reason: string
}

/** One lane of the hero: title, facts, status pill and reason. */
export async function lane(page: Page, name: LaneName): Promise<LaneView> {
  return page.getByRole('region', { name, exact: true }).evaluate((region): LaneView => {
    const text = (el: Element | null | undefined): string => (el?.textContent ?? '').trim()
    const pill = region.querySelector('[data-testid="lane-status"]')
    return {
      title: text(region.children[0]),
      facts: text(region.children[1]),
      status: text(pill),
      tone: pill?.getAttribute('data-tone') ?? '',
      statusClass: pill?.getAttribute('class') ?? '',
      reason: text(region.querySelector('[data-testid="lane-reason"]'))
    }
  })
}

/** A lane's status, for polling until the quotes arrive. */
export const laneStatus = (page: Page, name: LaneName): Promise<string> =>
  lane(page, name).then((view) => view.status)

/** The hero's P&L row: its label, amount, the amount's class and its line (`null` if none). */
export async function netPnl(
  page: Page
): Promise<{ label: string; amount: string; amountClass: string; line: string | null }> {
  const amount = hero(page).getByTestId('pmcc-net-pnl')
  const line = hero(page).getByTestId('pmcc-net-pnl-line')
  const label = amount.locator('xpath=../preceding-sibling::span[1]')
  return {
    label: ((await label.textContent()) ?? '').trim(),
    amount: ((await amount.textContent()) ?? '').trim(),
    amountClass: (await amount.getAttribute('class')) ?? '',
    line: (await line.count()) === 0 ? null : ((await line.textContent()) ?? '').trim()
  }
}

/** The wide-spread ⚠ beside the Net P&L. */
export const WIDE_PNL_TITLE = 'Wide spread — the LEAPS spread makes this P&L unreliable'
export const wideMark = (page: Page): Locator => hero(page).getByTitle(WIDE_PNL_TITLE)

export type GuardrailLabel = 'EFFECTIVE SHARE COST' | 'COVERAGE' | 'PREMIUM RECOVERED' | 'CYCLES'

const GUARDRAIL_SLUG: Record<GuardrailLabel, string> = {
  'EFFECTIVE SHARE COST': 'effective-share-cost',
  COVERAGE: 'coverage',
  'PREMIUM RECOVERED': 'premium-recovered',
  CYCLES: 'cycles'
}

export type GuardrailView = {
  label: string
  value: string
  sub: string
  /** The cell's `data-tone`. */
  tone: string
  valueClass: string
  subClass: string
}

/** A guardrail cell by its label: the label text, value, sub-line, tone and their classes. */
export async function guardrail(page: Page, label: GuardrailLabel): Promise<GuardrailView> {
  return page
    .getByRole('region', { name: 'PMCC guardrails', exact: true })
    .getByTestId(`guardrail-${GUARDRAIL_SLUG[label]}`)
    .evaluate((cell): GuardrailView => {
      const spans = Array.from(cell.children).filter((el) => el.tagName === 'SPAN')
      const [labelEl, valueEl, subEl] = spans
      return {
        label: (labelEl.textContent ?? '').trim(),
        value: (valueEl.textContent ?? '').trim(),
        sub: (subEl.textContent ?? '').trim(),
        tone: cell.getAttribute('data-tone') ?? '',
        valueClass: valueEl.getAttribute('class') ?? '',
        subClass: subEl.getAttribute('class') ?? ''
      }
    })
}

/** Every guardrail's value and sub-line, label → `[value, sub]`, in strip order. */
export async function guardrailFigures(page: Page): Promise<Record<string, [string, string]>> {
  const labels = Object.keys(GUARDRAIL_SLUG) as GuardrailLabel[]
  const cells = await Promise.all(labels.map((label) => guardrail(page, label)))
  return Object.fromEntries(cells.map((cell) => [cell.label, [cell.value, cell.sub]]))
}

/** The Premium recovered meter. */
export const recoveryMeter = (page: Page): Locator =>
  page
    .getByRole('region', { name: 'PMCC guardrails', exact: true })
    .getByRole('meter', { name: 'Premium recovered' })

/** Every PMCC header action's test id; a PMCC renders no other button in its action row. */
export const PMCC_ACTION_TEST_IDS = [
  'sell-pmcc-short-btn',
  'record-pmcc-expiration-btn',
  'roll-pmcc-short-btn',
  'close-pmcc-short-early-btn',
  'record-pmcc-assignment-btn',
  'roll-pmcc-leaps-btn',
  'close-pmcc-btn'
] as const

/** The wheel's header actions, none of which a PMCC may render. */
export const WHEEL_ACTION_TEST_IDS = [
  'open-covered-call-btn',
  'record-call-away-btn',
  'roll-csp-btn',
  'roll-cc-btn'
] as const

/** The PMCC header buttons' labels, in DOM order. */
export async function headerActions(page: Page): Promise<string[]> {
  const selector = PMCC_ACTION_TEST_IDS.map((id) => `[data-testid="${id}"]`).join(', ')
  return page
    .locator(selector)
    .evaluateAll((buttons) => buttons.map((button) => (button.textContent ?? '').trim()))
}

/** How many of the wheel's header actions the page renders (a PMCC: always 0). */
export async function wheelActionCount(page: Page): Promise<number> {
  const counts = await Promise.all(WHEEL_ACTION_TEST_IDS.map((id) => page.getByTestId(id).count()))
  return counts.reduce((sum, n) => sum + n, 0)
}
