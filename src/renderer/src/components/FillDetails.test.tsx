// [US-129] The Fills step's fees and fill dates, folded into one line until the trader edits
// them, and opened by itself while one of them carries an error.
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createRef, useImperativeHandle } from 'react'
import { FormProvider, useForm, type UseFormReturn } from 'react-hook-form'
import { describe, expect, it, vi } from 'vitest'
import { EMPTY_PMCC_DEFAULTS, type PmccEntryFormValues } from '../schemas/pmcc-entry'
import { FillDetails } from './FillDetails'

vi.mock('@/components/ui/date-picker', () => ({
  DatePicker: ({
    value,
    onChange,
    id,
    'aria-label': ariaLabel
  }: {
    value?: string
    onChange: (v: string) => void
    id?: string
    'aria-label'?: string
  }) => (
    <input
      id={id}
      aria-label={ariaLabel}
      value={value ?? ''}
      onChange={(e) => onChange(e.target.value)}
    />
  )
}))

const TODAY = '2026-12-05'

const formRef = createRef<UseFormReturn<PmccEntryFormValues>>()

function Harness(): React.JSX.Element {
  const methods = useForm<PmccEntryFormValues>({ defaultValues: EMPTY_PMCC_DEFAULTS(TODAY) })
  useImperativeHandle(formRef, () => methods, [methods])
  return (
    <FormProvider {...methods}>
      <FillDetails today={TODAY} />
    </FormProvider>
  )
}

async function retype(label: string, value: string): Promise<void> {
  await userEvent.clear(screen.getByLabelText(label))
  await userEvent.type(screen.getByLabelText(label), value)
}

describe('FillDetails', () => {
  it('reads "Filled today · $0.00 fees" with an Edit button, hiding the four fields', () => {
    render(<Harness />)
    expect(screen.getByText('Filled today · $0.00 fees')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument()
    expect(document.querySelector('#long-fees')).not.toBeInTheDocument()
    expect(document.querySelector('#short-fill-date')).not.toBeInTheDocument()
  })

  it('Edit shows both fill dates and both fees, prefilled with today and 0.00', async () => {
    render(<Harness />)
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }))
    expect(screen.getByLabelText('LEAPS fill date')).toHaveValue('2026-12-05')
    expect(screen.getByLabelText('Short fill date')).toHaveValue('2026-12-05')
    expect(screen.getByLabelText('LEAPS fees')).toHaveValue('0.00')
    expect(screen.getByLabelText('Short fees')).toHaveValue('0.00')
    expect(screen.getByLabelText('LEAPS fees')).toHaveAttribute('id', 'long-fees')
    expect(screen.getByLabelText('Short fees')).toHaveAttribute('id', 'short-fees')
    expect(screen.getByLabelText('LEAPS fill date')).toHaveAttribute('id', 'long-fill-date')
    expect(screen.getByLabelText('Short fill date')).toHaveAttribute('id', 'short-fill-date')
  })

  it('Done folds the edits back into the line: "Filled Dec 4 / Dec 5 · $0.65 fees"', async () => {
    render(<Harness />)
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }))
    await retype('Short fees', '0.65')
    await retype('LEAPS fill date', '2026-12-04')
    await userEvent.click(screen.getByRole('button', { name: 'Done' }))

    expect(screen.getByText('Filled Dec 4 / Dec 5 · $0.65 fees')).toBeInTheDocument()
    expect(document.querySelector('#short-fees')).not.toBeInTheDocument()
  })

  it('opens by itself on a fee error and stays open on Done', async () => {
    render(<Harness />)
    act(() => formRef.current?.setError('long.fees', { message: 'Fees cannot be negative.' }))

    expect(screen.getByLabelText('LEAPS fees').parentElement).toHaveTextContent(
      'Fees cannot be negative.'
    )
    await userEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(screen.getByLabelText('LEAPS fees')).toBeInTheDocument()
  })

  it('opens by itself on a fill-date error, shown beside that date', () => {
    render(<Harness />)
    act(() => formRef.current?.setError('short.fillDate', { message: 'Enter a valid date' }))
    expect(screen.getByLabelText('Short fill date').parentElement).toHaveTextContent(
      'Enter a valid date'
    )
  })
})
