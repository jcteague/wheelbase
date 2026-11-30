// [US-119] The Close Short Early form instance: validated on every change so the net preview and
// the rejections update as the trader types. Returns the schema it built so the form judges
// `valid` with the same instance rather than building a second one.
import { zodResolver } from '@hookform/resolvers/zod'
import { useMemo } from 'react'
import { useForm, type UseFormReturn } from 'react-hook-form'
import {
  closePmccShortSchema,
  EMPTY_CLOSE_PMCC_SHORT_DEFAULTS,
  type ClosePmccShortFormContext,
  type ClosePmccShortFormValues,
  type ClosePmccShortSchema
} from '../schemas/close-pmcc-short'

export type ClosePmccShortEarlyFormInstance = {
  methods: UseFormReturn<ClosePmccShortFormValues>
  schema: ClosePmccShortSchema
}

export function useClosePmccShortEarlyForm({
  openShort: { fillDate, expiration },
  today
}: ClosePmccShortFormContext): ClosePmccShortEarlyFormInstance {
  const schema = useMemo(
    () => closePmccShortSchema({ openShort: { fillDate, expiration }, today }),
    [fillDate, expiration, today]
  )
  const methods = useForm<ClosePmccShortFormValues>({
    mode: 'onChange',
    resolver: zodResolver(schema),
    defaultValues: EMPTY_CLOSE_PMCC_SHORT_DEFAULTS(today)
  })
  return { methods, schema }
}
