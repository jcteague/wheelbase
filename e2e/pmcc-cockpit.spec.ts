// [US-118] The PMCC detail cockpit: two-lane hero, Net P&L, guardrails and header actions. One
// `it` per row of plans/us-118/plan.md's AC Audit (Linear OPT-24), numbered in AC order. Every
// PMCC is US-109's XYZ Background as a patch, or one of its sibling seeds, seeded through
// `_test:pmcc-seed-position`; the app launches with `WHEELBASE_FAKE_NOW` at noon Eastern on the
// scenario's date. Every expected value is the story's literal.
import type { Page } from 'playwright'
import { afterEach, describe, expect, it } from 'vitest'
import {
  AUG_23,
  AUG_24,
  CLOSED_TITLE,
  SELL_AND_COVER,
  XYZ_ASSIGNED,
  confirmAssignment,
  openAssignmentSheet,
  pickSettlement,
  pickSettlementDate,
  sheetButton as assignmentSheetButton,
  typeSalePrice,
  typeSharePrice
} from './pmcc-assignment-helpers'
import { setPmccPhase } from './pmcc-card-helpers'
import {
  BELOW_BREAKEVEN,
  BELOW_BREAKEVEN_QUOTES,
  CLOSING_LEAPS,
  DELTA_DECAYING,
  DISAGREE,
  GOLD,
  IMPT_QUOTES,
  NO_LEAPS_MARK,
  NO_QUOTES,
  WIDE_LEAPS,
  disposeCockpit,
  guardrail,
  guardrailFigures,
  headerActions,
  hero,
  lane,
  laneStatus,
  launchCockpit,
  netPnl,
  recoveryMeter,
  relaunchCockpit,
  stockOnly,
  wheelActionCount,
  wideMark
} from './pmcc-cockpit-helpers'
import {
  JUL_19,
  XYZ_BROKEN,
  XYZ_HEALTHY,
  type CloseApp,
  type Quotes,
  confirmClosePosition,
  fillDateText,
  flatText,
  openCloseSheet,
  saleInput,
  sheetButton
} from './pmcc-close-helpers'
import { localDate } from './dates'
import { reachCcOpenState } from './helpers'
import { occSymbol } from './pmcc-helpers'
import { flatStockQuote, optionSnapshot } from './market-data-fixtures'
import {
  OUTLASTING_SHORT,
  VARIANTS,
  type Variant,
  openDetail,
  seedPmcc,
  seedXyz
} from './pmcc-timeline-helpers'

const POLL = { timeout: 15_000 }

/** The Background's guardrails on 2027-08-13, label → [value, sub]: none reads a quote. */
const BACKGROUND_GUARDRAILS = {
  'EFFECTIVE SHARE COST': [
    '$91.55',
    'short $118.00 is +$26.45 above · call-away locks in +$2,645.00'
  ],
  COVERAGE: ['154 days slack', 'short 2027-08-20 · LEAPS 2028-01-21'],
  'PREMIUM RECOVERED': ['70.9%', '$15.95 of $22.50'],
  CYCLES: ['9 · 8 closed · 1 open', '+$1.75 avg net · 44d uncovered']
}

/** The Background's short lane on 2027-08-13 at its quotes. */
const TAKE_PROFIT_LANE = {
  title: 'SHORT CALL · Cycle 9',
  facts: 'Cycle 9 · $118.00 · 7d',
  status: 'TAKE PROFIT',
  tone: 'gold',
  reason: '89.7% of max captured · 11.7% below strike'
}

afterEach(async () => {
  await disposeCockpit()
})

type Cockpit = CloseApp & { id: string }

/** Launches, seeds the XYZ Background with `variant` and opens its detail page. */
async function xyzCockpit(
  variant: Variant = VARIANTS.background,
  launch: { fakeNow?: string; quotes?: Quotes } = {}
): Promise<Cockpit> {
  const app = await launchCockpit(launch)
  const id = await seedXyz(app.page, variant)
  await openDetail(app.page, id)
  return { ...app, id }
}

/** Launches and opens the imported IMPT PMCC whose short outlasts its LEAPS. */
async function imptCockpit(): Promise<Cockpit> {
  const app = await launchCockpit({ quotes: IMPT_QUOTES })
  const id = await seedPmcc(app.page, OUTLASTING_SHORT)
  await openDetail(app.page, id)
  return { ...app, id }
}

/** Waits until a lane reads `status`: the quotes it depends on have arrived. */
async function waitForLane(
  page: Page,
  name: 'Short call lane' | 'LEAPS lane',
  status: string
): Promise<void> {
  await expect.poll(() => laneStatus(page, name), POLL).toBe(status)
}

describe('US-118 — PMCC detail cockpit', () => {
  it('The hero shows two lanes with their own status, never one verdict', async () => {
    const { page } = await xyzCockpit()
    await waitForLane(page, 'Short call lane', 'TAKE PROFIT')
    await expect.poll(() => netPnl(page).then((pnl) => pnl.amount), POLL).toBe('+$1,775.00')

    expect(await hero(page).getByText('XYZ', { exact: true }).count()).toBe(1)
    expect(await hero(page).getByText('PMCC', { exact: true }).count()).toBe(1)
    expect(await lane(page, 'Short call lane')).toMatchObject(TAKE_PROFIT_LANE)
    expect(await lane(page, 'LEAPS lane')).toMatchObject({
      title: 'LEAPS',
      facts: '$85.00 · 161d · Δ 0.82',
      status: 'HEALTHY',
      tone: 'green',
      reason: 'tracking as synthetic stock · 22.6% above strike'
    })
    const pnl = await netPnl(page)
    expect(pnl.label).toBe('Net P&L')
    expect(pnl.amountClass).toContain('text-wb-green')
    expect(pnl.line).toBe('+271.0% of basis · cost basis $6.55 / share')
    // A narrow LEAPS spread: no ⚠ (the control for the wide-spread scenario).
    expect(await wideMark(page).count()).toBe(0)

    // The PMCC leg reference's LEAPS card is the positive control for the wheel-only absences.
    expect(await page.getByText('Buy LEAPS call', { exact: true }).count()).toBe(1)
    expect(await page.getByTestId('pnl-summary').count()).toBe(0)
    expect(await page.getByText('Risk snapshot', { exact: true }).count()).toBe(0)
    expect(await page.getByText('Context', { exact: true }).count()).toBe(0)
    expect(await flatText(page.locator('body'))).not.toContain('% of max profit')
  })

  it('The guardrails strip carries the three PMCC-only numbers plus the cycle count', async () => {
    const { page, id } = await xyzCockpit()
    await waitForLane(page, 'Short call lane', 'TAKE PROFIT')

    expect(await guardrailFigures(page)).toEqual(BACKGROUND_GUARDRAILS)
    expect((await guardrail(page, 'EFFECTIVE SHARE COST')).subClass).toContain('text-wb-green')
    const meter = recoveryMeter(page)
    expect(await meter.getAttribute('aria-valuenow')).toBe('70.9')
    expect(await meter.getAttribute('aria-valuetext')).toBe('70.9%')

    const relaunched = await relaunchCockpit(id, { quotes: NO_QUOTES })
    expect(await guardrailFigures(relaunched.page)).toEqual(BACKGROUND_GUARDRAILS)
    // The positive control that the quotes really are absent.
    expect((await netPnl(relaunched.page)).amount).toBe('—')
  })

  it('The two lanes disagree and the page says so plainly', async () => {
    const { page } = await xyzCockpit(VARIANTS.background, { quotes: DISAGREE })
    await waitForLane(page, 'Short call lane', 'ASSIGNMENT RISK')
    await expect.poll(() => netPnl(page).then((pnl) => pnl.amount), POLL).toBe('+$2,705.00')

    const short = await lane(page, 'Short call lane')
    expect(short).toMatchObject({
      tone: 'red',
      reason: 'in the money by $3.40 · −84.6% of max · LEAPS would have to cover'
    })
    expect(short.statusClass).toContain('text-wb-red')
    const leaps = await lane(page, 'LEAPS lane')
    expect(leaps).toMatchObject({ status: 'HEALTHY', tone: 'green' })
    expect(leaps.statusClass).toContain('text-wb-green')
    expect((await netPnl(page)).amountClass).toContain('text-wb-green')
    const esc = await guardrail(page, 'EFFECTIVE SHARE COST')
    expect(esc.sub).toMatch(/^short \$118\.00 is \+\$26\.45 above/)
    expect(esc.subClass).toContain('text-wb-green')
    expect(await headerActions(page)).toContain('Record Assignment →')
  })

  it('Approaching the short strike turns the lane gold before it turns red', async () => {
    const { page } = await xyzCockpit(VARIANTS.background, { quotes: GOLD })
    await waitForLane(page, 'Short call lane', 'ASSIGNMENT RISK')

    const short = await lane(page, 'Short call lane')
    expect(short).toMatchObject({
      tone: 'gold',
      reason: '1.6% below strike · 38.5% of max captured'
    })
    expect(short.statusClass).toContain('text-wb-gold')
  })

  it('A short strike below the effective share cost is the structural error, and it wins the lane', async () => {
    const { page } = await launchCockpit({ quotes: BELOW_BREAKEVEN_QUOTES })
    await openDetail(page, await seedPmcc(page, BELOW_BREAKEVEN))
    await waitForLane(page, 'Short call lane', 'BELOW BREAKEVEN')

    expect(await lane(page, 'Short call lane')).toMatchObject({
      tone: 'red',
      reason:
        'strike $99.00 is $0.65 under your effective share cost · call-away locks in −$65.00 · stock is through the strike'
    })
    const esc = await guardrail(page, 'EFFECTIVE SHARE COST')
    expect([esc.value, esc.sub]).toEqual([
      '$99.65',
      'short $99.00 is −$0.65 below · call-away locks in −$65.00'
    ])
    expect(esc.subClass).toContain('text-wb-red')
  })

  it('The LEAPS lane turns gold inside the roll window', async () => {
    const { page } = await imptCockpit()
    await waitForLane(page, 'LEAPS lane', 'ROLL WINDOW')

    expect(await lane(page, 'LEAPS lane')).toMatchObject({
      tone: 'gold',
      reason: '35d · roll while it still has time value to sell'
    })
    expect(await headerActions(page)).toContain('Roll LEAPS →')
  })

  it('The LEAPS lane turns gold when delta drops below the floor', async () => {
    const { page } = await xyzCockpit(VARIANTS.background, { quotes: DELTA_DECAYING })
    await waitForLane(page, 'LEAPS lane', 'DELTA DECAYING')

    expect(await lane(page, 'LEAPS lane')).toMatchObject({
      tone: 'gold',
      reason: 'Δ 0.54 below 0.60 · no longer tracking as synthetic stock'
    })
  })

  it('The LEAPS lane turns red when the stock is through the LEAPS strike', async () => {
    const { page } = await xyzCockpit(VARIANTS.background, { quotes: XYZ_BROKEN })
    await waitForLane(page, 'LEAPS lane', 'BROKEN')
    // Δ 0.42 is also below the 0.60 floor: BROKEN still wins.
    await expect
      .poll(() => lane(page, 'LEAPS lane').then((view) => view.facts), POLL)
      .toBe('$85.00 · 161d · Δ 0.42')

    const leaps = await lane(page, 'LEAPS lane')
    expect(leaps).toMatchObject({
      status: 'BROKEN',
      tone: 'red',
      reason: 'stock $1.90 below the $85.00 strike · the LEAPS is all extrinsic'
    })
    expect(leaps.statusClass).toContain('text-wb-red')
  })

  it('Coverage in the red when a short outlasts the LEAPS', async () => {
    const { page } = await imptCockpit()
    await waitForLane(page, 'LEAPS lane', 'ROLL WINDOW')

    const coverage = await guardrail(page, 'COVERAGE')
    expect(coverage).toMatchObject({
      value: '−29 days',
      sub: 'short outlasts the LEAPS · US-102 rejects new legs in this shape',
      tone: 'red'
    })
    expect(coverage.valueClass).toContain('text-wb-red')
  })

  it('LEAPS only — the short lane invites the next cycle', async () => {
    const { page } = await xyzCockpit(VARIANTS.withoutCycle9, {
      fakeNow: JUL_19,
      quotes: XYZ_HEALTHY
    })
    await expect.poll(() => netPnl(page).then((pnl) => pnl.amount), POLL).toBe('+$1,560.00')

    expect(await lane(page, 'Short call lane')).toMatchObject({
      title: 'SHORT CALL',
      facts: 'no short call open',
      status: 'NO SHORT CALL',
      tone: 'gold',
      reason: '3 days uncovered · sell one to resume income'
    })
    expect(await lane(page, 'LEAPS lane')).toMatchObject({
      facts: '$85.00 · 186d · Δ 0.81',
      status: 'HEALTHY'
    })
    expect((await netPnl(page)).line).toBe('+183.5% of basis · cost basis $8.50 / share')
    expect(await headerActions(page)).toEqual([
      'Sell Short Call →',
      'Roll LEAPS →',
      'Close Position →'
    ])
  })

  it('An expired but unrecorded short call asks to be recorded', async () => {
    const { page, id } = await xyzCockpit(VARIANTS.background, {
      fakeNow: AUG_23,
      quotes: stockOnly('104.20')
    })
    await waitForLane(page, 'Short call lane', 'EXPIRED · RECORD IT')

    expect(await lane(page, 'Short call lane')).toMatchObject({
      facts: 'Cycle 9 · $118.00 · expired',
      tone: 'gold',
      reason: 'expired 2027-08-20 below the strike · record the expiration'
    })
    const actions = await headerActions(page)
    expect(actions.slice(0, 2)).toEqual(['Record Expiration →', 'Record Assignment →'])
    expect(actions).toContain('Roll LEAPS →')
    expect(await page.getByTestId('roll-pmcc-short-btn').count()).toBe(0)
    expect(await page.getByTestId('close-pmcc-short-early-btn').count()).toBe(0)

    const relaunched = await relaunchCockpit(id, { quotes: stockOnly('118.00') })
    await waitForLane(relaunched.page, 'Short call lane', 'ASSIGNMENT RISK')
    expect(await lane(relaunched.page, 'Short call lane')).toMatchObject({
      tone: 'red',
      reason: 'expired 2027-08-20 at or above the strike · record the assignment'
    })
  })

  it('A missing LEAPS mark blanks the P&L and nothing else', async () => {
    const { page } = await xyzCockpit(VARIANTS.background, { quotes: NO_LEAPS_MARK })
    // The short's mark has arrived; the LEAPS's, fetched in the same call, never will.
    await waitForLane(page, 'Short call lane', 'TAKE PROFIT')

    expect(await netPnl(page)).toMatchObject({
      amount: '—',
      line: 'unavailable — a leg has no mark'
    })
    expect(await lane(page, 'LEAPS lane')).toMatchObject({
      facts: '$85.00 · 161d · Δ —',
      status: 'HEALTHY',
      reason: '22.6% above strike'
    })
    expect(await lane(page, 'Short call lane')).toMatchObject(TAKE_PROFIT_LANE)
    expect(await guardrailFigures(page)).toEqual(BACKGROUND_GUARDRAILS)
  })

  it('A wide LEAPS spread flags the P&L', async () => {
    const { page } = await xyzCockpit(VARIANTS.background, { quotes: WIDE_LEAPS })
    await expect.poll(() => netPnl(page).then((pnl) => pnl.amount), POLL).toBe('+$1,775.00')

    expect(await wideMark(page).count()).toBe(1)
    expect(await wideMark(page).textContent()).toBe('⚠')
  })

  it('Header actions follow the position state', async () => {
    const { page, dbPath } = await launchCockpit({ fakeNow: AUG_23, quotes: NO_QUOTES })
    const open = await seedPmcc(page, OUTLASTING_SHORT)
    const expired = await seedXyz(page, VARIANTS.background)
    const none = await seedXyz(page, VARIANTS.withoutCycle9)
    const closed = await seedXyz(page, VARIANTS.closedAssigned)
    setPmccPhase(dbPath, closed, 'PMCC_CLOSED')

    const cases: Array<[string, string[]]> = [
      [open, ['Roll Short Call →', 'Close Short Early →', 'Record Assignment →', 'Roll LEAPS →']],
      [expired, ['Record Expiration →', 'Record Assignment →', 'Roll LEAPS →']],
      [none, ['Sell Short Call →', 'Roll LEAPS →', 'Close Position →']]
    ]
    for (const [id, expected] of cases) {
      await openDetail(page, id)
      // Each list differs from the last, so polling waits out the previous page's header.
      await expect.poll(() => headerActions(page), POLL).toEqual(expected)
      expect(await wheelActionCount(page)).toBe(0)
    }

    await openDetail(page, closed)
    // The closed badge is the positive control that this page's header row has rendered.
    await page.getByText('PMCC Closed', { exact: true }).waitFor()
    expect(await headerActions(page)).toEqual([])
    expect(await wheelActionCount(page)).toBe(0)
  })

  it('A closed PMCC shows terminal lanes and frozen guardrails', async () => {
    const { page, id } = await xyzCockpit(VARIANTS.c9Expired, {
      fakeNow: AUG_23,
      quotes: CLOSING_LEAPS
    })
    await openCloseSheet(page)
    await expect.poll(() => saleInput(page).inputValue(), POLL).toBe('33.80')
    expect(await fillDateText(page)).toBe('2027-08-23')
    await confirmClosePosition(page)
    await sheetButton(page, 'Back to positions').click()
    await page.waitForFunction(() => location.hash === '#/')
    await openDetail(page, id)

    for (const name of ['Short call lane', 'LEAPS lane'] as const) {
      expect(await lane(page, name)).toMatchObject({ status: 'CLOSED', tone: 'muted' })
    }
    expect(await netPnl(page)).toMatchObject({ label: 'Final P&L', amount: '+$2,725.00' })
    expect(await flatText(page.getByTestId('position-closed-banner'))).toBe(
      'Closed on 2027-08-23 · Final P&L +$2,725.00'
    )
    const figures = await guardrailFigures(page)
    expect(figures['EFFECTIVE SHARE COST'][0]).toBe('$91.55')
    expect(figures['EFFECTIVE SHARE COST'][1]).toMatch(/ · at close$/)
    expect(figures.COVERAGE).toEqual(['—', 'position closed'])
    expect(figures['PREMIUM RECOVERED'][0]).toBe('70.9%')
    expect(figures.CYCLES[0]).toBe('9 · 9 closed · 0 open')
    expect(figures.CYCLES[1]).toMatch(/^\+\$1\.77 avg net/)
    expect(await headerActions(page)).toEqual([])

    // Another LEAPS quote changes nothing: the result is the terminal snapshot's, not a live mark.
    const relaunched = await relaunchCockpit(id, { quotes: DISAGREE })
    expect(await netPnl(relaunched.page)).toMatchObject({
      label: 'Final P&L',
      amount: '+$2,725.00'
    })
  })

  it('A PMCC closed by assignment shows its Final P&L from the terminal snapshot', async () => {
    // [US-111] Sell the LEAPS and buy shares to deliver: the other way a PMCC reaches PMCC_CLOSED.
    const { page, id } = await xyzCockpit(VARIANTS.background, {
      fakeNow: AUG_24,
      quotes: XYZ_ASSIGNED
    })
    await openAssignmentSheet(page)
    await pickSettlement(page, SELL_AND_COVER)
    await typeSalePrice(page, '37.20')
    await typeSharePrice(page, '121.40')
    await pickSettlementDate(page, '2027-08-23')
    await confirmAssignment(page, CLOSED_TITLE)
    await assignmentSheetButton(page, 'Back to positions').click()
    await page.waitForFunction(() => location.hash === '#/')
    await openDetail(page, id)

    for (const name of ['Short call lane', 'LEAPS lane'] as const) {
      expect(await lane(page, name)).toMatchObject({ status: 'CLOSED', tone: 'muted' })
    }
    expect(await netPnl(page)).toMatchObject({ label: 'Final P&L', amount: '+$2,725.00' })
    expect(await headerActions(page)).toEqual([])
  })

  it('A PMCC phase this story does not know renders a neutral hero', async () => {
    const { page, dbPath } = await launchCockpit()
    const id = await seedXyz(page, VARIANTS.background)
    setPmccPhase(dbPath, id, 'PMCC_ASSIGNED')
    await openDetail(page, id)

    for (const text of ['XYZ', 'PMCC', 'PMCC_ASSIGNED']) {
      expect(await hero(page).getByText(text, { exact: true }).count()).toBe(1)
    }
    expect(await laneStatus(page, 'Short call lane')).toBe('—')
    expect(await laneStatus(page, 'LEAPS lane')).toBe('—')
    expect(await page.getByTestId('pnl-summary').count()).toBe(0)
    expect(await headerActions(page)).toEqual([])
  })

  it('A classic wheel is unchanged', async () => {
    // The wheel's services take today from the wall clock, not WHEELBASE_FAKE_NOW, so this test
    // follows the repo's wheel convention: a covered call 60 days out from the run day.
    const expiration = localDate(60)
    const { page } = await launchCockpit({
      fakeNow: null,
      quotes: {
        stocks: { AAPL: flatStockQuote('182.45') },
        options: {
          [occSymbol('AAPL', expiration, 'C', 182)]: optionSnapshot('1.80', '2.00', '1.90', {
            greeks: { delta: '0.30', gamma: '0.02', theta: '-0.05', vega: '0.10' },
            impliedVolatility: '0.2500'
          })
        }
      }
    })
    await reachCcOpenState(page, '182', '2.30', expiration)

    await page.getByText('Context', { exact: true }).waitFor()
    expect(await page.getByTestId('pnl-summary').count()).toBe(1)
    expect(await page.getByText('Risk snapshot', { exact: true }).count()).toBe(1)
    expect(await page.getByText('Context', { exact: true }).count()).toBe(1)
    expect(await page.getByTestId('roll-cc-btn').count()).toBe(1)

    for (const name of ['PMCC status', 'PMCC guardrails', 'Short call lane', 'LEAPS lane']) {
      expect(await page.getByRole('region', { name, exact: true }).count()).toBe(0)
    }
    for (const testId of ['lane-status', 'lane-reason', 'pmcc-net-pnl', 'pmcc-net-pnl-line']) {
      expect(await page.getByTestId(testId).count()).toBe(0)
    }
    expect(await page.locator('[data-testid^="guardrail-"]').count()).toBe(0)
    expect(await headerActions(page)).toEqual([])
  })
})
