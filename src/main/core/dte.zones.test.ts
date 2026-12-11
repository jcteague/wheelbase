// Runs once per host time zone (vitest.config.ts zone projects): civil-day counting must not
// depend on the computer's zone, including across both sides' daylight-saving changes.
import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import { computeDte, daysBetween } from './dte'
import { isoDay } from './test-fixtures/arbitraries'

const MS_PER_DAY = 86_400_000

const epochDay = (day: string): number => {
  const [year, month, date] = day.split('-').map(Number)
  return Date.UTC(year, month - 1, date) / MS_PER_DAY
}

describe(`civil-day counting under TZ=${process.env.TZ}`, () => {
  it('daysBetween equals the UTC epoch-day difference', () => {
    fc.assert(
      fc.property(isoDay, isoDay, (from, to) => {
        expect(daysBetween(from, to)).toBe(epochDay(to) - epochDay(from))
      })
    )
  })

  it('counts 2 days across the US spring-forward (2027-03-14)', () => {
    expect(computeDte('2027-03-15', '2027-03-13')).toBe(2)
  })

  it('counts 2 days across the US fall-back (2027-11-07)', () => {
    expect(computeDte('2027-11-08', '2027-11-06')).toBe(2)
  })

  it('counts 2 days across the UK spring-forward (2027-03-28)', () => {
    expect(computeDte('2027-03-29', '2027-03-27')).toBe(2)
  })
})
