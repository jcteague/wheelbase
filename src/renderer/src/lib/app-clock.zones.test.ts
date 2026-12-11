// [US-128] Runs once per host time zone: the renderer's market day is New York's, whatever the
// computer's zone (the Scenario Outline's `today` column).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { marketToday } from './app-clock'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe(`marketToday under TZ=${process.env.TZ}`, () => {
  it.each([
    ['2027-07-17T00:30:00.000Z', '2027-07-16'],
    ['2027-07-17T04:30:00.000Z', '2027-07-17']
  ])('at %s is %s', (instant, today) => {
    vi.stubGlobal('api', { testClockNow: () => instant })

    expect(marketToday()).toBe(today)
  })
})
