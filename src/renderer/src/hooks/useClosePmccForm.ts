// [US-120] The Close Position form instance: validated on every change so the Result preview and
// the rejections update as the trader types. Returns the schema it built so the form judges
// `valid` with the same instance rather than building a second one.
import { zodResolver } from '@hookform/resolvers/zod'
import { useMemo } from 'react'
import { useForm, type UseFormReturn } from 'react-hook-form'
import {
  closePmccDefaults,
  closePmccSchema,
  type ClosePmccFormContext,
  type ClosePmccFormValues,
  type ClosePmccSchema
} from '../schemas/close-pmcc'

export type ClosePmccFormInstance = {
  methods: UseFormReturn<ClosePmccFormValues>
  schema: ClosePmccSchema
}

/** `mid` is the LEAPS quote's mid the sale price starts at; `null` leaves it empty. */
export function useClosePmccForm(
  { floor: { kind, date }, today }: ClosePmccFormContext,
  mid: string | null
): ClosePmccFormInstance {
  // Keyed by the floor's fields, not its object, so a re-derived floor keeps the same schema.
  const schema = useMemo(
    () => closePmccSchema({ floor: { kind, date }, today }),
    [kind, date, today]
  )
  const methods = useForm<ClosePmccFormValues>({
    mode: 'onChange',
    resolver: zodResolver(schema),
    defaultValues: closePmccDefaults({ mid, today })
  })
  return { methods, schema }
}
