// [US-111] The Record Assignment form's schema. One flat value object holds every input, so
// switching settlement keeps what the trader typed; only the selected settlement's fields are
// judged. The value rules are the engine's own `pmccAssignmentIssues` (`pmcc-rules.ts`), so the
// form rejects before the IPC round-trip with the engine's text and field; `assignPmccShort`
// stays the authority. A value not yet typed is passed to the engine as `undefined`, which skips
// its rules, but still keeps the form invalid.
import Decimal from 'decimal.js'
import { z } from 'zod'
import {
  FEES_NOT_NEGATIVE,
  PMCC_ASSIGNMENT_READS,
  pmccAssignmentIssues,
  type PmccAssignmentField,
  type PmccAssignmentValues
} from '../../../main/core/pmcc-rules'
import { PmccAssignmentSettlement } from '../../../main/schemas'
import type { AssignPmccShortPayload } from '../api/positions'
import { parseInputDecimal } from '../lib/decimal-input'
import { decidedDate, inputToNumber } from './common'

/** The open short, the LEAPS it is held against and the dates the assignment is judged by. */
export type AssignPmccFormContext = Pick<
  PmccAssignmentValues,
  'openShort' | 'leapsContracts' | 'lastTradeDate' | 'today'
>

/** Required: confirm stays disabled until a complete price is typed. */
const SALE_PRICE_REQUIRED = 'Enter a LEAPS sale price'
const SHARE_PRICE_REQUIRED = 'Enter a share purchase price'
const DATE_FORMAT = 'Date must be YYYY-MM-DD'

// Named with the IPC payload's keys, so a server field error lands on the input of the same name.
// Every field is free text here: whether a field is judged at all depends on the settlement.
const assignPmccObjectSchema = z.object({
  settlement: PmccAssignmentSettlement,
  assignmentDate: z.string(),
  settlementDate: z.string(),
  salePricePerShare: z.string(),
  sharePricePerShare: z.string(),
  leapsFees: z.string(),
  shareFees: z.string()
})

/** The assignment schema for one open short; built once per sheet. */
export type AssignPmccSchema = typeof assignPmccObjectSchema

export type AssignPmccFormValues = z.input<AssignPmccSchema>

type FormField = Exclude<keyof AssignPmccFormValues, 'settlement'>

/** Which inputs a settlement reads: the assignment date always, the rest as the engine says. */
export const fieldsReadBy = (settlement: PmccAssignmentSettlement): Record<FormField, boolean> => ({
  assignmentDate: true,
  ...PMCC_ASSIGNMENT_READS[settlement]
})

/** A money input as the engine's decimal string, `undefined` while undecided. */
const decidedMoney = (value: string): string | undefined => parseInputDecimal(value)?.toString()

/** An empty fee is no fee. */
const decidedFee = (value: string): string | undefined => decidedMoney(value === '' ? '0' : value)

type FieldIssue = { field: PmccAssignmentField; message: string }

const isDateField = (field: PmccAssignmentField): boolean =>
  field === 'assignmentDate' || field === 'settlementDate'

/** The inputs the settlement reads that are not yet a complete value. */
function shapeIssues(values: AssignPmccFormValues): FieldIssue[] {
  const read = fieldsReadBy(values.settlement)
  const undecided: Record<FormField, [boolean, string]> = {
    assignmentDate: [decidedDate(values.assignmentDate) === undefined, DATE_FORMAT],
    settlementDate: [decidedDate(values.settlementDate) === undefined, DATE_FORMAT],
    salePricePerShare: [decidedMoney(values.salePricePerShare) === undefined, SALE_PRICE_REQUIRED],
    sharePricePerShare: [
      decidedMoney(values.sharePricePerShare) === undefined,
      SHARE_PRICE_REQUIRED
    ],
    leapsFees: [decidedFee(values.leapsFees) === undefined, FEES_NOT_NEGATIVE.message],
    shareFees: [decidedFee(values.shareFees) === undefined, FEES_NOT_NEGATIVE.message]
  }
  return (Object.keys(undecided) as FormField[])
    .filter((field) => read[field] && undecided[field][0])
    .map((field) => ({ field, message: undecided[field][1] }))
}

/** The engine's rules over the decided values. The date rules compare the two dates, so they
 *  wait until every date the settlement reads is complete. */
function engineIssues(
  ctx: AssignPmccFormContext,
  values: AssignPmccFormValues,
  datesDecided: boolean
): FieldIssue[] {
  const assignmentDate = decidedDate(values.assignmentDate) ?? ctx.today
  const issues = pmccAssignmentIssues({
    ...ctx,
    settlement: values.settlement,
    assignmentDate,
    settlementDate:
      values.settlement === 'EXERCISE'
        ? assignmentDate
        : (decidedDate(values.settlementDate) ?? assignmentDate),
    salePricePerShare: decidedMoney(values.salePricePerShare),
    sharePricePerShare: decidedMoney(values.sharePricePerShare),
    leapsFees: decidedFee(values.leapsFees),
    shareFees: decidedFee(values.shareFees)
  })
  return issues.filter(({ field }) => datesDecided || !isDateField(field))
}

function assignmentRules(
  ctx: AssignPmccFormContext,
  values: AssignPmccFormValues,
  refinement: z.RefinementCtx
): void {
  const shape = shapeIssues(values)
  const datesDecided = !shape.some(({ field }) => isDateField(field))
  // The engine reports each field's first broken rule once, so every issue has a field of its own.
  ;[...shape, ...engineIssues(ctx, values, datesDecided)].forEach(({ field, message }) =>
    refinement.addIssue({ code: 'custom', path: [field], message })
  )
}

export function assignPmccShortSchema(ctx: AssignPmccFormContext): AssignPmccSchema {
  return assignPmccObjectSchema.superRefine((values, refinement) =>
    assignmentRules(ctx, values, refinement)
  )
}

/** A quote to the cent (half up), empty without one. */
const centsOf = (value: string | null): string =>
  value === null ? '' : new Decimal(value).toFixed(2, Decimal.ROUND_HALF_UP)

/**
 * `useForm` `defaultValues` — never `.default()`. Assigned on the expiration once it has passed,
 * otherwise today (an early assignment), and settled the same day; the LEAPS sold at its mid and
 * the shares bought at the stock's last price, each empty without its quote; no fees.
 */
export function assignPmccDefaults({
  expiration,
  today,
  settlement,
  mid,
  underlyingPrice
}: {
  expiration: string
  today: string
  settlement: PmccAssignmentSettlement
  mid: string | null
  underlyingPrice: string | null
}): AssignPmccFormValues {
  // ISO dates compare as strings.
  const assignmentDate = expiration < today ? expiration : today
  return {
    settlement,
    assignmentDate,
    settlementDate: assignmentDate,
    salePricePerShare: centsOf(mid),
    sharePricePerShare: centsOf(underlyingPrice),
    leapsFees: '0.00',
    shareFees: '0.00'
  }
}

/** A validated fee input as the payload's number; an empty input is no fee. */
const feeToNumber = (value: string): number => (value === '' ? 0 : inputToNumber(value))

/** Only the selected settlement's fields, money as numbers. */
export function toAssignPmccShortPayload(
  values: AssignPmccFormValues,
  positionId: string
): AssignPmccShortPayload {
  const { assignmentDate, settlementDate } = values
  switch (values.settlement) {
    case 'EXERCISE':
      return {
        positionId,
        settlement: 'EXERCISE',
        assignmentDate,
        leapsFees: feeToNumber(values.leapsFees)
      }
    case 'SELL_AND_COVER':
      return {
        positionId,
        settlement: 'SELL_AND_COVER',
        assignmentDate,
        settlementDate,
        salePricePerShare: inputToNumber(values.salePricePerShare),
        sharePricePerShare: inputToNumber(values.sharePricePerShare),
        leapsFees: feeToNumber(values.leapsFees),
        shareFees: feeToNumber(values.shareFees)
      }
    case 'COVER_AND_KEEP':
      return {
        positionId,
        settlement: 'COVER_AND_KEEP',
        assignmentDate,
        settlementDate,
        sharePricePerShare: inputToNumber(values.sharePricePerShare),
        shareFees: feeToNumber(values.shareFees)
      }
  }
}
