// [US-126] A position's current cost basis is the most recently recorded one, even when a leg is
// backdated (Linear OPT-31). One `it` per acceptance scenario, named as the AC names it, plus one
// for early close after a covered-call roll. PMCCs are US-109's XYZ Background cut before the
// 2027-07-09 LEAPS roll (`VARIANTS.atCycle8BeforeLeapsRoll`), which each test records itself so
// its snapshot is the last one written; the app runs at noon Eastern on 2027-07-19, or on cycle 8's
// 2027-07-16 expiration day when a test buys that short back (US-118 offers Close Short Early only
// while the short is open). Wheels run on
// the real clock (`WHEELBASE_FAKE_NOW` does not reach the wheel writers) with the AC's dollar
// figures. `setRecordedTime` sets the clock time a snapshot was recorded at. Every expected value
// is the story's literal (plans/us-126/data-model.md § 5).
import type { Locator, Page } from 'playwright'
import { afterEach, describe, expect, it } from 'vitest'
import { localDate, localToday } from './dates'
import { selectDate } from './helpers'
import {
  RUNNING_BASIS_COLUMN,
  getCellText,
  getLegHistoryRowByRole,
  getLegHistoryTable,
  normalize
} from './leg-history-helpers'
import {
  type CloseApp,
  confirmClosePosition,
  disposeClose,
  flatText,
  launchClose,
  openCloseSheet,
  pickFillDate,
  typeSale
} from './pmcc-close-helpers'
import { cell, snapshots } from './pmcc-ledger-helpers'
import {
  confirmClose,
  confirmExpiration,
  fillCloseShortEarly,
  finishRetire,
  openCloseShortEarlySheet,
  openExpirationSheet
} from './pmcc-retire-helpers'
import { positionDetail } from './pmcc-roll-helpers'
import { VARIANTS, openDetail, seedXyz } from './pmcc-timeline-helpers'
import { cardFor, footerText } from './position-card-helpers'
import { currentSnapshot, listItem, setRecordedTime } from './snapshot-order-helpers'

afterEach(async () => {
  await disposeClose()
})

type Opened = CloseApp & { id: string }

// ── PMCC ─────────────────────────────────────────────────────────────────────

/** The Background's LEAPS roll: sell the $80 · 2027-09-17 at $26.00, buy the $85 · 2028-01-21. */
async function rollLeaps(page: Page, positionId: string, fillDate: string): Promise<void> {
  const result = await page.evaluate((payload) => window.api.rollPmccLeaps(payload), {
    positionId,
    proceedsPerContract: 26,
    replacementDebitPerContract: 23.5,
    newStrike: 85,
    newExpiration: '2028-01-21',
    fillDate
  })
  if (!result.ok) throw new Error(`rollPmccLeaps failed: ${JSON.stringify(result)}`)
}

/** XYZ with cycle 8's $112 short open and the LEAPS roll, dated `leapsRollFill`, recorded last. */
async function xyzAfterLeapsRoll(app: CloseApp, leapsRollFill = '2027-07-09'): Promise<string> {
  const id = await seedXyz(app.page, VARIANTS.atCycle8BeforeLeapsRoll)
  await rollLeaps(app.page, id, leapsRollFill)
  await openDetail(app.page, id)
  return id
}

/** Noon Eastern on cycle 8's expiration day: its short is still open. */
const JUL_16 = '2027-07-16T16:00:00Z'

async function launchXyz({
  leapsRollFill,
  fakeNow
}: { leapsRollFill?: string; fakeNow?: string } = {}): Promise<Opened> {
  const app = await launchClose(fakeNow === undefined ? {} : { fakeNow })
  return { ...app, id: await xyzAfterLeapsRoll(app, leapsRollFill) }
}

/** Buys cycle 8's short back at $0.55, dated 2027-07-02, through Close Short Early. */
async function buyBackOnJul02(page: Page): Promise<void> {
  await openCloseShortEarlySheet(page)
  await fillCloseShortEarly(page, { cost: '0.55', fillDate: '2027-07-02' })
  await confirmClose(page)
  await finishRetire(page, 'close')
}

/** Records cycle 8's expiration through Record Expiration. */
async function recordExpiration(page: Page): Promise<void> {
  await openExpirationSheet(page)
  await confirmExpiration(page)
  await finishRetire(page, 'expire')
}

/** Sells the LEAPS at $24.10 through Close Position, filled `fillDate`. */
async function closeLeaps(page: Page, fillDate: string): Promise<void> {
  await openCloseSheet(page)
  await typeSale(page, '24.10')
  if (fillDate !== '2027-07-19') await pickFillDate(page, fillDate)
  await confirmClosePosition(page)
}

/** Each snapshot's trigger and trade date, in history order. */
async function history(page: Page, id: string): Promise<Array<[string, string]>> {
  return (await snapshots(page, id)).map((s) => [s.triggerEvent, s.snapshotAt.slice(0, 10)])
}

const triggers = async (page: Page, id: string): Promise<string[]> =>
  (await snapshots(page, id)).map((s) => s.triggerEvent)

// ── Wheel ────────────────────────────────────────────────────────────────────

type WheelDates = { cspFill: string; assigned: string; ccFill: string }

/** AAPL $180 put at $3.50, assigned, then the $182 call at $2.30 expiring in 30 days. */
async function aaplCcOpen(page: Page, dates: WheelDates): Promise<string> {
  return page.evaluate(
    async ({ cspFill, assigned, ccFill, expiration }) => {
      const created = await window.api.createPosition({
        ticker: 'AAPL',
        strike: 180,
        expiration,
        contracts: 1,
        premiumPerContract: 3.5,
        fillDate: cspFill
      })
      if (!created.ok) throw new Error(`createPosition failed: ${JSON.stringify(created)}`)
      const positionId = created.position.id
      const assignedResult = await window.api.assignPosition({
        positionId,
        assignmentDate: assigned
      })
      if (!assignedResult.ok) throw new Error(`assignPosition failed`)
      const cc = await window.api.openCoveredCall({
        positionId,
        strike: 182,
        expiration,
        contracts: 1,
        premiumPerContract: 2.3,
        fillDate: ccFill
      })
      if (!cc.ok) throw new Error(`openCoveredCall failed: ${JSON.stringify(cc)}`)
      return positionId
    },
    { ...dates, expiration: localDate(30) }
  )
}

/** The $185 call expiring in 60 days: cost to close $1.00, new premium $2.80, filled today. */
const ROLL_TO_185 = { strike: '185', costToClose: '1.00', premium: '2.80' }

async function rollCcThroughSheet(page: Page): Promise<void> {
  await page.click('[data-testid="roll-cc-btn"]')
  await page.waitForSelector('text=Roll Covered Call')
  await page.fill('[aria-label="New Strike"]', ROLL_TO_185.strike)
  await selectDate(page, '[aria-label="New Expiration"]', localDate(60))
  await page.fill('[aria-label="Cost to Close"]', ROLL_TO_185.costToClose)
  await page.fill('[aria-label="Premium / Share"]', ROLL_TO_185.premium)
  await page.click('button:has-text("Confirm Roll")')
  await page.waitForSelector('text=CC Rolled Successfully')
}

async function rollCcThroughApi(page: Page, positionId: string): Promise<void> {
  const result = await page.evaluate((payload) => window.api.rollCc(payload), {
    positionId,
    costToClosePerContract: 1,
    newPremiumPerContract: 2.8,
    newStrike: 185,
    newExpiration: localDate(60),
    fillDate: localToday()
  })
  if (!result.ok) throw new Error(`rollCc failed: ${JSON.stringify(result)}`)
}

/** The open sheet: the nearest ancestor of its subtitle that also holds `bodyText`. */
function openSheet(page: Page, bodyText: string): Locator {
  return page
    .getByTestId('sheet-subtitle')
    .locator(`xpath=ancestor::*[contains(normalize-space(.), "${bodyText}")][1]`)
}

async function openWheelDetail(page: Page, positionId: string): Promise<void> {
  await page.evaluate((id) => {
    location.hash = `#/positions/${id}`
  }, positionId)
  await page.waitForSelector('[data-testid="position-detail"]')
}

/** Back to the positions list, refetched. */
async function showPositions(page: Page): Promise<void> {
  await page.evaluate(() => {
    location.hash = '#/'
  })
  await cardFor(page, 'AAPL').waitFor()
}

/**
 * The AC's wheel: the call sold today and recorded at 6:00 PM, then rolled the same day and
 * recorded at 9:00 AM the next morning. Opens the detail page after a reload.
 */
async function aaplRolledADayLate(): Promise<Opened> {
  const app = await launchClose({ fakeNow: null })
  const today = localToday()
  const id = await aaplCcOpen(app.page, { cspFill: today, assigned: today, ccFill: today })
  setRecordedTime(app.dbPath, id, 'CC_OPEN', '18:00')
  await openWheelDetail(app.page, id)
  await rollCcThroughSheet(app.page)
  setRecordedTime(app.dbPath, id, 'CC_ROLL', '09:00')
  await app.page.reload()
  await openWheelDetail(app.page, id)
  return { ...app, id }
}

const CARD_AFTER_ROLL = 'Cost basis$172.40/ sharePremium collected$760.00to date'
const WHEEL_TRIGGERS = ['CSP_OPEN', 'CSP_ASSIGN', 'CC_OPEN', 'CC_ROLL']

async function runningBasis(page: Page, role: string): Promise<string> {
  const row = await getLegHistoryRowByRole(page, role, { exact: true })
  return getCellText(row, RUNNING_BASIS_COLUMN)
}

// ── Scenarios ────────────────────────────────────────────────────────────────

describe('US-126 — current cost basis is the most recently recorded one', () => {
  it('A buyback dated before a recorded LEAPS roll becomes the current basis', async () => {
    const { page, id } = await launchXyz({ fakeNow: JUL_16 })

    await buyBackOnJul02(page)

    expect(await currentSnapshot(page, id)).toMatchObject({
      triggerEvent: 'PMCC_SHORT_CLOSED',
      basisPerShare: '9.0500'
    })
    const item = await listItem(page, id)
    expect(item).toMatchObject({ effectiveCostBasis: '9.0500', premiumCollected: '1345.0000' })
    const { pmccLedger } = await positionDetail(page, id)
    expect(pmccLedger).toMatchObject({
      basisPerShare: item.effectiveCostBasis,
      shortCreditsTotal: item.premiumCollected
    })
    await expect.poll(() => cell(page, 'Cost basis / share')).toBe('$9.05')
  })

  it('A short-call roll dated before a recorded LEAPS roll becomes the current basis', async () => {
    const { page, id } = await launchXyz()

    const result = await page.evaluate(
      (positionId) =>
        window.api.rollPmccShortCall({
          positionId,
          costToClosePerContract: 0.9,
          newPremiumPerContract: 1.6,
          newStrike: 114,
          newExpiration: '2027-08-20',
          fillDate: '2027-07-02'
        }),
      id
    )
    expect(result.ok).toBe(true)

    const current = await currentSnapshot(page, id)
    expect(current).toMatchObject({ triggerEvent: 'PMCC_SHORT_ROLL', basisPerShare: '7.8000' })
    expect((await positionDetail(page, id)).pmccLedger?.basisPerShare).toBe(current.basisPerShare)
  })

  it('An expiration recorded after a later-dated LEAPS roll is the latest event', async () => {
    const { page, id } = await launchXyz({ leapsRollFill: '2027-07-19' })

    await recordExpiration(page)

    expect((await currentSnapshot(page, id)).triggerEvent).toBe('PMCC_SHORT_EXPIRED')
  })

  it('A PMCC closed on the day its last short expired shows its final P&L', async () => {
    const { page, id, dbPath } = await launchXyz()
    await recordExpiration(page)
    setRecordedTime(dbPath, id, 'PMCC_SHORT_EXPIRED', '15:00')

    await closeLeaps(page, '2027-07-16')
    setRecordedTime(dbPath, id, 'PMCC_LEAPS_CLOSED', '09:00')
    await page.reload()
    await openDetail(page, id)

    expect(await currentSnapshot(page, id)).toMatchObject({
      triggerEvent: 'PMCC_LEAPS_CLOSED',
      finalPnl: '1560.0000'
    })
    expect(await flatText(page.getByTestId('position-closed-banner'))).toContain(
      'Final P&L +$1,560.00'
    )
  })

  it('History keeps trade-date order', async () => {
    const { page, id } = await launchXyz({ fakeNow: JUL_16 })

    await buyBackOnJul02(page)

    expect(await history(page, id)).toEqual([
      ['PMCC_SHORT_CLOSED', '2027-07-02'],
      ['PMCC_LEAPS_ROLL', '2027-07-09']
    ])
  })

  it('A wheel roll recorded a day late becomes the current basis', async () => {
    const { page, id } = await aaplRolledADayLate()

    expect(await currentSnapshot(page, id)).toMatchObject({
      triggerEvent: 'CC_ROLL',
      basisPerShare: '172.4000'
    })
    await showPositions(page)
    expect(await footerText(cardFor(page, 'AAPL'))).toBe(CARD_AFTER_ROLL)
  })

  it('The next wheel leg builds on the most recently recorded basis', async () => {
    const { page } = await aaplRolledADayLate()

    await page.click('[data-testid="record-call-away-btn"]')
    await page.waitForSelector('text=Record Call-Away')
    await page.click('[data-testid="call-away-submit"]')
    await page.waitForSelector('text=Cycle Summary')

    const success = normalize(await openSheet(page, 'Cycle Summary').textContent())
    // The call-away views print P&L without a thousands separator.
    expect(success).toContain('+$1260.00')
    expect(success).not.toContain('1080')
    await page.locator('text=View full position history').first().click()
    await page.waitForSelector('[data-testid="position-detail"]')
    const footer = normalize(await (await getLegHistoryTable(page)).locator('tfoot').textContent())
    expect(footer).toContain('Final P&L')
    expect(footer).toContain('$1260.00')
  })

  it('Wheel history keeps trade-date order', async () => {
    const { page, id } = await aaplRolledADayLate()

    expect(await triggers(page, id)).toEqual(WHEEL_TRIGGERS)
    expect(await runningBasis(page, 'CC Open')).toBe('$174.20')
    expect(await runningBasis(page, 'Roll')).toBe('$172.40')
  })

  it('Entries recorded in date order are unchanged', async () => {
    const app = await launchClose()
    const { page } = app

    // PMCC: each entry on its own day, recorded in date order.
    const xyz = await xyzAfterLeapsRoll(app)
    await recordExpiration(page)
    expect(await listItem(page, xyz)).toMatchObject({
      effectiveCostBasis: '8.5000',
      premiumCollected: '1400.0000'
    })
    await closeLeaps(page, '2027-07-19')
    expect(await currentSnapshot(page, xyz)).toMatchObject({
      triggerEvent: 'PMCC_LEAPS_CLOSED',
      finalPnl: '1560.0000'
    })
    expect(await history(page, xyz)).toEqual([
      ['PMCC_LEAPS_ROLL', '2027-07-09'],
      ['PMCC_SHORT_EXPIRED', '2027-07-16'],
      ['PMCC_LEAPS_CLOSED', '2027-07-19']
    ])

    // Wheel: each entry on its own day, rolled today.
    const aapl = await aaplCcOpen(page, {
      cspFill: localDate(-3),
      assigned: localDate(-2),
      ccFill: localDate(-1)
    })
    await rollCcThroughApi(page, aapl)
    expect((await currentSnapshot(page, aapl)).basisPerShare).toBe('172.4000')
    expect(await triggers(page, aapl)).toEqual(WHEEL_TRIGGERS)
    await showPositions(page)
    expect(await footerText(cardFor(page, 'AAPL'))).toBe(CARD_AFTER_ROLL)
    await openWheelDetail(page, aapl)
    expect(
      await Promise.all(
        ['CSP Open', 'Assign', 'CC Open', 'Roll From', 'Roll'].map((role) =>
          runningBasis(page, role)
        )
      )
    ).toEqual(['$176.50', '$176.50', '$174.20', '—', '$172.40'])
  })
})

describe('US-126 — covered-call actions after a roll', () => {
  it('Closing a rolled covered call early buys back the call it was rolled to', async () => {
    const { page } = await launchClose({ fakeNow: null })
    const today = localToday()
    const id = await aaplCcOpen(page, { cspFill: today, assigned: today, ccFill: today })
    await rollCcThroughApi(page, id)
    await openWheelDetail(page, id)

    await page.click('[data-testid="close-cc-early-btn"]')
    await page.waitForSelector('text=Close Covered Call Early')
    // The sheet names the $185 call the roll opened, not the $182 call it replaced.
    expect(normalize(await page.getByTestId('sheet-subtitle').textContent())).toBe(
      `CALL $185.00 · ${localDate(60)}`
    )
    await page.fill('[data-testid="cc-close-price"]', '1.00')
    await selectDate(page, '[data-testid="cc-close-fill-date"]', today)
    await page.click('[data-testid="cc-close-submit"]')
    await page.waitForSelector('text=AAPL CC Closed')

    expect(normalize(await page.getByTestId('sheet-subtitle').textContent())).toBe(
      'CALL $185.00 · filled $1.00'
    )
    const sheet = openSheet(page, 'Open premium')
    const openPremium = sheet.locator('div:has(> span:text-is("Open premium"))')
    expect(normalize(await openPremium.textContent())).toBe('Open premium$2.80')
    // ($2.80 rolled premium − $1.00 to close) × 100, not the $2.30 call the roll replaced.
    expect(await sheet.getByText('+$180.00', { exact: true }).count()).toBe(1)
    const legs = (await positionDetail(page, id)).legs
    expect(legs.find((leg) => leg.legRole === 'CC_CLOSE')).toMatchObject({
      strike: '185.0000',
      expiration: localDate(60)
    })
  })
})
