// [US-114] IV rank context inside the PMCC Roll Short Call sheet — one `it` per Gherkin
// scenario in Linear OPT-22, named in the scenario's own words.
//
// Background: an XYZ PMCC seeded through `_test:pmcc-seed-position` with US-104's ledger —
// the $80 LEAPS bought at $25.00, a first $110 short sold at $2.00 and expired, and the open
// $108 short sold at $1.80 (basis $21.20, effective share cost $101.20). XYZ's IV rank comes
// from the fake provider's IV series (`seriesForRank`), collected through the production
// batch; its earnings come from the fake calendar (`WHEELBASE_MOCK_EARNINGS`), stored by one
// alert evaluation. The app runs on the IVR fake clock, an hour after BASE_DAY's close.
import { afterEach, describe, expect, it } from 'vitest'
import { differenceInCalendarDays, parseISO } from 'date-fns'
import type { ElectronApplication, Page } from 'playwright'
import { CLOSED_SESSION, cleanupDb, getPage, launchElectron, tmpDb } from './assignment-helpers'
import { runAlertEvaluation } from './alert-helpers'
import { localDate, nyToday } from './dates'
import { buildEarningsFixtures, type EarningsFixture } from './earnings-fixtures'
import { reachCcOpenState, selectDate } from './helpers'
import {
  buildIvrLaunchEnv,
  collectIvrNow,
  seriesForRank,
  setIvSeries,
  type FakeIvSeries
} from './ivr-helpers'
import { tagFacts, xyzCard } from './pmcc-card-readers'
import { cell } from './pmcc-ledger-helpers'
import {
  type RollDraft,
  confirmButton,
  expirationSpan,
  fieldError,
  fillRoll,
  ivrContextFacts,
  openRollShortSheet,
  positionDetail,
  rollSheet,
  rollSheetSections,
  summaryValue,
  testIdText
} from './pmcc-roll-helpers'
import { drawerButton, openDetail, seedPmcc } from './pmcc-timeline-helpers'
import { viewDashboard } from './position-card-helpers'
import { BASE_DAY, daysAfterBaseDay, sessionsBefore } from './trading-day-fixtures'

// ── Fixture dates ────────────────────────────────────────────────────────────
// Every date is a calendar-day offset from BASE_DAY, which plays the story's "today",
// 2026-11-06. The comment beside each offset is the story's literal date; when US-128 pins
// the e2e clock these become those literals.
const OFFSET = {
  /** 2026-09-14 — the LEAPS fill, and the first short call's sale. */
  leapsFill: -53,
  /** 2026-10-16 — the first short call's expiration (it expired worthless). */
  firstShortExpiry: -21,
  /** 2026-10-23 — the open $108 short call's fill. */
  shortFill: -14,
  /** 2026-11-20 — the open $108 short call's expiration: 14 DTE. */
  shortExpiry: 14,
  /** 2026-11-18 — a print two days before the open short call's expiration. */
  printInsideShort: 12,
  /** 2026-11-27 — a replacement expiring five days before the 2026-12-02 print. */
  replacementBeforePrint: 21,
  /** 2026-12-02 — the next print, twelve days after the open short call's expiration. */
  printAfterShort: 26,
  /** 2026-12-18 — the replacement in the up-and-out roll: 42 DTE, sixteen days past the print. */
  replacement: 42,
  /** 2027-09-17 — the LEAPS expiration. */
  leapsExpiry: 315,
  /**
   * AC-6 only. The card's ⚑ needs the print within 10 days (US-108's
   * EARNINGS_PROXIMITY_MAX_DAYS), and the story's 2026-11-18 print is 12 days out — no ⚑. So
   * AC-6 keeps the story's shape (a print two days before the open short's expiration) on a
   * short that expires 10 days out, where the card and the sheet can both see it.
   */
  nearShortExpiry: 10,
  nearPrint: 8
} as const

const day = (offset: number): string => daysAfterBaseDay(offset)

/** The story's three readings, one per zone. */
const RANK = { rich: 62, fair: 45, thin: 22 } as const

/** Ages, in completed sessions, that put a reading in each freshness tier. */
const AGE = { fresh: 1, aging: 2, stale: 5, expired: 12 } as const

const POLL = { timeout: 15_000 }
/** A test that relaunches the app once per reading needs more than the default budget. */
const MULTI_LAUNCH_TIMEOUT = 360_000

/** XYZ's series ranked at `rank`, last read `age` sessions before BASE_DAY. */
const xyzAt = (rank: number, age: number = AGE.fresh): Record<string, FakeIvSeries> => ({
  XYZ: seriesForRank(rank, { endingSessionsAgo: age })
})

// ── Harness ──────────────────────────────────────────────────────────────────

type Harness = { app: ElectronApplication; page: Page; dbPath: string; logs: string[] }
let harness: Harness | undefined

async function dispose(): Promise<void> {
  if (!harness) return
  await harness.app.close()
  cleanupDb(harness.dbPath)
  harness = undefined
}

afterEach(dispose)

type LaunchOpts = {
  ivSeries?: Record<string, FakeIvSeries>
  earnings?: Record<string, EarningsFixture>
  withoutBrokerCredentials?: boolean
}

async function launch({
  ivSeries = {},
  earnings = {},
  withoutBrokerCredentials
}: LaunchOpts = {}): Promise<Harness> {
  await dispose()
  const dbPath = tmpDb('wb-e2e-pmcc-roll-ivr')
  // The session is closed so no interval job (alert evaluation, assignment detection) runs
  // between the explicit steps below.
  const env = buildIvrLaunchEnv(dbPath, {
    marketStatus: CLOSED_SESSION,
    ivSeries,
    withoutBrokerCredentials
  })
  // An empty map is a calendar that was read and holds nothing for XYZ.
  env.WHEELBASE_MOCK_EARNINGS = JSON.stringify(buildEarningsFixtures(earnings, day))
  // Vitest's own flag would silence pino in the child process; AC-12 reads its WARN lines.
  delete env.VITEST
  const app = await launchElectron(env)
  const logs: string[] = []
  app.process().stdout?.on('data', (chunk: Buffer) => logs.push(...chunk.toString().split('\n')))
  harness = { app, page: await getPage(app), dbPath, logs }
  return harness
}

type SeedPayload = Parameters<typeof window.api.testPmccSeedPosition>[0]
type SeedLeg = SeedPayload['legs'][number]

function leg(
  legRole: SeedLeg['legRole'],
  action: SeedLeg['action'],
  strike: string,
  expiration: string,
  premiumPerContract: string,
  fillDate: string
): SeedLeg {
  return {
    legRole,
    action,
    strike,
    expiration,
    premiumPerContract,
    fillDate,
    rollChainId: null,
    contracts: 1
  }
}

/** Seeds the Background with the open $108 short expiring `shortExpiry` days out. */
async function seedXyz(page: Page, shortExpiry: number = OFFSET.shortExpiry): Promise<string> {
  return seedPmcc(page, {
    ticker: 'XYZ',
    closedDate: null,
    legs: [
      leg(
        'LEAPS_OPEN',
        'BUY',
        '80.0000',
        day(OFFSET.leapsExpiry),
        '25.0000',
        day(OFFSET.leapsFill)
      ),
      leg(
        'SHORT_CALL_OPEN',
        'SELL',
        '110.0000',
        day(OFFSET.firstShortExpiry),
        '2.0000',
        day(OFFSET.leapsFill)
      ),
      leg(
        'SHORT_CALL_EXPIRED',
        'EXPIRE',
        '110.0000',
        day(OFFSET.firstShortExpiry),
        '0.0000',
        day(OFFSET.firstShortExpiry)
      ),
      leg('SHORT_CALL_OPEN', 'SELL', '108.0000', day(shortExpiry), '1.8000', day(OFFSET.shortFill))
    ]
  })
}

type BackgroundOpts = LaunchOpts & {
  shortExpiry?: number
  /** Run the IV batch before the detail opens. Off when the scenario has no reading yet. */
  collect?: boolean
}

/** Launches, seeds XYZ, stores its earnings, collects its IV rank and returns its id. */
async function background({
  shortExpiry,
  collect = true,
  ...launchOpts
}: BackgroundOpts = {}): Promise<{ page: Page; id: string }> {
  const { page } = await launch(launchOpts)
  const id = await seedXyz(page, shortExpiry)
  await runAlertEvaluation(page)
  if (collect) await collectIvrNow(page)
  return { page, id }
}

/** The Background with the Roll Short Call sheet open on the detail page. */
async function backgroundSheet(opts: BackgroundOpts = {}): Promise<{ page: Page; id: string }> {
  const { page, id } = await background(opts)
  await openDetail(page, id)
  await openRollShortSheet(page)
  return { page, id }
}

/** US-104's up-and-out roll: close at 3.00, sell the $112 at 2.40, 42 DTE. */
const UP_OUT: RollDraft = {
  costToClose: '3.00',
  strike: '112',
  expiration: day(OFFSET.replacement),
  premium: '2.40',
  // The sheet's fill date must not precede the open short's; today never does.
  fillDate: nyToday()
}

/** Calendar days from New York's today to `iso` — how the sheet and the card count DTE. */
const daysUntil = (iso: string): number =>
  differenceInCalendarDays(parseISO(iso), parseISO(nyToday()))

async function confirmDisabled(page: Page): Promise<boolean> {
  return confirmButton(page).isDisabled()
}

/** Confirms the filled up-and-out roll and checks the recorded pair carries no IV field: each
 *  roll leg has exactly the fields of the short call seeded before any reading existed. */
async function confirmPlainRoll(page: Page, id: string): Promise<void> {
  const before = await positionDetail(page, id)
  const seededShort = before.legs.find((l) => l.legRole === 'SHORT_CALL_OPEN')
  await confirmButton(page).click()
  await rollSheet(page).waitFor({ state: 'detached' })

  const { legs } = await positionDetail(page, id)
  const rollFrom = legs.find((l) => l.legRole === 'ROLL_FROM')
  const rollTo = legs.find((l) => l.legRole === 'ROLL_TO')
  expect(rollFrom).toMatchObject({
    action: 'BUY',
    strike: '108.0000',
    premiumPerContract: '3.0000'
  })
  expect(rollTo).toMatchObject({ action: 'SELL', strike: '112.0000', premiumPerContract: '2.4000' })
  const fieldsOf = (l: object | undefined): string[] => Object.keys(l ?? {}).sort()
  expect(fieldsOf(rollFrom)).toEqual(fieldsOf(seededShort))
  expect(fieldsOf(rollTo)).toEqual(fieldsOf(seededShort))
}

const RICH_ROLL = 'premium is rich — a roll up-and-out collects more than usual'
const eventDriven = (print: string): string =>
  `IV re-prices after the ${print} print — don't anchor on it`

const CALENDAR_WARN = 'Trading calendar has never been fetched; IVR freshness is unavailable'

function calendarWarnings(h: Harness): number {
  return h.logs.filter((line) => line.includes(`"msg":"${CALENDAR_WARN}"`)).length
}

// ── Scenarios ────────────────────────────────────────────────────────────────

describe('US-114 — IVR context inside the PMCC short-call roll sheet', () => {
  it("the roll sheet shows the underlying's IV rank as decision context", async () => {
    const { page } = await backgroundSheet({ ivSeries: xyzAt(RANK.rich) })

    const sections = await rollSheetSections(page)
    const at = sections.indexOf('IV context')
    expect(sections.slice(at - 1, at + 2)).toEqual([
      'Current short call',
      'IV context',
      'Replacement short call'
    ])

    const facts = await ivrContextFacts(page)
    expect(facts).toMatchObject({
      state: 'fresh',
      cell: '62',
      word: 'rich',
      status: 'RICH',
      tone: 'green',
      sentence: RICH_ROLL
    })
    expect(facts.wordClass).toContain('text-wb-green')
    // Only the short-call half of the registry speaks here: no LEAPS sentence.
    expect(facts.text).not.toContain('LEAPS')
  })

  it(
    'the context reads the zone for the leg being rolled',
    async () => {
      const rows = [
        {
          rank: RANK.rich,
          word: 'rich',
          status: 'RICH',
          tone: 'green',
          toneClass: 'text-wb-green',
          sentence: RICH_ROLL
        },
        {
          rank: RANK.fair,
          word: 'fair',
          status: 'FAIR',
          tone: 'neutral',
          toneClass: 'text-wb-text-secondary',
          sentence: 'premium is fair — run the usual cycle'
        },
        {
          rank: RANK.thin,
          word: 'thin',
          status: 'THIN',
          tone: 'gold',
          toneClass: 'text-wb-gold',
          sentence: 'premium is thin — the next cycle pays less; consider a longer DTE'
        }
      ]
      for (const row of rows) {
        const { page } = await backgroundSheet({ ivSeries: xyzAt(row.rank) })
        const facts = await ivrContextFacts(page)
        expect(facts).toMatchObject({
          cell: String(row.rank),
          word: row.word,
          status: row.status,
          tone: row.tone,
          sentence: row.sentence
        })
        expect(facts.wordClass).toContain(row.toneClass)
      }
    },
    MULTI_LAUNCH_TIMEOUT
  )

  // Enabled by US-112, which ships the PMCC card's IV context row (`pmcc-ivr-context-short`).
  // Until it lands the card has nothing to compare; the shared registry's unit tests
  // (ivr-context.test.ts) and the sheet-vs-registry parity test (IvrRollContext.test.tsx)
  // cover the scenario.
  it.skip('the card and the sheet say the same thing', async () => {
    const { page, id } = await background({ ivSeries: xyzAt(RANK.thin) })
    await viewDashboard(page)
    const row = xyzCard(page).getByTestId('pmcc-ivr-context-short')
    const card = {
      status: await row.getAttribute('data-status'),
      tone: await row.getAttribute('data-tone'),
      text: ((await row.textContent()) ?? '').trim()
    }

    await openDetail(page, id)
    await openRollShortSheet(page)
    const sheet = await ivrContextFacts(page)
    expect(card.status).toBe(sheet.status)
    expect(card.tone).toBe(sheet.tone)
    expect(card.text).toContain(sheet.sentence)
  })

  it("before a replacement expiration is entered, the qualifier follows the current short call's window", async () => {
    const { page, id } = await background({
      ivSeries: xyzAt(RANK.rich),
      earnings: { XYZ: { dayOffset: OFFSET.printAfterShort } }
    })

    await viewDashboard(page)
    const card = xyzCard(page)
    // Positive control: the XYZ PMCC card rendered.
    expect(await card.count()).toBe(1)
    expect(await card.getByTestId('pmcc-awareness-tags').count()).toBe(0)

    await openDetail(page, id)
    await openRollShortSheet(page)
    const facts = await ivrContextFacts(page)
    expect(facts).toMatchObject({ status: 'RICH', tone: 'green', sentence: RICH_ROLL })
    expect(facts.wordClass).toContain('text-wb-green')
  })

  it('entering a replacement expiration re-judges the qualifier against the new window', async () => {
    const { page } = await backgroundSheet({
      ivSeries: xyzAt(RANK.rich),
      earnings: { XYZ: { dayOffset: OFFSET.printAfterShort } }
    })
    const print = day(OFFSET.printAfterShort)
    const expiration = '#pmcc-roll-expiration'

    await selectDate(page, expiration, day(OFFSET.replacementBeforePrint))
    await expect
      .poll(() => ivrContextFacts(page), POLL)
      .toMatchObject({
        status: 'RICH',
        tone: 'green',
        sentence: RICH_ROLL
      })

    await selectDate(page, expiration, print)
    await expect
      .poll(() => ivrContextFacts(page), POLL)
      .toMatchObject({
        status: 'RICH · EVENT-DRIVEN',
        tone: 'gold',
        sentence: eventDriven(print)
      })
    expect((await ivrContextFacts(page)).wordClass).toContain('text-wb-gold')

    await selectDate(page, expiration, day(OFFSET.replacement))
    await expect
      .poll(() => ivrContextFacts(page), POLL)
      .toMatchObject({
        status: 'RICH · EVENT-DRIVEN',
        tone: 'gold',
        sentence: eventDriven(print)
      })
  })

  it("a print inside the current short call's window qualifies the reading before any input", async () => {
    const print = day(OFFSET.nearPrint)
    const { page, id } = await background({
      ivSeries: xyzAt(RANK.rich),
      earnings: { XYZ: { dayOffset: OFFSET.nearPrint } },
      shortExpiry: OFFSET.nearShortExpiry
    })

    await viewDashboard(page)
    await expect
      .poll(() => tagFacts(xyzCard(page)), POLL)
      .toEqual([
        {
          label: 'Earnings',
          text: '⚑',
          title: `Earnings in ${daysUntil(print)} days before your ${day(OFFSET.nearShortExpiry)} expiration`
        }
      ])

    await openDetail(page, id)
    await openRollShortSheet(page)
    const facts = await ivrContextFacts(page)
    expect(facts).toMatchObject({
      word: 'rich',
      status: 'RICH · EVENT-DRIVEN',
      tone: 'gold',
      sentence: eventDriven(print)
    })
    expect(facts.wordClass).toContain('text-wb-gold')
  })

  it(
    'the context never alters the net preview, the label or the confirm state',
    async () => {
      const net = 'Net Debit: $0.60 per share ($60.00 total)'
      const label = `Roll Up & Out: $108 to $112 strike, ${expirationSpan(day(OFFSET.shortExpiry), day(OFFSET.replacement))} expiration · ${daysUntil(day(OFFSET.replacement))} DTE`
      const readings = [
        { ivSeries: xyzAt(RANK.rich), cell: '62', confirms: true },
        { ivSeries: xyzAt(RANK.thin), cell: '22', confirms: false },
        { ivSeries: xyzAt(RANK.rich, AGE.stale), cell: `62 · ${AGE.stale}d`, confirms: false },
        { ivSeries: {}, cell: 'n/a', confirms: false }
      ]

      for (const reading of readings) {
        const { page, id } = await backgroundSheet({ ivSeries: reading.ivSeries })
        // Positive control: the sheet is showing this reading.
        expect((await ivrContextFacts(page)).cell).toBe(reading.cell)

        await fillRoll(page, UP_OUT)
        await expect.poll(() => confirmDisabled(page), POLL).toBe(false)
        expect(await testIdText(page, 'pmcc-roll-net')).toBe(net)
        expect(await testIdText(page, 'pmcc-roll-label')).toBe(label)

        if (reading.confirms) await confirmPlainRoll(page, id)
      }
    },
    MULTI_LAUNCH_TIMEOUT
  )

  it(
    'a thin reading does not block a debit roll, and a rich reading does not soften a rejection',
    async () => {
      const thin = await backgroundSheet({ ivSeries: xyzAt(RANK.thin) })
      await fillRoll(thin.page, { ...UP_OUT, strike: '98', premium: '2.50' })
      expect((await ivrContextFacts(thin.page)).status).toBe('THIN')
      expect(await testIdText(thin.page, 'pmcc-roll-warning')).toBe(
        'Short strike $98.00 is below your effective share cost of $101.70 after this roll. If assigned, covering from the LEAPS realizes roughly $3.70 per share of loss. You can still record it.'
      )
      await expect.poll(() => confirmDisabled(thin.page), POLL).toBe(false)

      const rich = await backgroundSheet({ ivSeries: xyzAt(RANK.rich) })
      await fillRoll(rich.page, { ...UP_OUT, expiration: day(OFFSET.leapsExpiry), premium: '6.80' })
      expect((await ivrContextFacts(rich.page)).status).toBe('RICH')
      expect(await fieldError(rich.page, 'pmcc-roll-expiration')).toBe(
        'Short call must expire before the LEAPS call.'
      )
      await expect.poll(() => confirmDisabled(rich.page), POLL).toBe(true)
    },
    MULTI_LAUNCH_TIMEOUT
  )

  it(
    'only a usable reading gets a context sentence',
    async () => {
      const aging = await backgroundSheet({ ivSeries: xyzAt(RANK.rich, AGE.aging) })
      const agingFacts = await ivrContextFacts(aging.page)
      expect(agingFacts).toMatchObject({
        state: 'aging',
        cell: `62 · ${AGE.aging}d`,
        word: 'rich',
        status: 'RICH',
        tone: 'green',
        sentence: RICH_ROLL
      })

      const stale = await backgroundSheet({ ivSeries: xyzAt(RANK.rich, AGE.stale) })
      expect(await ivrContextFacts(stale.page)).toMatchObject({
        state: 'stale',
        cell: `62 · ${AGE.stale}d`,
        word: 'Stale',
        status: 'Stale · —',
        tone: 'muted',
        sentence: `${AGE.stale} trading days old — collect a fresh reading before acting on it`
      })

      const expired = await backgroundSheet({ ivSeries: xyzAt(RANK.rich, AGE.expired) })
      expect(await ivrContextFacts(expired.page)).toMatchObject({
        state: 'expired',
        cell: 'exp',
        word: 'Expired',
        status: 'Expired · —',
        tone: 'muted',
        sentence: `last reading ${AGE.expired} trading days ago — collection has been failing`
      })

      // The last print lands the session after the reading was taken.
      const predates = await backgroundSheet({
        ivSeries: xyzAt(RANK.rich, AGE.aging),
        earnings: { XYZ: { next: null, last: sessionsBefore(BASE_DAY, 1) } }
      })
      const predatesFacts = await ivrContextFacts(predates.page)
      expect(predatesFacts).toMatchObject({
        state: 'predates_earnings',
        cell: '62',
        word: 'Predates earnings',
        status: 'Predates earnings · —',
        tone: 'muted',
        sentence: 'observed before the last print — IV has re-priced since'
      })
      expect(predatesFacts.cellClass).toContain('text-wb-text-muted')
    },
    MULTI_LAUNCH_TIMEOUT
  )

  it("no reading collected reads n/a and the rest of the sheet is US-104's", async () => {
    const { page } = await backgroundSheet({ collect: false })

    expect(await ivrContextFacts(page)).toMatchObject({
      state: 'empty',
      cell: 'n/a',
      cellTitle: 'No IV rank collected',
      word: 'n/a',
      status: 'n/a',
      tone: 'muted',
      sentence: 'no IV rank collected'
    })

    const shortExpiry = day(OFFSET.shortExpiry)
    expect(await summaryValue(page, 'Contract')).toBe('XYZ $108.00 CALL')
    expect(await summaryValue(page, 'Expiration')).toBe(
      `${shortExpiry} (${daysUntil(shortExpiry)} DTE)`
    )
    expect(await summaryValue(page, 'Sold at')).toBe('$1.80 / share')
    expect(await summaryValue(page, 'LEAPS · read-only')).toBe(
      `$80.00 · ${day(OFFSET.leapsExpiry)}`
    )
    expect(await summaryValue(page, 'Effective share cost')).toBe('$101.20')

    await fillRoll(page, UP_OUT)
    expect(await testIdText(page, 'pmcc-roll-net')).toBe(
      'Net Debit: $0.60 per share ($60.00 total)'
    )
  })

  it('a reading that lands while the sheet is open refreshes the block', async () => {
    const { page } = await backgroundSheet({ collect: false })
    expect((await ivrContextFacts(page)).cell).toBe('n/a')
    const costToClose = rollSheet(page).locator('#pmcc-roll-cost-to-close')
    await costToClose.fill('3.00')

    await setIvSeries(page, xyzAt(RANK.rich))
    await collectIvrNow(page)

    await expect
      .poll(() => ivrContextFacts(page), POLL)
      .toMatchObject({ state: 'fresh', cell: '62', status: 'RICH' })
    // The same sheet, never reopened: the typed value survived the refresh.
    expect(await costToClose.inputValue()).toBe('3.00')
  })

  it('a failed IV-rank read leaves the detail page and the sheet intact', async () => {
    // No broker, nothing collected: the trading calendar has never been fetched.
    const { page, id } = await background({ withoutBrokerCredentials: true, collect: false })
    const h = harness as Harness
    await openDetail(page, id)

    expect(await drawerButton(page, 'Leg timeline').isVisible()).toBe(true)
    expect(await cell(page, 'Cost basis / share')).toBe('$21.20')

    const before = calendarWarnings(h)
    const detail = await positionDetail(page, id)
    expect(detail.pmccLedger?.basisPerShare).toBe('21.2000')
    expect(detail.ivr).toEqual({ ivRank: null, ivRankAbsence: { reason: 'not_collected' } })
    await expect.poll(() => calendarWarnings(h) - before, POLL).toBe(1)

    await openRollShortSheet(page)
    expect(await ivrContextFacts(page)).toMatchObject({ cell: 'n/a', status: 'n/a' })
    expect(await summaryValue(page, 'Contract')).toBe('XYZ $108.00 CALL')
  })

  it('the wheel covered-call roll sheet is unchanged', async () => {
    const { page } = await launch({
      ivSeries: { AAPL: seriesForRank(RANK.rich, { endingSessionsAgo: AGE.fresh }) }
    })
    await reachCcOpenState(page, '185', '2.50', localDate(30))
    const id = (await page.evaluate(() => location.hash)).split('/').at(-1) ?? ''

    // Positive control: the reading the PMCC sheet would show is there for this wheel too.
    await expect
      .poll(async () => (await positionDetail(page, id)).ivr.ivRank?.state, POLL)
      .toBe('fresh')

    await page.click('[data-testid="roll-cc-btn"]')
    // Positive control: the wheel sheet (US-89, not a named dialog) has rendered its body.
    await page.getByText('Roll Covered Call', { exact: true }).waitFor()
    await page.getByText('Current Leg', { exact: true }).waitFor()
    expect(await page.getByTestId('pmcc-roll-ivr-context').count()).toBe(0)
    expect(await page.getByText('IV context', { exact: true }).count()).toBe(0)
  })
})
