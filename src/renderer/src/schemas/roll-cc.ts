// [US-14] The Roll Covered Call form's schema. [US-127] Its fill-date rules come from the
// engine's own `ccRollFillDateIssues` (`fill-date-window.ts`), so the form refuses before the IPC
// round-trip with the engine's message; the engine's `rollCc` stays the authority.
import { z } from 'zod'
import {
  ccRollFillDateIssues,
  type FillDateIssue,
  type OpenLegDates
} from '../../../main/core/fill-date-window'
import { decidedDate } from './common'

/** [US-127] The open call being rolled and the Eastern day — what the fill date is judged by. */
export type RollCcSchemaContext = {
  openCall: OpenLegDates
  today: string
}

/** The sheet's schema for one open call; the form's values are derived from it. */
export type RollCcSchema = z.ZodObject<{
  cost_to_close: z.ZodString
  new_premium: z.ZodString
  new_expiration: z.ZodString
  new_strike: z.ZodString
  fill_date: z.ZodOptional<z.ZodString>
}>

export type RollCcFormValues = z.input<RollCcSchema>

/**
 * The first broken fill-date rule, as the engine would throw it. A blank fill date is recorded as
 * today, so it is judged as today; an incomplete one is not judged yet.
 */
export function rollCcFillDateIssue(
  { openCall, today }: RollCcSchemaContext,
  fillDate: string | undefined
): FillDateIssue | undefined {
  const judged = fillDate ? decidedDate(fillDate) : today
  if (judged === undefined) return undefined
  return ccRollFillDateIssues({ openLeg: openCall, fillDate: judged, today })[0]
}

export function rollCcSchema(ctx: RollCcSchemaContext): RollCcSchema {
  const { openCall } = ctx
  return z
    .object({
      cost_to_close: z
        .string()
        .refine(
          (v) => !isNaN(parseFloat(v)) && parseFloat(v) > 0,
          'Cost to close must be greater than zero'
        ),
      new_premium: z
        .string()
        .refine(
          (v) => !isNaN(parseFloat(v)) && parseFloat(v) > 0,
          'New premium must be greater than zero'
        ),
      new_expiration: z
        .string()
        .min(1, 'New expiration is required')
        .refine(
          (v) => v >= openCall.expiration,
          'New expiration must be on or after the current expiration'
        ),
      new_strike: z
        .string()
        .refine(
          (v) => !isNaN(parseFloat(v)) && parseFloat(v) > 0,
          'Strike must be greater than zero'
        ),
      fill_date: z.string().optional()
    })
    .superRefine(({ fill_date }, refinement) => {
      const issue = rollCcFillDateIssue(ctx, fill_date)
      if (issue)
        refinement.addIssue({ code: 'custom', path: ['fill_date'], message: issue.message })
    })
}
