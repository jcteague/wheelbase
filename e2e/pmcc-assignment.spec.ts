// [US-111] Record a PMCC short call's assignment. One `it` per row of plans/us-111/plan.md's AC
// Audit (Linear OPT-19), numbered in plan order, with the outline's six rows, the failed save's
// three settlements and the two success states each their own test. Each PMCC is US-109's XYZ
// Background as a patch, seeded through `_test:pmcc-seed-position`, and the app launches with
// `WHEELBASE_FAKE_NOW` at noon Eastern on the story's 2027-08-24 (cycle 9's $118 short expired on
// 2027-08-20 with no outcome recorded) unless a test says otherwise. Every expected value is the
// story's literal.
import type { Page } from 'playwright'
import { afterEach, describe, expect, it } from 'vitest'
import { localToday } from './dates'
import { reachCcOpenState } from './helpers'
import {
  ASSIGNMENT_DATE_INPUT,
  AUG_23,
  CLOSED_TITLE,
  COVERED_TITLE,
  COVER_AND_KEEP,
  DGL_LOSS,
  EXERCISE,
  FAIL_SNAPSHOT_TRIGGER,
  SALE_INPUT,
  SELL_AND_COVER,
  SETTLEMENT_DATE_INPUT,
  SHARE_INPUT,
  assignmentButton,
  assignmentSheet,
  basisAfterLine,
  cardStats,
  cashLine,
  checkedSettlement,
  confirmAssignment,
  confirmButton,
  cycleNetLine,
  dateText,
  dbRows,
  disposeAssignment,
  inputError,
  launchAssignment,
  openAssignmentSheet,
  pickAssignmentDate,
  pickSettlement,
  pickSettlementDate,
  realizedLine,
  saveFailure,
  settlementError,
  settlementLabels,
  settlementLegs,
  settlementNotes,
  sheetButton,
  sheetGroup,
  sheetText,
  typeSalePrice,
  typeSharePrice
} from './pmcc-assignment-helpers'
import { detailBar, tier2Rows, xyzCard } from './pmcc-card-readers'
import { AUG_13, type CloseApp, type Quotes, flatText } from './pmcc-close-helpers'
import { invokedIpcChannels, spyOnIpcChannels, sqlite, tableCount } from './pmcc-helpers'
import { cell } from './pmcc-ledger-helpers'
import { headerBadge, sellButton, sellSheet } from './pmcc-sell-short-helpers'
import {
  DGL_LOSS_PMCC,
  LEAPS_ONLY,
  VARIANTS,
  type Variant,
  expandLegTimeline,
  openDetail,
  readCycle,
  readLeapsTrack,
  seedPmcc,
  seedXyz,
  textOf
} from './pmcc-timeline-helpers'
import { viewDashboard } from './position-card-helpers'

const SAVE_FAILED = 'Could not record the assignment. Your entries are preserved. Try again.'
const NO_OPEN_SHORT = 'This PMCC has no open short call to assign.'
const CANNOT_DELIVER =
  '1 LEAPS contract cannot deliver 200 shares — sell and cover, or cover from the market'
const SELL_AND_COVER_NOTE =
  'better than exercising by $80.00 — the extrinsic value the exercise would forfeit'

const EXERCISE_CASH_LINE =
  'Pay $8,500.00 for 100 shares at $85.00 · deliver at $118.00 for $11,800.00 · settlement cash +$3,300.00'
const EXERCISE_REALIZED =
  'Realized P&L +$2,645.00 — settlement cash $3,300.00 less cost basis $655.00'
const SELL_AND_COVER_CASH_LINE =
  'Sell LEAPS +$3,720.00 · buy 100 shares −$12,140.00 · deliver at $118.00 +$11,800.00 · settlement cash +$3,380.00'
const SELL_AND_COVER_REALIZED =
  'Realized P&L +$2,725.00 — settlement cash $3,380.00 less cost basis $655.00'
const COVER_CASH_LINE =
  'Buy 100 shares −$12,140.00 · deliver at $118.00 +$11,800.00 · cost to cover −$340.00'
const COVER_CYCLE_NET = 'Cycle 9 net −$1.45 / share (−$145.00)'
const COVER_BASIS_AFTER =
  'Cost basis after: $9.95 / share (from $6.55) · effective share cost $94.95 (from $91.55)'

/** The $118 · 2027-08-20 short assigned at its expiration, as data-model § 3.1 writes it. */
const ASSIGNED_AT_EXPIRATION = {
  leg_role: 'SHORT_CALL_ASSIGNED',
  action: 'ASSIGN',
  instrument_type: 'CALL',
  strike: '118.0000',
  expiration: '2027-08-20',
  contracts: 1,
  premium_per_contract: '0.0000',
  fill_price: '118.0000',
  fill_date: '2027-08-20',
  fees: '0.0000'
}

afterEach(async () => {
  await disposeAssignment()
})

type Detail = CloseApp & { id: string }

/** Launches, seeds the XYZ Background with `variant` and opens its detail page. */
async function xyzDetail(
  variant: Variant = VARIANTS.background,
  launch: { fakeNow?: string; quotes?: Quotes } = {}
): Promise<Detail> {
  const app = await launchAssignment(launch)
  const id = await seedXyz(app.page, variant)
  await openDetail(app.page, id)
  return { ...app, id }
}

/** Waits until the quotes have seeded the sheet: sell and cover preselected at the LEAPS mid and
 *  the stock's last price. */
async function waitForQuotedDefaults(page: Page): Promise<void> {
  await expect.poll(() => checkedSettlement(page)).toBe(SELL_AND_COVER)
  await expect.poll(() => page.locator(SALE_INPUT).inputValue()).toBe('37.20')
  await expect.poll(() => page.locator(SHARE_INPUT).inputValue()).toBe('121.40')
}

/** XYZ with `variant` and the Record Assignment sheet open at its quoted defaults. */
async function assignmentSheetAt(
  variant: Variant = VARIANTS.background,
  launch: { fakeNow?: string; quotes?: Quotes } = {}
): Promise<Detail> {
  const detail = await xyzDetail(variant, launch)
  await openAssignmentSheet(detail.page)
  await waitForQuotedDefaults(detail.page)
  return detail
}

/** Sell and cover at the story's prices: sale $37.20, shares $121.40, settled 2027-08-23. */
async function enterSellAndCover(page: Page): Promise<void> {
  await pickSettlement(page, SELL_AND_COVER)
  await typeSalePrice(page, '37.20')
  await typeSharePrice(page, '121.40')
  await pickSettlementDate(page, '2027-08-23')
}

/** Cover and keep at the story's price: shares $121.40, settled 2027-08-23. */
async function enterCoverAndKeep(page: Page): Promise<void> {
  await pickSettlement(page, COVER_AND_KEEP)
  await typeSharePrice(page, '121.40')
  await pickSettlementDate(page, '2027-08-23')
}

/** `Back to positions`, then the position's detail page again. */
async function reopenDetail(page: Page, id: string): Promise<void> {
  await sheetButton(page, 'Back to positions').click()
  await page.waitForFunction(() => location.hash === '#/')
  await openDetail(page, id)
}

/** A signed money figure as a number: `+$2,725.00` → 2725, `−$65.00` → −65. */
function moneyOf(text: string): number {
  const match = /([+−-]?)\$([\d,]+\.\d{2})/.exec(text)
  if (!match) throw new Error(`no money figure in ${text}`)
  const value = Number(match[2].replace(/,/g, ''))
  return match[1] === '−' || match[1] === '-' ? -value : value
}

/** The detail page's action row: each button's test id, in order. */
async function actionRow(page: Page): Promise<string[]> {
  return page
    .locator('div:has(> [data-testid="roll-pmcc-leaps-btn"]) > button')
    .evaluateAll((buttons) => buttons.map((button) => button.getAttribute('data-testid') ?? ''))
}

describe('US-111 — Record a PMCC short call assignment', () => {
  it('The sheet lays out the three settlements side by side', async () => {
    // Pinned the day before the story's today so the LEAPS reads 151 DTE (research Open
    // Question 6).
    const { page } = await assignmentSheetAt(VARIANTS.background, { fakeNow: AUG_23 })

    const assigned = await cardStats(page, 'Assigned short call')
    expect(assigned.stats).toMatchObject({
      Strike: '$118.00',
      Expiration: '2027-08-20',
      Sold: '2027-07-23 at $1.95'
    })
    expect(assigned.line).toBe('100 shares delivered at $118.00 = $11,800.00 received')
    const leaps = await cardStats(page, 'Your LEAPS')
    expect(leaps.stats).toMatchObject({
      Strike: '$85.00',
      Expiration: '2028-01-21 · 151 DTE',
      Mid: '$37.20 ($37.00 × $37.40)'
    })
    expect(leaps.line).toBe('intrinsic $36.40 · extrinsic $0.80')
    expect(await settlementLabels(page)).toEqual([EXERCISE, SELL_AND_COVER, COVER_AND_KEEP])
    expect(await checkedSettlement(page)).toBe(SELL_AND_COVER)
    expect(await settlementNotes(page, SELL_AND_COVER)).toContain(SELL_AND_COVER_NOTE)
  })

  it('Exercise the LEAPS to deliver', async () => {
    const { app, page, id, dbPath } = await xyzDetail()
    await spyOnIpcChannels(app)
    await openAssignmentSheet(page)
    await waitForQuotedDefaults(page)
    const legsBefore = dbRows(dbPath, id).legs.length

    await pickSettlement(page, EXERCISE)
    expect(await dateText(page, ASSIGNMENT_DATE_INPUT)).toBe('2027-08-20')
    expect(await textOf(cashLine(page))).toBe(EXERCISE_CASH_LINE)
    expect(await textOf(realizedLine(page))).toBe(EXERCISE_REALIZED)
    expect(await flatText(sheetGroup(page, 'Result'))).toContain(
      'Forfeits $80.00 of extrinsic value'
    )
    await confirmAssignment(page, CLOSED_TITLE)

    const { position, legs, snapshots } = dbRows(dbPath, id)
    expect(legs).toHaveLength(legsBefore + 2)
    expect(legs.slice(-2)).toEqual([
      ASSIGNED_AT_EXPIRATION,
      {
        leg_role: 'LEAPS_EXERCISED',
        action: 'EXERCISE',
        instrument_type: 'CALL',
        strike: '85.0000',
        expiration: '2028-01-21',
        contracts: 1,
        premium_per_contract: '0.0000',
        fill_price: '85.0000',
        fill_date: '2027-08-20',
        fees: '0.0000'
      }
    ])
    expect(position).toEqual({ phase: 'PMCC_CLOSED', status: 'CLOSED', closed_date: '2027-08-20' })
    expect(snapshots.at(-1)).toEqual({
      trigger_event: 'PMCC_ASSIGNMENT_CLOSED',
      basis_per_share: '6.5500',
      final_pnl: '2645.0000'
    })

    await reopenDetail(page, id)
    expect(await flatText(page.getByTestId('position-closed-banner'))).toBe(
      'Closed on 2027-08-20 · Final P&L +$2,645.00'
    )
    await expandLegTimeline(page)
    expect((await readCycle(page, 9)).outcome).toBe('Assigned')
    expect((await readLeapsTrack(page)).rows.at(-1)?.[0]).toBe('Exercised')
    const channels = await invokedIpcChannels(app)
    expect(channels).toContain('positions:assign-pmcc-short')
    expect(channels.filter((channel) => channel.startsWith('broker:'))).toEqual([])
  })

  it('Sell the LEAPS and buy shares to deliver', async () => {
    const { page, id, dbPath } = await assignmentSheetAt()
    const legsBefore = dbRows(dbPath, id).legs.length

    await enterSellAndCover(page)
    expect(await textOf(cashLine(page))).toBe(SELL_AND_COVER_CASH_LINE)
    expect(await textOf(realizedLine(page))).toBe(SELL_AND_COVER_REALIZED)
    await confirmAssignment(page, CLOSED_TITLE)

    const { position, legs, snapshots } = dbRows(dbPath, id)
    expect(legs).toHaveLength(legsBefore + 3)
    expect(legs.slice(-3)).toEqual([
      ASSIGNED_AT_EXPIRATION,
      expect.objectContaining({
        leg_role: 'LEAPS_CLOSE',
        action: 'SELL',
        premium_per_contract: '37.2000',
        fill_date: '2027-08-23'
      }),
      {
        leg_role: 'ASSIGNMENT_COVER',
        action: 'BUY',
        instrument_type: 'STOCK',
        strike: '118.0000',
        expiration: '2027-08-20',
        contracts: 1,
        premium_per_contract: '0.0000',
        fill_price: '121.4000',
        fill_date: '2027-08-23',
        fees: '0.0000'
      }
    ])
    expect(position).toEqual({ phase: 'PMCC_CLOSED', status: 'CLOSED', closed_date: '2027-08-23' })
    expect(snapshots.at(-1)?.final_pnl).toBe('2725.0000')
    // The exercise's figure is the story's trap: selling and covering captured the extrinsic.
    expect(snapshots.at(-1)?.final_pnl).not.toBe('2645.0000')
    expect(await sheetText(page)).toContain('+$2,725.00')
    expect(await sheetText(page)).not.toContain('+$2,645.00')

    await reopenDetail(page, id)
    const banner = await flatText(page.getByTestId('position-closed-banner'))
    expect(banner).toBe('Closed on 2027-08-23 · Final P&L +$2,725.00')
    expect(banner).not.toContain('+$2,645.00')
  })

  it('Buy shares to deliver and keep the LEAPS', async () => {
    const { page, id, dbPath } = await assignmentSheetAt()

    await enterCoverAndKeep(page)
    expect(await textOf(cashLine(page))).toBe(COVER_CASH_LINE)
    expect(await textOf(cycleNetLine(page))).toBe(COVER_CYCLE_NET)
    expect(await cycleNetLine(page).getAttribute('class')).toContain('text-wb-red')
    expect(await textOf(basisAfterLine(page))).toBe(COVER_BASIS_AFTER)
    await confirmAssignment(page, COVERED_TITLE)
    await sheetButton(page, 'Done').click()
    await assignmentSheet(page).waitFor({ state: 'detached' })

    const { position, legs } = dbRows(dbPath, id)
    expect(position).toEqual({ phase: 'PMCC_OPEN', status: 'ACTIVE', closed_date: null })
    expect(legs.find((leg) => leg.leg_role === 'SHORT_CALL_ASSIGNED')).toMatchObject({
      action: 'BUY',
      premium_per_contract: '3.4000'
    })
    await expect.poll(() => textOf(headerBadge(page))).toBe('LEAPS open · no short call')
    expect(await textOf(sellButton(page))).toBe('Sell Short Call →')
    expect(await assignmentButton(page).count()).toBe(0)
    await expect.poll(() => cell(page, 'Cost basis / share')).toBe('$9.95')
    await expandLegTimeline(page)
    expect((await readCycle(page, 9)).rows.at(-1)?.slice(3)).toEqual([
      'cover debit $3.40',
      '−$340.00'
    ])
  })

  it('The realized figures reconcile — exercise equals max if called', async () => {
    const { page } = await launchAssignment()
    const id = await seedXyz(page)
    await viewDashboard(page)
    const card = xyzCard(page)
    await detailBar(card).click()
    const maxIfCalled = (await tier2Rows(card)).find(([label]) => label === 'Max if called')
    expect(maxIfCalled?.[1]).toBe('+$2,645.00')

    await openDetail(page, id)
    await openAssignmentSheet(page)
    await waitForQuotedDefaults(page)
    await pickSettlement(page, EXERCISE)

    const realized = await textOf(realizedLine(page))
    expect(moneyOf(realized)).toBe(moneyOf(maxIfCalled?.[1] ?? ''))
    // $3,300.00 − $655.00 = $2,645.00: the settlement cash less the cost basis, stated in the line.
    expect(realized).toContain('settlement cash $3,300.00 less cost basis $655.00')
  })

  it('The realized figures reconcile — sell and cover beats exercise by the extrinsic', async () => {
    const { page } = await assignmentSheetAt()
    await typeSalePrice(page, '37.20')
    await typeSharePrice(page, '121.40')

    const sellAndCover = moneyOf(await textOf(realizedLine(page)))
    await pickSettlement(page, EXERCISE)
    const exercise = moneyOf(await textOf(realizedLine(page)))
    const exerciseCash = await textOf(cashLine(page))
    const [, note] = await settlementNotes(page, SELL_AND_COVER)
    expect([sellAndCover, exercise]).toEqual([2725, 2645])
    expect(sellAndCover - exercise).toBe(moneyOf(note))
    expect(note).toBe(SELL_AND_COVER_NOTE)

    await pickSettlement(page, SELL_AND_COVER)
    await typeSalePrice(page, '37.50')
    expect(await textOf(realizedLine(page))).toMatch(/^Realized P&L \+\$2,755\.00 — /)
    await pickSettlement(page, EXERCISE)
    expect(await textOf(realizedLine(page))).toBe(EXERCISE_REALIZED)
    expect(await textOf(cashLine(page))).toBe(exerciseCash)
  })

  it('An assignment at a loss is shown as one', async () => {
    const { page } = await launchAssignment({ quotes: DGL_LOSS })
    await openDetail(page, await seedPmcc(page, DGL_LOSS_PMCC))
    await openAssignmentSheet(page)

    // No LEAPS quote: the extrinsic is unknown, so exercise is preselected (research Open
    // Question 7).
    expect(await checkedSettlement(page)).toBe(EXERCISE)
    expect(await textOf(realizedLine(page))).toBe(
      'Realized P&L −$65.00 — settlement cash $1,900.00 less cost basis $1,965.00'
    )
    expect(await realizedLine(page).getAttribute('class')).toContain('text-wb-red')
    expect(await flatText(sheetGroup(page, 'Result'))).toContain(
      'The short strike sat below your effective share cost of $99.65 — this assignment locks in a loss on the diagonal'
    )
    expect(await confirmButton(page).isEnabled()).toBe(true)
  })

  it('Early assignment is recorded on the day it happened', async () => {
    const { page, id, dbPath } = await assignmentSheetAt()

    await pickAssignmentDate(page, '2027-08-11')
    expect((await cardStats(page, 'Assigned short call')).stats.Held).toBe('19 days')
    await pickSettlement(page, EXERCISE)
    await confirmAssignment(page, CLOSED_TITLE)

    const { position } = dbRows(dbPath, id)
    expect(position).toEqual({ phase: 'PMCC_CLOSED', status: 'CLOSED', closed_date: '2027-08-11' })
    expect(settlementLegs(dbPath, id).map((leg) => leg.fill_date)).toEqual([
      '2027-08-11',
      '2027-08-11'
    ])
    await reopenDetail(page, id)
    await expandLegTimeline(page)
    expect((await readCycle(page, 9)).copy).toMatch(/ · 19 days held$/)
  })

  for (const { date, message } of [
    {
      date: '2027-07-22',
      message: 'Assignment date cannot be before the short call was sold (2027-07-23)'
    },
    { date: '2027-08-21', message: 'Assignment date cannot be after the expiration (2027-08-20)' },
    { date: '2027-08-25', message: 'Assignment date cannot be in the future' }
  ]) {
    it(`Reject invalid settlement input — assignment date ${date}`, async () => {
      const { page } = await assignmentSheetAt()

      await pickAssignmentDate(page, date)

      expect(await inputError(page, ASSIGNMENT_DATE_INPUT)).toBe(message)
      expect(await confirmButton(page).isDisabled()).toBe(true)
    })
  }

  it('Reject invalid settlement input — settlement date 2027-08-19', async () => {
    const { page } = await assignmentSheetAt()

    await pickSettlementDate(page, '2027-08-19')

    expect(await inputError(page, SETTLEMENT_DATE_INPUT)).toBe(
      'Settlement date cannot be before the assignment date'
    )
    expect(await confirmButton(page).isDisabled()).toBe(true)
  })

  it('Reject invalid settlement input — LEAPS sale price $0.00', async () => {
    const { page } = await assignmentSheetAt()

    await typeSalePrice(page, '0.00')

    expect(await inputError(page, SALE_INPUT)).toBe('LEAPS sale price must be greater than zero')
    expect(await confirmButton(page).isDisabled()).toBe(true)
  })

  it('Reject invalid settlement input — share purchase price $0.00', async () => {
    const { page } = await assignmentSheetAt()

    await typeSharePrice(page, '0.00')

    expect(await inputError(page, SHARE_INPUT)).toBe(
      'Share purchase price must be greater than zero'
    )
    expect(await confirmButton(page).isDisabled()).toBe(true)
  })

  it('Reject when no short call is open', async () => {
    const { page, dbPath } = await launchAssignment({ fakeNow: AUG_13 })
    const id = await seedPmcc(page, LEAPS_ONLY)
    await openDetail(page, id)
    await page.getByTestId('roll-pmcc-leaps-btn').waitFor()
    expect(await assignmentButton(page).count()).toBe(0)

    const legsBefore = tableCount(dbPath, 'legs')
    const snapshotsBefore = tableCount(dbPath, 'cost_basis_snapshots')
    const result = await page.evaluate(
      (positionId) => window.api.assignPmccShort({ positionId, settlement: 'EXERCISE' }),
      id
    )

    expect(result).toEqual({
      ok: false,
      errors: [{ field: '__root__', code: 'no_open_short_call', message: NO_OPEN_SHORT }]
    })
    expect(tableCount(dbPath, 'legs')).toBe(legsBefore)
    expect(tableCount(dbPath, 'cost_basis_snapshots')).toBe(snapshotsBefore)
  })

  it('Reject exercise when the LEAPS cannot cover the short', async () => {
    const { page } = await assignmentSheetAt(VARIANTS.twoShortContracts)

    await pickSettlement(page, EXERCISE)
    await expect.poll(() => settlementError(page)).toBe(CANNOT_DELIVER)
    expect(await confirmButton(page).isDisabled()).toBe(true)

    for (const settlement of [SELL_AND_COVER, COVER_AND_KEEP]) {
      await pickSettlement(page, settlement)
      await expect.poll(() => settlementError(page)).toBe('')
      expect(await textOf(cashLine(page))).not.toBe('')
      expect(await confirmButton(page).isEnabled()).toBe(true)
    }
  })

  for (const { name, settlement, enter } of [
    {
      name: 'exercise',
      settlement: EXERCISE,
      enter: (page: Page) => pickSettlement(page, EXERCISE)
    },
    { name: 'sell and cover', settlement: SELL_AND_COVER, enter: enterSellAndCover },
    { name: 'cover and keep', settlement: COVER_AND_KEEP, enter: enterCoverAndKeep }
  ]) {
    it(`A failed save leaves the position untouched — ${name}`, async () => {
      const { page, id, dbPath } = await assignmentSheetAt()
      const snapshotsBefore = dbRows(dbPath, id).snapshots.length
      await enter(page)

      // A storage failure inside the transaction: the legs insert, then the snapshot write
      // aborts.
      sqlite(dbPath, FAIL_SNAPSHOT_TRIGGER)
      await confirmButton(page).click()

      await saveFailure(page).waitFor()
      expect(await textOf(saveFailure(page))).toBe(SAVE_FAILED)
      expect(await checkedSettlement(page)).toBe(settlement)
      if (settlement !== EXERCISE) {
        expect(await page.locator(SHARE_INPUT).inputValue()).toBe('121.40')
      }
      if (settlement === SELL_AND_COVER) {
        expect(await page.locator(SALE_INPUT).inputValue()).toBe('37.20')
      }
      const { position, snapshots } = dbRows(dbPath, id)
      expect(settlementLegs(dbPath, id)).toEqual([])
      expect(position).toEqual({ phase: 'PMCC_OPEN', status: 'ACTIVE', closed_date: null })
      expect(snapshots).toHaveLength(snapshotsBefore)

      await sheetButton(page, 'Cancel').click()
      await assignmentSheet(page).waitFor({ state: 'detached' })
      expect(await textOf(assignmentButton(page))).toBe('Record Assignment →')
      expect(await cell(page, 'Cost basis / share')).toBe('$6.55')
    })
  }

  it('Success state matches the settlement — closing', async () => {
    const { page } = await assignmentSheetAt()
    await enterSellAndCover(page)
    await confirmAssignment(page, CLOSED_TITLE)

    const text = await sheetText(page)
    expect(text).toContain('PMCC closed')
    expect(text).toContain('+$2,725.00')

    await sheetButton(page, 'Back to positions').click()
    await page.waitForFunction(() => location.hash === '#/')
    await page
      .getByTestId('position-card-closed')
      .filter({ has: page.locator('[data-testid="position-ticker"]:text-is("XYZ")') })
      .waitFor()
  })

  it('Success state matches the settlement — cover and keep', async () => {
    const { page } = await assignmentSheetAt()
    await enterCoverAndKeep(page)
    await confirmAssignment(page, COVERED_TITLE)

    const text = await sheetText(page)
    expect(text).toContain('Short call covered')
    expect(text).toContain('$9.95 / share')

    await sheetButton(page, 'Sell the next short call →').click()
    await sellSheet(page).waitFor()
    expect(await assignmentSheet(page).count()).toBe(0)
  })

  it('Record Assignment is offered while the short is open and after its expiration', async () => {
    const open = await xyzDetail(VARIANTS.background, { fakeNow: AUG_13 })
    await assignmentButton(open.page).waitFor()
    expect(await textOf(assignmentButton(open.page))).toBe('Record Assignment →')
    expect(await actionRow(open.page)).toEqual([
      'roll-pmcc-short-btn',
      'close-pmcc-short-early-btn',
      'record-pmcc-assignment-btn',
      'roll-pmcc-leaps-btn'
    ])
    await disposeAssignment()

    const expired = await xyzDetail()
    await assignmentButton(expired.page).waitFor()
    // [US-118] An expired short offers no Roll Short Call or Close Short Early.
    expect(await actionRow(expired.page)).toEqual([
      'record-pmcc-expiration-btn',
      'record-pmcc-assignment-btn',
      'roll-pmcc-leaps-btn'
    ])
  })

  it('The wheel is unchanged', async () => {
    // The wheel's services take today from the wall clock, not WHEELBASE_FAKE_NOW, so this test
    // follows call-away.spec.ts: the covered call expires today and is called away at $182.
    const { page, dbPath } = await launchAssignment({ fakeNow: null })
    await reachCcOpenState(page, '182', '2.30', localToday())
    const [wheel] = await page.evaluate(() => window.api.listPositions())

    // `Record Call-Away →` is the positive control for every PMCC-only absence below.
    await page.getByTestId('record-call-away-btn').waitFor()
    expect(await assignmentButton(page).count()).toBe(0)
    expect(await textOf(page.locator('body'))).not.toContain('LEAPS')

    await page.getByTestId('record-call-away-btn').click()
    await page.waitForSelector('text=Record Call-Away')
    await page.getByTestId('call-away-submit').click()
    await page.waitForSelector('text=Cycle Summary')
    expect(await textOf(page.locator('body'))).toMatch(/\+\$780|\+780/)

    const { position, legs } = dbRows(dbPath, wheel.id)
    expect(position.phase).toBe('WHEEL_COMPLETE')
    expect(
      legs.filter((leg) => ['LEAPS_EXERCISED', 'ASSIGNMENT_COVER'].includes(leg.leg_role))
    ).toEqual([])
  })
})
