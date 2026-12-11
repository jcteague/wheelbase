// [US-128] `useToday` is the market's day (New York) of the app clock, as local midnight of that
// day for calendar arithmetic, and rolls over at New York's midnight.
import { act, renderHook } from '@testing-library/react'
import { format, parseISO } from 'date-fns'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useToday } from './useToday'

const ONE_SECOND_MS = 1_000
const FIFTY_NINE_SECONDS_MS = 59 * ONE_SECOND_MS

describe('useToday', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('is local midnight of the market day of the app clock: the 16th at 20:30 ET', () => {
    vi.stubGlobal('api', { testClockNow: () => '2027-07-17T00:30:00.000Z' })

    const { result } = renderHook(() => useToday())

    expect(format(result.current, 'yyyy-MM-dd')).toBe('2027-07-16')
    expect(result.current).toEqual(parseISO('2027-07-16'))
  })

  it('reads the system clock when the app clock is not exposed', () => {
    vi.setSystemTime(new Date('2027-07-17T00:30:00.000Z'))

    const { result } = renderHook(() => useToday())

    expect(format(result.current, 'yyyy-MM-dd')).toBe('2027-07-16')
  })

  it("rolls over to the next day at New York's midnight without a remount", () => {
    // 23:59 ET on 2027-07-16; New York's midnight is 04:00Z on the 17th.
    vi.setSystemTime(new Date('2027-07-17T03:59:00.000Z'))
    const { result } = renderHook(() => useToday())
    expect(format(result.current, 'yyyy-MM-dd')).toBe('2027-07-16')

    act(() => {
      vi.advanceTimersByTime(FIFTY_NINE_SECONDS_MS)
    })
    expect(format(result.current, 'yyyy-MM-dd')).toBe('2027-07-16')

    act(() => {
      vi.advanceTimersByTime(ONE_SECOND_MS)
    })
    expect(format(result.current, 'yyyy-MM-dd')).toBe('2027-07-17')
  })

  it('returns a reference-stable value across re-renders on the same day', () => {
    vi.setSystemTime(new Date('2027-07-14T16:00:00.000Z'))

    const { result, rerender } = renderHook(() => useToday())
    const first = result.current
    rerender()

    expect(result.current).toBe(first)
  })
})
