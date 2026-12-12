// [US-101] Helpers for the PMCC entry e2e spec: launch with an XYZ call chain, drive the
// New position sheet in PMCC mode, and read back what was recorded. [US-129] The PMCC form is
// three steps (`1 · LEAPS`, `2 · Short call`, `3 · Fills`) with an expiration and strike ladder.
import { _electron as electron } from 'playwright'
import type { ElectronApplication, Locator, Page } from 'playwright'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { addDays, differenceInCalendarDays, format, parseISO } from 'date-fns'
import { E2E_TODAY, e2eDate } from './dates'
import { selectDate } from './helpers'

const APP_PATH = path.join(__dirname, '../out/main/index.js')
const APP_CWD = path.join(__dirname, '..')

// ── Fixture (data-model §11, dates relative to the run day) ──────────────────

export const LEAPS_DTE = 368
export const SHORT_DTE = 32

export type PmccLegFixture = {
  strike: string
  expiration: string
  fill: string
  fees: string
  fillDate: string
}

export type PmccFixture = {
  ticker: string
  contracts: string
  long: PmccLegFixture
  short: PmccLegFixture
}

export function pmccFixture(today: string): PmccFixture {
  return {
    ticker: 'XYZ',
    contracts: '1',
    long: {
      strike: '80.00',
      expiration: e2eDate(LEAPS_DTE),
      fill: '25.00',
      fees: '0.00',
      fillDate: today
    },
    short: {
      strike: '110.00',
      expiration: e2eDate(SHORT_DTE),
      fill: '2.00',
      fees: '0.00',
      fillDate: today
    }
  }
}

/** `XYZ270917C00080000` — OCC symbol, the key the fake provider parses identity from. */
export function occSymbol(
  underlying: string,
  expiration: string,
  type: 'C' | 'P',
  strike: number
): string {
  const yymmdd = expiration.slice(2).replaceAll('-', '')
  return `${underlying}${yymmdd}${type}${String(Math.round(strike * 1000)).padStart(8, '0')}`
}

export const LEAPS_SYMBOL = (): string => occSymbol('XYZ', e2eDate(LEAPS_DTE), 'C', 80)
export const SHORT_SYMBOL = (): string => occSymbol('XYZ', e2eDate(SHORT_DTE), 'C', 110)

type SnapshotFixture = {
  bid: string
  ask: string
  mid: string
  lastTrade: string
  openInterest: number | null
  volume: number | null
  greeks?: { delta: string; gamma: string; theta: string; vega: string }
  /** [US-113] 4dp, e.g. '0.3400'; absent when the provider quotes no IV. */
  impliedVolatility?: string
  timestamp: string
}

export function snapshot(
  bid: string,
  ask: string,
  mid: string,
  delta: string,
  timestamp: string
): SnapshotFixture {
  return {
    bid,
    ask,
    mid,
    lastTrade: mid,
    openInterest: 100,
    volume: 10,
    greeks: { delta, gamma: '0.0100', theta: '-0.0200', vega: '0.3000' },
    timestamp
  }
}

export type ChainOverrides = {
  long?: Partial<SnapshotFixture>
  short?: Partial<SnapshotFixture>
}

/**
 * The XYZ chain: the $80 LEAPS and $110 short call, plus decoys the picker must never
 * offer — an ABC call and an XYZ put, both inside the short leg's DTE/delta band.
 */
export function xyzChainFixtures(overrides: ChainOverrides = {}): Record<string, SnapshotFixture> {
  // eslint-disable-next-line no-restricted-syntax -- quote timestamp is an instant
  const now = new Date().toISOString()
  const shortExp = e2eDate(SHORT_DTE)
  return {
    [LEAPS_SYMBOL()]: { ...snapshot('24.80', '25.20', '25.00', '0.8000', now), ...overrides.long },
    [SHORT_SYMBOL()]: { ...snapshot('1.90', '2.10', '2.00', '0.3000', now), ...overrides.short },
    [occSymbol('ABC', shortExp, 'C', 110)]: snapshot('1.40', '1.60', '1.50', '0.3000', now),
    [occSymbol('XYZ', shortExp, 'P', 90)]: snapshot('1.40', '1.60', '1.50', '-0.3000', now)
  }
}

/** [US-113] Swaps the fake provider's option snapshots; the next chain poll (60 s) serves them. */
export async function setChainFixtures(
  app: ElectronApplication,
  fixtures: Record<string, SnapshotFixture>
): Promise<void> {
  await app.evaluate(async (_electron, raw) => {
    process.env.WHEELBASE_MOCK_OPTION_SNAPSHOTS = raw
  }, JSON.stringify(fixtures))
}

/** [US-113] Fails every market-data call with `code` from the next request on; `null` restores. */
export async function setMarketDataError(
  app: ElectronApplication,
  code: string | null
): Promise<void> {
  await app.evaluate(async (_electron, value) => {
    if (value === null) delete process.env.FAKE_MARKET_DATA_ERROR
    else process.env.FAKE_MARKET_DATA_ERROR = value
  }, code)
}

/** A LEAPS-band chain holding only Δ 0.50 calls (outside 0.70–0.85), plus the short call. */
export function noMatchingLeapsFixtures(): Record<string, SnapshotFixture> {
  // eslint-disable-next-line no-restricted-syntax -- quote timestamp is an instant
  const now = new Date().toISOString()
  return {
    [occSymbol('XYZ', e2eDate(LEAPS_DTE), 'C', 100)]: snapshot(
      '12.00',
      '12.40',
      '12.20',
      '0.5000',
      now
    ),
    [SHORT_SYMBOL()]: snapshot('1.90', '2.10', '2.00', '0.3000', now)
  }
}

// ── Story dates on the real clock ────────────────────────────────────────────

/**
 * A spec whose app counts days from the renderer's real clock (which `WHEELBASE_FAKE_NOW` does not
 * reach) seeds its story with every date moved by `T − storyToday`, `T` being today in New York.
 * `shiftFrom(storyToday)` is that move: day counts and money stay the story's literals.
 */
export function shiftFrom(storyToday: string): (iso: string) => string {
  return (iso) => {
    const offset = differenceInCalendarDays(parseISO(E2E_TODAY), parseISO(storyToday))
    return format(addDays(parseISO(iso), offset), 'yyyy-MM-dd')
  }
}

// ── Launch ───────────────────────────────────────────────────────────────────

type PmccApp = { app: ElectronApplication; page: Page }

export async function launchPmcc(
  dbPath: string,
  {
    fixtures = xyzChainFixtures(),
    env = {}
  }: { fixtures?: Record<string, SnapshotFixture>; env?: Record<string, string> } = {}
): Promise<PmccApp> {
  const app = await electron.launch({
    args: [APP_PATH, '--no-sandbox'],
    cwd: APP_CWD,
    env: {
      ...process.env,
      WHEELBASE_DB_PATH: dbPath,
      FAKE_MARKET_DATA: 'true',
      FAKE_BROKER: 'true',
      WHEELBASE_MOCK_OPTION_SNAPSHOTS: JSON.stringify(fixtures),
      ...env
    }
  })
  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  return { app, page }
}

/** A fresh SQLite path in the OS temp dir, e.g. `wheelbase-e2e-pmcc-<ms>.db`. */
export function tempDbPath(label: string): string {
  return path.join(os.tmpdir(), `wheelbase-e2e-${label}-${Date.now()}.db`)
}

/** Closes the app (if launched) and deletes the DB with its WAL and SHM files. */
export async function closePmcc(
  app: ElectronApplication | undefined,
  dbPath: string
): Promise<void> {
  await app?.close()
  for (const suffix of ['', '-wal', '-shm']) {
    const file = `${dbPath}${suffix}`
    if (fs.existsSync(file)) fs.unlinkSync(file)
  }
}

// ── Sheet ────────────────────────────────────────────────────────────────────

export const sheet = (page: Page): Locator =>
  page.locator('[role="dialog"][aria-label="New position"]')

export const recordButton = (page: Page): Locator => page.getByTestId('record-pmcc')

/** [US-129] A leg's row on `3 · Fills`: its `Buy LEAPS call` / `Sell short call` group. */
export const legSection = (page: Page, leg: 'long' | 'short'): Locator =>
  sheet(page).getByRole('group', {
    name: leg === 'long' ? 'Buy LEAPS call' : 'Sell short call',
    exact: true
  })

/** [US-113] The IV term-structure block on `3 · Fills`. */
export const ivBlock = (page: Page): Locator => sheet(page).getByTestId('pmcc-iv-term-structure')

const ET_CLOCK = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23'
})

/** [US-113] An instant as New York's `HH:mm ET`, formatted independently of the app. */
export const etClock = (iso: string): string => `${ET_CLOCK.format(new Date(iso))} ET`

/** The `Field` wrapping a control: its label, the control and its error line. */
export const fieldOf = (page: Page, controlId: string): Locator =>
  page.locator(`div.flex-col:has(> label[for="${controlId}"])`)

export async function openNewPositionSheet(page: Page): Promise<void> {
  await page.getByRole('link', { name: /Open Wheel/ }).click()
  await sheet(page).waitFor({ state: 'visible' })
}

export async function selectPmcc(page: Page): Promise<void> {
  await page
    .getByRole('group', { name: 'Position strategy' })
    .getByRole('button', { name: 'PMCC' })
    .click()
  await page.getByRole('button', { name: 'PMCC', pressed: true }).waitFor()
}

export async function selectStandard(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Standard', exact: true }).click()
  await page.getByRole('button', { name: 'Standard', pressed: true }).waitFor()
}

/** Types into an input and leaves it, so RHF's onBlur validation runs for that field. */
export async function typeAndBlur(page: Page, selector: string, value: string): Promise<void> {
  await page.fill(selector, value)
  await page.locator(selector).blur()
}

/** Opens a DatePicker, picks the day, and blurs its trigger so the field validates. */
export async function pickDate(page: Page, selector: string, iso: string): Promise<void> {
  await selectDate(page, selector, iso)
  await page.locator(selector).focus()
  await page.locator(selector).blur()
}

// ── Steps and the ladder (US-129) ────────────────────────────────────────────

export type PmccStep = 'leaps' | 'short' | 'fills'

const STEP_ORDER: readonly PmccStep[] = ['leaps', 'short', 'fills']

/** The step that picks `leg`'s contract. */
const pickStepOf = (leg: 'long' | 'short'): PmccStep => (leg === 'long' ? 'leaps' : 'short')

/** A step tab. Its accessible name grows with the pick and an error mark, so it is found by place. */
export const stepTab = (page: Page, step: PmccStep): Locator =>
  sheet(page)
    .getByRole('navigation', { name: 'Steps' })
    .getByRole('button')
    .nth(STEP_ORDER.indexOf(step))

/** The pick a step tab reads (`Sep 17 '27 $90`), or `''` while its leg is unset. */
export async function stepPick(page: Page, step: PmccStep): Promise<string> {
  // The tab itself must be there: an absent tab is not an unset leg.
  await stepTab(page, step).waitFor()
  const pick = stepTab(page, step).locator('span').nth(1)
  return (await pick.count()) === 0 ? '' : ((await pick.textContent()) ?? '').trim()
}

/** Selects a step tab and waits until it is the current step. */
export async function goToStep(page: Page, step: PmccStep): Promise<void> {
  const tab = stepTab(page, step)
  await tab.click()
  await tab.and(page.locator('[aria-current="step"]')).waitFor()
}

/** The footer's `Next` on a pick step; waits until the following step is current. */
export async function nextStep(page: Page): Promise<void> {
  const current = await sheet(page)
    .getByRole('navigation', { name: 'Steps' })
    .getByRole('button')
    .evaluateAll((tabs) => tabs.findIndex((tab) => tab.getAttribute('aria-current') === 'step'))
  await sheet(page).getByRole('button', { name: 'Next', exact: true }).click()
  await stepTab(page, STEP_ORDER[current + 1])
    .and(page.locator('[aria-current="step"]'))
    .waitFor()
}

/** The expiration buttons: each is named `<expiration> · <n> DTE`. */
export const expirationChips = (scope: Locator): Locator =>
  scope.locator('button[aria-label$=" DTE"]')

/** Presses expiration buttons until the ladder shows `contractId`'s row, then picks that row. */
export async function pickFromLadder(scope: Locator, contractId: string): Promise<void> {
  const row = scope.locator(`[data-contract-id="${contractId}"]`)
  const chips = expirationChips(scope)
  await chips.first().waitFor()
  const count = await chips.count()
  for (let i = 0; i < count && (await row.count()) === 0; i++) await chips.nth(i).click()
  await row.click()
}

/** The contracts the ladder lists under the selected expiration, top to bottom. */
export async function ladderContracts(scope: Locator): Promise<string[]> {
  return scope
    .locator('[data-contract-id]')
    .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-contract-id') ?? ''))
}

/** Unfolds `3 · Fills`'s fees and fill dates, if they are still one line. */
export async function openFillDetails(page: Page): Promise<void> {
  const edit = sheet(page).getByRole('button', { name: 'Edit', exact: true })
  if ((await edit.count()) > 0) await edit.click()
  await page.locator('#long-fees').waitFor()
}

/** Goes to `leg`'s step and picks `contractId` from its ladder. */
export async function selectContract(
  page: Page,
  leg: 'long' | 'short',
  contractId: string
): Promise<void> {
  await goToStep(page, pickStepOf(leg))
  await pickFromLadder(sheet(page), contractId)
}

/** Goes to `leg`'s step and swaps its ladder for the manual strike and expiration inputs. */
export async function switchLegToManual(page: Page, leg: 'long' | 'short'): Promise<void> {
  await goToStep(page, pickStepOf(leg))
  await sheet(page).getByRole('button', { name: 'Not listed? Enter strike and expiration' }).click()
  await page.locator(`button#${leg}-expiration`).waitFor()
}

/** Switches a leg to manual entry and types its strike and expiration. */
export async function enterLegManually(
  page: Page,
  leg: 'long' | 'short',
  { strike, expiration }: { strike: string; expiration: string }
): Promise<void> {
  await switchLegToManual(page, leg)
  await typeAndBlur(page, `#${leg}-strike`, strike)
  await pickDate(page, `#${leg}-expiration`, expiration)
}

const DEFAULT_FEES = '0.00'

/**
 * Fills the whole PMCC entry. `chain` picks both contracts from the fixture chain; `manual` types
 * strikes and expirations. [US-129] Both legs are set on their steps, then `3 · Fills` takes the
 * fills. Fees and fill dates default to 0.00 and today, so the fees and fill dates are only
 * unfolded when the fixture says otherwise.
 */
export async function fillPmccLegs(
  page: Page,
  fixture: PmccFixture,
  { via = 'chain', today }: { via?: 'chain' | 'manual'; today?: string } = {}
): Promise<void> {
  await page.fill('#pmcc-ticker', fixture.ticker)
  await typeAndBlur(page, '#pmcc-contracts', fixture.contracts)
  for (const leg of ['long', 'short'] as const) {
    if (via === 'chain') {
      await selectContract(page, leg, leg === 'long' ? LEAPS_SYMBOL() : SHORT_SYMBOL())
    } else {
      await enterLegManually(page, leg, fixture[leg])
    }
  }
  await goToStep(page, 'fills')
  for (const leg of ['long', 'short'] as const) {
    const values = fixture[leg]
    await typeAndBlur(page, `#${leg}-fill`, values.fill)
    if (values.fees === DEFAULT_FEES && values.fillDate === today) continue
    await openFillDetails(page)
    await typeAndBlur(page, `#${leg}-fees`, values.fees)
    if (values.fillDate !== today) await pickDate(page, `#${leg}-fill-date`, values.fillDate)
  }
}

export async function recordPmcc(page: Page): Promise<void> {
  await recordButton(page).click()
  await sheet(page).waitFor({ state: 'detached' })
  await page.getByTestId('positions-recorded-banner').waitFor()
}

export const positionRows = (page: Page): Locator => page.locator('[data-testid="position-card"]')

export async function listPositions(
  page: Page
): Promise<Array<{ id: string; ticker: string; strategyType: string }>> {
  return page.evaluate(() => window.api.listPositions())
}

/** Row counts straight from SQLite — the only view that can see an orphaned leg. */
export function tableCount(
  dbPath: string,
  table: 'positions' | 'legs' | 'cost_basis_snapshots'
): number {
  return Number(execFileSync('sqlite3', [dbPath, `SELECT count(*) FROM ${table};`]).toString())
}

export function sqlite(dbPath: string, sql: string): void {
  execFileSync('sqlite3', [dbPath, sql])
}

/**
 * Records the channel of every `ipcMain.handle` invocation from here on. Wraps the
 * registered handlers in the main process (`ipcMain._invokeHandlers`), so it sees
 * every channel the renderer reaches, not only the ones the spec calls itself.
 */
export async function spyOnIpcChannels(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ ipcMain }) => {
    type Handler = (...args: unknown[]) => unknown
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })
      ._invokeHandlers
    const g = globalThis as unknown as { __ipcChannels: string[] }
    g.__ipcChannels = []
    for (const [channel, handler] of handlers) {
      handlers.set(channel, (...args: unknown[]) => {
        g.__ipcChannels.push(channel)
        return handler(...args)
      })
    }
  })
}

export async function invokedIpcChannels(app: ElectronApplication): Promise<string[]> {
  return app.evaluate(() => (globalThis as unknown as { __ipcChannels: string[] }).__ipcChannels)
}
