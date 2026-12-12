// [US-112] IV rank on the PMCC position card — one `it` per Gherkin scenario in Linear OPT-20,
// named in the scenario's own words.
//
// Background: PMCCs seeded with US-104's ledger (the $80 LEAPS at $25.00, a first $110 short at
// $2.00 expired, the open $108 short at $1.80 → basis $21.20) on several tickers in one launch,
// each with its own IV series from the fake provider (`seriesForRank`), collected through the
// production batch. Earnings come from the fake calendar, stored by the alert evaluation that
// `viewDashboard` runs. The app runs on the IVR fake clock, an hour after BASE_DAY's close.
//
// Not producible end to end as written: the "Zone edges" outline's 29.9 and 60.1. The collector
// publishes IV rank as an integer (ROUND_HALF_UP in `core/iv-metrics.ts`), so those readings land
// as 30 and 60. The e2e test uses the nearest publishable neighbours (29, 30, 60, 61); the exact
// 29.9 / 60.1 edges are covered by ivr-context.test.ts and the renderer property test.
import { afterEach, describe, expect, it } from 'vitest'
import type { Locator, Page } from 'playwright'
import { cleanupDb } from './assignment-helpers'
import { seedCcOpenPosition } from './calendar-helpers'
import { e2eDate } from './dates'
import { collectIvrNow, seedWatchlist, type FakeIvSeries } from './ivr-helpers'
import { launchPmccCards, setPmccStatus } from './pmcc-card-helpers'
import {
  cardIvrContext,
  detailBar,
  footerCell,
  ivrFace,
  ivrFaceCell,
  leapsBlock,
  legParts,
  openTier2,
  shortBlock,
  tagFacts,
  tier2Rows
} from './pmcc-card-readers'
import {
  AGE,
  RANK,
  calendarWarnings,
  day,
  disposeIvrHarness,
  launchIvrHarness,
  seedBackgroundPmcc,
  seriesAt,
  type BackgroundPmcc,
  type IvrHarness,
  type IvrLaunchOptions
} from './pmcc-ivr-helpers'
import { cardFor, pnlLines, viewDashboard } from './position-card-helpers'
import { BASE_DAY, sessionsBefore } from './trading-day-fixtures'

// ── Fixture dates ────────────────────────────────────────────────────────────
// Offsets from BASE_DAY, which plays the story's 2026-11-06; the story's literal date beside each.
const OFFSET = {
  /** 2027-07-20 → 2027-09-17: the LEAPS with 59 DTE, inside US-107's 60-day roll window (◆). */
  leapsInWindow: 59,
  /** 2026-11-20 seen from 2026-11-16: the open short expiring 4 days out. */
  nearShortExpiry: 4,
  /** 2026-11-18: a print two days out, before that short expires (⚑). */
  printBeforeShort: 2,
  /** 2026-11-21: a print the day after that short expires (no ⚑). */
  printAfterShort: 5
} as const

const POLL = { timeout: 15_000 }

const RICH_ROLL = 'premium is rich — a roll up-and-out collects more than usual'
const PRICEY = 'IV inflates the LEAPS mark and any roll — some of this P&L is vega'
const DETAIL_BAR_NAME = 'Detail · breakeven · max if called · Δ · extrinsic · IV'

/** One PMCC to seed, with the reading its ticker's series should collect to. */
type PmccFixture = BackgroundPmcc & { ticker: string; series?: Record<string, FakeIvSeries> }

afterEach(disposeIvrHarness)

/**
 * Launches with every fixture's series, seeds each PMCC, collects IV rank (unless told not to)
 * and views the dashboard.
 */
async function dashboard(
  label: string,
  pmccs: PmccFixture[],
  { collect = true, ...launch }: IvrLaunchOptions & { collect?: boolean } = {}
): Promise<{ page: Page; ids: Record<string, string>; h: IvrHarness }> {
  const ivSeries = Object.assign({}, launch.ivSeries, ...pmccs.map((p) => p.series ?? {}))
  const h = await launchIvrHarness(`us112-${label}`, { ...launch, ivSeries })
  const { page } = h
  const ids: Record<string, string> = {}
  for (const { ticker, shortExpiry, leapsExpiry } of pmccs) {
    ids[ticker] = await seedBackgroundPmcc(page, { ticker, shortExpiry, leapsExpiry })
  }
  if (collect) await collectIvrNow(page)
  await viewDashboard(page)
  return { page, ids, h }
}

/** A fresh PMCC on `ticker` reading `rank`. */
const at = (ticker: string, rank: number, extra: BackgroundPmcc = {}): PmccFixture => ({
  ticker,
  series: seriesAt(ticker, rank),
  ...extra
})

/** The face cell's word and its class once the reading has rendered. */
async function faceWord(card: Locator): Promise<{ word: string | null; wordClass: string }> {
  await expect.poll(async () => (await ivrFace(card)).zone, POLL).not.toBeNull()
  const { word, wordClass } = await ivrFace(card)
  return { word, wordClass: wordClass ?? '' }
}

describe('US-112 — IV rank on the PMCC position card', () => {
  it("The card face shows the underlying's IV rank with its freshness and a one-word read", async () => {
    const { page } = await dashboard('face', [at('XYZ', RANK.rich), at('ABC', RANK.thin)])
    const xyz = cardFor(page, 'XYZ')

    const face = await ivrFace(xyz)
    expect(face).toMatchObject({
      zone: 'rich',
      state: 'fresh',
      cell: '62',
      ring: 'fresh',
      word: 'rich'
    })
    expect(face.text.startsWith('IVR')).toBe(true)
    expect(face.wordClass).toContain('text-wb-green')
    // Between the glyph row and the price: after the ticker, badge and tags, before the price.
    const order = await ivrFaceCell(xyz).evaluate((el) => ({
      previous: el.previousElementSibling?.className ?? '',
      next: el.nextElementSibling?.getAttribute('data-testid') ?? null,
      lead: Array.from(el.parentElement?.children ?? [])
        .slice(0, 2)
        .map((child) => child.textContent)
    }))
    expect(order).toEqual({
      previous: 'ml-auto',
      next: 'position-card-XYZ-price',
      lead: ['XYZ', 'PMCC']
    })

    const abc = await ivrFace(cardFor(page, 'ABC'))
    expect(abc).toMatchObject({ zone: 'thin', cell: '22', word: 'thin' })
    expect(abc.wordClass).toContain('text-wb-gold')
  })

  it('Tier 2 shows the two context readings', async () => {
    const { page } = await dashboard('tier2', [at('XYZ', RANK.rich)])
    const card = cardFor(page, 'XYZ')

    expect(await card.getByRole('button', { name: DETAIL_BAR_NAME, exact: true }).count()).toBe(1)
    await openTier2(card)

    const rows = await tier2Rows(card)
    expect(rows.at(-1)?.[0]).toBe('Entry net debit')
    // The IV row is its own list, directly after the detail cells.
    const after = await card
      .getByRole('list', { name: 'Position detail' })
      .evaluate((el) => el.nextElementSibling?.getAttribute('aria-label') ?? null)
    expect(after).toBe('IV context')

    const short = await cardIvrContext(card, 'short')
    expect(short).toMatchObject({ status: 'RICH', tone: 'green', sentence: RICH_ROLL })
    expect(short.statusClass).toContain('text-wb-green')
    const leaps = await cardIvrContext(card, 'leaps')
    expect(leaps).toMatchObject({ status: 'PRICEY TO ROLL', tone: 'gold', sentence: PRICEY })
    expect(leaps.statusClass).toContain('text-wb-gold')
  })

  it('The short-call context reads the zone for the income leg', async () => {
    const { page } = await dashboard('short-zone', [
      at('XYZ', RANK.rich),
      at('ABC', RANK.fair),
      at('DEF', RANK.thin)
    ])

    const examples = [
      { ticker: 'XYZ', word: 'rich', status: 'RICH', tone: 'green' },
      { ticker: 'ABC', word: 'fair', status: 'FAIR', tone: 'neutral' },
      { ticker: 'DEF', word: 'thin', status: 'THIN', tone: 'gold' }
    ]
    for (const example of examples) {
      const card = cardFor(page, example.ticker)
      expect((await faceWord(card)).word).toBe(example.word)
      await openTier2(card)
      expect(await cardIvrContext(card, 'short')).toMatchObject({
        status: example.status,
        tone: example.tone
      })
    }
  })

  it('The LEAPS context reads the same number the other way', async () => {
    const { page } = await dashboard('leaps-zone', [
      at('XYZ', RANK.rich),
      at('ABC', RANK.fair),
      at('DEF', RANK.thin)
    ])

    const examples = [
      { ticker: 'XYZ', status: 'PRICEY TO ROLL', tone: 'gold', shortTone: 'green' },
      { ticker: 'ABC', status: 'FAIR', tone: 'neutral', shortTone: 'neutral' },
      { ticker: 'DEF', status: 'CHEAP TO ROLL', tone: 'green', shortTone: 'gold' }
    ]
    for (const example of examples) {
      const card = cardFor(page, example.ticker)
      await openTier2(card)
      expect(await cardIvrContext(card, 'leaps')).toMatchObject({
        status: example.status,
        tone: example.tone
      })
      expect((await cardIvrContext(card, 'short')).tone).toBe(example.shortTone)
    }
  })

  it('Zone edges', async () => {
    // 29 / 61 stand in for the story's 29.9 / 60.1 — see the header comment.
    const { page } = await dashboard('edges', [
      at('XYZ', 29),
      at('ABC', 30),
      at('DEF', 60),
      at('GHI', 61)
    ])

    const words = []
    for (const ticker of ['XYZ', 'ABC', 'DEF', 'GHI']) {
      words.push((await faceWord(cardFor(page, ticker))).word)
    }
    expect(words).toEqual(['thin', 'fair', 'fair', 'rich'])
  })

  it('The roll window sharpens the LEAPS reading', async () => {
    const inWindow = { leapsExpiry: OFFSET.leapsInWindow }
    const { page } = await dashboard('roll-window', [
      at('XYZ', RANK.thin, inWindow),
      at('ABC', RANK.rich, inWindow),
      at('DEF', RANK.fair, inWindow)
    ])

    const examples = [
      {
        ticker: 'XYZ',
        status: 'ROLL NOW',
        tone: 'green',
        sentence: 'cheap time inside the 60-day window — a roll locks in low IV'
      },
      {
        ticker: 'ABC',
        status: 'PRICEY · WINDOW OPEN',
        tone: 'gold',
        sentence: 'the window beats IV — roll on DTE, not on price'
      },
      {
        ticker: 'DEF',
        status: 'FAIR',
        tone: 'neutral',
        sentence: 'no IV edge either way on the LEAPS'
      }
    ]
    for (const example of examples) {
      const card = cardFor(page, example.ticker)
      // ◆: the LEAPS leg carries the roll-window mark, 59 DTE.
      const leaps = await legParts(leapsBlock(card))
      expect(leaps.marks).toContain('◆')
      expect(leaps.dte).toBe(`${OFFSET.leapsInWindow}d`)
      await openTier2(card)
      expect(await cardIvrContext(card, 'leaps')).toMatchObject({
        status: example.status,
        tone: example.tone,
        sentence: example.sentence
      })
    }
  })

  it('An event-driven rich reading is qualified', async () => {
    const nearShort = { shortExpiry: OFFSET.nearShortExpiry }
    const { page } = await dashboard(
      'event-driven',
      [at('XYZ', RANK.rich, nearShort), at('ABC', RANK.rich, nearShort)],
      {
        earnings: {
          XYZ: { dayOffset: OFFSET.printBeforeShort },
          ABC: { dayOffset: OFFSET.printAfterShort }
        }
      }
    )
    const print = day(OFFSET.printBeforeShort)

    const xyz = cardFor(page, 'XYZ')
    await expect.poll(async () => (await tagFacts(xyz)).map((tag) => tag.text), POLL).toEqual(['⚑'])
    const xyzWord = await faceWord(xyz)
    expect(xyzWord.word).toBe('rich')
    expect(xyzWord.wordClass).toContain('text-wb-gold')
    await openTier2(xyz)
    expect(await cardIvrContext(xyz, 'short')).toMatchObject({
      status: 'RICH · EVENT-DRIVEN',
      tone: 'gold',
      sentence: `IV re-prices after the ${print} print — don't anchor on it`
    })
    expect(await cardIvrContext(xyz, 'leaps')).toMatchObject({
      status: 'PRICEY TO ROLL',
      tone: 'gold'
    })

    // The print a day after the short expires raises no ⚑ and leaves the reading plain.
    const abc = cardFor(page, 'ABC')
    expect(await tagFacts(abc)).toEqual([])
    const abcWord = await faceWord(abc)
    expect(abcWord.word).toBe('rich')
    expect(abcWord.wordClass).toContain('text-wb-green')
    await openTier2(abc)
    expect(await cardIvrContext(abc, 'short')).toMatchObject({ status: 'RICH', tone: 'green' })
  })

  it('LEAPS only — the short-call context speaks to the next sale', async () => {
    const leapsOnly = { shortExpiry: null }
    const { page } = await dashboard('leaps-only', [
      at('XYZ', RANK.rich, leapsOnly),
      at('ABC', RANK.thin, leapsOnly)
    ])

    const xyz = cardFor(page, 'XYZ')
    // Positive control: only the LEAPS block renders.
    expect(await xyz.getByTestId('leg-block').count()).toBe(1)
    await openTier2(xyz)
    expect(await cardIvrContext(xyz, 'short')).toMatchObject({
      status: 'RICH',
      sentence: 'premium is rich — sell the next short call into it'
    })

    const abc = cardFor(page, 'ABC')
    await openTier2(abc)
    expect(await cardIvrContext(abc, 'short')).toMatchObject({
      status: 'THIN',
      sentence: 'premium is thin — wait, or go longer DTE, before selling the next short'
    })
  })

  it('Only a usable reading gets a context sentence', async () => {
    const { page } = await dashboard(
      'usable',
      [
        { ticker: 'XYZ', series: seriesAt('XYZ', RANK.rich, AGE.aging) },
        { ticker: 'ABC', series: seriesAt('ABC', RANK.rich, AGE.stale) },
        { ticker: 'DEF', series: seriesAt('DEF', RANK.rich, AGE.expired) },
        { ticker: 'GHI', series: seriesAt('GHI', RANK.rich, AGE.aging) }
      ],
      // GHI's last print lands the session after its reading was taken.
      { earnings: { GHI: { next: null, last: sessionsBefore(BASE_DAY, 1) } } }
    )

    const aging = cardFor(page, 'XYZ')
    expect(await ivrFace(aging)).toMatchObject({
      cell: `62 · ${AGE.aging}d`,
      ring: 'aging',
      word: 'rich'
    })
    await openTier2(aging)
    expect((await cardIvrContext(aging, 'short')).status).toBe('RICH')
    expect((await cardIvrContext(aging, 'leaps')).status).toBe('PRICEY TO ROLL')

    const withheld = [
      {
        ticker: 'ABC',
        cell: `62 · ${AGE.stale}d`,
        ring: 'stale',
        word: 'Stale',
        status: 'Stale · —',
        sentence: `${AGE.stale} trading days old — collect a fresh reading before acting on it`
      },
      {
        ticker: 'DEF',
        cell: 'exp',
        ring: 'expired',
        word: 'Expired',
        status: 'Expired · —',
        sentence: `last reading ${AGE.expired} trading days ago — collection has been failing`
      },
      {
        ticker: 'GHI',
        cell: '62',
        ring: 'predates_earnings',
        word: 'Predates earnings',
        status: 'Predates earnings · —',
        sentence: 'observed before the last print — IV has re-priced since'
      }
    ]
    for (const example of withheld) {
      const card = cardFor(page, example.ticker)
      const face = await ivrFace(card)
      expect(face).toMatchObject({
        cell: example.cell,
        ring: example.ring,
        word: example.word,
        zone: 'none'
      })
      expect(face.cellClass).toContain('text-wb-text-muted')
      expect(face.wordClass).toContain('text-wb-text-muted')
      await openTier2(card)
      for (const side of ['short', 'leaps'] as const) {
        expect(await cardIvrContext(card, side)).toMatchObject({
          status: example.status,
          tone: 'muted',
          sentence: example.sentence
        })
      }
    }
  })

  it('A PMCC with no IV rank collected reads n/a', async () => {
    // US-108's harness for its quotes; the ledger goes in through the seed seam, so no
    // on-demand collection ever runs for XYZ (an on-demand run with no bars would record gaps).
    const { app, page, dbPath } = await launchPmccCards('us112-no-ivr')
    try {
      await seedBackgroundPmcc(page)
      await viewDashboard(page)
      const card = cardFor(page, 'XYZ')

      expect(await ivrFace(card)).toMatchObject({
        state: 'empty',
        cell: 'n/a',
        cellTitle: 'No IV rank collected',
        ring: null,
        word: 'n/a',
        zone: 'none'
      })
      await openTier2(card)
      for (const side of ['short', 'leaps'] as const) {
        expect(await cardIvrContext(card, side)).toMatchObject({
          status: 'n/a',
          tone: 'muted',
          sentence: 'no IV rank collected'
        })
      }

      // US-108's Background figures, unchanged by the IV cell.
      await expect.poll(() => pnlLines(card, 'XYZ'), POLL).toEqual(['+$400.00', '+18.9% of basis'])
      expect(await legParts(leapsBlock(card))).toMatchObject({
        title: `$80.00 LEAPS · ${e2eDate(315)}`,
        mark: '$26.10'
      })
      expect(await legParts(shortBlock(card))).toMatchObject({
        title: `$108.00 call · ${e2eDate(14)}`,
        mark: '$0.90'
      })
      expect(await footerCell(card, 'Cost basis')).toEqual(['$2,120.00', '$21.20 / share'])
      expect(await footerCell(card, 'Credits collected')).toEqual([
        '$380.00',
        '15.2% of LEAPS cost recovered'
      ])
    } finally {
      await app.close()
      cleanupDb(dbPath)
    }
  })

  it('A reading that lands out of band refreshes the card without a reload', async () => {
    const { page } = await dashboard('out-of-band', [at('XYZ', RANK.rich)], { collect: false })
    const card = cardFor(page, 'XYZ')
    expect((await ivrFace(card)).cell).toBe('n/a')
    const hash = await page.evaluate(() => location.hash)

    await collectIvrNow(page)

    await expect.poll(async () => (await ivrFace(card)).cell, POLL).toBe('62')
    expect((await ivrFace(card)).word).toBe('rich')
    expect(await page.evaluate(() => location.hash)).toBe(hash)
  })

  it('A closed PMCC shows no IVR', async () => {
    const { page, ids, h } = await dashboard('closed', [at('XYZ', RANK.rich), at('ABC', RANK.rich)])
    setPmccStatus(h.dbPath, ids.XYZ, 'CLOSED')
    await viewDashboard(page)

    const closed = page
      .getByTestId('position-card-closed')
      .filter({ has: page.locator('[data-testid="position-ticker"]:text-is("XYZ")') })
    await closed.waitFor()
    expect(await ivrFace(closed)).toMatchObject({
      text: 'IVR—',
      ring: null,
      word: null,
      zone: 'none'
    })
    expect(await closed.getByTestId('ivr-cell').count()).toBe(0)
    expect(await detailBar(closed).count()).toBe(0)
    // Positive control: the open ABC card still shows its reading.
    expect((await ivrFace(cardFor(page, 'ABC'))).cell).toBe('62')
  })

  it('The IVR tooltip is the existing freshness tooltip', async () => {
    const { page } = await launchIvrHarness('us112-tooltip', {
      ivSeries: seriesAt('XYZ', RANK.rich)
    })
    await seedBackgroundPmcc(page)
    await seedWatchlist(page, ['XYZ'])
    await collectIvrNow(page)
    await viewDashboard(page)

    await ivrFaceCell(cardFor(page, 'XYZ')).getByTestId('ivr-cell').hover()
    const tooltip = page.getByTestId('ivr-tooltip')
    await tooltip.waitFor()
    const cardTooltip = ((await tooltip.textContent()) ?? '').trim()
    expect(cardTooltip.startsWith('Fresh')).toBe(true)
    await page.keyboard.press('Escape')
    await tooltip.waitFor({ state: 'detached' })

    await page.evaluate(() => {
      location.hash = '#/watchlist'
    })
    const benchCell = page.locator('[data-testid="watchlist-row-XYZ"] [data-testid="ivr-cell"]')
    await benchCell.hover()
    await tooltip.waitFor()
    expect(((await tooltip.textContent()) ?? '').trim()).toBe(cardTooltip)
  })

  it("Every position list item carries the underlying's IV rank; wheel cards are unchanged", async () => {
    const { page } = await launchIvrHarness('us112-wheel', {
      ivSeries: { ...seriesAt('XYZ', RANK.rich), ...seriesAt('MSFT', RANK.rich) }
    })
    await seedBackgroundPmcc(page)
    await seedCcOpenPosition(page, {
      ticker: 'MSFT',
      cspStrike: 410,
      cspPremium: 4.8,
      ccStrike: 430,
      ccPremium: 2.8,
      ccExpiration: e2eDate(10)
    })
    await collectIvrNow(page)
    await viewDashboard(page)

    const msft = cardFor(page, 'MSFT')
    // Positive control: the MSFT wheel card rendered, beside a PMCC card that shows its IVR.
    expect(await msft.count()).toBe(1)
    expect((await ivrFace(cardFor(page, 'XYZ'))).cell).toBe('62')
    expect(await msft.getByTestId('pmcc-ivr-face').count()).toBe(0)
    expect(await msft.getByTestId('ivr-cell').count()).toBe(0)
    expect(await msft.getByText('IVR', { exact: true }).count()).toBe(0)

    const values = await page.evaluate(async () =>
      Object.fromEntries(
        (await window.api.listPositions()).map((item) => [
          item.ticker,
          item.ivr.ivRank?.value ?? null
        ])
      )
    )
    expect(values).toEqual({ MSFT: '62', XYZ: '62' })
  })

  it('A failed IV-rank read leaves the dashboard intact', async () => {
    // The exchange calendar cannot be read, so it has never been cached; nothing is collected.
    const { page, h } = await dashboard('failed-read', [at('XYZ', RANK.rich)], {
      collect: false,
      marketCalendarError: 'auth_failed'
    })
    const card = cardFor(page, 'XYZ')

    expect(await footerCell(card, 'Cost basis')).toEqual(['$2,120.00', '$21.20 / share'])
    expect(await footerCell(card, 'Credits collected')).toEqual([
      '$380.00',
      '15.2% of LEAPS cost recovered'
    ])
    expect(await card.getByTestId('leg-block').count()).toBe(2)
    expect((await ivrFace(card)).cell).toBe('n/a')

    const before = calendarWarnings(h)
    const items = await page.evaluate(() => window.api.listPositions())
    expect(items.map((item) => [item.ticker, item.ivr.ivRank])).toEqual([['XYZ', null]])
    await expect.poll(() => calendarWarnings(h) - before, POLL).toBe(1)
  })
})
