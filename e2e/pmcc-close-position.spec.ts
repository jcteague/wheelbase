// [US-120] Close a PMCC by selling the LEAPS. One `it` per row of plans/us-120/plan.md's AC Audit
// (Linear OPT-26), numbered in AC order. Each PMCC is US-109's XYZ Background as a patch: the
// LEAPS-only state is the Background without cycle 9 (`VARIANTS.withoutCycle9`), seeded through
// `_test:pmcc-seed-position` (research ADR "E2e seeds the LEAPS-only state directly"), and the app
// launches with `WHEELBASE_FAKE_NOW` at noon Eastern on the story's date. Every expected value is
// the story's literal.
import type { Page } from 'playwright'
import { afterEach, describe, expect, it } from 'vitest'
import { localDate } from './dates'
import { openPosition } from './helpers'
import { invokedIpcChannels, spyOnIpcChannels, sqlite, tableCount } from './pmcc-helpers'
import {
  AUG_13,
  FEES_INPUT,
  FILL_DATE_INPUT,
  NO_LEAPS_QUOTE,
  SALE_INPUT,
  XYZ_BROKEN,
  type CloseApp,
  type Quotes,
  cashLine,
  closeButton,
  closeSheet,
  confirmButton,
  confirmClosePosition,
  dbRows,
  disposeClose,
  fillDateText,
  finalPnlFigure,
  flatText,
  launchClose,
  leapsCardStats,
  openCloseSheet,
  percentOfBasis,
  pickFillDate,
  positionCard,
  saleInput,
  sheetButton,
  sheetGroup,
  typeFees,
  typeSale
} from './pmcc-close-helpers'
import { guardrail, lane, laneStatus } from './pmcc-cockpit-helpers'
import { cell } from './pmcc-ledger-helpers'
import { footerCell } from './pmcc-card-readers'
import { describedError } from './pmcc-retire-helpers'
import { headerBadge } from './pmcc-sell-short-helpers'
import {
  LEAPS_ONLY,
  VARIANTS,
  type Variant,
  drawerContent,
  expandLegTimeline,
  openDetail,
  readLeapsTrack,
  seedPmcc,
  seedXyz,
  summaryStat,
  textOf
} from './pmcc-timeline-helpers'

const RETIRED_FLOOR = 'Fill date cannot be before the last short call was retired (2027-07-16)'
const SAVE_FAILED = 'Could not close the position. Your entries are preserved. Try again.'
const SHORT_CALL_OPEN_MESSAGE =
  'This PMCC has an open short call — selling the LEAPS would leave it naked. Retire or roll the short call first.'
const HAPPY_CASH_LINE = 'Proceeds $2,410.00 · fees $0.00 · cost basis $850.00'

afterEach(async () => {
  await disposeClose()
})

type Detail = CloseApp & { id: string }

/** Launches, seeds the XYZ Background with `variant` and opens its detail page. */
async function xyzDetail(
  variant: Variant = VARIANTS.withoutCycle9,
  launch: { fakeNow?: string; quotes?: Quotes } = {}
): Promise<Detail> {
  const app = await launchClose(launch)
  const id = await seedXyz(app.page, variant)
  await openDetail(app.page, id)
  return { ...app, id }
}

/** The LEAPS-only XYZ on 2027-07-19 with the Close Position sheet open at its default sale. */
async function closeSheetAt(
  launch: { quotes?: Quotes } = {},
  defaultSale: string | null = '24.10'
): Promise<Detail> {
  const detail = await xyzDetail(VARIANTS.withoutCycle9, launch)
  await openCloseSheet(detail.page)
  if (defaultSale !== null) {
    await expect.poll(() => saleInput(detail.page).inputValue()).toBe(defaultSale)
  }
  return detail
}

const sheetText = (page: Page): Promise<string> => flatText(closeSheet(page))

describe('US-120 — Close a PMCC by selling the LEAPS', () => {
  it('Close the position by selling the LEAPS', async () => {
    const { app, page, id, dbPath } = await xyzDetail()
    await spyOnIpcChannels(app)
    await openCloseSheet(page)
    await typeSale(page, '24.10')
    // The fill date defaults to the valuation day; picking the day already picked would clear it.
    expect(await fillDateText(page)).toBe('2027-07-19')
    expect(await sheetText(page)).not.toContain('+$160.00')

    await confirmClosePosition(page)

    const { position, legs, snapshots } = dbRows(dbPath, id)
    const closes = legs.filter((leg) => leg.leg_role === 'LEAPS_CLOSE')
    expect(closes).toHaveLength(1)
    expect(closes[0]).toMatchObject({
      action: 'SELL',
      premium_per_contract: '24.1000',
      fill_date: '2027-07-19'
    })
    expect(position).toEqual({ phase: 'PMCC_CLOSED', status: 'CLOSED', closed_date: '2027-07-19' })
    expect(snapshots.at(-1)).toMatchObject({ final_pnl: '1560.0000', basis_per_share: '8.5000' })
    expect(await sheetText(page)).toContain('+$1,560.00')
    // The LEAPS leg alone ($24.10 − $22.50) is the trap the story names: never the result.
    expect(await sheetText(page)).not.toContain('+$160.00')
    await expect.poll(() => cell(page, 'Cost basis at close / share')).toBe('$8.50')
    const channels = await invokedIpcChannels(app)
    expect(channels).toContain('positions:close-pmcc')
    expect(channels.filter((channel) => channel.startsWith('broker:'))).toEqual([])
  })

  it('The sheet shows what is being sold and what it settles against', async () => {
    const { page } = await closeSheetAt()

    await expect.poll(() => leapsCardStats(page).then((stats) => stats['Δ'])).toBe('0.81')
    expect(await leapsCardStats(page)).toEqual({
      Strike: '$85.00',
      Expires: '2028-01-21 · 186 DTE',
      Bought: '2027-07-09 at $23.50',
      Contracts: '1',
      'LEAPS cost to date': '$22.50 / share',
      Mid: '$24.10 ($23.80 × $24.40)',
      Δ: '0.81',
      'Intrinsic · extrinsic': '$18.10 · $6.00'
    })
    expect((await positionCard(page)).line).toBe(
      '8 cycles · $14.00 / share credits realized · 62.2% of LEAPS cost recovered · held since 2026-09-14'
    )
    expect(
      await closeSheet(page)
        .getByText('defaults to the mid · bid $23.80 · ask $24.40', { exact: true })
        .count()
    ).toBe(1)
    expect(await fillDateText(page)).toBe('2027-07-19')
    expect(await page.locator(FEES_INPUT).inputValue()).toBe('0.00')

    await typeSale(page, '24.05')
    expect(await saleInput(page).inputValue()).toBe('24.05')
  })

  it('The preview reconciles proceeds to the cost basis before confirming', async () => {
    const { page } = await closeSheetAt()

    expect(await textOf(cashLine(page))).toBe(HAPPY_CASH_LINE)
    expect(await textOf(finalPnlFigure(page))).toBe('+$1,560.00')
    expect(await finalPnlFigure(page).getAttribute('class')).toContain('text-wb-green')
    expect(await textOf(percentOfBasis(page))).toBe('+183.5% of basis')
    expect(await flatText(sheetGroup(page, 'Result'))).toContain(
      'LEAPS cost $22.50 − credits $14.00 = cost basis $8.50 / share'
    )
    // The $8.50 the preview settles against is the Cost basis drawer's figure.
    expect(await cell(page, 'Cost basis / share')).toBe('$8.50')
  })

  it('Fees reduce the realized figure and are counted once', async () => {
    const { page, id, dbPath } = await closeSheetAt()
    const feesBefore = Object.fromEntries(dbRows(dbPath, id).legs.map((leg) => [leg.id, leg.fees]))

    await typeFees(page, '0.65')
    expect(await textOf(cashLine(page))).toBe(
      'Proceeds $2,410.00 · fees $0.65 · cost basis $850.00'
    )
    expect(await textOf(finalPnlFigure(page))).toBe('+$1,559.35')
    await confirmClosePosition(page)

    const { legs, snapshots } = dbRows(dbPath, id)
    const [sale] = legs.filter((leg) => leg.leg_role === 'LEAPS_CLOSE')
    expect(sale.fees).toBe('0.6500')
    const others = legs.filter((leg) => leg.id !== sale.id)
    expect(Object.fromEntries(others.map((leg) => [leg.id, leg.fees]))).toEqual(feesBefore)
    expect(snapshots.at(-1)).toMatchObject({ basis_per_share: '8.5000', final_pnl: '1559.3500' })
  })

  it('A losing close is allowed and shown as one', async () => {
    const { page, id, dbPath } = await closeSheetAt({ quotes: XYZ_BROKEN }, '6.40')

    expect(await textOf(finalPnlFigure(page))).toBe('−$210.00')
    expect(await finalPnlFigure(page).getAttribute('class')).toContain('text-wb-red')
    expect(await flatText(sheetGroup(page, 'Result'))).toContain(
      'The LEAPS is being sold $16.10 / share below its cost to date; short-call credits of $14.00 recover all but $2.10'
    )
    expect(await confirmButton(page).isEnabled()).toBe(true)
    await confirmClosePosition(page)

    expect(dbRows(dbPath, id).snapshots.at(-1)?.final_pnl).toBe('-210.0000')
  })

  it('A losing close is allowed and shown as one — the LEAPS lane reads BROKEN', async () => {
    const { page } = await xyzDetail(VARIANTS.withoutCycle9, { quotes: XYZ_BROKEN })

    await expect.poll(() => laneStatus(page, 'LEAPS lane'), { timeout: 15_000 }).toBe('BROKEN')
    expect(await lane(page, 'LEAPS lane')).toMatchObject({
      tone: 'red',
      reason: 'stock $1.90 below the $85.00 strike · the LEAPS is all extrinsic'
    })
    // The lane is read before the sale is typed: the close is still on offer.
    expect(await textOf(closeButton(page))).toBe('Close Position →')
  })

  it('Proceeds scale with contracts, per-share figures do not', async () => {
    const detail = await xyzDetail({ ...VARIANTS.withoutCycle9, contracts: 3 })
    const { page } = detail
    await openCloseSheet(page)
    await expect.poll(() => saleInput(page).inputValue()).toBe('24.10')

    const result = await flatText(sheetGroup(page, 'Result'))
    expect(result).toContain('Proceeds $7,230.00')
    expect(result).toContain('cost basis $2,550.00')
    expect(await textOf(finalPnlFigure(page))).toBe('+$4,680.00')
    expect((await positionCard(page)).rows['Cost basis']).toBe('$8.50 / share ($2,550.00)')
  })

  it('A LEAPS that never had a short call closes against its own cost', async () => {
    const { page, dbPath } = await launchClose({ fakeNow: AUG_13 })
    const id = await seedPmcc(page, LEAPS_ONLY)
    await openDetail(page, id)
    await openCloseSheet(page)

    await typeSale(page, '21.00')
    expect(await fillDateText(page)).toBe('2027-08-13')
    const result = await flatText(sheetGroup(page, 'Result'))
    expect(result).toContain('Proceeds $2,100.00')
    expect(result).toContain('cost basis $1,980.00')
    expect(await textOf(finalPnlFigure(page))).toBe('+$120.00')
    expect((await positionCard(page)).line).toMatch(/^0 cycles · no short call was ever sold/)

    await pickFillDate(page, '2027-05-31')
    expect(await describedError(page, FILL_DATE_INPUT)).toBe(
      'Fill date cannot be before the LEAPS was bought (2027-06-01)'
    )
    expect(await confirmButton(page).isDisabled()).toBe(true)

    await pickFillDate(page, '2027-08-13')
    await confirmClosePosition(page)
    expect(dbRows(dbPath, id).snapshots.at(-1)?.final_pnl).toBe('120.0000')
  })

  it('Selling the LEAPS under an open short call is refused', async () => {
    const { page, id: healthy, dbPath } = await xyzDetail(VARIANTS.background, { fakeNow: AUG_13 })
    await page.getByTestId('roll-pmcc-short-btn').waitFor()
    expect(await closeButton(page).count()).toBe(0)

    const leapsOnly = await seedXyz(page, VARIANTS.withoutCycle9)
    await openDetail(page, leapsOnly)
    expect(await textOf(closeButton(page))).toBe('Close Position →')
    expect(await textOf(headerBadge(page))).toBe('LEAPS open · no short call')

    await openDetail(page, healthy)
    const legsBefore = tableCount(dbPath, 'legs')
    const snapshotsBefore = tableCount(dbPath, 'cost_basis_snapshots')
    const result = await page.evaluate(
      (positionId) => window.api.closePmcc({ positionId, salePricePerShare: 24.1 }),
      healthy
    )

    expect(result).toEqual({
      ok: false,
      errors: [{ field: '__root__', code: 'short_call_open', message: SHORT_CALL_OPEN_MESSAGE }]
    })
    expect(tableCount(dbPath, 'legs')).toBe(legsBefore)
    expect(tableCount(dbPath, 'cost_basis_snapshots')).toBe(snapshotsBefore)
    expect(dbRows(dbPath, healthy).position).toEqual({
      phase: 'PMCC_OPEN',
      status: 'ACTIVE',
      closed_date: null
    })
  })

  it('Reject invalid close input — sale price $0.00', async () => {
    const { page } = await closeSheetAt()

    await typeSale(page, '0.00')

    expect(await describedError(page, SALE_INPUT)).toBe('Sale price must be greater than zero')
    expect(await confirmButton(page).isDisabled()).toBe(true)
  })

  it('Reject invalid close input — fill date 2027-07-15', async () => {
    const { page } = await closeSheetAt()

    await pickFillDate(page, '2027-07-15')

    expect(await describedError(page, FILL_DATE_INPUT)).toBe(RETIRED_FLOOR)
    expect(await confirmButton(page).isDisabled()).toBe(true)
  })

  it('Reject invalid close input — fill date 2027-07-20', async () => {
    const { page } = await closeSheetAt()

    await pickFillDate(page, '2027-07-20')

    expect(await describedError(page, FILL_DATE_INPUT)).toBe('Fill date cannot be in the future')
    expect(await confirmButton(page).isDisabled()).toBe(true)
  })

  it('Reject invalid close input — fees −$1.00', async () => {
    const { page } = await closeSheetAt()

    await typeFees(page, '-1.00')

    expect(await describedError(page, FEES_INPUT)).toBe('Fees cannot be negative.')
    expect(await confirmButton(page).isDisabled()).toBe(true)
  })

  it('The sheet works with no quote', async () => {
    const { page, id, dbPath } = await closeSheetAt({ quotes: NO_LEAPS_QUOTE }, null)

    const stats = await leapsCardStats(page)
    expect([stats.Mid, stats['Δ'], stats['Intrinsic · extrinsic']]).toEqual(['—', '—', '—'])
    expect(await saleInput(page).inputValue()).toBe('')
    expect(await flatText(sheetGroup(page, 'Result'))).toBe(
      'Enter the sale price to preview the result.'
    )

    await typeSale(page, '24.10')
    expect(await textOf(cashLine(page))).toBe(HAPPY_CASH_LINE)
    expect(await textOf(finalPnlFigure(page))).toBe('+$1,560.00')
    await confirmClosePosition(page)

    expect(dbRows(dbPath, id).position.status).toBe('CLOSED')
  })

  it('A failed save leaves the position open', async () => {
    const { page, id, dbPath } = await closeSheetAt()
    const snapshotsBefore = dbRows(dbPath, id).snapshots.length

    // A storage failure inside the transaction: the leg row inserts, then the snapshot write
    // aborts (research.md ADR "Storage-failure e2e").
    sqlite(
      dbPath,
      `CREATE TRIGGER fail_snapshot BEFORE INSERT ON cost_basis_snapshots
       BEGIN SELECT RAISE(ABORT, 'simulated storage failure'); END;`
    )
    await confirmButton(page).click()

    const failure = closeSheet(page).getByRole('alert').filter({ hasText: 'Could not' })
    await failure.waitFor()
    expect(await textOf(failure)).toBe(SAVE_FAILED)
    expect(await saleInput(page).inputValue()).toBe('24.10')
    const { position, legs, snapshots } = dbRows(dbPath, id)
    expect(legs.map((leg) => leg.leg_role)).not.toContain('LEAPS_CLOSE')
    expect(position).toEqual({ phase: 'PMCC_OPEN', status: 'ACTIVE', closed_date: null })
    expect(snapshots).toHaveLength(snapshotsBefore)

    await sheetButton(page, 'Cancel').click()
    await closeSheet(page).waitFor({ state: 'detached' })
    expect(await cell(page, 'Cost basis / share')).toBe('$8.50')
    expect(await textOf(closeButton(page))).toBe('Close Position →')
  })

  it('Success state closes the loop', async () => {
    const { page } = await closeSheetAt()
    await confirmClosePosition(page)

    const text = await sheetText(page)
    expect(text).toContain('PMCC closed')
    expect(text).toContain('+$1,560.00')
    expect(text).toContain('held 308 days · 8 cycles · 62.2% of LEAPS cost recovered by credits')
    // `Final P&L` is the positive control: the success state reads, and states no annualized rate.
    expect(text).toContain('Final P&L')
    expect(text).not.toContain('annualized')
    expect(text).not.toContain('/yr')

    await sheetButton(page, 'Back to positions').click()
    await page.waitForFunction(() => location.hash === '#/')
    await page.getByTestId('position-card-closed').first().waitFor()
  })

  it('The closed position renders from the terminal snapshot', async () => {
    const { page, id } = await closeSheetAt()
    await confirmClosePosition(page)
    await sheetButton(page, 'Back to positions').click()
    await page.waitForFunction(() => location.hash === '#/')
    await openDetail(page, id)

    const banner = page.getByTestId('position-closed-banner')
    expect(await flatText(banner)).toBe('Closed on 2027-07-19 · Final P&L +$1,560.00')
    expect(await page.getByTestId('position-closed-final-pnl').getAttribute('class')).toContain(
      'text-wb-green'
    )
    const badge = page.getByText('PMCC Closed', { exact: true })
    expect(await badge.count()).toBe(1)
    // The header row holds the badge and nothing to press.
    expect(await badge.locator('xpath=..').locator('button').count()).toBe(0)
    for (const testId of ['close-pmcc-btn', 'roll-pmcc-leaps-btn', 'roll-pmcc-short-btn']) {
      expect(await page.getByTestId(testId).count()).toBe(0)
    }
    expect(await cell(page, 'Cost basis at close / share')).toBe('$8.50')
    expect(await cell(page, 'Effective share cost')).toBe('$93.50')
    expect(await cell(page, 'Premium recovered')).toBe('62.2%')
    expect(await summaryStat(page, 'Cycles')).toBe('8 · 8 closed')

    await expandLegTimeline(page)
    const { rows } = await readLeapsTrack(page)
    const sold = rows.at(-1)
    // The track signs each price as cash: the sale is a credit.
    expect([sold?.[0], sold?.[1], sold?.[3]]).toEqual(['Sold to close', '2027-07-19', '+$24.10'])
    expect(
      await drawerContent(page, 'Leg timeline')
        .getByText('Position closed 2027-07-19 · the timeline is complete', { exact: true })
        .count()
    ).toBe(1)

    await page.evaluate(() => {
      location.hash = '#/'
    })
    const card = page
      .getByTestId('position-card-closed')
      .filter({ has: page.locator('[data-testid="position-ticker"]:text-is("XYZ")') })
    await card.waitFor()
    expect(await flatText(card)).toContain('closed — no live marks')
    expect(await footerCell(card, 'Cost basis at close')).toEqual(['$850.00', '$8.50 / share'])
  })

  it('The closed position renders from the terminal snapshot — both lanes read CLOSED and Cycles reads 0 open', async () => {
    const { page, id } = await closeSheetAt()
    await confirmClosePosition(page)
    await sheetButton(page, 'Back to positions').click()
    await page.waitForFunction(() => location.hash === '#/')
    await openDetail(page, id)

    for (const name of ['Short call lane', 'LEAPS lane'] as const) {
      expect(await lane(page, name)).toMatchObject({ status: 'CLOSED', tone: 'muted' })
    }
    expect((await guardrail(page, 'CYCLES')).value).toBe('8 · 8 closed · 0 open')
    // The US-109 drawer keeps its own count, unchanged.
    expect(await summaryStat(page, 'Cycles')).toBe('8 · 8 closed')
  })

  it('The wheel is unchanged', async () => {
    // The wheel's open and close services take today from main's `localToday()` (the wall
    // clock), not WHEELBASE_FAKE_NOW, so this test cannot pin the date. It follows the repo's
    // wheel e2e convention (`localDate`) rather than a literal that would expire.
    const { page } = await launchClose({ fakeNow: null })
    const [year, month, day] = localDate(30).split('-').map(Number)
    await openPosition(page, {
      ticker: 'TSLA',
      strike: '200',
      contracts: '1',
      premium: '5.00',
      year,
      month,
      day
    })
    const [wheel] = await page.evaluate(() => window.api.listPositions())
    await page.evaluate((id) => {
      location.hash = `#/positions/${id}`
    }, wheel.id)
    await page.getByTestId('position-detail').waitFor()

    // The US-4 close form is the positive control for every PMCC-only absence below.
    await page.getByTestId('close-price-input').waitFor()
    const body = await textOf(page.locator('body'))
    expect(body).not.toContain('LEAPS')
    expect(body).not.toContain('cycle')
    expect(body).not.toContain('Effective share cost')
    expect(await closeButton(page).count()).toBe(0)

    await page.fill('[data-testid="close-price-input"]', '2.00')
    await page.click('[data-testid="close-csp-submit"]')
    await page.waitForFunction(() => location.hash === '#/')
    await page.evaluate((id) => {
      location.hash = `#/positions/${id}`
    }, wheel.id)
    await page.getByTestId('position-detail').waitFor()
    await page.getByText(/Closed on /).waitFor()
    expect(await closeButton(page).count()).toBe(0)
  })
})
