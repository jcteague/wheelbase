// The date picker's trigger carries the accessible description its field's error gives it.
import { render, screen } from '@testing-library/react'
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
