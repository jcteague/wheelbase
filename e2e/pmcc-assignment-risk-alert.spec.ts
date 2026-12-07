// [US-106] PMCC short-call assignment-risk alert — E2E tests, one per acceptance scenario
// (OPT-14), with every Scenario Outline example as its own named test.
//
// Every test drives the real alert-evaluation job against the fake market-data provider. The
// session is closed so no interval run races the explicit ones, and the stock quote is
// changed in the main process between runs. XYZ is opened through `createPmccPosition` with
// run-day-relative dates that keep the story's 18 DTE on the short call and a distant LEAPS.
// The expected summaries are the story's literals, not the production summary helper's output.
import { afterEach, describe, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { seedCsp } from './assignment-helpers'
import {
  cspAtDte,
  listManagementQueueItems,
  readAlertRows,
  runAlertEvaluation,
  type AlertRow
} from './alert-helpers'
import { localDate, localToday, nyToday } from './dates'
import {
  disposeHarness,
  launch,
  queueRowWith,
  ruleSkips,
  seedMsftCoveredCall,
  type Harness
} from './pmcc-alert-helpers'
import { flatStockQuote } from './market-data-fixtures'
import {
  CLOSED_TITLE,
  COVERED_TITLE,
  COVER_AND_KEEP,
  EXERCISE,
  confirmAssignment,
  dbRows,
  openAssignmentSheet,
  pickSettlement,
  typeSharePrice
} from './pmcc-assignment-helpers'
import { sqlite } from './pmcc-helpers'
import { confirmClose, fillCloseShortEarly, openCloseShortEarlySheet } from './pmcc-retire-helpers'
import { rollShortCall } from './pmcc-roll-helpers'
import { openDetail } from './pmcc-timeline-helpers'

const RULE = 'PMCC_ASSIGNMENT_RISK'
const SHORT_DTE = 18
const LEAPS_DTE = 354
const SHORT_EXPIRATION = localDate(SHORT_DTE)
const LEAPS_EXPIRATION = localDate(LEAPS_DTE)

const ABOVE_112_53 =
  'Stock is 2.3% above the $110.00 short-call strike — in the money, LEAPS would have to cover'

// ── Quotes ───────────────────────────────────────────────────────────────────

afterEach(disposeHarness)

/** Replaces the fake provider's stock quotes; it reads them on every request. */
async function setQuotes(app: ElectronApplication, prices: Record<string, string>): Promise<void> {
  const quotes = Object.fromEntries(
    Object.entries(prices).map(([ticker, price]) => [ticker, flatStockQuote(price)])
  )
  await app.evaluate((_electron, json) => {
    process.env.WHEELBASE_MOCK_STOCK_QUOTES = json
  }, JSON.stringify(quotes))
}

async function evaluateAt({ app, page }: Harness, prices: Record<string, string>): Promise<void> {
  await setQuotes(app, prices)
  await runAlertEvaluation(page)
}

// ── Seeding ──────────────────────────────────────────────────────────────────

/** The earlier of the local and Eastern days. The PMCC's legs are filled on it so a later fill
 *  the app checks against its Eastern `today` (S6's buyback) has a valid day whichever side of
 *  midnight the two clocks are on; it only moves forward, so a later read stays valid. */
function saleDay(): string {
  const local = localToday()
  const eastern = nyToday()
  return local < eastern ? local : eastern
}

/** Opens the Background's XYZ PMCC: $80 LEAPS bought at $25, $110 short call sold at $2.00. */
async function createXyzPmcc(page: Page): Promise<string> {
  const leg = { underlying: 'XYZ', instrumentType: 'CALL' as const, deliverableShares: 100 }
  const today = saleDay()
  const result = await page.evaluate((payload) => window.api.createPmccPosition(payload), {
    strategy: 'PMCC' as const,
    ticker: 'XYZ',
    long: {
      ...leg,
      strike: 80,
      expiration: LEAPS_EXPIRATION,
      contracts: 1,
      fillPrice: 25,
      fillDate: today,
      fees: 0
    },
    short: {
      ...leg,
      strike: 110,
      expiration: SHORT_EXPIRATION,
      contracts: 1,
      fillPrice: 2,
      fillDate: today,
      fees: 0
    }
  })
  if (!result.ok) throw new Error(`createPmccPosition failed: ${JSON.stringify(result)}`)
  return result.position.id
}

// ── Reading alerts ───────────────────────────────────────────────────────────

function rulesFor(dbPath: string, positionId: string): AlertRow[] {
  return readAlertRows(dbPath).filter((r) => r.position_id === positionId && r.rule_code === RULE)
}

/** Every alert, of any rule, still open on the position. */
function openAlertsOn(dbPath: string, positionId: string): AlertRow[] {
  return readAlertRows(dbPath).filter((r) => r.position_id === positionId && r.status === 'open')
}

function openAssignmentAlert(dbPath: string, positionId: string): AlertRow {
  const open = rulesFor(dbPath, positionId).filter((r) => r.status === 'open')
  if (open.length !== 1) throw new Error(`expected one open ${RULE} alert, got ${open.length}`)
  return open[0]
}

/** No short-leg alert on the PMCC was built from the LEAPS: neither its $80 strike nor its
 *  expiration. NO_SHORT_OPEN [US-123] is a LEAPS-leg rule and names the strike, so it is left out. */
function expectNoLeapsReference(dbPath: string, positionId: string): void {
  const summaries = readAlertRows(dbPath)
    .filter((r) => r.position_id === positionId && r.rule_code !== 'NO_SHORT_OPEN')
    .map((r) => r.summary)
  expect(summaries.filter((s) => s.includes('$80.00') || s.includes(LEAPS_EXPIRATION))).toEqual([])
}

async function openXyzWithAlert(h: Harness): Promise<[string, AlertRow]> {
  const positionId = await createXyzPmcc(h.page)
  await evaluateAt(h, { XYZ: '112.53' })
  return [positionId, openAssignmentAlert(h.dbPath, positionId)]
}

/** Records the $110 short's assignment through the Record Assignment sheet on its default date
 *  (and, for cover and keep, settled at $112.53). The default is the Eastern day, which is never
 *  before the sale day and is weeks before the short's expiration, so it is always valid. */
async function recordAssignment(page: Page, positionId: string, settlement: string): Promise<void> {
  await openDetail(page, positionId)
  await openAssignmentSheet(page)
  await pickSettlement(page, settlement)
  if (settlement === COVER_AND_KEEP) await typeSharePrice(page, '112.53')
  await confirmAssignment(page, settlement === COVER_AND_KEEP ? COVERED_TITLE : CLOSED_TITLE)
}

// ── Scenarios ────────────────────────────────────────────────────────────────

describe('US-106: PMCC short-call assignment-risk alert', () => {
  it.each([
    {
      price: '107.80',
      summary: 'Stock is 2.0% below the $110.00 short-call strike — approaching assignment'
    },
    {
      price: '108.35',
      summary: 'Stock is 1.5% below the $110.00 short-call strike — approaching assignment'
    },
    {
      price: '110.00',
      summary:
        'Stock is 0.0% above the $110.00 short-call strike — in the money, LEAPS would have to cover'
    },
    { price: '112.53', summary: ABOVE_112_53 },
    {
      price: '118.80',
      summary:
        'Stock is 8.0% above the $110.00 short-call strike — in the money, LEAPS would have to cover'
    }
  ])(
    'Alert fires as the stock approaches or passes the short-call strike — $price',
    async ({ price, summary }) => {
      const h = await launch(`us106-fires-${price}`)
      const positionId = await createXyzPmcc(h.page)

      await evaluateAt(h, { XYZ: price })

      expect(openAssignmentAlert(h.dbPath, positionId)).toMatchObject({
        urgency: 'medium',
        summary,
        quick_action: 'Review position'
      })
    }
  )

  it.each([{ price: '107.70' }, { price: '105.00' }])(
    'Alert does not fire while the stock is more than 2% below the strike — $price',
    async ({ price }) => {
      const h = await launch(`us106-quiet-${price}`)
      const positionId = await createXyzPmcc(h.page)

      await evaluateAt(h, { XYZ: price })

      expect(rulesFor(h.dbPath, positionId)).toEqual([])
    }
  )

  it('The queue row identifies the position as a PMCC', async () => {
    const h = await launch('us106-queue-row')
    const [positionId] = await openXyzWithAlert(h)

    const row = await queueRowWith(h.page, ABOVE_112_53)
    await row.waitFor()
    expect(await row.getAttribute('data-ticker')).toBe('XYZ')
    expect(await row.getByText('MED', { exact: true }).count()).toBe(1)
    expect(await row.getByText('PMCC · short call').count()).toBe(1)
    expect(await row.textContent()).not.toContain('LEAPS + short call open')

    await row.getByRole('button', { name: 'Review position' }).click()
    await h.page.waitForFunction((id) => location.hash === `#/positions/${id}`, positionId)
    await h.page.waitForSelector('[data-testid="position-detail"]')
  })

  it('Alert resolves when the stock retreats below the band', async () => {
    const h = await launch('us106-retreat')
    const [positionId, fired] = await openXyzWithAlert(h)

    await evaluateAt(h, { XYZ: '106.00' })

    expect(rulesFor(h.dbPath, positionId)).toEqual([
      expect.objectContaining({ id: fired.id, status: 'resolved', resolved_at: expect.any(String) })
    ])
    const items = await listManagementQueueItems(h.page)
    expect(items.some((item) => item.alertId === fired.id)).toBe(false)
    expect(await (await queueRowWith(h.page, ABOVE_112_53)).count()).toBe(0)
  })

  it('Alert resolves when the short call is rolled further from the money', async () => {
    const h = await launch('us106-rolled')
    const [positionId, fired] = await openXyzWithAlert(h)

    const rolled = await rollShortCall(h.page, {
      positionId,
      costToClosePerContract: 4.0,
      newPremiumPerContract: 3.5,
      newStrike: 115,
      newExpiration: localDate(SHORT_DTE + 35),
      fillDate: localToday()
    })
    expect(rolled.ok).toBe(true)
    await evaluateAt(h, { XYZ: '112.53' })

    expect(rulesFor(h.dbPath, positionId)).toEqual([
      expect.objectContaining({ id: fired.id, status: 'resolved' })
    ])
    const items = await listManagementQueueItems(h.page)
    expect(items.some((item) => item.alertId === fired.id)).toBe(false)
  })

  it('A PMCC with no open short call is not evaluated', async () => {
    const h = await launch('us106-no-short')
    const [positionId, fired] = await openXyzWithAlert(h)

    // [US-119] The trader buys the short back through the real Close Short Early sheet, filled on
    // the sale day, so the alert closes on the production path.
    await openDetail(h.page, positionId)
    await openCloseShortEarlySheet(h.page)
    await fillCloseShortEarly(h.page, { cost: '0.10', fillDate: saleDay() })
    await confirmClose(h.page)
    await evaluateAt(h, { XYZ: '118.80' })

    expect(rulesFor(h.dbPath, positionId)).toEqual([
      expect.objectContaining({ id: fired.id, status: 'resolved' })
    ])
    // [US-123] Every short-leg alert resolves; the LEAPS-leg NO_SHORT_OPEN is the one left open.
    const xyzAlerts = readAlertRows(h.dbPath).filter((r) => r.position_id === positionId)
    const shortLeg = xyzAlerts.filter((r) => r.rule_code !== 'NO_SHORT_OPEN')
    expect(shortLeg.length).toBeGreaterThan(0)
    expect(shortLeg.every((r) => r.status === 'resolved')).toBe(true)
    expect(openAlertsOn(h.dbPath, positionId)).toEqual([
      expect.objectContaining({
        rule_code: 'NO_SHORT_OPEN',
        summary: 'No short call open — the XYZ $80.00 LEAPS is uncovered.'
      })
    ])
    expectNoLeapsReference(h.dbPath, positionId)
  })

  // [US-111] John's comment on OPT-19: recording the assignment through the real Record
  // Assignment sheet, assigned and settled on the sale day, resolves the open alert.
  it('Alert resolves when the assignment is recorded and the LEAPS is kept', async () => {
    const h = await launch('us111-cover-and-keep')
    const [positionId, fired] = await openXyzWithAlert(h)

    await recordAssignment(h.page, positionId, COVER_AND_KEEP)
    await evaluateAt(h, { XYZ: '112.53' })

    expect(rulesFor(h.dbPath, positionId)).toEqual([
      expect.objectContaining({ id: fired.id, status: 'resolved' })
    ])
    // [US-123] The kept LEAPS has no short call against it now, so only NO_SHORT_OPEN is open.
    expect(openAlertsOn(h.dbPath, positionId).map((r) => r.rule_code)).toEqual(['NO_SHORT_OPEN'])
    expect(dbRows(h.dbPath, positionId).position.phase).toBe('PMCC_OPEN')
  })

  it('Alert resolves when the assignment closes the position', async () => {
    const h = await launch('us111-exercise')
    const [positionId, fired] = await openXyzWithAlert(h)

    await recordAssignment(h.page, positionId, EXERCISE)
    await evaluateAt(h, { XYZ: '112.53' })

    expect(rulesFor(h.dbPath, positionId)).toEqual([
      expect.objectContaining({ id: fired.id, status: 'resolved' })
    ])
    expect(openAlertsOn(h.dbPath, positionId)).toEqual([])
    expect(dbRows(h.dbPath, positionId).position.phase).toBe('PMCC_CLOSED')
  })

  it('A missing quote keeps the alert open instead of resolving it', async () => {
    const h = await launch('us106-missing-quote')
    const [positionId, fired] = await openXyzWithAlert(h)

    await evaluateAt(h, {})

    expect(openAssignmentAlert(h.dbPath, positionId)).toMatchObject({
      id: fired.id,
      summary: ABOVE_112_53
    })
    expect(ruleSkips(h)).toContainEqual(
      expect.objectContaining({
        positionId,
        ruleCode: RULE,
        reason: 'missing_underlying_price'
      })
    )
    await (await queueRowWith(h.page, ABOVE_112_53)).waitFor()
  })

  it.each([
    {
      ticker: 'MSFT',
      seed: (page: Page): Promise<string> => seedMsftCoveredCall(page, 30),
      price: '415.00',
      // No COVERED_CALL_BREACH: the stock is below the strike.
      wheelRule: 'COVERED_CALL_BREACH',
      wheelOutcome: []
    },
    {
      ticker: 'AAPL',
      seed: async (page: Page): Promise<void> => {
        await seedCsp(page, cspAtDte('AAPL', 180, 30))
      },
      price: '178.50',
      wheelRule: 'STRIKE_PROXIMITY',
      wheelOutcome: [
        expect.objectContaining({
          status: 'open',
          summary: 'Stock is 0.8% below the $180.00 put strike — now in the money'
        })
      ]
    }
  ])(
    'Classic wheel positions do not use the PMCC rule — $ticker',
    async ({ ticker, seed, price, wheelRule, wheelOutcome }) => {
      const h = await launch(`us106-wheel-${ticker}`)
      await seed(h.page)

      await evaluateAt(h, { [ticker]: price })

      const rows = readAlertRows(h.dbPath)
      expect(rows.filter((r) => r.rule_code === RULE)).toEqual([])
      expect(rows.filter((r) => r.rule_code === wheelRule)).toEqual(wheelOutcome)
    }
  )

  it('The existing short-leg rules evaluate the PMCC short call, never the LEAPS', async () => {
    const h = await launch('us106-short-leg-rules')
    const positionId = await createXyzPmcc(h.page)
    // Four days to the short's expiration; only the short call's row moves, the LEAPS stays put.
    sqlite(
      h.dbPath,
      `UPDATE legs SET expiration = '${localDate(4)}'
        WHERE position_id = '${positionId}' AND leg_role = 'SHORT_CALL_OPEN'`
    )

    await evaluateAt(h, { XYZ: '112.53' })

    const imminent = readAlertRows(h.dbPath).filter(
      (r) => r.position_id === positionId && r.rule_code === 'EXPIRATION_IMMINENT'
    )
    expect(imminent).toEqual([
      expect.objectContaining({
        status: 'open',
        urgency: 'high',
        summary: 'Expires in 4 days at $110.00 strike'
      })
    ])
    const assignment = openAssignmentAlert(h.dbPath, positionId)
    expectNoLeapsReference(h.dbPath, positionId)

    const queue = (await listManagementQueueItems(h.page)).filter(
      (i) => i.positionId === positionId
    )
    expect(queue.map((i) => i.alertId)).toEqual([imminent[0].id, assignment.id])
  })
})
