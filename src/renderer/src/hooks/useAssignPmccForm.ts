// [US-111] The Record Assignment form instance: validated on every change so the Result preview and
// the rejections update as the trader types. Returns the schema it built so the form judges
// `valid` with the same instance rather than building a second one.
import { zodResolver } from '@hookform/resolvers/zod'
import { useMemo } from 'react'
import { useForm, type UseFormReturn } from 'react-hook-form'
import type { PmccAssignmentSettlement } from '../../../main/schemas'
import type { PmccAssignmentContext } from '../lib/pmcc-assignment-view'
import {
  assignPmccDefaults,
  assignPmccShortSchema,
  type AssignPmccFormValues,
  type AssignPmccSchema
} from '../schemas/assign-pmcc-short'

export type AssignPmccFormInstance = {
  methods: UseFormReturn<AssignPmccFormValues>
  schema: AssignPmccSchema
}

/** What the form starts at: the preselected settlement and the quotes its prices start at. */
export type AssignPmccFormSeed = {
  settlement: PmccAssignmentSettlement
  mid: string | null
  underlyingPrice: string | null
}

export function useAssignPmccForm(
  { openShort, leaps, lastTradeDate, today }: PmccAssignmentContext,
  seed: AssignPmccFormSeed
): AssignPmccFormInstance {
  // The context is captured when the sheet opens, so the schema is built once.
  const schema = useMemo(
    () =>
      assignPmccShortSchema({ openShort, leapsContracts: leaps.contracts, lastTradeDate, today }),
    [openShort, leaps.contracts, lastTradeDate, today]
  )
  const methods = useForm<AssignPmccFormValues>({
    mode: 'onChange',
    resolver: zodResolver(schema),
    defaultValues: assignPmccDefaults({ expiration: openShort.expiration, today, ...seed })
  })
  return { methods, schema }
}
