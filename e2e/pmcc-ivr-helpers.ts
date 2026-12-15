// [US-114 / US-112] The shared harness for the PMCC IV-rank specs: the roll sheet's IV context
// (US-114) and the PMCC card's face cell and tier-2 IV row (US-112). One launch on the IVR fake
// clock (an hour after BASE_DAY's close) with the fake provider's IV series per ticker, the fake
// earnings calendar, and pino's stdout captured for the WARN-counting scenarios; PMCCs seeded
// through `_test:pmcc-seed-position` with US-104's ledger.
//
// Every date is a calendar-day offset from BASE_DAY, which plays each story's "today",
// 2026-11-06; the comment beside an offset is the story's literal date.
import type { ElectronApplication, Page } from 'playwright'
import { CLOSED_SESSION, cleanupDb, getPage, launchElectron, tmpDb } from './assignment-helpers'
import { buildEarningsFixtures, type EarningsFixture } from './earnings-fixtures'
import { buildIvrLaunchEnv, seriesForRank, type FakeIvSeries } from './ivr-helpers'
import { seedPmcc } from './pmcc-timeline-helpers'
import { daysAfterBaseDay } from './trading-day-fixtures'

export const BACKGROUND_OFFSET = {
  /** 2026-09-14 — the LEAPS fill, and the first short call's sale. */
  leapsFill: -53,
  /** 2026-10-16 — the first short call's expiration (it expired worthless). */
  firstShortExpiry: -21,
  /** 2026-10-23 — the open $108 short call's fill. */
  shortFill: -14,
  /** 2026-11-20 — the open $108 short call's expiration: 14 DTE. */
  shortExpiry: 14,
  /** 2027-09-17 — the LEAPS expiration: 315 DTE. */
  leapsExpiry: 315
} as const

export const day = (offset: number): string => daysAfterBaseDay(offset)

/** The stories' three readings, one per zone. */
export const RANK = { rich: 62, fair: 45, thin: 22 } as const

/** Ages, in completed sessions, that put a reading in each freshness tier. */
export const AGE = { fresh: 1, aging: 2, stale: 5, expired: 12 } as const

/** `ticker`'s series ranked at `rank`, last read `age` sessions before BASE_DAY. */
export function seriesAt(
  ticker: string,
  rank: number,
  age: number = AGE.fresh
): Record<string, FakeIvSeries> {
  return { [ticker]: seriesForRank(rank, { endingSessionsAgo: age }) }
}

// ── Launch ───────────────────────────────────────────────────────────────────

export type IvrHarness = { app: ElectronApplication; page: Page; dbPath: string; logs: string[] }
let harness: IvrHarness | undefined

/** Closes the running launch, if any. Register it as the spec's `afterEach`. */
export async function disposeIvrHarness(): Promise<void> {
  if (!harness) return
  await harness.app.close()
  cleanupDb(harness.dbPath)
  harness = undefined
}

export type IvrLaunchOptions = {
  ivSeries?: Record<string, FakeIvSeries>
  earnings?: Record<string, EarningsFixture>
  withoutBrokerCredentials?: boolean
  /** Fails only the exchange-calendar fetch, so the calendar is never cached. */
  marketCalendarError?: 'network_error' | 'auth_failed'
}

/** Launches (closing any earlier launch in the same test) with the session closed, so no
 *  interval job runs between a spec's explicit steps. */
export async function launchIvrHarness(
  label: string,
  {
    ivSeries = {},
    earnings = {},
    withoutBrokerCredentials,
    marketCalendarError
  }: IvrLaunchOptions = {}
): Promise<IvrHarness> {
  await disposeIvrHarness()
  const dbPath = tmpDb(`wb-e2e-${label}`)
  const env = buildIvrLaunchEnv(dbPath, {
    marketStatus: CLOSED_SESSION,
    ivSeries,
    withoutBrokerCredentials
  })
  if (marketCalendarError) env.FAKE_MARKET_CALENDAR_ERROR = marketCalendarError
  // An empty map is a calendar that was read and holds nothing for the ticker.
  env.WHEELBASE_MOCK_EARNINGS = JSON.stringify(buildEarningsFixtures(earnings, day))
  // Vitest's own flag would silence pino in the child process; the failure scenarios read WARNs.
  delete env.VITEST
  const app = await launchElectron(env)
  const logs: string[] = []
  app.process().stdout?.on('data', (chunk: Buffer) => logs.push(...chunk.toString().split('\n')))
  harness = { app, page: await getPage(app), dbPath, logs }
  return harness
}

export const CALENDAR_WARN = 'Trading calendar has never been fetched; IVR freshness is unavailable'

/** How many "calendar never fetched" WARN lines the main process has logged so far. */
export function calendarWarnings(h: IvrHarness): number {
  return h.logs.filter((line) => line.includes(`"msg":"${CALENDAR_WARN}"`)).length
}

// ── Seeding ──────────────────────────────────────────────────────────────────

type SeedPayload = Parameters<typeof window.api.testPmccSeedPosition>[0]
type SeedLeg = SeedPayload['legs'][number]

export function leg(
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

export type BackgroundPmcc = {
  ticker?: string
  /** Day offset of the open $108 short's expiration; `null` leaves only the LEAPS open. */
  shortExpiry?: number | null
  /** Day offset of the $80 LEAPS's expiration. */
  leapsExpiry?: number
}

/**
 * US-104's ledger on `ticker`: the $80 LEAPS bought at $25.00, a first $110 short sold at $2.00
 * and expired, and (unless `shortExpiry` is null) the open $108 short sold at $1.80 — basis
 * $21.20 with the short open, $23.00 with the LEAPS alone.
 */
export async function seedBackgroundPmcc(
  page: Page,
  {
    ticker = 'XYZ',
    shortExpiry = BACKGROUND_OFFSET.shortExpiry,
    leapsExpiry = BACKGROUND_OFFSET.leapsExpiry
  }: BackgroundPmcc = {}
): Promise<string> {
  const { leapsFill, firstShortExpiry, shortFill } = BACKGROUND_OFFSET
  return seedPmcc(page, {
    ticker,
    closedDate: null,
    legs: [
      leg('LEAPS_OPEN', 'BUY', '80.0000', day(leapsExpiry), '25.0000', day(leapsFill)),
      leg('SHORT_CALL_OPEN', 'SELL', '110.0000', day(firstShortExpiry), '2.0000', day(leapsFill)),
      leg(
        'SHORT_CALL_EXPIRED',
        'EXPIRE',
        '110.0000',
        day(firstShortExpiry),
        '0.0000',
        day(firstShortExpiry)
      ),
      ...(shortExpiry === null
        ? []
        : [leg('SHORT_CALL_OPEN', 'SELL', '108.0000', day(shortExpiry), '1.8000', day(shortFill))])
    ]
  })
}
