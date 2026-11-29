// [US-119] The Close Short Early form's schema. The fill-date rules come from the engine's own
// `pmccShortCloseIssues` (`pmcc-rules.ts`), so the form rejects before the IPC round-trip with the
// engine's text and path; the engine's `closePmccShortEarly` stays the authority.
import { z } from 'zod'
import {
  FEES_NOT_NEGATIVE,
  pmccShortCloseIssues,
  type PmccShortCloseInput
} from '../../../main/core/pmcc-rules'
import type { ClosePmccShortEarlyPayload } from '../api/positions'
import { costToCloseSchema, decidedDate, inputToNumber, isoDateSchema, moneySchema } from './common'

/** The open short being bought back and the Eastern valuation date — what the fill date is judged by. */
export type ClosePmccShortFormContext = Omit<PmccShortCloseInput, 'fillDate'>

/** Fees are optional: an empty input is no fees. */
const optionalFeesSchema = z.union([
  z.literal(''),
  moneySchema(FEES_NOT_NEGATIVE.message, (v) => v >= 0)
])

// Named with the IPC payload's keys, so a server field error lands on the input of the same name.
const closePmccShortObjectSchema = z.object({
  costToClosePerContract: costToCloseSchema,
  fillDate: isoDateSchema,
  fees: optionalFeesSchema
})

/** The close schema for one open short; built once per sheet by `useClosePmccShortEarlyForm`. */
export type ClosePmccShortSchema = typeof closePmccShortObjectSchema

export type ClosePmccShortFormValues = z.input<ClosePmccShortSchema>

function fillDateRules(
  ctx: ClosePmccShortFormContext,
  { fillDate }: ClosePmccShortFormValues,
  refinement: z.RefinementCtx
): void {
  const decided = decidedDate(fillDate)
  if (decided === undefined) return
  // One message: the first broken rule, as the engine would throw it.
  const [first] = pmccShortCloseIssues({ ...ctx, fillDate: decided })
  if (first) refinement.addIssue({ code: 'custom', path: [first.field], message: first.message })
}

export function closePmccShortSchema(ctx: ClosePmccShortFormContext): ClosePmccShortSchema {
  return closePmccShortObjectSchema.superRefine((values, refinement) =>
    fillDateRules(ctx, values, refinement)
  )
}

/** `useForm` `defaultValues` — bought back today with no fees; never `.default()`. */
export function EMPTY_CLOSE_PMCC_SHORT_DEFAULTS(today: string): ClosePmccShortFormValues {
  return { costToClosePerContract: '', fillDate: today, fees: '0.00' }
}

export function toClosePmccShortPayload(
  positionId: string,
  { costToClosePerContract, fillDate, fees }: ClosePmccShortFormValues
): ClosePmccShortEarlyPayload {
  return {
    positionId,
    costToClosePerContract: inputToNumber(costToClosePerContract),
    fillDate,
    fees: fees === '' ? 0 : inputToNumber(fees)
  }
}
