// [US-123] PMCC with no open short call — E2E tests, one per acceptance scenario (OPT-29).
//
// Every test drives the real alert-evaluation job against the fake market-data provider with the
// session closed, so no interval run races the explicit ones. XYZ opens through
// `createPmccPosition` with run-day-relative dates: the $80 LEAPS 287 days out (well past the
// US-107 roll window, so NO_SHORT_OPEN is its only alert) and a $110 short 14 days out, which the
// `_test:pmcc-record-leg-event` seam then records as expired today. Every later step — selling a
// short, closing the PMCC, dismissing the alert — goes through the real IPC or the real queue.
// Expected summaries are the story's literal, not the production summary helper's output.
import { afterEach, describe, expect, it } from 'vitest'
import type { Page } from 'playwright'
import { goToPositionsList, seedCsp } from './assignment-helpers'
import {
  cspAtDte,
  dismissAlertViaQueue,
  listManagementQueueItems,
  QUEUE_ROW,
  readAlertRows,
  runAlertEvaluation,
  type AlertRow
} from './alert-helpers'
import { localDate, localToday } from './dates'
import { disposeHarness, launch, queueRowWith, seedMsftCoveredCall } from './pmcc-alert-helpers'
import { leapsBlock, legDte, xyzCard } from './pmcc-card-readers'
import { recordEvent } from './pmcc-ledger-helpers'
import { ACTIVE_CARD } from './position-card-helpers'

const RULE = 'NO_SHORT_OPEN'
const LEAPS_DTE = 287
const XYZ_SUMMARY = 'No short call open — the XYZ $80.00 LEAPS is uncovered.'
const ABC_SUMMARY = 'No short call open — the ABC $40.00 LEAPS is uncovered.'

afterEach(disposeHarness)

// ── Seeding ──────────────────────────────────────────────────────────────────

interface PmccSpec {
  ticker: string
  leapsStrike: number
  shortStrike: number
  shortDte: number
}

const XYZ_SPEC: PmccSpec = { ticker: 'XYZ', leapsStrike: 80, shortStrike: 110, shortDte: 14 }
const ABC_SPEC: PmccSpec = { ticker: 'ABC', leapsStrike: 40, shortStrike: 60, shortDte: 12 }

/** Opens a 1-contract PMCC: the LEAPS 287 days out and a short call `shortDte` days out. */
async function createPmcc(page: Page, spec: PmccSpec): Promise<string> {
  const leg = { underlying: spec.ticker, instrumentType: 'CALL' as const, deliverableShares: 100 }
  const today = localToday()
  const result = await page.evaluate((payload) => window.api.createPmccPosition(payload), {
    strategy: 'PMCC' as const,
    ticker: spec.ticker,
    long: {
      ...leg,
      strike: spec.leapsStrike,
      expiration: localDate(LEAPS_DTE),
      contracts: 1,
      fillPrice: 25,
      fillDate: today,
      fees: 0
    },
    short: {
      ...leg,
      strike: spec.shortStrike,
      expiration: localDate(spec.shortDte),
      contracts: 1,
      fillPrice: 2,
      fillDate: today,
      fees: 0
    }
  })
  if (!result.ok) throw new Error(`createPmccPosition failed: ${JSON.stringify(result)}`)
  return result.position.id
}

/** Records the open short call (`strike`, `expiration`) as expired today. */
async function expireShort(
  page: Page,
  positionId: string,
  strike: number,
  expiration: string
): Promise<void> {
  const expired = await recordEvent(page, positionId, {
    triggerEvent: 'PMCC_SHORT_EXPIRED',
    eventDate: localToday(),
    legs: [
      {
        legRole: 'SHORT_CALL_EXPIRED',
        action: 'EXPIRE',
        strike: `${strike}.0000`,
        expiration,
        premiumPerContract: '0.0000',
        fillDate: localToday(),
        contracts: 1
      }
    ]
  })
  if (!expired.ok) throw new Error(`recording the expiration failed: ${JSON.stringify(expired)}`)
}

/** A PMCC whose only open leg is its LEAPS: opened with a short, then that short expired. */
async function createNoShortPmcc(page: Page, spec: PmccSpec = XYZ_SPEC): Promise<string> {
  const positionId = await createPmcc(page, spec)
  await expireShort(page, positionId, spec.shortStrike, localDate(spec.shortDte))
  return positionId
}

const NEXT_SHORT = { strike: 112, dte: 30 }

/** Sells a $112 short call 30 days out through the real `positions:sell-pmcc-short` IPC. */
async function sellShort(page: Page, positionId: string): Promise<void> {
  const sold = await page.evaluate((payload) => window.api.sellPmccShort(payload), {
    positionId,
    strike: NEXT_SHORT.strike,
    expiration: localDate(NEXT_SHORT.dte),
    contracts: 1,
    fillPrice: 2.1,
    fillDate: localToday(),
    fees: 0
  })
  if (!sold.ok) throw new Error(`sellPmccShort failed: ${JSON.stringify(sold)}`)
}

/** AAPL as a classic wheel holding shares: a CSP assigned today. */
async function seedAaplHoldingShares(page: Page): Promise<string> {
  const positionId = await seedCsp(page, cspAtDte('AAPL', 180, 20))
  const assigned = await page.evaluate(
    ({ id, today }) => window.api.assignPosition({ positionId: id, assignmentDate: today }),
    { id: positionId, today: localToday() }
  )
  if (!assigned.ok) throw new Error(`assignPosition failed: ${JSON.stringify(assigned)}`)
  return positionId
}

// ── Reading ──────────────────────────────────────────────────────────────────

function rowsFor(dbPath: string, positionId: string): AlertRow[] {
  return readAlertRows(dbPath).filter((r) => r.position_id === positionId && r.rule_code === RULE)
}

function openRow(dbPath: string, positionId: string): AlertRow {
  const open = rowsFor(dbPath, positionId).filter((r) => r.status === 'open')
  if (open.length !== 1) throw new Error(`expected one open ${RULE} alert, got ${open.length}`)
  return open[0]
}

async function queuedNoShortIds(page: Page, positionId: string): Promise<string[]> {
  return (await listManagementQueueItems(page))
    .filter((i) => i.positionId === positionId && i.ruleCode === RULE)
    .map((i) => i.alertId)
}

/** The active cards' tickers, in the order the positions list shows them. */
async function activeCardTickers(page: Page): Promise<string[]> {
  await goToPositionsList(page)
  await page.locator(ACTIVE_CARD).first().waitFor()
  return page
    .locator(`${ACTIVE_CARD} [data-testid="position-ticker"]`)
    .allTextContents()
    .then((texts) => texts.map((t) => t.trim()))
}

// ── Scenarios ────────────────────────────────────────────────────────────────

describe('US-123: PMCC with no open short call', () => {
  it('A PMCC with no open short call raises a Management Queue alert', async () => {
    const h = await launch('us123-raises')
    const positionId = await createNoShortPmcc(h.page)

    await runAlertEvaluation(h.page)

    expect(rowsFor(h.dbPath, positionId)).toEqual([
      expect.objectContaining({ status: 'open', urgency: 'medium', summary: XYZ_SUMMARY })
    ])
    const row = await queueRowWith(h.page, XYZ_SUMMARY)
    await row.waitFor()
    expect(await row.getAttribute('data-ticker')).toBe('XYZ')
    expect(await row.getByText('MED', { exact: true }).count()).toBe(1)
    expect(await row.getByText('PMCC · LEAPS', { exact: true }).count()).toBe(1)

    await row.getByRole('button', { name: 'Review position' }).click()
    await h.page.waitForFunction((id) => location.hash === `#/positions/${id}`, positionId)
    await h.page.waitForSelector('[data-testid="position-detail"]')
  })

  it('Selling a new short call resolves the alert', async () => {
    const h = await launch('us123-sell')
    const positionId = await createNoShortPmcc(h.page)
    await runAlertEvaluation(h.page)
    const fired = openRow(h.dbPath, positionId)

    await sellShort(h.page, positionId)
    await runAlertEvaluation(h.page)

    expect(rowsFor(h.dbPath, positionId)).toEqual([
      expect.objectContaining({ id: fired.id, status: 'resolved', resolved_at: expect.any(String) })
    ])
    expect(await queuedNoShortIds(h.page, positionId)).toEqual([])
    await goToPositionsList(h.page)
    expect(await h.page.locator(QUEUE_ROW).filter({ hasText: XYZ_SUMMARY }).count()).toBe(0)
  })

  it('Closing the PMCC resolves the alert', async () => {
    const h = await launch('us123-close')
    const positionId = await createNoShortPmcc(h.page)
    await runAlertEvaluation(h.page)
    const fired = openRow(h.dbPath, positionId)
    expect(await queuedNoShortIds(h.page, positionId)).toEqual([fired.id])

    const closed = await h.page.evaluate(
      (id) => window.api.closePmcc({ positionId: id, salePricePerShare: 30, fees: 0 }),
      positionId
    )
    expect(closed.ok).toBe(true)

    // No evaluation yet: the queue lists active positions only, so the row is gone at once.
    expect(await queuedNoShortIds(h.page, positionId)).toEqual([])
    await goToPositionsList(h.page)
    expect(await h.page.locator(QUEUE_ROW).filter({ hasText: XYZ_SUMMARY }).count()).toBe(0)

    // The stored row follows on the next run.
    await runAlertEvaluation(h.page)
    expect(rowsFor(h.dbPath, positionId)).toEqual([
      expect.objectContaining({ id: fired.id, status: 'resolved' })
    ])
  })

  it('A dismissed alert stays dismissed until a short is sold, then can fire again', async () => {
    const h = await launch('us123-dismiss')
    const positionId = await createNoShortPmcc(h.page)
    await runAlertEvaluation(h.page)
    const fired = openRow(h.dbPath, positionId)

    await (await queueRowWith(h.page, XYZ_SUMMARY)).waitFor()
    await dismissAlertViaQueue(h.page, 'XYZ')
    await runAlertEvaluation(h.page)
    expect(rowsFor(h.dbPath, positionId)).toEqual([
      expect.objectContaining({ id: fired.id, status: 'dismissed' })
    ])
    expect(await queuedNoShortIds(h.page, positionId)).toEqual([])

    await sellShort(h.page, positionId)
    await runAlertEvaluation(h.page)
    expect(rowsFor(h.dbPath, positionId)).toEqual([
      expect.objectContaining({ id: fired.id, status: 'resolved' })
    ])

    await expireShort(h.page, positionId, NEXT_SHORT.strike, localDate(NEXT_SHORT.dte))
    await runAlertEvaluation(h.page)
    const refired = openRow(h.dbPath, positionId)
    expect(refired.id).not.toBe(fired.id)
    expect(refired.summary).toBe(XYZ_SUMMARY)
    expect(await queuedNoShortIds(h.page, positionId)).toEqual([refired.id])
  })

  it('A PMCC with an open short call raises no NO_SHORT_OPEN alert', async () => {
    const h = await launch('us123-covered')
    const xyzId = await createPmcc(h.page, { ...XYZ_SPEC, shortStrike: 112, shortDte: 30 })
    // Positive control: a sibling PMCC with no short open is flagged in the same run.
    const abcId = await createNoShortPmcc(h.page, ABC_SPEC)

    await runAlertEvaluation(h.page)

    expect(rowsFor(h.dbPath, xyzId)).toEqual([])
    expect(rowsFor(h.dbPath, abcId)).toEqual([
      expect.objectContaining({ status: 'open', summary: ABC_SUMMARY })
    ])
  })

  it('A no-short PMCC sorts at the top of the positions list', async () => {
    const h = await launch('us123-sort')
    await seedMsftCoveredCall(h.page, 7)
    await createPmcc(h.page, ABC_SPEC)
    await createNoShortPmcc(h.page)

    expect(await activeCardTickers(h.page)).toEqual(['XYZ', 'MSFT', 'ABC'])
    const card = xyzCard(h.page)
    expect(await legDte(leapsBlock(card)).textContent()).toBe(`${LEAPS_DTE}d`)
    expect(await card.getByText('LEAPS open · no short call', { exact: true }).count()).toBe(1)
  })

  it("Sorting does not depend on the alert's state", async () => {
    const h = await launch('us123-sort-dismissed')
    await seedMsftCoveredCall(h.page, 7)
    await createPmcc(h.page, ABC_SPEC)
    const xyzId = await createNoShortPmcc(h.page)
    await runAlertEvaluation(h.page)
    const fired = openRow(h.dbPath, xyzId)

    await (await queueRowWith(h.page, XYZ_SUMMARY)).waitFor()
    await dismissAlertViaQueue(h.page, 'XYZ')
    expect(rowsFor(h.dbPath, xyzId)).toEqual([
      expect.objectContaining({ id: fired.id, status: 'dismissed' })
    ])

    expect((await activeCardTickers(h.page))[0]).toBe('XYZ')
  })

  it('Leave classic wheels unaffected', async () => {
    const h = await launch('us123-wheels')
    const aaplId = await seedAaplHoldingShares(h.page)
    const msftId = await seedMsftCoveredCall(h.page, 7)
    const xyzId = await createNoShortPmcc(h.page)

    await runAlertEvaluation(h.page)

    expect(rowsFor(h.dbPath, aaplId)).toEqual([])
    expect(rowsFor(h.dbPath, msftId)).toEqual([])
    // Positive control: the PMCC evaluated in the same run is flagged.
    expect(rowsFor(h.dbPath, xyzId)).toEqual([expect.objectContaining({ status: 'open' })])
    expect(await activeCardTickers(h.page)).toEqual(['XYZ', 'MSFT', 'AAPL'])
  })
})
