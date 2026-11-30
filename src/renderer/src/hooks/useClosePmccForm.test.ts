// [US-120] useClosePmccForm — the Close Position form instance: its defaults come from the passed
// mid and Eastern `today`, never the real clock, and it validates on every change.
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ClosePmccFormContext } from '../schemas/close-pmcc'
import { useClosePmccForm } from './useClosePmccForm'

/** The XYZ Background without cycle 9: cycle 8 retired 2027-07-16, valued 2027-07-19. */
const CTX: ClosePmccFormContext = {
  floor: { kind: 'previousShort', date: '2027-07-16' },
  today: '2027-07-19'
}

type Field = 'salePricePerShare' | 'fillDate' | 'fees'
type FormHookResult = { current: ReturnType<typeof useClosePmccForm> }

function renderFormHook(mid: string | null = '24.1000'): FormHookResult {
  return renderHook(() => useClosePmccForm(CTX, mid)).result
}

/** Types `value` into `name` as the trader would: through the registered input's onChange. */
async function type(result: FormHookResult, name: Field, value: string): Promise<void> {
  await act(async () => {
    await result.current.methods
      .register(name)
      .onChange({ target: { name, value }, type: 'change' })
  })
}

const errorAt = (result: FormHookResult, name: Field): string | undefined =>
  result.current.methods.getFieldState(name).error?.message

beforeEach(() => {
  // The real clock sits years away, so only the passed `today` can produce 2027-07-19.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2030-01-15T16:00:00.000Z'))
})

afterEach(() => {
  vi.useRealTimers()
})

describe('useClosePmccForm', () => {
  it('defaults the sale price to the mid, the fill date to the passed today and the fees to 0.00', () => {
    expect(renderFormHook().current.methods.getValues()).toEqual({
      salePricePerShare: '24.10',
      fillDate: '2027-07-19',
      fees: '0.00'
    })
  })

  it('starts with an empty sale price with no mid', () => {
    expect(renderFormHook(null).current.methods.getValues('salePricePerShare')).toBe('')
  })

  it('validates on change: a zero sale price is rejected without a submit', async () => {
    const result = renderFormHook()

    await type(result, 'salePricePerShare', '0')

    expect(errorAt(result, 'salePricePerShare')).toBe('Sale price must be greater than zero')
  })

  it('judges the fill date by the passed floor: the day before the last retirement fails', async () => {
    const result = renderFormHook()

    await type(result, 'fillDate', '2027-07-15')

    expect(errorAt(result, 'fillDate')).toBe(
      'Fill date cannot be before the last short call was retired (2027-07-16)'
    )
  })

  it('returns a schema built from the passed context: a fill after today fails', () => {
    const result = renderFormHook()

    expect(
      result.current.schema.safeParse({
        salePricePerShare: '24.10',
        fillDate: '2027-07-20',
        fees: '0.00'
      }).success
    ).toBe(false)
  })
})
