// The date picker: its trigger shows the chosen day and carries the description its field gives
// it; its calendar reports the day picked.
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { DatePicker } from './date-picker'

it('forwards aria-describedby to the trigger button', () => {
  render(
    <>
      <DatePicker
        id="fill-date"
        aria-label="Fill date"
        aria-describedby="fill-date-error"
        value="2027-04-03"
        onChange={() => {}}
      />
      <span id="fill-date-error">Fill date cannot be in the future</span>
    </>
  )
  expect(screen.getByRole('button', { name: 'Fill date' })).toHaveAccessibleDescription(
    'Fill date cannot be in the future'
  )
})

// [US-129] React Hook Form's `setFocus` reaches a Controller's field through its ref.
it('hands its ref to the trigger button, so the field can be focused', () => {
  const ref = { current: null as HTMLButtonElement | null }
  render(<DatePicker ref={ref} aria-label="Expiration" onChange={() => {}} />)
  expect(ref.current).toBe(screen.getByRole('button', { name: 'Expiration' }))
})

describe('the trigger', () => {
  it('shows the chosen day', () => {
    render(<DatePicker value="2027-04-03" onChange={() => {}} />)
    expect(screen.getByRole('button', { name: 'Pick a date' })).toHaveTextContent('2027-04-03')
  })

  it('asks for a date when none is chosen', () => {
    render(<DatePicker onChange={() => {}} />)
    expect(screen.getByRole('button', { name: 'Pick a date' })).toHaveTextContent('Select date…')
  })

  it('asks for a date when the value is not a real day', () => {
    render(<DatePicker value="2027-02-30" onChange={() => {}} />)
    expect(screen.getByRole('button', { name: 'Pick a date' })).toHaveTextContent('Select date…')
  })

  it('draws a red border when its field has an error', () => {
    render(<DatePicker value="2027-04-03" hasError onChange={() => {}} />)
    expect(screen.getByRole('button', { name: 'Pick a date' }).style.border).toBe(
      '1px solid var(--wb-red)'
    )
  })

  it('draws the plain border otherwise', () => {
    render(<DatePicker value="2027-04-03" onChange={() => {}} />)
    expect(screen.getByRole('button', { name: 'Pick a date' }).style.border).toBe(
      '1px solid var(--wb-border)'
    )
  })
})

describe('the calendar', () => {
  it('reports the day picked and closes', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<DatePicker value="2027-04-03" onChange={onChange} />)
    await user.click(screen.getByRole('button', { name: 'Pick a date' }))
    await user.click(screen.getByRole('button', { name: /April 10th, 2027/ }))
    expect(onChange).toHaveBeenCalledExactlyOnceWith('2027-04-10')
    expect(screen.queryByRole('grid')).not.toBeInTheDocument()
  })

  it('reports nothing when the chosen day is clicked again', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<DatePicker value="2027-04-03" onChange={onChange} />)
    await user.click(screen.getByRole('button', { name: 'Pick a date' }))
    await user.click(screen.getByRole('button', { name: /April 3rd, 2027/ }))
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByRole('grid')).toBeInTheDocument()
  })

  // [US-128] The calendar's "today" is the market day of the app clock, not the computer's.
  it('marks the market day of the app clock as today', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2027-07-24T16:00:00.000Z'))
    vi.stubGlobal('api', { testClockNow: () => '2027-07-14T16:00:00.000Z' })
    onTestFinished(() => {
      vi.unstubAllGlobals()
      vi.useRealTimers()
    })
    const user = userEvent.setup()
    render(<DatePicker onChange={vi.fn()} />)
    await user.click(screen.getByRole('button', { name: 'Pick a date' }))
    expect(
      screen.getByRole('button', { name: /^Today, Wednesday, July 14th, 2027/ })
    ).toBeInTheDocument()
  })
})
