// [US-119] useClosePmccShortEarlyForm — the Close Short Early form instance: its defaults come
// from the passed Eastern `today`, never the real clock, and it validates on every change.
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ClosePmccShortFormContext } from '../schemas/close-pmcc-short'
import { useClosePmccShortEarlyForm } from './useClosePmccShortEarlyForm'

/** `atCycle5Open`: the $114 · 2027-04-16 call sold 2027-03-15, valued 2027-04-02. */
const CTX: ClosePmccShortFormContext = {
  openShort: { fillDate: '2027-03-15', expiration: '2027-04-16' },
  today: '2027-04-02'
}

type Field = 'costToClosePerContract' | 'fillDate' | 'fees'

function renderFormHook(): { current: ReturnType<typeof useClosePmccShortEarlyForm> } {
  return renderHook(() => useClosePmccShortEarlyForm(CTX)).result
}

/** Types `value` into `name` as the trader would: through the registered input's onChange. */
async function type(
  result: { current: ReturnType<typeof useClosePmccShortEarlyForm> },
  name: Field,
  value: string
): Promise<void> {
  await act(async () => {
    await result.current.methods
      .register(name)
      .onChange({ target: { name, value }, type: 'change' })
  })
}

const errorAt = (
  result: { current: ReturnType<typeof useClosePmccShortEarlyForm> },
  name: Field
): string | undefined => result.current.methods.getFieldState(name).error?.message

beforeEach(() => {
  // The real clock sits years away, so only the passed `today` can produce 2027-04-02.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2030-01-15T16:00:00.000Z'))
})

afterEach(() => {
  vi.useRealTimers()
})

describe('useClosePmccShortEarlyForm', () => {
  it('defaults the fill date to the passed today and the fees to 0.00, with no cost', () => {
    const result = renderFormHook()

    expect(result.current.methods.getValues()).toEqual({
      costToClosePerContract: '',
      fillDate: '2027-04-02',
      fees: '0.00'
    })
  })

  it('validates on change: a zero cost is rejected without a submit', async () => {
    const result = renderFormHook()

    await type(result, 'costToClosePerContract', '0')

    expect(errorAt(result, 'costToClosePerContract')).toBe(
      'Cost to close must be greater than zero'
    )
  })

  it('judges the fill date by the passed today: the day after is in the future', async () => {
    const result = renderFormHook()

    await type(result, 'fillDate', '2027-04-03')

    expect(errorAt(result, 'fillDate')).toBe('Fill date cannot be in the future')
  })

  it('returns a schema built from the passed context: a fill after today fails', () => {
    const result = renderFormHook()

    expect(
      result.current.schema.safeParse({
        costToClosePerContract: '0.55',
        fillDate: '2027-04-03',
        fees: '0.00'
      }).success
    ).toBe(false)
  })
})
