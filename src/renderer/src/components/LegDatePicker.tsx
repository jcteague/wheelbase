// [US-101] A PMCC leg's date (expiration or fill date) bound to the form through a Controller.
// [US-129] Its own module: the pick step's manual Expiration, the sell sheet's inline Fill date
// and the entry form's `FillDetails` all use it.
import { Controller, useFormContext } from 'react-hook-form'
import { DatePicker } from '@/components/ui/date-picker'
import type { PmccLeg } from '../lib/pmcc-entry-steps'
import type { PmccLegSectionValues } from './PmccLegSection'

type LegDatePickerProps = {
  name: `${PmccLeg}.${'expiration' | 'fillDate'}`
  id: string
  label: string
  hasError: boolean
}

export function LegDatePicker({
  name,
  id,
  label,
  hasError
}: LegDatePickerProps): React.JSX.Element {
  const { control } = useFormContext<PmccLegSectionValues>()
  return (
    <Controller
      control={control}
      name={name}
      render={({ field }) => (
        <DatePicker
          ref={field.ref}
          id={id}
          aria-label={label}
          value={field.value}
          onChange={field.onChange}
          onBlur={field.onBlur}
          hasError={hasError}
        />
      )}
    />
  )
}
