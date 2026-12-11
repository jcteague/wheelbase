// [US-127] A covered-call roll is refused when it is dated before the call it replaces was sold
// or after that call expired (Linear OPT-32). One `it` per acceptance scenario, named as the AC
// names it, on the story's AAPL wheel: the $180 put at $3.50 assigned (basis $176.50), then the
// $182.00 call sold at $2.30 (basis $174.20). Every dollar figure is the story's literal.
import { addDays, format, parseISO } from 'date-fns'
import type { Page } from 'playwright'
import { afterEach, describe, expect, it } from 'vitest'
import { nyToday } from './dates'
import { selectDate } from './helpers'
import {
  RUNNING_BASIS_COLUMN,
  getCellText,
  getLegHistoryRowByRole,
  normalize
} from './leg-history-helpers'
import { disposeClose, launchClose } from './pmcc-close-helpers'
import { snapshots } from './pmcc-ledger-helpers'
import { positionDetail } from './pmcc-roll-helpers'
import {
  type RollCcPayload,
  openWheelDetail,
  rollCcViaApi,
  seedAaplCcOpen
} from './wheel-roll-helpers'

afterEach(async () => {
  await disposeClose()
})

// ── Fixture dates ────────────────────────────────────────────────────────────
// The story runs on 2027-04-19 with the call expiring three days earlier, 2027-04-16. The wheel
// writers do not see WHEELBASE_FAKE_NOW yet (US-128 will pin the app at 2027-04-19T16:00:00Z and
// turn these into the story's literals), so the app runs on the real clock and each date is an
// offset that keeps the story's gaps. Offsets count from the call's expiration E, and E from New
// York's today, the day the app judges a roll's fill date by.
const shiftDay = (day: string, days: number): string =>
  format(addDays(parseISO(day), days), 'yyyy-MM-dd')

/** Days from today to the call's expiration E: the story's three days ago, or today. */
const EXPIRED_THREE_DAYS_AGO = -3
const EXPIRES_TODAY = 0

/** The story's dates around a call expiring `daysFromToday` from today. */
function storyDates(daysFromToday = EXPIRED_THREE_DAYS_AGO): {
  putFill: string // 2027-03-01, E−46
  assigned: string // 2027-03-19, E−28 — the put's expiration and assignment
  sale: string // 2027-03-22, E−25 — the call was sold
  beforeSale: string // 2027-03-19, E−28 — three days before the sale
  firstRollDay: string // 2027-03-25, E−22 — three days after the sale
  dayBeforeFirstRoll: string // 2027-03-24, E−23
  expiration: string // 2027-04-16, E
  today: string // 2027-04-19, E+3
  firstRollExpiration: string // 2027-05-21, E+35
  secondRollExpiration: string // 2027-06-18, E+63
} {
  const today = nyToday()
  const expiration = shiftDay(today, daysFromToday)
  const e = (days: number): string => shiftDay(expiration, days)
  return {
    putFill: e(-46),
    assigned: e(-28),
    sale: e(-25),
    beforeSale: e(-28),
    firstRollDay: e(-22),
    dayBeforeFirstRoll: e(-23),
    expiration,
    today,
    firstRollExpiration: e(35),
    secondRollExpiration: e(63)
  }
}

type StoryDates = ReturnType<typeof storyDates>

// ── Helpers ──────────────────────────────────────────────────────────────────

type Opened = { page: Page; id: string; dates: StoryDates }

/** Launches the app with the AAPL wheel's call open and its detail page shown. */
async function launchAaplCcOpen(dates: StoryDates = storyDates()): Promise<Opened> {
  const { page } = await launchClose({ fakeNow: null })
  const id = await seedAaplCcOpen(page, {
    putFill: dates.putFill,
    putExpiration: dates.assigned,
    assigned: dates.assigned,
    callFill: dates.sale,
    callExpiration: dates.expiration
  })
  await openWheelDetail(page, id)
  return { page, id, dates }
}

/** The roll to the $185.00 call, buying back at $1.00 and selling at $2.80. */
function rollTo185({ id, dates }: Opened, fillDate: string): RollCcPayload {
  return {
    positionId: id,
    costToClosePerContract: 1,
    newPremiumPerContract: 2.8,
    newStrike: 185,
    newExpiration: dates.firstRollExpiration,
    fillDate
  }
}

/** The roll on to the $187.50 call, buying back at $2.90 and selling at $3.40. */
function rollTo187_50({ id, dates }: Opened, fillDate: string): RollCcPayload {
  return {
    positionId: id,
    costToClosePerContract: 2.9,
    newPremiumPerContract: 3.4,
    newStrike: 187.5,
    newExpiration: dates.secondRollExpiration,
    fillDate
  }
}

async function recordRoll(page: Page, payload: RollCcPayload): Promise<void> {
  const result = await rollCcViaApi(page, payload)
  if (!result.ok) throw new Error(`rollCc failed: ${JSON.stringify(result)}`)
}

const refusedOnFillDate = (code: string, message: string): object => ({
  ok: false,
  errors: [{ field: 'fillDate', code, message }]
})

const beforeSaleMessage = (sale: string): string =>
  `Fill date cannot be before the call being rolled was sold (${sale})`

/** The open covered call as the Roll Covered Call sheet names it; leaves the sheet closed. */
async function openCallShown(page: Page): Promise<string> {
  await page.reload()
  await page.waitForSelector('[data-testid="position-detail"]')
  await page.click('[data-testid="roll-cc-btn"]')
  await page.waitForSelector('text=Roll Covered Call')
  const subtitle = normalize(await page.getByTestId('sheet-subtitle').textContent())
  await page.getByRole('button', { name: 'Cancel' }).click()
  return subtitle
}

/** The running basis on the leg-history row of the roll's new call. */
async function basisAfterRoll(page: Page): Promise<string> {
  await page.reload()
  await page.waitForSelector('[data-testid="position-detail"]')
  return getCellText(
    await getLegHistoryRowByRole(page, 'Roll', { exact: true }),
    RUNNING_BASIS_COLUMN
  )
}

const legRoles = async (page: Page, id: string): Promise<string[]> =>
  (await positionDetail(page, id)).legs.map((leg) => leg.legRole).sort()

const triggers = async (page: Page, id: string): Promise<string[]> =>
  (await snapshots(page, id)).map((s) => s.triggerEvent)

// ── Scenarios ────────────────────────────────────────────────────────────────

describe('US-127 — refuse a covered-call roll dated before the call it replaces', () => {
  it('Refuse a roll dated before the call it replaces', async () => {
    const opened = await launchAaplCcOpen()
    const { page, id, dates } = opened

    const result = await rollCcViaApi(page, rollTo185(opened, dates.beforeSale))

    expect(result).toEqual(
      refusedOnFillDate('close_date_before_open', beforeSaleMessage(dates.sale))
    )
    expect(await legRoles(page, id)).toEqual(['ASSIGN', 'CC_OPEN', 'CSP_OPEN'])
    expect(await triggers(page, id)).toEqual(['CSP_OPEN', 'CSP_ASSIGN', 'CC_OPEN'])
    expect((await positionDetail(page, id)).costBasisSnapshot?.basisPerShare).toBe('174.2000')
    expect(await openCallShown(page)).toBe(`AAPL CALL $182.00 · exp ${dates.expiration}`)
  })

  it('A roll on the day the call was sold is recorded', async () => {
    const { page, dates } = await launchAaplCcOpen()

    await page.click('[data-testid="roll-cc-btn"]')
    await page.waitForSelector('text=Roll Covered Call')
    await page.fill('[aria-label="New Strike"]', '185')
    await selectDate(page, '[aria-label="New Expiration"]', dates.firstRollExpiration)
    await page.fill('[aria-label="Cost to Close"]', '1.00')
    await page.fill('[aria-label="Premium / Share"]', '2.80')
    await selectDate(page, '[aria-label="Fill Date"]', dates.sale)
    await page.getByRole('button', { name: 'Confirm Roll' }).click()
    await page.waitForSelector('text=CC Rolled Successfully')

    expect(await basisAfterRoll(page)).toBe('$172.40')
    expect(await openCallShown(page)).toBe(`AAPL CALL $185.00 · exp ${dates.firstRollExpiration}`)
  })

  it('A second roll is judged against the call the first roll opened', async () => {
    const opened = await launchAaplCcOpen()
    const { page, dates } = opened
    await recordRoll(page, rollTo185(opened, dates.firstRollDay))

    const result = await rollCcViaApi(page, rollTo187_50(opened, dates.dayBeforeFirstRoll))

    expect(result).toEqual(
      refusedOnFillDate('close_date_before_open', beforeSaleMessage(dates.firstRollDay))
    )
  })

  it('The roll form shows the rule before it is sent', async () => {
    const { page, id, dates } = await launchAaplCcOpen()
    await page.click('[data-testid="roll-cc-btn"]')
    await page.waitForSelector('text=Roll Covered Call')

    await selectDate(page, '[aria-label="Fill Date"]', dates.beforeSale)

    const fillDate = page.getByLabel('Fill Date', { exact: true })
    await page.getByText(beforeSaleMessage(dates.sale)).waitFor()
    const describedBy = await fillDate.getAttribute('aria-describedby')
    expect(normalize(await page.locator(`[id="${describedBy}"]`).textContent())).toBe(
      beforeSaleMessage(dates.sale)
    )
    expect(await page.getByRole('button', { name: 'Confirm Roll' }).isDisabled()).toBe(true)
    expect(await legRoles(page, id)).toEqual(['ASSIGN', 'CC_OPEN', 'CSP_OPEN'])
  })

  it('Two rolls on the same day are both recorded', async () => {
    const opened = await launchAaplCcOpen()
    const { page, id, dates } = opened
    await recordRoll(page, rollTo185(opened, dates.sale))

    const result = await rollCcViaApi(page, rollTo187_50(opened, dates.sale))

    expect(result.ok).toBe(true)
    expect(await triggers(page, id)).toEqual([
      'CSP_OPEN',
      'CSP_ASSIGN',
      'CC_OPEN',
      'CC_ROLL',
      'CC_ROLL'
    ])
    expect(await openCallShown(page)).toBe(`AAPL CALL $187.50 · exp ${dates.secondRollExpiration}`)
  })

  it('Refuse a roll dated after the call it replaces expired', async () => {
    const opened = await launchAaplCcOpen()
    const { page, dates } = opened

    const result = await rollCcViaApi(page, rollTo185(opened, dates.today))

    expect(result).toEqual(
      refusedOnFillDate(
        'close_date_after_expiration',
        `Fill date cannot be after the call being rolled expired (${dates.expiration})`
      )
    )
    expect(await openCallShown(page)).toBe(`AAPL CALL $182.00 · exp ${dates.expiration}`)
  })

  it('A roll on the expiration day is recorded', async () => {
    // The call expires today, so the expiration day is not in the future.
    const opened = await launchAaplCcOpen(storyDates(EXPIRES_TODAY))
    const { page, dates } = opened

    await recordRoll(page, {
      ...rollTo185(opened, dates.expiration),
      costToClosePerContract: 0.4
    })

    expect(await basisAfterRoll(page)).toBe('$171.80')
    expect(await openCallShown(page)).toBe(`AAPL CALL $185.00 · exp ${dates.firstRollExpiration}`)
  })

  it('Close Early after a same-day roll acts on the new call', async () => {
    const opened = await launchAaplCcOpen()
    const { page, id, dates } = opened
    await recordRoll(page, rollTo185(opened, dates.sale))
    await page.reload()
    await page.waitForSelector('[data-testid="position-detail"]')

    await page.click('[data-testid="close-cc-early-btn"]')
    await page.waitForSelector('text=Close Covered Call Early')
    expect(normalize(await page.getByTestId('sheet-subtitle').textContent())).toBe(
      `CALL $185.00 · ${dates.firstRollExpiration}`
    )
    await page.fill('[data-testid="cc-close-price"]', '1.50')
    await selectDate(page, '[data-testid="cc-close-fill-date"]', dates.sale)
    await page.click('[data-testid="cc-close-submit"]')
    await page.waitForSelector('text=AAPL CC Closed')

    const legs = (await positionDetail(page, id)).legs
    expect(legs.find((leg) => leg.legRole === 'CC_CLOSE')).toMatchObject({
      strike: '185.0000',
      expiration: dates.firstRollExpiration
    })
  })
})
