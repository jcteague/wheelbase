// [US-128] Runs once per host time zone: the cockpit's DTE counts from New York's day of the app
// clock. The old UTC count read 6 at 20:30 ET on the 16th — one fewer than the card beside it.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { computeDte, computeDteFromInput } from './format'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe(`renderer DTE under TZ=${process.env.TZ}`, () => {
  it.each([
    ['2027-07-17T00:30:00.000Z', 7],
    ['2027-07-17T04:30:00.000Z', 6]
  ])('a put expiring 2027-07-23 reads its DTE at %s as %i', (instant, dte) => {
    // The system clock sits on a different day: only the app clock may count.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2027-07-24T16:00:00.000Z'))
    vi.stubGlobal('api', { testClockNow: () => instant })

    expect([computeDte('2027-07-23'), computeDteFromInput('2027-07-23')]).toEqual([dte, dte])
  })
})
