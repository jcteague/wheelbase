// [US-129] The PMCC entry's three steps — `1 · LEAPS`, `2 · Short call`, `3 · Fills` — as pure
// view state over the one form: which form paths each step owns, which steps are reachable,
// which step an error sends the trader to, and the labels the tabs and Fills step read.
import { format, parseISO } from 'date-fns'
import type { FieldPath } from 'react-hook-form'
import { fmtMoneyGrouped, fmtStrikeShort } from '../../../shared/money-text'
import { decidedDate } from '../schemas/common'
import type { PmccEntryFormValues } from '../schemas/pmcc-entry'
import { parseInputDecimal, parsePositiveInputDecimal } from './decimal-input'
import { shortExpiration } from './pmcc-entry'

export type PmccLeg = 'long' | 'short'

export const PMCC_STEPS = ['leaps', 'short', 'fills'] as const
export type PmccStep = (typeof PMCC_STEPS)[number]

/** Each step's tab name. */
export const STEP_NAME: Record<PmccStep, string> = {
  leaps: '1 · LEAPS',
  short: '2 · Short call',
  fills: '3 · Fills'
}

/** The form paths each step shows. Ticker and Contracts sit above the steps, so no step owns
 *  them; `Next` validates exactly a pick step's list. */
export const STEP_FIELDS = {
  leaps: ['long.contractId', 'long.strike', 'long.expiration'],
  short: ['short.contractId', 'short.strike', 'short.expiration'],
  fills: [
    'long.fillPrice',
    'short.fillPrice',
    'long.fees',
    'short.fees',
    'long.fillDate',
    'short.fillDate',
    '__pair__',
    'thesis',
    'notes'
  ]
} as const satisfies Record<PmccStep, readonly FieldPath<PmccEntryFormValues>[]>

/** The two steps that pick a contract, each for one leg. */
export type PickStep = Exclude<PmccStep, 'fills'>
export const PICK_STEP_LEG: Record<PickStep, PmccLeg> = { leaps: 'long', short: 'short' }

/** The two values a pick (or a hand entry) sets on a leg. */
export type LegPickValues = Pick<PmccEntryFormValues['long'], 'strike' | 'expiration'>

/** A leg is set once its strike is positive and its expiration a decided date, picked from the
 *  chain or typed. */
export function legIsSet({ strike, expiration }: LegPickValues): boolean {
  return parsePositiveInputDecimal(strike) !== null && decidedDate(expiration) !== undefined
}

/** A step is reachable once every earlier pick step's leg is set. */
export function reachableSteps(legs: Record<PmccLeg, LegPickValues>): PmccStep[] {
  if (!legIsSet(legs.long)) return ['leaps']
  if (!legIsSet(legs.short)) return ['leaps', 'short']
  return [...PMCC_STEPS]
}

const owns = (step: PmccStep, path: string): boolean =>
  (STEP_FIELDS[step] as readonly string[]).includes(path)

/** The first step, in step order, owning one of the error paths; Fills, where the save and pair
 *  alerts show, when no step owns any. `null` with no errors. */
export function stepWithError(paths: readonly string[]): PmccStep | null {
  if (paths.length === 0) return null
  return PMCC_STEPS.find((step) => paths.some((path) => owns(step, path))) ?? 'fills'
}

/** Which step tabs carry an error mark. */
export function stepErrorFlags(paths: readonly string[]): Record<PmccStep, boolean> {
  const flag = (step: PmccStep): boolean => paths.some((path) => owns(step, path))
  return { leaps: flag('leaps'), short: flag('short'), fills: flag('fills') }
}

/** A set leg's tab label, `Sep 17 '27 $90`; `null` while the leg is unset. */
export function pickLabel(leg: LegPickValues): string | null {
  if (!legIsSet(leg)) return null
  return `${shortExpiration(leg.expiration)} ${fmtStrikeShort(leg.strike)}`
}

export type FillDetailsInput = {
  longFillDate: string
  shortFillDate: string
  longFees: string
  shortFees: string
  /** `yyyy-MM-dd`. */
  today: string
}

const DASH = '—'

const fillDay = (value: string): string => {
  const day = decidedDate(value)
  return day === undefined ? DASH : format(parseISO(day), 'MMM d')
}

/** `today` when both legs filled today, one day when they share it, else `Dec 4 / Dec 5`. */
function fillDays(longFillDate: string, shortFillDate: string, today: string): string {
  const sameDay = decidedDate(longFillDate) !== undefined && longFillDate === shortFillDate
  if (!sameDay) return `${fillDay(longFillDate)} / ${fillDay(shortFillDate)}`
  return longFillDate === today ? 'today' : fillDay(longFillDate)
}

/** The folded fees and fill-dates line: `Filled today · $0.00 fees`,
 *  `Filled Dec 4 / Dec 5 · $0.65 fees` (LEAPS / short). */
export function fillDetailsSummary({
  longFillDate,
  shortFillDate,
  longFees,
  shortFees,
  today
}: FillDetailsInput): string {
  const [long, short] = [longFees, shortFees].map(parseInputDecimal)
  const fees = long && short ? fmtMoneyGrouped(long.plus(short).toString()) : DASH
  return `Filled ${fillDays(longFillDate, shortFillDate, today)} · ${fees} fees`
}
