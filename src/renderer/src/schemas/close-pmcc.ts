// [US-120] The Close Position form's schema. The value rules come from the engine's own
// `pmccLeapsCloseIssues` (`pmcc-rules.ts`), so the form rejects before the IPC round-trip with the
// engine's text and path; the engine's `closePmccLeaps` stays the authority. The field schemas
// only say whether a value is decided yet; an undecided one is passed to the engine as
// `undefined`, which skips its rules.
import Decimal from 'decimal.js'
import { z } from 'zod'
import {
  FEES_NOT_NEGATIVE,
  pmccLeapsCloseIssues,
  type PmccLeapsCloseValues
} from '../../../main/core/pmcc-rules'
import type { ClosePmccPayload } from '../api/positions'
import { parseInputDecimal } from '../lib/decimal-input'
import { decidedDate, inputToNumber, isoDateSchema, moneySchema } from './common'

/** The binding fill-date floor and the Eastern valuation date the sale is judged by. */
export type ClosePmccFormContext = Pick<PmccLeapsCloseValues, 'floor' | 'today'>

/** Required: confirm stays disabled until a complete price is typed. */
export const SALE_PRICE_REQUIRED = 'Enter a sale price'

// Named with the IPC payload's keys, so a server field error lands on the input of the same name.
const closePmccObjectSchema = z.object({
  salePricePerShare: moneySchema(SALE_PRICE_REQUIRED, () => true),
  fillDate: isoDateSchema,
  // Optional: an empty input is no fees.
  fees: z.union([z.literal(''), moneySchema(FEES_NOT_NEGATIVE.message, () => true)])
})

/** The close schema for one LEAPS sale; built once per sheet by `useClosePmccForm`. */
export type ClosePmccSchema = typeof closePmccObjectSchema

export type ClosePmccFormValues = z.input<ClosePmccSchema>

/** A money input as the engine's decimal string, `undefined` while undecided. */
const decidedMoney = (value: string): string | undefined => parseInputDecimal(value)?.toString()

function engineRules(
  ctx: ClosePmccFormContext,
  { salePricePerShare, fillDate, fees }: ClosePmccFormValues,
  refinement: z.RefinementCtx
): void {
  const issues = pmccLeapsCloseIssues({
    ...ctx,
    salePricePerShare: decidedMoney(salePricePerShare),
    fees: fees === '' ? '0' : decidedMoney(fees),
    fillDate: decidedDate(fillDate)
  })
  // One message per field: the first broken rule, as the engine would throw it.
  issues
    .filter((issue, index) => issues.findIndex(({ field }) => field === issue.field) === index)
    .forEach(({ field, message }) =>
      refinement.addIssue({ code: 'custom', path: [field], message })
    )
}

export function closePmccSchema(ctx: ClosePmccFormContext): ClosePmccSchema {
  return closePmccObjectSchema.superRefine((values, refinement) =>
    engineRules(ctx, values, refinement)
  )
}

/**
 * `useForm` `defaultValues` — sold today at the LEAPS mid to the cent (empty without a quote),
 * with no fees; never `.default()`.
 */
export function closePmccDefaults({
  mid,
  today
}: {
  mid: string | null
  today: string
}): ClosePmccFormValues {
  return {
    salePricePerShare: mid === null ? '' : new Decimal(mid).toFixed(2, Decimal.ROUND_HALF_UP),
    fillDate: today,
    fees: '0.00'
  }
}

export function toClosePmccPayload(
  { salePricePerShare, fillDate, fees }: ClosePmccFormValues,
  positionId: string
): ClosePmccPayload {
  return {
    positionId,
    salePricePerShare: inputToNumber(salePricePerShare),
    fillDate,
    fees: fees === '' ? 0 : inputToNumber(fees)
  }
}
