// [US-113] IV term-structure context on the PMCC entry form (Linear OPT-21). One `it` per
// scenario, one `it.each` row per Examples row. The story predates US-129's three steps: the
// block sits on `3 · Fills`, after the fees line and before Opening cash flows, and two
// scenarios are re-expressed for the stepped form (plans/us-113/research.md, ADR "No empty
// state"). The LEAPS is +368 DTE and the short +32 DTE, as the Background has it; quote
// timestamps are real instants because the pickers judge quote age on the wall clock.
import { afterEach, describe, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { E2E_TODAY, e2eDate } from './dates'
import {
  LEAPS_DTE,
  LEAPS_SYMBOL,
  SHORT_DTE,
  SHORT_SYMBOL,
  closePmcc,
  enterLegManually,
  etClock,
  fillPmccLegs,
  goToStep,
  ivBlock,
  launchPmcc,
  listPositions,
  occSymbol,
  pmccFixture,
  positionRows,
  recordButton,
  recordPmcc,
  selectContract,
  selectPmcc,
  selectStandard,
  setChainFixtures,
  setMarketDataError,
  sheet,
  snapshot,
  stepPick,
  stepTab,
  tempDbPath,
  typeAndBlur,
  xyzChainFixtures,
  type ChainOverrides
} from './pmcc-helpers'

const TODAY = E2E_TODAY
const FIXTURE = pmccFixture(TODAY)

const FRONT_RICH_TEXT =
  "the short call is quoted at richer IV than the LEAPS — you are selling vol dearer than you are buying it, the diagonal's edge"
const FRONT_THIN_TEXT =
  'the LEAPS is quoted at richer IV than the short call — you are buying vol dearer than you are selling it, and the LEAPS mark can bleed it'
const FLAT_TEXT = 'no IV edge between the legs — the entry stands on strike, DTE and debit-to-width'

// eslint-disable-next-line no-restricted-syntax -- quote timestamp is an instant
const nowIso = (): string => new Date().toISOString()
// eslint-disable-next-line no-restricted-syntax -- quote timestamp is an instant
const tenMinutesAgo = (): string => new Date(Date.now() - 10 * 60 * 1000).toISOString()

/** Both legs' IVs (short first, as the story's tables read), on one shared quote instant. */
function ivs(
  shortIv: string | undefined,
  leapsIv: string | undefined,
  at = nowIso()
): ChainOverrides {
  return {
    short: { impliedVolatility: shortIv, timestamp: at },
    long: { impliedVolatility: leapsIv, timestamp: at }
  }
}

/** The Background's read: short 34.0%, LEAPS 28.0%. */
const FRONT_RICH = (at?: string): ChainOverrides => ivs('0.3400', '0.2800', at)

let app: ElectronApplication | undefined
let dbPath: string

afterEach(async () => {
  await closePmcc(app, dbPath)
  app = undefined
})

/** Launches into PMCC mode on `fixtures`, with ticker XYZ and one contract per leg typed. */
async function launchXyz(fixtures = xyzChainFixtures(FRONT_RICH())): Promise<Page> {
  dbPath = tempDbPath('iv-term')
  const launched = await launchPmcc(dbPath, { fixtures })
  app = launched.app
  const page = launched.page
  await page.evaluate(() => {
    location.hash = '#/new'
  })
  await sheet(page).waitFor()
  await selectPmcc(page)
  await page.fill('#pmcc-ticker', FIXTURE.ticker)
  await typeAndBlur(page, '#pmcc-contracts', FIXTURE.contracts)
  return page
}

/** Picks the $80 LEAPS and the $110 short from the chain, which lands on `3 · Fills`. */
async function pickBoth(page: Page): Promise<void> {
  await selectContract(page, 'long', LEAPS_SYMBOL())
  await selectContract(page, 'short', SHORT_SYMBOL())
  await ivBlock(page).waitFor()
}

const blockText = async (page: Page): Promise<string> => (await ivBlock(page).textContent()) ?? ''

/** The class list of the block's element whose whole text is `text`. */
const classOf = async (page: Page, text: string): Promise<string> =>
  (await ivBlock(page).getByText(text, { exact: true }).getAttribute('class')) ?? ''

/** The block's figure under `caption`: `Short-call IV` → `34.0%`. */
const figure = async (page: Page, caption: string): Promise<string> =>
  (
    (await ivBlock(page)
      .getByText(caption, { exact: true })
      .locator('xpath=following-sibling::*[1]')
      .textContent()) ?? ''
  ).trim()

/** No read word, no shape, and dashed Spread and Ratio: what every withheld state shares. */
async function expectWithheld(page: Page, status: string, reason: string): Promise<void> {
  expect(await ivBlock(page).getAttribute('data-status')).toBe(status)
  expect(await ivBlock(page).getAttribute('data-shape')).toBeNull()
  expect(await figure(page, 'Spread')).toBe('—')
  expect(await figure(page, 'Ratio')).toBe('—')
  const text = await blockText(page)
  expect(text).toContain(reason)
  expect(text).not.toMatch(/BACKWARDATION|CONTANGO|FRONT RICH|FRONT THIN|FLAT · FLAT/)
}

describe('US-113: IV term structure on the PMCC entry form', () => {
  it('the block appears once both calls are selected from the chain', async () => {
    const at = nowIso()
    const page = await launchXyz(xyzChainFixtures(FRONT_RICH(at)))
    await pickBoth(page)

    // Placement: after the fees / fill-dates line, before Opening cash flows.
    const feesY =
      (
        await sheet(page)
          .getByText(/^Filled today/)
          .boundingBox()
      )?.y ?? NaN
    const blockY = (await ivBlock(page).boundingBox())?.y ?? NaN
    const cashY = (await sheet(page).getByText('Opening cash flows').boundingBox())?.y ?? NaN
    expect(blockY).toBeGreaterThan(feesY)
    expect(cashY).toBeGreaterThan(blockY)

    expect(await figure(page, 'Short-call IV')).toBe('34.0%')
    expect(await figure(page, 'LEAPS IV')).toBe('28.0%')
    expect(
      await ivBlock(page)
        .getByText(`quoted ${etClock(at)}`, { exact: true })
        .count()
    ).toBe(2)
    expect(await figure(page, 'Spread')).toBe('+6.0 pts')
    expect(await figure(page, 'Ratio')).toBe('1.21')
    expect(await classOf(page, 'BACKWARDATION · FRONT RICH')).toContain('text-wb-green')
    expect(await blockText(page)).toContain(FRONT_RICH_TEXT)
  })

  it('before both calls are selected, no IV figure or read is shown', async () => {
    const page = await launchXyz()
    await selectContract(page, 'long', LEAPS_SYMBOL())

    // Positive control: the short-call ladder is on screen.
    await sheet(page).getByRole('group', { name: 'Short call strikes' }).waitFor()
    expect(await ivBlock(page).count()).toBe(0)
    expect((await sheet(page).textContent()) ?? '').not.toMatch(/\d+\.\d%/)
    expect(await stepTab(page, 'fills').isDisabled()).toBe(true)

    await selectContract(page, 'short', SHORT_SYMBOL())
    await ivBlock(page).waitFor()
    expect(await blockText(page)).toContain('BACKWARDATION · FRONT RICH')
  })

  // Story Examples: short_iv | leaps_iv | spread | ratio | shape | status | tone | sentence
  describe('Scenario Outline: the read follows the shape of the two IVs', () => {
    it.each([
      [
        '0.3400',
        '0.2800',
        '+6.0 pts',
        '1.21',
        'BACKWARDATION · FRONT RICH',
        'green',
        FRONT_RICH_TEXT
      ],
      ['0.2800', '0.3400', '−6.0 pts', '0.82', 'CONTANGO · FRONT THIN', 'gold', FRONT_THIN_TEXT],
      ['0.3000', '0.2900', '+1.0 pt', '1.03', 'FLAT · FLAT', 'neutral', FLAT_TEXT]
    ])(
      'short %s against LEAPS %s → Spread %s, Ratio %s, %s in %s',
      async (shortIv, leapsIv, spread, ratio, read, tone, sentence) => {
        const page = await launchXyz(xyzChainFixtures(ivs(shortIv, leapsIv)))
        await pickBoth(page)

        expect(await figure(page, 'Spread')).toBe(spread)
        expect(await figure(page, 'Ratio')).toBe(ratio)
        expect(await ivBlock(page).getAttribute('data-tone')).toBe(tone)
        const toneClass = await classOf(page, read)
        const expected = {
          green: 'text-wb-green',
          gold: 'text-wb-gold',
          neutral: 'text-wb-text-secondary'
        }[tone]
        expect(toneClass).toContain(expected)
        for (const other of ['text-wb-green', 'text-wb-gold'].filter((c) => c !== expected)) {
          expect(toneClass).not.toContain(other)
        }
        expect(await blockText(page)).toContain(sentence)
      }
    )
  })

  // Story Examples: short_iv | leaps_iv | unrounded ratio | shape | status
  describe('Scenario Outline: shape edges are decided on the unrounded ratio and the edges are flat', () => {
    it.each([
      ['0.3300', '1.1000', 'FLAT · FLAT', '1.10'],
      ['0.3315', '1.1050', 'BACKWARDATION · FRONT RICH', '1.11'],
      ['0.2700', '0.9000', 'FLAT · FLAT', '0.90'],
      ['0.2685', '0.8950', 'CONTANGO · FRONT THIN', '0.90']
    ])(
      'short %s against LEAPS 0.3000 (ratio %s) reads %s',
      async (shortIv, _unrounded, read, ratio) => {
        const page = await launchXyz(xyzChainFixtures(ivs(shortIv, '0.3000')))
        await pickBoth(page)

        expect(await ivBlock(page).getByText(read, { exact: true }).count()).toBe(1)
        expect(await figure(page, 'Ratio')).toBe(ratio)
      }
    )
  })

  describe('Scenario Outline: a contract with no quoted IV withholds the read and says which leg', () => {
    it.each([
      ['the short call', undefined, '0.2800', '—', '28.0%', 'IV not quoted for the short call'],
      ['the LEAPS', '0.3400', undefined, '34.0%', '—', 'IV not quoted for the LEAPS'],
      ['both calls', undefined, undefined, '—', '—', 'IV not quoted for either call']
    ])('%s has no IV', async (_leg, shortIv, leapsIv, shortFigure, leapsFigure, reason) => {
      const page = await launchXyz(xyzChainFixtures(ivs(shortIv, leapsIv)))
      await pickBoth(page)

      expect(await figure(page, 'Short-call IV')).toBe(shortFigure)
      expect(await figure(page, 'LEAPS IV')).toBe(leapsFigure)
      await expectWithheld(page, 'n/a', reason)
    })
  })

  describe('Scenario Outline: a manually entered contract has no quote to read', () => {
    it.each([
      ['the short call', 'short', "manual entry — no quote to read the short call's IV"],
      ['the LEAPS', 'long', 'manual entry — no quote to read the LEAPS IV']
    ] as const)('%s is entered by hand', async (_leg, manualLeg, reason) => {
      const at = nowIso()
      const page = await launchXyz(xyzChainFixtures(FRONT_RICH(at)))
      if (manualLeg === 'long') {
        await enterLegManually(page, 'long', FIXTURE.long)
        await selectContract(page, 'short', SHORT_SYMBOL())
      } else {
        await selectContract(page, 'long', LEAPS_SYMBOL())
        await enterLegManually(page, 'short', FIXTURE.short)
      }
      await goToStep(page, 'fills')

      const caption = manualLeg === 'long' ? 'LEAPS IV' : 'Short-call IV'
      expect(await figure(page, caption)).toBe('—')
      // Only the picked leg carries a quote time.
      expect(
        await ivBlock(page)
          .getByText(`quoted ${etClock(at)}`, { exact: true })
          .count()
      ).toBe(1)
      await expectWithheld(page, 'n/a', reason)

      // Manual contract and actual fill entry remain available.
      await typeAndBlur(page, '#long-fill', FIXTURE.long.fill)
      await typeAndBlur(page, '#short-fill', FIXTURE.short.fill)
      expect(await recordButton(page).isEnabled()).toBe(true)
      await recordPmcc(page)
      expect(await listPositions(page)).toHaveLength(1)
    })
  })

  describe("Scenario Outline: the block inherits the pickers' quote notices rather than inventing its own", () => {
    it('the market-data request failed → "Quotes unavailable · —"', async () => {
      const page = await launchXyz()
      await pickBoth(page)
      expect(await blockText(page)).toContain('BACKWARDATION · FRONT RICH')

      await setMarketDataError(app as ElectronApplication, 'unknown')
      await expect
        .poll(() => ivBlock(page).getAttribute('data-status'), { timeout: 90_000, interval: 1_000 })
        .toBe('Quotes unavailable · —')

      await expectWithheld(page, 'Quotes unavailable · —', 'no live quote to read IV from')
      // The last known figures stay, muted.
      expect(await classOf(page, '34.0%')).toContain('text-wb-text-muted')
      expect(await classOf(page, '28.0%')).toContain('text-wb-text-muted')

      // The same state drives the picker's notice.
      await goToStep(page, 'short')
      const notice = sheet(page)
        .getByRole('status')
        .filter({ hasText: 'Quotes unavailable. Enter your filled trade manually.' })
      expect(await notice.count()).toBe(1)
    }, 120_000)

    it('either options quote is stale → "Stale · —"', async () => {
      const page = await launchXyz(
        xyzChainFixtures({
          long: { impliedVolatility: '0.2800' },
          short: { impliedVolatility: '0.3400', timestamp: tenMinutesAgo() }
        })
      )
      await pickBoth(page)

      await expectWithheld(
        page,
        'Stale · —',
        'a quote is stale — verify against a live quote before reading it'
      )
      expect(await classOf(page, '34.0%')).toContain('text-wb-text-muted')

      await goToStep(page, 'short')
      const notice = sheet(page)
        .getByRole('status')
        .filter({ hasText: 'Quote is stale. Verify against your actual fill.' })
      expect(await notice.count()).toBe(1)
    })
  })

  it('a refreshed quote updates the read without touching the fill inputs', async () => {
    const page = await launchXyz()
    await pickBoth(page)
    await typeAndBlur(page, '#long-fill', '25.00')
    await typeAndBlur(page, '#short-fill', '2.00')
    expect(await blockText(page)).toContain('BACKWARDATION · FRONT RICH')

    // A minute on, so the refreshed quote time differs from the first.
    // eslint-disable-next-line no-restricted-syntax -- quote timestamp is an instant
    const refreshedAt = new Date(Date.now() + 60_000).toISOString()
    await setChainFixtures(
      app as ElectronApplication,
      xyzChainFixtures(ivs('0.2900', '0.2800', refreshedAt))
    )
    await expect
      .poll(() => ivBlock(page).getAttribute('data-status'), { timeout: 90_000, interval: 1_000 })
      .toBe('FLAT')

    expect(await blockText(page)).toContain('FLAT · FLAT')
    expect(await figure(page, 'Spread')).toBe('+1.0 pt')
    expect(await figure(page, 'Ratio')).toBe('1.04')
    expect(
      await ivBlock(page)
        .getByText(`quoted ${etClock(refreshedAt)}`, { exact: true })
        .count()
    ).toBe(2)
    expect(await page.locator('#long-fill').inputValue()).toBe('25.00')
    expect(await page.locator('#short-fill').inputValue()).toBe('2.00')
  }, 120_000)

  it('the read never changes validation or what is recorded', async () => {
    const page = await launchXyz(xyzChainFixtures(ivs('0.2800', '0.3400')))
    await fillPmccLegs(page, FIXTURE, { today: TODAY })
    expect(await classOf(page, 'CONTANGO · FRONT THIN')).toContain('text-wb-gold')
    expect(await page.getByTestId('pmcc-initial-net-debit').textContent()).toContain('$2,300.00')
    const alerts = await sheet(page).getByRole('alert').allTextContents()
    expect(alerts.join(' ')).not.toMatch(/IV|term structure|FRONT|CONTANGO/)

    await recordPmcc(page)
    expect(await listPositions(page)).toHaveLength(1)

    await positionRows(page).first().getByTestId('position-ticker').click()
    const detail = page.locator('[data-testid="position-detail"]')
    await detail.waitFor()
    const text = (await detail.textContent()) ?? ''
    expect(text).toContain('Initial net debit$2,300.00')
    expect(text).not.toContain('IV term structure')
    expect(text).not.toMatch(/CONTANGO|FRONT THIN/)
  })

  it('changing the ticker clears both selections and no read from the old ticker survives', async () => {
    const at = nowIso()
    const abcLeaps = occSymbol('ABC', e2eDate(LEAPS_DTE), 'C', 80)
    const abcShort = occSymbol('ABC', e2eDate(SHORT_DTE), 'C', 110)
    const page = await launchXyz({
      ...xyzChainFixtures(FRONT_RICH(at)),
      [abcLeaps]: {
        ...snapshot('24.80', '25.20', '25.00', '0.8000', at),
        impliedVolatility: '0.2900'
      },
      [abcShort]: { ...snapshot('1.40', '1.60', '1.50', '0.3000', at), impliedVolatility: '0.3000' }
    })
    await pickBoth(page)
    expect(await blockText(page)).toContain('BACKWARDATION · FRONT RICH')

    await page.fill('#pmcc-ticker', 'ABC')
    await stepTab(page, 'leaps').and(page.locator('[aria-current="step"]')).waitFor()
    expect(await stepPick(page, 'leaps')).toBe('')
    expect(await stepPick(page, 'short')).toBe('')
    expect(await ivBlock(page).count()).toBe(0)

    await selectContract(page, 'long', abcLeaps)
    await selectContract(page, 'short', abcShort)
    await ivBlock(page).waitFor()
    expect(await blockText(page)).toContain('FLAT · FLAT')
    expect(await figure(page, 'Short-call IV')).toBe('30.0%')
    expect(await figure(page, 'LEAPS IV')).toBe('29.0%')
    expect(await blockText(page)).not.toContain('34.0%')
  })

  it('the Standard wheel form is unchanged', async () => {
    const page = await launchXyz()
    await pickBoth(page)
    await typeAndBlur(page, '#long-fill', '25.00')
    const before = await blockText(page)
    expect(before).toContain('BACKWARDATION · FRONT RICH')

    await selectStandard(page)
    await sheet(page).getByText('Strike Price', { exact: true }).waitFor()
    expect(await ivBlock(page).isVisible()).toBe(false)
    const visible = await sheet(page).evaluate((el) => (el as HTMLElement).innerText)
    expect(visible).not.toContain('IV term structure')
    expect(visible).not.toMatch(/\d+\.\d%/)

    await selectPmcc(page)
    expect(await stepTab(page, 'fills').getAttribute('aria-current')).toBe('step')
    expect(await page.locator('#long-fill').inputValue()).toBe('25.00')
    expect(await blockText(page)).toBe(before)
  })
})
