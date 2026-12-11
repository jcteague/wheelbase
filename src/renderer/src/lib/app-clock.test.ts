// [US-128] The renderer's one clock: the main process's fake clock in e2e runs (through the
// preload's synchronous `testClockNow`), the system clock otherwise.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { appNow, marketToday, marketTodayDate } from './app-clock'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('appNow', () => {
  it('reads the main process clock when the preload exposes testClockNow', () => {
    vi.stubGlobal('api', { testClockNow: () => '2027-07-14T16:00:00.000Z' })

    expect(appNow().toISOString()).toBe('2027-07-14T16:00:00.000Z')
  })

  it('reads the system clock when testClockNow is absent', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2027-07-17T00:30:00.000Z'))
    vi.stubGlobal('api', {})

    expect(appNow().toISOString()).toBe('2027-07-17T00:30:00.000Z')
  })
})

describe('marketToday', () => {
  it('is the New York day of the main process clock', () => {
    vi.stubGlobal('api', { testClockNow: () => '2027-07-14T16:00:00.000Z' })

    expect(marketToday()).toBe('2027-07-14')
  })

  it('follows testClockNow, not the system clock, when they disagree', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2027-07-24T16:00:00.000Z'))
    vi.stubGlobal('api', { testClockNow: () => '2027-07-17T00:30:00.000Z' })

    expect(marketToday()).toBe('2027-07-16')
  })

  it('is the New York day of the system clock without testClockNow: 20:30 ET on the 16th', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2027-07-17T00:30:00.000Z'))
    vi.stubGlobal('api', {})

    expect(marketToday()).toBe('2027-07-16')
  })
})

describe('marketTodayDate', () => {
  it('is local midnight of the New York day: 20:30 ET on the 16th', () => {
    vi.stubGlobal('api', { testClockNow: () => '2027-07-17T00:30:00.000Z' })

    expect(marketTodayDate()).toEqual(new Date(2027, 6, 16))
  })
})
