// [US-128] Shared Background for the host-time-zone and app-clock specs (Linear OPT-33): a TSLA
// wheel with a $240.00 put expiring 2027-07-23 and an AAPL wheel holding 100 shares, seeded over
// IPC at launch. `launchAt` starts the app with a chosen host zone (`TZ`) and app clock
// (`WHEELBASE_FAKE_NOW`), and proves the zone took in both processes before a spec relies on it.
import { expect } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import {
  CLOSED_SESSION,
  buildLaunchEnv,
  cleanupDb,
  getPage,
  launchElectron,
  tmpDb
} from './assignment-helpers'
import { reloadPositionsList, selectDate } from './helpers'
import { cardFor } from './position-card-helpers'
import type { HostZone } from '../src/shared/host-zones'

export const TSLA_EXPIRATION = '2027-07-23'
const AAPL_CC_EXPIRATION = '2027-08-20'

/** The TSLA $240.00 put, sold today: its fill date is left to the app. */
const TSLA_PUT = {
  ticker: 'TSLA',
  strike: 240,
  expiration: TSLA_EXPIRATION,
  contracts: 1,
  premiumPerContract: 4.1
}

/** The AAPL $180.00 put sold 2027-07-01 and assigned 2027-07-02. */
const AAPL_PUT = {
  ticker: 'AAPL',
  strike: 180,
  expiration: '2027-08-20',
  contracts: 1,
  premiumPerContract: 3.5,
  fillDate: '2027-07-01'
}
const AAPL_ASSIGNED = '2027-07-02'

export type ClockApp = { app: ElectronApplication; page: Page; dbPath: string }
export type Background = { tslaId: string; aaplId: string }

let launched: ClockApp | undefined

/** The zone a process reports through `Intl`, the API every date formatter reads. */
const reportedZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone

/** Fails the launch unless both processes run in `zone`. Chromium may ignore `TZ`; the
 *  renderer then gets the zone through the DevTools protocol instead. */
async function expectZone(app: ElectronApplication, page: Page, zone: HostZone): Promise<void> {
  expect(await app.evaluate(reportedZone)).toBe(zone)
  if ((await page.evaluate(reportedZone)) !== zone) {
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Emulation.setTimezoneOverride', { timezoneId: zone })
  }
  expect(await page.evaluate(reportedZone)).toBe(zone)
}

/** Launches on a fresh DB with the app clock at `now` (default: the suite's E2E_NOW) and, when
 *  given, the computer's time zone set to `zone`. */
export async function launchAt({
  zone,
  now
}: { zone?: HostZone; now?: string } = {}): Promise<ClockApp> {
  const dbPath = tmpDb('wb-e2e-us128')
  const env = buildLaunchEnv(dbPath, {
    marketStatus: CLOSED_SESSION,
    withoutBrokerCredentials: true
  })
  if (zone) env.TZ = zone
  if (now) env.WHEELBASE_FAKE_NOW = now
  const app = await launchElectron(env)
  const page = await getPage(app)
  if (zone) await expectZone(app, page, zone)
  launched = { app, page, dbPath }
  return launched
}

/** Closes the app `launchAt` opened and deletes its DB — register with `afterEach`. */
export async function disposeClockApp(): Promise<void> {
  if (!launched) return
  await launched.app.close()
  cleanupDb(launched.dbPath)
  launched = undefined
}

/** Seeds the Background: the TSLA put sold today (fill date left to the app) and the AAPL
 *  shares assigned from a put sold 2027-07-01. */
export async function seedBackground(page: Page): Promise<Background> {
  return page.evaluate(
    async ({ tslaPut, aaplPut, aaplAssigned }) => {
      const tsla = await window.api.createPosition(tslaPut)
      if (!tsla.ok) throw new Error(`TSLA createPosition failed: ${JSON.stringify(tsla)}`)
      const aapl = await window.api.createPosition(aaplPut)
      if (!aapl.ok) throw new Error(`AAPL createPosition failed: ${JSON.stringify(aapl)}`)
      const assigned = await window.api.assignPosition({
        positionId: aapl.position.id,
        assignmentDate: aaplAssigned
      })
      if (!assigned.ok) throw new Error(`AAPL assignPosition failed: ${JSON.stringify(assigned)}`)
      return { tslaId: tsla.position.id, aaplId: aapl.position.id }
    },
    { tslaPut: TSLA_PUT, aaplPut: AAPL_PUT, aaplAssigned: AAPL_ASSIGNED }
  )
}

async function goTo(page: Page, hash: string): Promise<void> {
  await page.evaluate((h) => {
    location.hash = h
  }, hash)
}

/** Waits for the TSLA card on the dashboard to read `<dte>d to expiration`. */
export async function expectCardDte(page: Page, dte: number): Promise<void> {
  // The dashboard may already be mounted with the list it fetched before seeding.
  await reloadPositionsList(page)
  await cardFor(page, 'TSLA').getByText(`${dte}d to expiration`, { exact: true }).waitFor()
}

/** Waits for the TSLA cockpit's key facts to read `<dte>d`. */
export async function expectCockpitDte(page: Page, tslaId: string, dte: number): Promise<void> {
  await goTo(page, `#/positions/${tslaId}`)
  await page.getByTestId('position-detail').getByText(`${dte}d`, { exact: true }).waitFor()
}

/** Opens the AAPL covered-call sheet and returns the date its Fill Date opens on. */
export async function openCcFillDate(page: Page, aaplId: string): Promise<string> {
  await goTo(page, `#/positions/${aaplId}`)
  await page.getByTestId('open-covered-call-btn').click()
  await page.getByText('Open Covered Call', { exact: true }).first().waitFor()
  return page.getByTestId('cc-fill-date').innerText()
}

/** In the open covered-call sheet, submits a $185 call dated `fillDate`. */
export async function submitCcDated(page: Page, fillDate: string): Promise<void> {
  await page.fill('[data-testid="cc-strike"]', '185')
  await page.fill('[data-testid="cc-premium"]', '2.30')
  await selectDate(page, '[data-testid="cc-expiration"]', AAPL_CC_EXPIRATION)
  await selectDate(page, '[data-testid="cc-fill-date"]', fillDate)
  await page.click('[data-testid="cc-submit"]')
}
