// [US-127] The fill-date window a closing fill must sit in: on or after the day the open leg was
// sold, on or before its expiration, and not in the future. One rule, worded per caller:
// US-119's PMCC short close (`pmccShortCloseIssues`) and US-127's covered-call roll
// (`ccRollFillDateIssues`). Each engine throws the first issue; each form shows it.
// Pure: no database, broker or logging imports.

/** The window an open leg defines: the day it was sold and the day it expires. */
export interface OpenLegDates {
  readonly fillDate: string
  readonly expiration: string
}

export interface FillDateWindowInput {
  openLeg: OpenLegDates
  /** The closing fill's ISO day. */
  fillDate: string
  /** Eastern ISO day the fill is judged against. */
  today: string
}

/** The caller's wording for the two issues that name a date. */
export interface FillDateWindowWording {
  beforeOpen(openedOn: string): string
  afterExpiration(expiration: string): string
}

export type FillDateWindowCode =
  | 'close_date_before_open'
  | 'close_date_after_expiration'
  | 'cannot_be_future'

export interface FillDateIssue {
  field: 'fillDate'
  code: FillDateWindowCode
  message: string
}

/** What a broken window rule reports; the field is always `fillDate`. */
type FillDateRule = Omit<FillDateIssue, 'field'>

/** A closing fill cannot be after today — shared by US-119's Close Short Early, US-120's LEAPS
 *  sale and US-127's covered-call roll. Unlike `FILL_DATE_IN_FUTURE` it has no full stop: the
 *  wheel engines' wording. */
export const CLOSE_FILL_DATE_IN_FUTURE = {
  code: 'cannot_be_future',
  message: 'Fill date cannot be in the future'
} as const satisfies FillDateRule

type WindowRule = {
  broken: (input: FillDateWindowInput) => boolean
  issue: (input: FillDateWindowInput, wording: FillDateWindowWording) => FillDateRule
}

// In reporting order. A fill after the expiration is usually in the future too; the expiration
// issue leads because it is the one the trader needs. ISO days compare as strings.
const WINDOW_RULES: readonly WindowRule[] = [
  {
    broken: ({ openLeg, fillDate }) => fillDate < openLeg.fillDate,
    issue: ({ openLeg }, wording) => ({
      code: 'close_date_before_open',
      message: wording.beforeOpen(openLeg.fillDate)
    })
  },
  {
    broken: ({ openLeg, fillDate }) => fillDate > openLeg.expiration,
    issue: ({ openLeg }, wording) => ({
      code: 'close_date_after_expiration',
      message: wording.afterExpiration(openLeg.expiration)
    })
  },
  {
    broken: ({ fillDate, today }) => fillDate > today,
    issue: () => CLOSE_FILL_DATE_IN_FUTURE
  }
]

/** Every broken window rule, in order: before the sale → after the expiration → in the future. */
export function fillDateWindowIssues(
  input: FillDateWindowInput,
  wording: FillDateWindowWording
): FillDateIssue[] {
  return WINDOW_RULES.filter((rule) => rule.broken(input)).map((rule) => ({
    field: 'fillDate',
    ...rule.issue(input, wording)
  }))
}

const CC_ROLL_WORDING: FillDateWindowWording = {
  beforeOpen: (openedOn) =>
    `Fill date cannot be before the call being rolled was sold (${openedOn})`,
  afterExpiration: (expiration) =>
    `Fill date cannot be after the call being rolled expired (${expiration})`
}

/** [US-127] The covered-call roll's window, judged against the open call it buys back. */
export function ccRollFillDateIssues(input: FillDateWindowInput): FillDateIssue[] {
  return fillDateWindowIssues(input, CC_ROLL_WORDING)
}
