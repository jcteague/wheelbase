// [US-129] The Fills step's fees and fill dates, which almost always keep their defaults: one
// `Filled today · $0.00 fees · Edit` line until edited. It opens by itself while one of its four
// fields carries an error, so a rejected fee or date is never hidden.
import { useState } from 'react'
import { useFormContext, useWatch } from 'react-hook-form'
import { fillDetailsSummary, type PmccLeg } from '../lib/pmcc-entry-steps'
import type { PmccEntryFormValues } from '../schemas/pmcc-entry'
import { LegDatePicker } from './LegDatePicker'
import { Field } from './ui/FormField'
import { LinkButton } from './ui/LinkButton'
import { NumberInput } from './ui/NumberInput'

const LEG_NAME: Record<PmccLeg, string> = { long: 'LEAPS', short: 'Short' }

type FillDetailsProps = {
  /** `yyyy-MM-dd`: a fill date on this day reads `today`. */
  today: string
}

export function FillDetails({ today }: FillDetailsProps): React.JSX.Element {
  const {
    register,
    control,
    formState: { errors }
  } = useFormContext<PmccEntryFormValues>()
  const [longFillDate, shortFillDate, longFees, shortFees] = useWatch({
    control,
    name: ['long.fillDate', 'short.fillDate', 'long.fees', 'short.fees']
  })
  const [open, setOpen] = useState(false)
  const forcedOpen = (['long', 'short'] as const).some(
    (leg) => errors[leg]?.fees || errors[leg]?.fillDate
  )
  const summary = fillDetailsSummary({ longFillDate, shortFillDate, longFees, shortFees, today })

  if (!open && !forcedOpen) {
    return (
      <div className="flex items-center justify-between font-wb-mono text-xs text-wb-text-secondary">
        <span>{summary}</span>
        <LinkButton onClick={() => setOpen(true)}>Edit</LinkButton>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-wb-border p-3">
      <div className="grid grid-cols-2 gap-3">
        {(['long', 'short'] as const).map((leg) => (
          <Field
            key={`${leg}-fill-date`}
            label={`${LEG_NAME[leg]} fill date`}
            htmlFor={`${leg}-fill-date`}
            error={errors[leg]?.fillDate?.message}
          >
            <LegDatePicker
              name={`${leg}.fillDate`}
              id={`${leg}-fill-date`}
              label={`${LEG_NAME[leg]} fill date`}
              hasError={Boolean(errors[leg]?.fillDate)}
            />
          </Field>
        ))}
        {(['long', 'short'] as const).map((leg) => (
          <Field
            key={`${leg}-fees`}
            label={`${LEG_NAME[leg]} fees`}
            htmlFor={`${leg}-fees`}
            error={errors[leg]?.fees?.message}
          >
            <NumberInput
              {...register(`${leg}.fees`)}
              id={`${leg}-fees`}
              inputMode="decimal"
              hasError={Boolean(errors[leg]?.fees)}
            />
          </Field>
        ))}
      </div>
      <LinkButton onClick={() => setOpen(false)} className="self-end">
        Done
      </LinkButton>
    </div>
  )
}
