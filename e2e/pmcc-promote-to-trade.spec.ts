// [US-122] Review a PMCC screener match in the PMCC entry form — E2E tests.
//
// Exactly one `it()` per acceptance-criteria scenario of OPT-28 (one per example row of each
// Scenario Outline), named after it. The Background is US-110's PMCC bench (BENCH_DIAGONALS,
// XLF at $51.20) with XLF's watchlist note. The promoted form's one-shot re-quote, its chains
// and the market status all come from the fake provider, so every banner and figure below is
// the real app's output. A re-quote that differs from the screener's is produced by mutating
// the fake provider's env between the bench screen and the Review trade click, as US-68 does.
//
// Dates: day offsets from the screener's fixture day (490 and 35 DTE), so the money and DTE
// literals hold on any run and the calendar labels are derived (`chipDate`).
import { format, parseISO } from 'date-fns'
import type { Locator, Page } from 'playwright'
import { afterEach, describe, expect, it } from 'vitest'
import { CLOSED_SESSION, POST_SESSION } from './assignment-helpers'
import { legRows } from './pmcc-entry-steps-helpers'
import {
  fieldOf,
  goToStep,
  listPositions,
  pickDate,
  recordButton,
  sheet,
  stepTab,
  switchLegToManual,
  tableCount,
  typeAndBlur,
  type PmccStep
} from './pmcc-helpers'
import {
  LONG_ID,
  SHORT_54_ID,
  SHORT_ID,
  XLF_NOTE,
  XLF_SHORT,
  XLF_SHORT_54,
  banner,
  bannerOf,
  cellsText,
  chipDate,
  disposePmccBench,
  fillRowHeader,
  launchPmccBench,
  reviewDiagonal,
  text,
  xlfAt,
  type PromoteApp
} from './pmcc-promote-helpers'
import {
  BENCH_DIAGONALS,
  LEAPS_FAR_OFFSET,
  SHORT_OFFSET,
  selectStrategy
} from './pmcc-screener-helpers'
import {
  FRESH_QUOTE_TIME,
  QUOTE_TIME,
  QUOTE_TIMESTAMP,
  promoteCard,
  screenerDate,
  setCallSnapshotFixtures,
  setMarketDataError,
  waitForBenchCard,
  XLF_PUT,
  type ScreenerLaunchOpts
} from './screener-helpers'

const LEAPS_TAB = `${chipDate(LEAPS_FAR_OFFSET)} $42`
const SHORT_TAB = `${chipDate(SHORT_OFFSET)} $53`
const LEAPS_EXPIRY = format(parseISO(screenerDate(LEAPS_FAR_OFFSET)), 'MMM d, yyyy')

let harness: PromoteApp | undefined

afterEach(async () => {
  await disposePmccBench(harness)
  harness = undefined
})

async function launch(prefix: string, overrides?: ScreenerLaunchOpts): Promise<PromoteApp> {
  harness = await launchPmccBench(prefix, overrides)
  return harness
}

async function currentIs(page: Page, step: PmccStep): Promise<void> {
  await stepTab(page, step).and(page.locator('[aria-current="step"]')).waitFor()
}

const pmccPressed = (page: Page): Promise<string | null> =>
  sheet(page).getByRole('button', { name: 'PMCC', exact: true }).getAttribute('aria-pressed')

const expirationButton = (page: Page, label: string): Locator =>
  sheet(page).getByRole('button', { name: label, exact: true })

const ladderRow = (page: Page, contractId: string): Locator =>
  sheet(page).locator(`[data-contract-id="${contractId}"]`)

/** The promoted fills are untouched and Record PMCC can still be pressed. */
async function expectPromotedFillsAndRecordable(page: Page): Promise<void> {
  expect(await page.inputValue('#long-fill')).toBe('10.30')
  expect(await page.inputValue('#short-fill')).toBe('0.64')
  expect(await recordButton(page).isEnabled()).toBe(true)
}

describe('US-122: review a PMCC screener match in the PMCC entry form', () => {
  it('The matching-diagonal card offers Review trade', async () => {
    const { page } = await launch('wb-e2e-us122-card')

    const diagonal = page.getByTestId('bench-detail-diagonal')
    await diagonal.waitFor()
    const review = diagonal.getByTestId('bench-review-XLF')
    expect(await text(review)).toBe('Review trade →')
    // Below the metrics and their caption: the card's last element.
    expect(
      await diagonal.evaluate((card) => card.lastElementChild?.getAttribute('data-testid'))
    ).toBe('bench-review-XLF')

    // The wheel lens's Matching put card keeps its own.
    await selectStrategy(page, 'WHEEL')
    const put = page.getByTestId('bench-detail-put')
    await put.waitFor()
    expect(await text(put.getByRole('button', { name: 'Review trade →' }))).toBe('Review trade →')
  })

  it('Review trade pre-fills the PMCC entry form from the diagonal', async () => {
    const { page } = await launch('wb-e2e-us122-prefill')

    await reviewDiagonal(page)

    expect(await pmccPressed(page)).toBe('true')
    await currentIs(page, 'fills')
    expect(await text(page.getByTestId('promote-provenance'))).toBe(
      `⊞ Promoted from Screener · PMCCQuoted ${QUOTE_TIME}`
    )
    expect(await page.inputValue('#pmcc-ticker')).toBe('XLF')
    expect(await page.inputValue('#pmcc-contracts')).toBe('1')
    expect(await text(stepTab(page, 'leaps'))).toBe(`1 · LEAPS${LEAPS_TAB}`)
    expect(await text(stepTab(page, 'short'))).toBe(`2 · Short call${SHORT_TAB}`)

    expect(await fillRowHeader(page, 'long')).toBe(`BUY ${LEAPS_TAB} call mid 10.30 · Δ 0.81`)
    expect(await page.inputValue('#long-fill')).toBe('10.30')
    expect(await fillRowHeader(page, 'short')).toBe(`SELL ${SHORT_TAB} call mid 0.64 · Δ 0.29`)
    expect(await page.inputValue('#short-fill')).toBe('0.64')
    expect(await page.inputValue('#pmcc-thesis')).toBe(XLF_NOTE)
    expect(await sheet(page).getByText('Filled today · $0.00 fees').count()).toBe(1)

    await goToStep(page, 'leaps')
    const leapsChip = expirationButton(page, `${chipDate(LEAPS_FAR_OFFSET)} · 490 DTE`)
    expect(await leapsChip.getAttribute('aria-pressed')).toBe('true')
    expect(await ladderRow(page, LONG_ID).getAttribute('aria-pressed')).toBe('true')
    expect(await cellsText(ladderRow(page, LONG_ID))).toBe('$42.00 0.81 10.15 × 10.45 10.30')

    await goToStep(page, 'short')
    const shortChip = expirationButton(page, `${chipDate(SHORT_OFFSET)} · 35 DTE`)
    expect(await shortChip.getAttribute('aria-pressed')).toBe('true')
    expect(await ladderRow(page, SHORT_ID).getAttribute('aria-pressed')).toBe('true')
    expect(await cellsText(ladderRow(page, SHORT_ID))).toBe('$53.00 0.29 0.62 × 0.66 0.64')
  })

  it('The opening cash flows are computed from the pre-filled fills', async () => {
    const { page } = await launch('wb-e2e-us122-cash-flows')

    await reviewDiagonal(page)

    const flows = await text(
      sheet(page).locator('div.rounded-lg').filter({ hasText: 'Opening cash flows' })
    )
    expect(flows).toContain('LEAPS purchase cost$1,030.00')
    expect(flows).toContain('Short-call credit$64.00')
    expect(flows).toContain('Fees$0.00')
    expect(flows).toContain('Strike width / share: $11.00')
    expect(flows).toContain('Debit / strike width, before fees: 87.82%')
    expect(await text(page.getByTestId('pmcc-initial-net-debit'))).toBe('$966.00')
  })

  it('Review trade never records a position', async () => {
    const { page, dbPath } = await launch('wb-e2e-us122-never-records')

    await reviewDiagonal(page)
    await currentIs(page, 'fills')
    expect(await listPositions(page)).toEqual([])

    // On `3 · Fills` the sheet's close control is its Cancel.
    await sheet(page).getByRole('button', { name: 'Close sheet' }).click()
    await sheet(page).waitFor({ state: 'detached' })
    // Back on the bench where the review began: the PMCC lens, XLF still selected.
    await page
      .getByRole('group', { name: 'Screening strategy' })
      .getByRole('button', { name: 'PMCC', pressed: true })
      .waitFor()
    await waitForBenchCard(page, 'XLF', 'meets')
    await page
      .getByTestId('watchlist-row-XLF')
      .getByRole('button', { name: 'XLF →', pressed: true })
      .waitFor()
    expect(await listPositions(page)).toEqual([])
    expect(tableCount(dbPath, 'positions')).toBe(0)
  })

  it('Fresh quotes are shown for both legs when the sheet opens', async () => {
    const { app, page } = await launch('wb-e2e-us122-fresh')

    await setCallSnapshotFixtures(app, xlfAt('10.60', '0.68'))
    await reviewDiagonal(page)

    const match = await bannerOf(page, 'match')
    expect(await match.getAttribute('data-tone')).toBe('success')
    expect(await text(match)).toBe(
      '✓ Fresh quotes LEAPS $10.60 · short $0.68 — no material move from the promoted marks.'
    )
    expect(await text(page.getByTestId('promote-provenance'))).toContain(
      `Quoted ${FRESH_QUOTE_TIME}`
    )
    await sheet(page).getByText('mid 10.60', { exact: false }).first().waitFor()
    expect(await fillRowHeader(page, 'long')).toContain('mid 10.60')
    expect(await fillRowHeader(page, 'short')).toContain('mid 0.68')
    expect(await page.inputValue('#long-fill')).toBe('10.30')
    expect(await page.inputValue('#short-fill')).toBe('0.64')
  })

  describe("Scenario Outline: Warn when a leg's mark has moved materially", () => {
    it.each([
      {
        name: 'LEAPS 10.85',
        marks: ['10.85', '0.64'],
        message:
          'Price moved: LEAPS quoted $10.30 → now $10.85 — net debit at fresh marks $10.21 (92.82% of width). Review before submitting.'
      },
      {
        name: 'short 0.55',
        marks: ['10.30', '0.55'],
        message:
          'Price moved: short call quoted $0.64 → now $0.55 — net debit at fresh marks $9.75 (88.64% of width). Review before submitting.'
      },
      {
        name: 'both',
        marks: ['10.85', '0.55'],
        message:
          'Price moved: LEAPS quoted $10.30 → now $10.85 · short call quoted $0.64 → now $0.55 — net debit at fresh marks $10.30 (93.64% of width). Review before submitting.'
      }
    ])("Warn when a leg's mark has moved materially — $name", async ({ name, marks, message }) => {
      const { app, page } = await launch(`wb-e2e-us122-moved-${name.replace(/\W+/g, '-')}`)

      await setCallSnapshotFixtures(app, xlfAt(marks[0], marks[1]))
      await reviewDiagonal(page)

      const moved = await bannerOf(page, 'moved')
      expect(await moved.getAttribute('data-tone')).toBe('warning')
      expect(await text(moved)).toBe(`⚠ ${message}`)
      await expectPromotedFillsAndRecordable(page)
    })
  })

  describe('Scenario Outline: Warn when the market is not open', () => {
    it.each([
      {
        status: 'CLOSED',
        session: CLOSED_SESSION,
        message: `Market closed — the pre-filled marks are stale after-hours snapshots (quoted ${QUOTE_TIME}). Verify before recording.`
      },
      {
        status: 'EXT',
        session: POST_SESSION,
        message: `Extended hours — options aren't trading, so the pre-filled marks are stale snapshots (quoted ${QUOTE_TIME}). Verify before recording.`
      }
    ])('Warn when the market is not open — $status', async ({ status, session, message }) => {
      const { page } = await launch(`wb-e2e-us122-stale-${status}`, { marketStatus: session })
      await page.waitForSelector(`[data-testid="market-status-pill"]:has-text("${status}")`)

      await reviewDiagonal(page)

      const stale = await bannerOf(page, 'stale')
      expect(await stale.getAttribute('data-tone')).toBe('warning')
      expect(await text(stale)).toBe(`⚠ ${message}`)
      await expectPromotedFillsAndRecordable(page)
    })
  })

  it('The form still works when the fresh quotes cannot be fetched', async () => {
    const { app, page } = await launch('wb-e2e-us122-offline')

    await setMarketDataError(app, 'unavailable')
    await reviewDiagonal(page)

    const offline = await bannerOf(page, 'offline')
    expect(await offline.getAttribute('data-tone')).toBe('warning')
    expect(await text(offline)).toBe(
      `⚠ Couldn't refresh quotes — showing screener snapshot from ${QUOTE_TIME}. Verify before recording.`
    )
    expect(await page.inputValue('#pmcc-ticker')).toBe('XLF')
    expect(await page.inputValue('#pmcc-contracts')).toBe('1')
    expect(await page.inputValue('#pmcc-thesis')).toBe(XLF_NOTE)
    await expectPromotedFillsAndRecordable(page)
    expect(await fillRowHeader(page, 'long')).toBe(`BUY ${LEAPS_TAB} call`)
    expect(await fillRowHeader(page, 'short')).toBe(`SELL ${SHORT_TAB} call`)

    const notice = 'Quotes unavailable. Enter your filled trade manually.'
    for (const step of ['leaps', 'short'] as const) {
      await goToStep(page, step)
      // The chain query retries before it reports a failure.
      await sheet(page).getByRole('status').filter({ hasText: notice }).waitFor({ timeout: 20_000 })
    }
  })

  it('A promoted contract that the chain no longer lists is flagged, not blocked', async () => {
    const { app, page } = await launch('wb-e2e-us122-missing')

    await setCallSnapshotFixtures(app, [XLF_SHORT])
    await reviewDiagonal(page)

    const missing = await bannerOf(page, 'missing')
    expect(await missing.getAttribute('data-tone')).toBe('warning')
    expect(await text(missing)).toBe(
      `⚠ The $42.00 LEAPS expiring ${LEAPS_EXPIRY} is no longer in XLF's chain — pre-filled from the ${QUOTE_TIME} screener snapshot. Choose a contract or enter your fill manually.`
    )
    await sheet(page).getByText('mid 0.64 · Δ 0.29').waitFor()
    expect(await fillRowHeader(page, 'long')).toBe(`BUY ${LEAPS_TAB} call`)
    expect(await fillRowHeader(page, 'short')).toBe(`SELL ${SHORT_TAB} call mid 0.64 · Δ 0.29`)
    expect(await text(stepTab(page, 'leaps'))).toBe(`1 · LEAPS${LEAPS_TAB}`)
    expect(await page.inputValue('#long-fill')).toBe('10.30')
  })

  it('Editing a pre-filled fill recomputes the cash flows and is what gets recorded', async () => {
    const { page, dbPath } = await launch('wb-e2e-us122-edited')

    await reviewDiagonal(page)
    await bannerOf(page, 'match')
    await typeAndBlur(page, '#long-fill', '10.40')

    const edited = await bannerOf(page, 'edited')
    expect(await edited.getAttribute('data-tone')).toBe('success')
    expect(await text(edited)).toBe(
      '✓ Recording your entered prices, not the screener snapshot (LEAPS $10.40 vs $10.30).'
    )
    const flows = await text(
      sheet(page).locator('div.rounded-lg').filter({ hasText: 'Opening cash flows' })
    )
    expect(flows).toContain('LEAPS purchase cost$1,040.00')
    expect(flows).toContain('Debit / strike width, before fees: 88.73%')
    expect(await text(page.getByTestId('pmcc-initial-net-debit'))).toBe('$976.00')

    await recordButton(page).click()
    await sheet(page).waitFor({ state: 'detached' })
    expect(legRows(dbPath).find((leg) => leg.legRole === 'LEAPS_OPEN')?.fillPrice).toBe('10.4000')
  })

  it('Replacing a promoted contract drops its promoted mark', async () => {
    const { page } = await launch('wb-e2e-us122-replaced', {
      callFixtures: [...BENCH_DIAGONALS, XLF_SHORT_54]
    })

    await reviewDiagonal(page)
    await bannerOf(page, 'match')
    await goToStep(page, 'short')
    expect(
      await expirationButton(page, `${chipDate(SHORT_OFFSET)} · 35 DTE`).getAttribute(
        'aria-pressed'
      )
    ).toBe('true')
    await ladderRow(page, SHORT_54_ID).click()

    await currentIs(page, 'fills')
    expect(await fillRowHeader(page, 'short')).toContain(`SELL ${chipDate(SHORT_OFFSET)} $54 call`)
    expect(await page.inputValue('#short-fill')).toBe('0.48')
    const match = await bannerOf(page, 'match')
    expect(await text(match)).toBe(
      '✓ Fresh quotes LEAPS $10.30 — no material move from the promoted marks.'
    )
    expect(await text(match)).not.toContain('0.64')
  })

  it('US-101 validation still runs on a promoted entry', async () => {
    const { page, dbPath } = await launch('wb-e2e-us122-validation')

    await reviewDiagonal(page)
    await page.fill('#long-fill', '')
    await recordButton(page).click()
    const fillAlert = fieldOf(page, 'long-fill').getByRole('alert')
    await fillAlert.waitFor()
    expect(await text(fillAlert)).toBe('Enter the actual LEAPS fill price.')
    expect(tableCount(dbPath, 'positions')).toBe(0)

    await typeAndBlur(page, '#long-fill', '10.30')
    await switchLegToManual(page, 'short')
    await typeAndBlur(page, '#short-strike', '53')
    await pickDate(page, '#short-expiration', screenerDate(LEAPS_FAR_OFFSET))
    await goToStep(page, 'fills')
    await typeAndBlur(page, '#short-fill', '0.64')
    await recordButton(page).click()

    await currentIs(page, 'short')
    expect(await stepTab(page, 'short').getAttribute('aria-label')).toBe(
      `2 · Short call · ${chipDate(LEAPS_FAR_OFFSET)} $53, has an error`
    )
    const expirationAlert = fieldOf(page, 'short-expiration').getByRole('alert')
    await expirationAlert.waitFor()
    expect(await text(expirationAlert)).toBe('Short call must expire before the LEAPS call.')
    expect(tableCount(dbPath, 'positions')).toBe(0)
  })

  describe('Scenario Outline: A malformed or expired handoff opens a plain PMCC entry', () => {
    const quotedAt = encodeURIComponent(QUOTE_TIMESTAMP)
    it.each([
      {
        name: 'missing fields',
        params: 'longStrike=42&longExpiration=2028-01-21&longMark=10.30&shortStrike=53'
      },
      {
        name: 'expired short call',
        params: `longStrike=42&longExpiration=${screenerDate(LEAPS_FAR_OFFSET)}&longMark=10.30&shortStrike=53&shortExpiration=${screenerDate(-7)}&shortMark=0.64&quotedAt=${quotedAt}`
      },
      {
        name: 'short expires after the LEAPS',
        params: `longStrike=42&longExpiration=${screenerDate(SHORT_OFFSET)}&longMark=10.30&shortStrike=53&shortExpiration=${screenerDate(LEAPS_FAR_OFFSET)}&shortMark=0.64&quotedAt=${quotedAt}`
      }
    ])(
      'A malformed or expired handoff opens a plain PMCC entry — $name',
      async ({ name, params }) => {
        const { page } = await launch(`wb-e2e-us122-malformed-${name.replace(/\W+/g, '-')}`)

        await page.evaluate((hash) => {
          location.hash = hash
        }, `#/new?promoted=1&strategy=PMCC&ticker=XLF&${params}`)
        await sheet(page).waitFor()

        expect(await pmccPressed(page)).toBe('true')
        await currentIs(page, 'leaps')
        expect(await page.inputValue('#pmcc-ticker')).toBe('XLF')
        expect(await text(stepTab(page, 'leaps'))).toBe('1 · LEAPS')
        expect(await text(stepTab(page, 'short'))).toBe('2 · Short call')
        expect(await page.getByTestId('promote-provenance').count()).toBe(0)
        expect(await banner(page).count()).toBe(0)
        expect(await page.evaluate(() => location.href)).not.toContain('promoted')

        // A later plain Open Wheel starts a fresh Standard entry.
        await page.evaluate(() => {
          location.hash = '#/'
        })
        await sheet(page).waitFor({ state: 'detached' })
        await page.getByRole('link', { name: /Open Wheel/ }).click()
        await sheet(page).waitFor()
        expect(
          await sheet(page)
            .getByRole('button', { name: 'Standard', exact: true })
            .getAttribute('aria-pressed')
        ).toBe('true')
        expect(await page.inputValue('#ticker')).toBe('')
      }
    )
  })

  it("The wheel's Review trade path is unchanged", async () => {
    const { page } = await launch('wb-e2e-us122-wheel')

    await selectStrategy(page, 'WHEEL')
    await promoteCard(page, 'XLF')

    expect(
      await sheet(page)
        .getByRole('button', { name: 'Standard', exact: true })
        .getAttribute('aria-pressed')
    ).toBe('true')
    expect(await page.inputValue('#ticker')).toBe('XLF')
    expect(await page.inputValue('#contracts')).toBe('1')
    expect(await page.inputValue('#thesis')).toBe(XLF_NOTE)
    expect(await page.inputValue('#strike')).toBe(String(XLF_PUT.strike))
    expect(await page.inputValue('#premiumPerContract')).toBe(XLF_PUT.mid)
    expect(await page.getByTestId('promote-provenance').count()).toBe(1)
    expect(await text(page.getByTestId('promote-provenance'))).not.toContain('PMCC')
  })
})
