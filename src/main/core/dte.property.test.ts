// Property tests: DTE is the civil-day distance from today to the expiration, counted the same
// way as daysBetween, independent of the host time zone.
import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import { computeDte, daysBetween } from './dte'
import { isoDay } from './test-fixtures/arbitraries'

const MS_PER_DAY = 86_400_000

/** Independent oracle: whole days between two ISO days via UTC epoch-day arithmetic. */
const epochDay = (day: string): number => {
  const [year, month, date] = day.split('-').map(Number)
  return Date.UTC(year, month - 1, date) / MS_PER_DAY
}

describe('daysBetween', () => {
  it('equals the UTC epoch-day difference of the two days', () => {
    fc.assert(
      fc.property(isoDay, isoDay, (from, to) => {
        expect(daysBetween(from, to)).toBe(epochDay(to) - epochDay(from))
      })
    )
  })

  it('is antisymmetric: swapping the days negates the count', () => {
    fc.assert(
      fc.property(isoDay, isoDay, (from, to) => {
        // A sum, not `toBe(-x)`: negating the 0 of a same-day pair gives -0, which toBe rejects.
        expect(daysBetween(from, to) + daysBetween(to, from)).toBe(0)
      })
    )
  })
})

describe('computeDte', () => {
  it('equals daysBetween(today, expiration) for any valid pair of days', () => {
    fc.assert(
      fc.property(isoDay, isoDay, (expiration, today) => {
        expect(computeDte(expiration, today)).toBe(daysBetween(today, expiration))
      })
    )
  })

  it('returns an integer or null for any string, never NaN', () => {
    fc.assert(
      fc.property(fc.oneof(fc.string(), isoDay), isoDay, (expiration, today) => {
        const dte = computeDte(expiration, today)
        expect(dte === null || Number.isInteger(dte)).toBe(true)
      })
    )
  })
})
