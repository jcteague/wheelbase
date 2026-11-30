// [US-119] Helpers for retiring a PMCC short call through the real sheets (Linear OPT-25): the
// header actions, the Close Short Early form and the Record Expiration confirmation, and readers
// for the sheets' cards and success state. Every step drives the UI; nothing here calls a
// retire IPC. No expectations live here.
import type { Locator, Page } from 'playwright'
import { selectDate } from './helpers'
import { typeAndBlur } from './pmcc-helpers'

// ── Header actions ───────────────────────────────────────────────────────────

export const closeShortEarlyButton = (page: Page): Locator =>
  page.getByTestId('close-pmcc-short-early-btn')

export const recordExpirationButton = (page: Page): Locator =>
  page.getByTestId('record-pmcc-expiration-btn')

// ── The sheets ───────────────────────────────────────────────────────────────

export type RetireSheetKind = 'close' | 'expire'

const SHEET_NAME: Record<RetireSheetKind, string> = {
  close: 'Close Short Early',
  expire: 'Record Expiration'
}

/** The open retire sheet, by its dialog name. */
export const retireSheet = (page: Page, kind: RetireSheetKind): Locator =>
  page.getByRole('dialog', { name: SHEET_NAME[kind], exact: true })

/** A sheet button by its exact label (`Confirm Close`, `Done`, `Sell the next short call →`). */
export const sheetButton = (page: Page, kind: RetireSheetKind, name: string): Locator =>
  retireSheet(page, kind).getByRole('button', { name, exact: true })

export async function openCloseShortEarlySheet(page: Page): Promise<void> {
  await closeShortEarlyButton(page).click()
  await retireSheet(page, 'close').waitFor()
}

export async function openExpirationSheet(page: Page): Promise<void> {
  await recordExpirationButton(page).click()
  await retireSheet(page, 'expire').waitFor()
}

// ── Close Short Early form ───────────────────────────────────────────────────

export const COST_INPUT = '#pmcc-close-cost-to-close'
export const FILL_DATE_INPUT = '#pmcc-close-fill-date'
export const FEES_INPUT = '#pmcc-close-fees'

export type CloseEarlyDraft = {
  /** Cost to close per share, as typed (`0.55`). */
  cost: string
  /** Picked from the calendar when given; otherwise the default (the valuation day) stays. */
  fillDate?: string
  fees?: string
}

/** Types the buyback; nothing is confirmed. */
export async function fillCloseShortEarly(page: Page, draft: CloseEarlyDraft): Promise<void> {
  await typeAndBlur(page, COST_INPUT, draft.cost)
  if (draft.fillDate !== undefined) await selectDate(page, FILL_DATE_INPUT, draft.fillDate)
  if (draft.fees !== undefined) await typeAndBlur(page, FEES_INPUT, draft.fees)
}

/** Presses `Confirm Close` and waits for the success view. */
export async function confirmClose(page: Page): Promise<void> {
  await sheetButton(page, 'close', 'Confirm Close').click()
  await successCard(page, 'close').waitFor()
}

/** Presses `Confirm Expiration` and waits for the success view. */
export async function confirmExpiration(page: Page): Promise<void> {
  await sheetButton(page, 'expire', 'Confirm Expiration').click()
  await successCard(page, 'expire').waitFor()
}

/** Presses the success view's `Done` and waits for the sheet to go. */
export async function finishRetire(page: Page, kind: RetireSheetKind): Promise<void> {
  await sheetButton(page, kind, 'Done').click()
  await retireSheet(page, kind).waitFor({ state: 'detached' })
}

// ── Readers ──────────────────────────────────────────────────────────────────

const trimmed = async (locator: Locator): Promise<string> =>
  ((await locator.textContent()) ?? '').replace(/\s+/g, ' ').trim()

/** A labelled card body inside a sheet: `Coverage · stays open`, `This cycle · 8`,
 *  `Current short call`, `Net`, `Recorded`. */
export const sheetCard = (page: Page, kind: RetireSheetKind, name: string): Locator =>
  retireSheet(page, kind).getByRole('group', { name, exact: true })

/** Each line of a card, in order (one per child element). */
export async function cardLines(
  page: Page,
  kind: RetireSheetKind,
  name: string
): Promise<string[]> {
  return sheetCard(page, kind, name).evaluate((group) =>
    Array.from(group.children, (child) => (child.textContent ?? '').trim())
  )
}

/** A card's whole text, whitespace-normalised. */
export async function cardText(page: Page, kind: RetireSheetKind, name: string): Promise<string> {
  return trimmed(sheetCard(page, kind, name))
}

/** The success view's `Recorded` card. */
export const successCard = (page: Page, kind: RetireSheetKind): Locator =>
  sheetCard(page, kind, 'Recorded')

/** The success view's outcome badge and net line. */
export async function readSuccess(
  page: Page,
  kind: RetireSheetKind
): Promise<{ outcome: string; net: string }> {
  const [outcome, net] = await cardLines(page, kind, 'Recorded')
  return { outcome, net }
}

/** The inline error `Field` shows for `inputId`, read through the input's `aria-describedby`. */
export async function describedError(page: Page, inputId: string): Promise<string> {
  const input = page.locator(inputId)
  const describedBy = await input.getAttribute('aria-describedby')
  if (!describedBy) return ''
  return trimmed(page.locator(`[id="${describedBy}"]`))
}
