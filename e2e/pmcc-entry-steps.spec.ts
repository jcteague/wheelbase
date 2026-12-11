// [US-129] Record a PMCC one step at a time — LEAPS, short call, then fills. One `it` per OPT-34
// outcome (13 scenarios, 35 outcomes), one `it.each` row per notice. Background: XYZ at $104.20,
// the § 6 chain, ticker XYZ and one contract per leg, every story date shifted so 2026-12-05 is
// today in New York; DTE counts and money stay the story's literals.
import type { Locator, Page } from 'playwright'
import { afterEach, describe, expect, it } from 'vitest'
import { seedLeapsOnlyPmcc } from './pmcc-card-helpers'
import {
  chip,
  contract,
  day,
  disposeSteps,
  launchSteps,
  legRows,
  noLeapsInBandChain,
  openPmccEntry,
  shift,
  today,
  type StepsApp
} from './pmcc-entry-steps-helpers'
import {
  expirationChips,
  fieldOf,
  goToStep,
  ladderContracts,
  legSection,
  listPositions,
  nextStep,
  openFillDetails,
  pickDate,
  pickFromLadder,
  recordButton,
  selectContract,
  selectPmcc,
  selectStandard,
  sheet,
  stepPick,
  stepTab,
  switchLegToManual,
  tableCount,
  typeAndBlur,
  type PmccStep
} from './pmcc-helpers'
import { openSellSheet, recordSale, sellSheet } from './pmcc-sell-short-helpers'
import { openDetail } from './pmcc-timeline-helpers'

// ── Fixture (OPT-34 Background; dates are story dates, shifted by the helpers) ──
//
//   2026-12-05  today
//   2027-01-15  the short calls' expiration: 41 DTE
//   2027-06-18  the nearer LEAPS expiration
//   2027-09-17  the picked LEAPS expiration: 286 DTE
//   2026-12-04  the LEAPS fill date a day before today (AC-6)
const SEP = '2027-09-17'
const JAN = '2027-01-15'
const DAY_BEFORE = '2026-12-04'

const SEP_CHIP = (): string => `${chip(SEP)} · 286 DTE`
const LEAPS_90 = (): string => contract(SEP, 90)
const LEAPS_85 = (): string => contract(SEP, 85)
const SHORT_110 = (): string => contract(JAN, 110)
const LEAPS_PICK = (): string => `${chip(SEP)} $90`
const SHORT_PICK = (): string => `${chip(JAN)} $110`
const MANUAL_LINK = 'Not listed? Enter strike and expiration'

afterEach(async () => {
  await disposeSteps()
})

/** Launches with `launch` and opens New position in PMCC mode on XYZ, one contract per leg. */
async function entryOpen(launch: Parameters<typeof launchSteps>[0] = {}): Promise<StepsApp> {
  const harness = await launchSteps(launch)
  await openPmccEntry(harness.page)
  return harness
}

/** Picks the $90 LEAPS under Sep 17 '27. */
async function pickLeaps(page: Page): Promise<void> {
  await selectContract(page, 'long', LEAPS_90())
}

/** Picks the $90 LEAPS and the $110 short call, which lands on `3 · Fills`. */
async function pickBoth(page: Page): Promise<void> {
  await pickLeaps(page)
  await selectContract(page, 'short', SHORT_110())
  await currentIs(page, 'fills')
}

async function currentIs(page: Page, step: PmccStep): Promise<void> {
  await stepTab(page, step).and(page.locator('[aria-current="step"]')).waitFor()
}

const button = (page: Page, name: string): Locator =>
  sheet(page).getByRole('button', { name, exact: true })

const netDebit = (page: Page): Locator => page.getByTestId('pmcc-initial-net-debit')

const cashRow = (page: Page, label: string): Locator =>
  sheet(page)
    .locator('div.rounded-lg')
    .filter({ hasText: 'Opening cash flows' })
    .locator('div.flex.justify-between')
    .filter({ hasText: label })

const text = async (locator: Locator): Promise<string> =>
  ((await locator.textContent()) ?? '').trim()

const row = (page: Page, contractId: string): Locator =>
  sheet(page).locator(`[data-contract-id="${contractId}"]`)

/** The ladder's rows as their four cells: strike, Δ, bid × ask and mid. */
async function ladderCells(page: Page): Promise<string[][]> {
  return sheet(page)
    .locator('[data-contract-id]')
    .evaluateAll((rows) =>
      rows.map((r) => Array.from(r.querySelectorAll('span'), (s) => s.textContent ?? ''))
    )
}

/** Records the entry and waits for the sheet to close. */
async function recordEntry(page: Page): Promise<void> {
  await recordButton(page).click()
  await sheet(page).waitFor({ state: 'detached' })
}

// ─────────────────────────────────────────────────────────────────────────────

describe('Scenario: PMCC entry opens on the LEAPS step', () => {
  it('the step tabs read "1 · LEAPS", "2 · Short call" and "3 · Fills", with "1 · LEAPS" current', async () => {
    const { page } = await entryOpen()
    const tabs = sheet(page).getByRole('navigation', { name: 'Steps' }).getByRole('button')
    expect(await tabs.allTextContents()).toEqual(['1 · LEAPS', '2 · Short call', '3 · Fills'])
    expect(await stepTab(page, 'leaps').getAttribute('aria-current')).toBe('step')
    expect(await tabs.and(page.locator('[aria-current="step"]')).count()).toBe(1)
  })

  it('the step shows "BUY TO OPEN · LEAPS call" and the caption "180+ DTE · Δ 0.70–0.85"', async () => {
    const { page } = await entryOpen()
    expect(await sheet(page).getByText('BUY TO OPEN', { exact: true }).count()).toBe(1)
    expect(await sheet(page).getByText('LEAPS call', { exact: true }).count()).toBe(1)
    expect(await sheet(page).getByText('180+ DTE · Δ 0.70–0.85', { exact: true }).count()).toBe(1)
  })

  it('there is no contract dropdown anywhere in the sheet', async () => {
    const { page } = await entryOpen()
    // Positive control: the LEAPS step's picker rendered.
    await sheet(page).getByRole('group', { name: 'LEAPS call expiration' }).waitFor()
    expect(await sheet(page).locator('select').count()).toBe(0)
    expect(await sheet(page).getByRole('combobox').count()).toBe(0)
  })

  it('the footer shows "Cancel" and a disabled "Next"', async () => {
    const { page } = await entryOpen()
    expect(await button(page, 'Cancel').isEnabled()).toBe(true)
    expect(await button(page, 'Next').isDisabled()).toBe(true)
    expect(await recordButton(page).count()).toBe(0)
  })
})

describe('Scenario: Expirations are buttons and strikes are a ladder', () => {
  it('after selecting "Sep 17 \'27 · 286 DTE" the ladder lists $85.00, $90.00 and $95.00 with Δ, bid × ask and mid', async () => {
    const { page } = await entryOpen()
    await button(page, SEP_CHIP()).click()
    expect(await button(page, SEP_CHIP()).getAttribute('aria-pressed')).toBe('true')
    expect(await ladderCells(page)).toEqual([
      ['$85.00', '0.83', '24.45 × 25.15', '24.80'],
      ['$90.00', '0.78', '21.00 × 21.60', '21.30'],
      ['$95.00', '0.72', '17.90 × 18.40', '18.15']
    ])
  })

  it('the ladder does not list $100.00, whose Δ 0.65 is outside the band', async () => {
    const { page } = await entryOpen()
    await button(page, SEP_CHIP()).click()
    // Positive control: the in-band rows are listed.
    expect(await ladderContracts(sheet(page))).toEqual([
      contract(SEP, 85),
      contract(SEP, 90),
      contract(SEP, 95)
    ])
    expect(await row(page, contract(SEP, 100)).count()).toBe(0)
  })
})

describe('Scenario: Picking a LEAPS fills its strike, expiration and fill, and moves on', () => {
  it('the "1 · LEAPS" tab reads "Sep 17 \'27 $90"', async () => {
    const { page } = await entryOpen()
    await pickLeaps(page)
    expect(await stepPick(page, 'leaps')).toBe(LEAPS_PICK())
  })

  it('the sheet moves to "2 · Short call", showing "SELL TO OPEN · Short call" and "20–45 DTE · Δ 0.25–0.35"', async () => {
    const { page } = await entryOpen()
    await pickLeaps(page)
    await currentIs(page, 'short')
    expect(await sheet(page).getByText('SELL TO OPEN', { exact: true }).count()).toBe(1)
    expect(await sheet(page).getByText('Short call', { exact: true }).count()).toBe(1)
    expect(await sheet(page).getByText('20–45 DTE · Δ 0.25–0.35', { exact: true }).count()).toBe(1)
  })

  it('the LEAPS leg holds strike 90.00, expiration 2027-09-17 and fill 21.30', async () => {
    const { page, dbPath } = await entryOpen()
    await pickBoth(page)
    // A pick step shows no strike input, so the recorded leg row is read.
    await recordEntry(page)
    expect(legRows(dbPath).find((leg) => leg.legRole === 'LEAPS_OPEN')).toEqual(
      expect.objectContaining({ strike: '90.0000', expiration: shift(SEP), fillPrice: '21.3000' })
    )
  })
})

describe('Scenario: Picking the short call moves to Fills', () => {
  it('the "2 · Short call" tab reads "Jan 15 \'27 $110"', async () => {
    const { page } = await entryOpen()
    await pickBoth(page)
    expect(await stepPick(page, 'short')).toBe(SHORT_PICK())
  })

  it('the sheet shows "3 · Fills" with the BUY and SELL rows, their mids, deltas and fills', async () => {
    const { page } = await entryOpen()
    await pickBoth(page)
    expect(await text(legSection(page, 'long'))).toContain(
      `BUY${LEAPS_PICK()} callmid 21.30 · Δ 0.78`
    )
    expect(await page.inputValue('#long-fill')).toBe('21.30')
    expect(await text(legSection(page, 'short'))).toContain(
      `SELL${SHORT_PICK()} callmid 2.40 · Δ 0.34`
    )
    expect(await page.inputValue('#short-fill')).toBe('2.40')
  })

  it('the line reads "Filled today · $0.00 fees", with an "Edit" button', async () => {
    const { page } = await entryOpen()
    await pickBoth(page)
    expect(await sheet(page).getByText('Filled today · $0.00 fees', { exact: true }).count()).toBe(
      1
    )
    expect(await button(page, 'Edit').isVisible()).toBe(true)
  })

  it('Opening cash flows read LEAPS purchase cost $2,130.00, Short-call credit $240.00, Fees $0.00', async () => {
    const { page } = await entryOpen()
    await pickBoth(page)
    expect(await text(cashRow(page, 'LEAPS purchase cost'))).toBe('LEAPS purchase cost$2,130.00')
    expect(await text(cashRow(page, 'Short-call credit'))).toBe('Short-call credit$240.00')
    expect(await text(cashRow(page, 'Fees'))).toBe('Fees$0.00')
  })

  it('the footer reads "Initial net debit $1,890.00", with "Back" and "Record PMCC"', async () => {
    const { page } = await entryOpen()
    await pickBoth(page)
    expect(await sheet(page).getByText('Initial net debit', { exact: true }).count()).toBe(1)
    expect(await text(netDebit(page))).toBe('$1,890.00')
    expect(await button(page, 'Back').isEnabled()).toBe(true)
    expect(await text(recordButton(page))).toBe('Record PMCC')
  })
})

describe('Scenario: The trader corrects a fill', () => {
  it('after changing the LEAPS fill to 21.45, LEAPS purchase cost reads $2,145.00 and Initial net debit $1,905.00', async () => {
    const { page } = await entryOpen()
    await pickBoth(page)
    await typeAndBlur(page, '#long-fill', '21.45')
    expect(await text(cashRow(page, 'LEAPS purchase cost'))).toBe('LEAPS purchase cost$2,145.00')
    expect(await text(netDebit(page))).toBe('$1,905.00')
  })

  it('after "Record PMCC" the LEAPS leg has an actual fill of $21.45', async () => {
    const { page, dbPath } = await entryOpen()
    await pickBoth(page)
    await typeAndBlur(page, '#long-fill', '21.45')
    await recordEntry(page)
    expect(legRows(dbPath).find((leg) => leg.legRole === 'LEAPS_OPEN')?.fillPrice).toBe('21.4500')
  })
})

describe('Scenario: Fees and fill dates are one line until edited', () => {
  it('"Edit" shows LEAPS fill date, Short fill date, LEAPS fees and Short fees prefilled with today, today, 0.00 and 0.00', async () => {
    const { page } = await entryOpen()
    await pickBoth(page)
    await button(page, 'Edit').click()
    expect(await text(sheet(page).getByRole('button', { name: 'LEAPS fill date' }))).toBe(today())
    expect(await text(sheet(page).getByRole('button', { name: 'Short fill date' }))).toBe(today())
    expect(await sheet(page).getByLabel('LEAPS fees').inputValue()).toBe('0.00')
    expect(await sheet(page).getByLabel('Short fees').inputValue()).toBe('0.00')
  })

  it('after Short fees 0.65, LEAPS fill date a day earlier and "Done", the line reads "Filled <Dec 4> / <Dec 5> · $0.65 fees"', async () => {
    const { page } = await entryOpen()
    await pickBoth(page)
    await openFillDetails(page)
    await typeAndBlur(page, '#short-fees', '0.65')
    await pickDate(page, '#long-fill-date', shift(DAY_BEFORE))
    await button(page, 'Done').click()
    const line = `Filled ${day(DAY_BEFORE)} / ${day('2026-12-05')} · $0.65 fees`
    expect(await sheet(page).getByText(line, { exact: true }).count()).toBe(1)
  })

  it('Initial net debit reads $1,890.65', async () => {
    const { page } = await entryOpen()
    await pickBoth(page)
    await openFillDetails(page)
    await typeAndBlur(page, '#short-fees', '0.65')
    expect(await text(netDebit(page))).toBe('$1,890.65')
  })
})

describe('Scenario: Step tabs jump back without losing picks', () => {
  it('selecting "1 · LEAPS" from "3 · Fills" shows Sep 17 \'27 and the $90.00 row selected', async () => {
    const { page } = await entryOpen()
    await pickBoth(page)
    await goToStep(page, 'leaps')
    expect(await button(page, SEP_CHIP()).getAttribute('aria-pressed')).toBe('true')
    expect(await row(page, LEAPS_90()).getAttribute('aria-pressed')).toBe('true')
  })

  it('picking $85.00 instead sets the LEAPS fill to 24.80 and moves to "2 · Short call" with $110.00 still selected', async () => {
    const { page } = await entryOpen()
    await pickBoth(page)
    await goToStep(page, 'leaps')
    await row(page, LEAPS_85()).click()

    await currentIs(page, 'short')
    expect(await row(page, SHORT_110()).getAttribute('aria-pressed')).toBe('true')
    await goToStep(page, 'fills')
    expect(await page.inputValue('#long-fill')).toBe('24.80')
  })
})

describe('Scenario: Fills is only reachable once both legs are set', () => {
  it('with only the LEAPS picked, the "3 · Fills" tab is disabled', async () => {
    const { page } = await entryOpen()
    await pickLeaps(page)
    // Positive control: the short call's tab, reachable now, is enabled.
    expect(await stepTab(page, 'short').isEnabled()).toBe(true)
    expect(await stepTab(page, 'fills').isDisabled()).toBe(true)
  })

  it('on "2 · Short call", "Next" is disabled until a short call is picked or entered manually', async () => {
    const { page } = await entryOpen()
    await pickLeaps(page)
    await currentIs(page, 'short')
    expect(await button(page, 'Next').isDisabled()).toBe(true)

    await switchLegToManual(page, 'short')
    await typeAndBlur(page, '#short-strike', '110')
    await pickDate(page, '#short-expiration', shift(JAN))
    expect(await button(page, 'Next').isEnabled()).toBe(true)
  })
})

describe('Scenario: A contract that is not listed can be entered by hand', () => {
  it('"Not listed? Enter strike and expiration" replaces the ladder with Strike and Expiration and leaves the fill empty', async () => {
    const { page } = await entryOpen()
    await sheet(page).getByRole('group', { name: 'LEAPS call strikes' }).waitFor()
    await button(page, MANUAL_LINK).click()

    expect(await page.locator('#long-strike').isVisible()).toBe(true)
    expect(await page.locator('button#long-expiration').isVisible()).toBe(true)
    expect(await sheet(page).getByRole('group', { name: 'LEAPS call strikes' }).count()).toBe(0)

    await typeAndBlur(page, '#long-strike', '90')
    await pickDate(page, '#long-expiration', shift(SEP))
    await nextStep(page)
    await pickFromLadder(sheet(page), SHORT_110())
    await currentIs(page, 'fills')
    expect(await page.inputValue('#long-fill')).toBe('')
    // Positive control: the picked short call's fill is its mid.
    expect(await page.inputValue('#short-fill')).toBe('2.40')
  })

  it('"Next" becomes available once both are entered', async () => {
    const { page } = await entryOpen()
    await switchLegToManual(page, 'long')
    await typeAndBlur(page, '#long-strike', '90')
    expect(await button(page, 'Next').isDisabled()).toBe(true)
    await pickDate(page, '#long-expiration', shift(SEP))
    expect(await button(page, 'Next').isEnabled()).toBe(true)
  })

  it('"Pick from the chain" brings the ladder back', async () => {
    const { page } = await entryOpen()
    await switchLegToManual(page, 'long')
    await button(page, 'Pick from the chain').click()
    await sheet(page).getByRole('group', { name: 'LEAPS call expiration' }).waitFor()
    expect(await page.locator('#long-strike').count()).toBe(0)
  })
})

const NOTICE_ROWS = [
  {
    state: 'in flight',
    notice: 'Loading call contracts…',
    // Long enough that the case runs entirely while the chain is still loading.
    launch: (): Parameters<typeof launchSteps>[0] => ({
      env: { FAKE_OPTION_CHAIN_DELAY_MS: '60000' }
    })
  },
  {
    state: 'fails',
    notice: 'Quotes unavailable. Enter your filled trade manually.',
    launch: (): Parameters<typeof launchSteps>[0] => ({
      env: { FAKE_MARKET_DATA_ERROR: 'unknown' }
    })
  },
  {
    state: 'has no in-band calls',
    notice: 'No matching calls. Adjust filters or enter manually.',
    launch: (): Parameters<typeof launchSteps>[0] => ({ fixtures: noLeapsInBandChain() })
  }
]

describe("Scenario Outline: The chain's notice shows on the pick step", () => {
  it.each(NOTICE_ROWS)(
    'when the chain $state, the LEAPS step shows "$notice" and the manual link',
    async ({ notice, launch }) => {
      const { page } = await entryOpen(launch())
      // The chain query retries before it reports a failure.
      const box = sheet(page).getByRole('status').filter({ hasText: notice })
      await box.waitFor({ timeout: 20_000 })
      expect(await text(box)).toBe(notice)
      expect(await button(page, MANUAL_LINK).isVisible()).toBe(true)
      expect(await stepTab(page, 'leaps').getAttribute('aria-current')).toBe('step')
    }
  )
})

describe('Scenario: A rule broken on an earlier step sends the trader back to it', () => {
  /** A short entered by hand expiring with the LEAPS, then Record PMCC on `3 · Fills`. */
  async function recordShortExpiringWithTheLeaps(page: Page): Promise<void> {
    await pickLeaps(page)
    await switchLegToManual(page, 'short')
    await typeAndBlur(page, '#short-strike', '110')
    await pickDate(page, '#short-expiration', shift(SEP))
    // `Next` checks the step and stays put; the Fills tab is reachable with both legs set.
    await goToStep(page, 'fills')
    await typeAndBlur(page, '#short-fill', '2.40')
    await recordButton(page).click()
  }

  it('the sheet returns to "2 · Short call" and its tab is marked with an error', async () => {
    const { page } = await entryOpen()
    await recordShortExpiringWithTheLeaps(page)
    await currentIs(page, 'short')
    expect(await stepTab(page, 'short').getAttribute('aria-label')).toBe(
      `2 · Short call · ${chip(SEP)} $110, has an error`
    )
  })

  it('"Short call must expire before the LEAPS call." shows on the short call\'s expiration', async () => {
    const { page } = await entryOpen()
    await recordShortExpiringWithTheLeaps(page)
    const alert = fieldOf(page, 'short-expiration').getByRole('alert')
    await alert.waitFor()
    expect(await text(alert)).toBe('Short call must expire before the LEAPS call.')
  })

  it('no position is recorded', async () => {
    const { page, dbPath } = await entryOpen()
    await recordShortExpiringWithTheLeaps(page)
    await currentIs(page, 'short')
    expect(await listPositions(page)).toEqual([])
    expect(tableCount(dbPath, 'positions')).toBe(0)
  })

  // Beyond OPT-34's outcomes: the same routing when the short call was picked from the ladder,
  // where the step has no Strike input for the rule to sit beside.
  it('a rule broken by a ladder pick shows above the ladder and takes focus', async () => {
    const { page, dbPath } = await entryOpen()
    await switchLegToManual(page, 'long')
    await typeAndBlur(page, '#long-strike', '120')
    await pickDate(page, '#long-expiration', shift(SEP))
    await nextStep(page)
    await pickFromLadder(sheet(page), SHORT_110())
    await currentIs(page, 'fills')
    await recordButton(page).click()

    await currentIs(page, 'short')
    const alert = sheet(page).getByRole('alert')
    await alert.waitFor()
    expect(await text(alert)).toBe('Short-call strike must be above the LEAPS strike.')
    expect(await row(page, SHORT_110()).getAttribute('aria-pressed')).toBe('true')
    await expect.poll(() => alert.evaluate((el) => el === document.activeElement)).toBe(true)
    expect(tableCount(dbPath, 'positions')).toBe(0)
  })
})

describe('Scenario: Switching to Standard and back keeps the PMCC draft and its step', () => {
  it('the sheet is on "3 · Fills" with the same picks and fills', async () => {
    const { page } = await entryOpen()
    await pickBoth(page)
    await selectStandard(page)
    await selectPmcc(page)

    await currentIs(page, 'fills')
    expect(await stepPick(page, 'leaps')).toBe(LEAPS_PICK())
    expect(await stepPick(page, 'short')).toBe(SHORT_PICK())
    expect(await page.inputValue('#long-fill')).toBe('21.30')
    expect(await page.inputValue('#short-fill')).toBe('2.40')
  })
})

describe('Scenario: The Sell Short Call sheet uses the same picker', () => {
  /** A LEAPS-only XYZ PMCC whose LEAPS is the $90 call 286 DTE out, with its sheet open. */
  async function sellSheetOpen(): Promise<StepsApp> {
    const harness = await launchSteps()
    const id = await seedLeapsOnlyPmcc(harness.page, {
      leapsDte: 286,
      leapsStrike: 90,
      shortDte: 41,
      shortStrike: 110
    })
    await openDetail(harness.page, id)
    await openSellSheet(harness.page)
    return harness
  }

  it('the sheet shows expiration buttons and a strike ladder inside the LEAPS bounds instead of a dropdown', async () => {
    const { page } = await sellSheetOpen()
    const chips = expirationChips(sellSheet(page))
    await chips.first().waitFor()
    expect(await chips.count()).toBe(1)
    expect(await chips.getAttribute('aria-label')).toBe(`${chip(JAN)} · 41 DTE`)
    expect(await ladderContracts(sellSheet(page))).toEqual([
      contract(JAN, 110),
      contract(JAN, 112.5)
    ])
    expect(await sellSheet(page).getByRole('combobox').count()).toBe(0)
  })

  it("picking $110.00 under Jan 15 '27 sets strike 110.00, expiration 2027-01-15 and fill 2.40 without leaving the sheet", async () => {
    const { page, dbPath } = await sellSheetOpen()
    await pickFromLadder(sellSheet(page), SHORT_110())

    expect(await sellSheet(page).isVisible()).toBe(true)
    expect(await page.inputValue('#short-fill')).toBe('2.40')
    await recordSale(page)
    expect(legRows(dbPath).filter((leg) => leg.expiration === shift(JAN))).toEqual([
      expect.objectContaining({
        legRole: 'SHORT_CALL_OPEN',
        strike: '110.0000',
        fillPrice: '2.4000'
      })
    ])
  })
})
