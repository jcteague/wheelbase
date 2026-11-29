// [US-119] Retire the PMCC short call — record expiration or close early. One `it` per row of
// plans/us-119/plan.md's AC Audit (Linear OPT-25). Each PMCC is US-109's XYZ Background cut at the
// day before the outcome being recorded (`VARIANTS.atCycle8Open` / `atCycle5Open`, data-model.md
// § 9), seeded through `_test:pmcc-seed-position`, and the app launches with `WHEELBASE_FAKE_NOW`
// at noon Eastern on the story's date. Every expected value is the story's literal.
import type { Locator, Page } from 'playwright'
import { afterEach, describe, expect, it } from 'vitest'
import { localToday } from './dates'
import { reachCcOpenState } from './helpers'
import { setIvSeries } from './ivr-helpers'
import { sqlite } from './pmcc-helpers'
import { cell, snapshots } from './pmcc-ledger-helpers'
import {
  COST_INPUT,
  FILL_DATE_INPUT,
  cardLines,
  cardText,
  closeShortEarlyButton,
  confirmClose,
  confirmExpiration,
  describedError,
  fillCloseShortEarly,
  finishRetire,
  openCloseShortEarlySheet,
  openExpirationSheet,
  readSuccess,
  recordExpirationButton,
  retireSheet,
  sheetButton,
  sheetCard
} from './pmcc-retire-helpers'
import { positionDetail } from './pmcc-roll-helpers'
import { headerBadge, sellButton, sellSheet } from './pmcc-sell-short-helpers'
import {
  LEAPS_ONLY,
  VARIANTS,
  type Variant,
  disposeTimeline,
  expandLegTimeline,
  launchTimeline,
  openDetail,
  readCycle,
  seedXyz,
  showTimeline,
  summaryStat,
  textOf,
  timelineDbPath
} from './pmcc-timeline-helpers'

/** Noon Eastern on each story date. */
const JUL_15 = '2027-07-15T16:00:00Z'
const JUL_19 = '2027-07-19T16:00:00Z'
const APR_02 = '2027-04-02T16:00:00Z'

const ASSIGNMENT_WARNING =
  'XYZ closed at $114.30 on 2027-07-16, at or above the $112.00 strike — this call may have been ' +
  'assigned. Check with your broker; if it was, record an assignment instead.'
const NO_CLOSE_LINE = 'Confirm with your broker that this call was not assigned'
const CLOSED_EARLY_NET = '+$1.65 / share (+$165.00) · 75.0% of max captured · 18 days held'
const EXPIRED_NET = 'Cycle 8 net +$2.40 / share (+$240.00) · 100% of max'
const SELL_NEXT = 'Sell the next short call →'

afterEach(async () => {
  await disposeTimeline()
})

type Detail = { page: Page; id: string }

/** Launches at `fakeNow`, seeds the XYZ Background with `variant` and opens its detail page. */
async function xyzDetail(fakeNow: string, variant: Variant): Promise<Detail> {
  const page = await launchTimeline(fakeNow)
  const id = await seedXyz(page, variant)
  await openDetail(page, id)
  return { page, id }
}

/** Cycle 8's $112 short past its 2027-07-16 expiration, valued 2027-07-19. */
const cycle8Expired = (): Promise<Detail> => xyzDetail(JUL_19, VARIANTS.atCycle8Open)

/** Cycle 5's $114 short open on 2027-04-02, with the Close Short Early sheet open. */
async function cycle5CloseSheet(): Promise<Detail> {
  const detail = await xyzDetail(APR_02, VARIANTS.atCycle5Open)
  await openCloseShortEarlySheet(detail.page)
  return detail
}

const confirmCloseButton = (page: Page): Locator => sheetButton(page, 'close', 'Confirm Close')

/** Leg roles recorded on the position, straight from `positions:get`. */
async function legRoles(page: Page, id: string): Promise<string[]> {
  return (await positionDetail(page, id)).legs.map((leg) => leg.legRole)
}

describe('US-119 — Retire the PMCC short call', () => {
  it('Record the short call expiring worthless', async () => {
    const { page } = await cycle8Expired()
    expect(await summaryStat(page, 'Open cycle credit')).toBe('+$2.40 / share · open')

    await openExpirationSheet(page)
    await confirmExpiration(page)
    await finishRetire(page, 'expire')

    await expect.poll(() => summaryStat(page, 'Open cycle credit')).toBe('—')
    expect(await summaryStat(page, 'Realized net credits')).toBe('+$14.00 / share (+$1,400.00)')
    expect(await cell(page, 'Cost basis / share')).toBe('$8.50')
    await expandLegTimeline(page)
    const cycle8 = await readCycle(page, 8)
    expect(cycle8.outcome).toBe('Expired worthless')
    expect(cycle8.netLabel).toBe('Net credit')
    expect(cycle8.rows.at(-1)?.slice(0, 2)).toEqual(['Expired worthless', '2027-07-16'])
    expect(await textOf(headerBadge(page))).toBe('LEAPS open · no short call')
    expect(await textOf(sellButton(page))).toBe('Sell Short Call →')
    expect(await recordExpirationButton(page).count()).toBe(0)
    expect(await closeShortEarlyButton(page).count()).toBe(0)
  })

  it('The expiration sheet shows what the cycle netted', async () => {
    const { page } = await cycle8Expired()
    await openExpirationSheet(page)

    expect(await cardText(page, 'expire', 'This cycle · 8')).toBe(
      '$112.00 · 2027-07-16 · sold at $2.40 · 24 days held'
    )
    expect((await cardLines(page, 'expire', 'Net'))[0]).toBe(EXPIRED_NET)
    expect(await cardText(page, 'expire', 'Coverage · stays open')).toBe(
      '$85.00 · 2028-01-21 · 186 DTE'
    )
    // The expiration date is the contract's, shown as text: nothing to type or pick.
    const sheet = retireSheet(page, 'expire')
    expect(await sheet.getByText('XYZ $112.00 call · 2027-07-16', { exact: true }).count()).toBe(1)
    expect(await sheet.getByRole('textbox').count()).toBe(0)
    expect(await sheet.locator('button[aria-haspopup="dialog"]').count()).toBe(0)
  })

  it('Record Expiration is offered only once the expiration has passed', async () => {
    const { page } = await xyzDetail(JUL_15, VARIANTS.atCycle8Open)

    expect(await textOf(closeShortEarlyButton(page))).toBe('Close Short Early →')
    expect(await recordExpirationButton(page).count()).toBe(0)
  })

  it('Expiring a short that closed in the money is turned toward assignment', async () => {
    const { page } = await cycle8Expired()
    await setIvSeries(page, { XYZ: { price: 114.3, sessions: { '2027-07-16': 0.3 } } })
    await openExpirationSheet(page)

    const warning = retireSheet(page, 'expire').getByRole('alert')
    await warning.waitFor()
    expect(await textOf(warning)).toBe(ASSIGNMENT_WARNING)
    expect(await warning.getAttribute('style')).toContain('var(--wb-gold)')
    expect(await sheetButton(page, 'expire', 'Confirm Expiration').isEnabled()).toBe(true)
  })

  it('When no closing price is available the warning reads "Confirm with your broker that this call was not assigned"', async () => {
    const { page } = await cycle8Expired()
    await openExpirationSheet(page)

    const line = retireSheet(page, 'expire').getByText(NO_CLOSE_LINE, { exact: true })
    await line.waitFor()
    expect(await line.getAttribute('class')).toContain('text-wb-text-muted')
    expect(await retireSheet(page, 'expire').getByRole('alert').count()).toBe(0)
    expect(await sheetButton(page, 'expire', 'Confirm Expiration').isEnabled()).toBe(true)
  })

  it('Buy the short call back early', async () => {
    const { page } = await cycle5CloseSheet()

    await fillCloseShortEarly(page, { cost: '0.55', fillDate: '2027-04-02' })
    await confirmClose(page)
    expect((await readSuccess(page, 'close')).net).toBe(CLOSED_EARLY_NET)
    await finishRetire(page, 'close')

    await expect.poll(() => cell(page, 'Cost basis / share')).toBe('$16.90')
    await expandLegTimeline(page)
    const cycle5 = await readCycle(page, 5)
    expect(cycle5.outcome).toBe('Closed early')
    const buyback = cycle5.rows.at(-1)
    expect(buyback?.slice(0, 2)).toEqual(['Closed early', '2027-04-02'])
    expect(buyback?.[3]).toBe('−$0.55')
    expect(await textOf(headerBadge(page))).toBe('LEAPS open · no short call')
  })

  it('The close-early sheet previews the net before confirming', async () => {
    const { page, id } = await cycle5CloseSheet()

    await fillCloseShortEarly(page, { cost: '0.55' })

    expect(await cardLines(page, 'close', 'Net')).toEqual([
      'Cycle net +$1.65 / share · 75.0% of max captured',
      'Cost basis after: $16.90 / share (from $16.35)',
      'Effective share cost after: $96.90 (from $96.35)'
    ])
    // Nothing is recorded until Confirm: cycle 5's short is still the open one.
    expect(await legRoles(page, id)).not.toContain('SHORT_CALL_CLOSE')
    expect((await positionDetail(page, id)).pmccOpenLegs?.short?.strike).toBe('114.0000')
  })

  it('A buyback above the credit is allowed and shown as a losing cycle', async () => {
    const { page } = await cycle5CloseSheet()

    await fillCloseShortEarly(page, { cost: '3.10' })

    const net = sheetCard(page, 'close', 'Net').locator(':scope > :first-child')
    expect(await textOf(net)).toBe('Cycle net −$0.90 / share (−$90.00)')
    expect(await net.getAttribute('class')).toContain('text-wb-red')
    expect(await cardText(page, 'close', 'Net')).not.toContain('% of')
    const note = retireSheet(page, 'close').getByRole('status')
    expect(await textOf(note)).toBe(
      'Buying back above the credit collected — this cycle nets a loss'
    )
    expect(await confirmCloseButton(page).isEnabled()).toBe(true)
  })

  it('Reject invalid close-early input: cost to close $0.00', async () => {
    const { page } = await cycle5CloseSheet()

    await fillCloseShortEarly(page, { cost: '0.00' })

    expect(await describedError(page, COST_INPUT)).toBe('Cost to close must be greater than zero')
    expect(await confirmCloseButton(page).isDisabled()).toBe(true)
  })

  it.each([
    ['2027-03-14', 'Fill date cannot be before the short call was sold (2027-03-15)'],
    ['2027-04-17', 'Fill date cannot be after the expiration (2027-04-16)'],
    ['2027-04-03', 'Fill date cannot be in the future']
  ])('Reject invalid close-early input: fill date %s', async (fillDate, message) => {
    const { page } = await cycle5CloseSheet()

    await fillCloseShortEarly(page, { cost: '0.55', fillDate })

    expect(await describedError(page, FILL_DATE_INPUT)).toBe(message)
    expect(await confirmCloseButton(page).isDisabled()).toBe(true)
  })

  it('Reject either action when no short call is open', async () => {
    const page = await launchTimeline(JUL_19)
    const id = await showTimeline(page, LEAPS_ONLY)
    const legsBefore = (await positionDetail(page, id)).legs.length
    const snapshotsBefore = (await snapshots(page, id)).length

    const expired = await page.evaluate(
      (positionId) => window.api.expirePmccShort({ positionId }),
      id
    )
    const closed = await page.evaluate(
      (positionId) => window.api.closePmccShortEarly({ positionId, costToClosePerContract: 0.55 }),
      id
    )

    const rejected = {
      ok: false,
      errors: [
        {
          field: '__root__',
          code: 'no_open_short_call',
          message: 'This PMCC has no open short call to retire.'
        }
      ]
    }
    expect(expired).toEqual(rejected)
    expect(closed).toEqual(rejected)
    expect((await positionDetail(page, id)).legs).toHaveLength(legsBefore)
    expect(await snapshots(page, id)).toHaveLength(snapshotsBefore)
  })

  it('A failed save leaves the cycle open', async () => {
    const { page, id } = await cycle5CloseSheet()
    const snapshotsBefore = (await snapshots(page, id)).length
    await fillCloseShortEarly(page, { cost: '0.55' })

    // A storage failure inside the transaction: the leg row inserts, then the snapshot write
    // aborts (research.md ADR "Storage-failure e2e"; chmod cannot fail a DB the app holds open).
    sqlite(
      timelineDbPath(),
      `CREATE TRIGGER fail_snapshot BEFORE INSERT ON cost_basis_snapshots
       BEGIN SELECT RAISE(ABORT, 'simulated storage failure'); END;`
    )
    await confirmCloseButton(page).click()

    const failure = retireSheet(page, 'close').getByRole('alert').filter({ hasText: 'Could not' })
    await failure.waitFor()
    expect(await textOf(failure)).toBe(
      'Could not record the close. Your entries are preserved. Try again.'
    )
    expect(await page.locator(COST_INPUT).inputValue()).toBe('0.55')

    sqlite(timelineDbPath(), 'DROP TRIGGER fail_snapshot;')
    await page.reload()
    await page.waitForLoadState('domcontentloaded')
    await openDetail(page, id)
    expect(await cell(page, 'Cost basis / share')).toBe('$16.35')
    await expandLegTimeline(page)
    expect((await readCycle(page, 5)).outcome).toBe('Open')
    expect(await legRoles(page, id)).not.toContain('SHORT_CALL_CLOSE')
    expect(await snapshots(page, id)).toHaveLength(snapshotsBefore)
  })

  it('Success state points at the next cycle: after an expiration', async () => {
    const { page } = await cycle8Expired()
    await openExpirationSheet(page)
    await confirmExpiration(page)

    expect(await readSuccess(page, 'expire')).toEqual({
      outcome: 'Expired worthless',
      net: EXPIRED_NET
    })
    expect(await sheetButton(page, 'expire', SELL_NEXT).isVisible()).toBe(true)
    await sheetButton(page, 'expire', 'Done').click()
    await retireSheet(page, 'expire').waitFor({ state: 'detached' })
  })

  it('Success state points at the next cycle: after a buyback', async () => {
    const { page } = await cycle5CloseSheet()
    await fillCloseShortEarly(page, { cost: '0.55' })
    await confirmClose(page)

    expect(await readSuccess(page, 'close')).toEqual({
      outcome: 'Closed early',
      net: CLOSED_EARLY_NET
    })
    expect(await sheetButton(page, 'close', SELL_NEXT).isVisible()).toBe(true)
    await sheetButton(page, 'close', 'Done').click()
    await retireSheet(page, 'close').waitFor({ state: 'detached' })
  })

  it('"Sell the next short call →" opens US-115\'s sheet', async () => {
    const closed = await cycle5CloseSheet()
    await fillCloseShortEarly(closed.page, { cost: '0.55' })
    await confirmClose(closed.page)
    await sheetButton(closed.page, 'close', SELL_NEXT).click()
    await sellSheet(closed.page).waitFor()
    expect(await retireSheet(closed.page, 'close').count()).toBe(0)

    await disposeTimeline()
    const { page } = await cycle8Expired()
    await openExpirationSheet(page)
    await confirmExpiration(page)
    await sheetButton(page, 'expire', SELL_NEXT).click()
    await sellSheet(page).waitFor()
    expect(await retireSheet(page, 'expire').count()).toBe(0)
  })

  it('The wheel is unchanged', async () => {
    // The shipped wheel flows (US-8, US-9) read the wall clock, not WHEELBASE_FAKE_NOW: the
    // renderer's `computeDte` counts UTC days to decide when Record Expiration shows, and the
    // wheel services take `today` from the main process's local day. Pinning the fake clock would
    // reach neither, and this story must not change the wheel to make it reachable. Where the
    // local and UTC days differ (east of UTC in the local morning, or west of it in the local
    // evening) the CC expiring today can read as not yet expired; the cc-expiration and
    // close-cc-early specs drive these paths the same way and share that exposure.
    const page = await launchTimeline(null)
    await reachCcOpenState(page, '182', '2.30', localToday())

    const closeEarly = page.getByTestId('close-cc-early-btn')
    expect(await textOf(closeEarly)).toBe('Close CC Early →')
    await closeEarly.click()
    await page.getByText('Close Covered Call Early', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Cancel', exact: true }).click()

    const recordExpiration = page.getByTestId('record-cc-expiration-btn')
    expect(await textOf(recordExpiration)).toBe('Record Expiration →')
    await recordExpiration.click()
    await page.getByText('Expire Covered Call Worthless').waitFor()
    await page.getByRole('button', { name: 'Confirm Expiration' }).click()
    await page.getByText('AAPL CC Expired Worthless').waitFor()

    expect(await page.getByTestId('close-pmcc-short-early-btn').count()).toBe(0)
    expect(await page.getByTestId('record-pmcc-expiration-btn').count()).toBe(0)
    const body = await textOf(page.locator('body'))
    expect(body).not.toContain('% of max')
    expect(body).not.toContain('of cycle net credit')
    expect(body).not.toMatch(/Cycle \d+ net/)
    expect(body).not.toContain('LEAPS open · no short call')
  })
})
