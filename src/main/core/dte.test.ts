import { describe, expect, it } from 'vitest'
import { computeDte } from './dte'

describe('computeDte', () => {
  it('counts 7 civil days from today to an expiration a week out', () => {
    expect(computeDte('2027-07-23', '2027-07-16')).toBe(7)
  })

  it('is 0 on the expiration day itself', () => {
    expect(computeDte('2027-07-16', '2027-07-16')).toBe(0)
  })

  it('is negative the day after expiration', () => {
    expect(computeDte('2027-07-15', '2027-07-16')).toBe(-1)
  })

  it('returns null when expiration is null', () => {
    expect(computeDte(null, '2027-07-16')).toBeNull()
  })

  it('returns null (never NaN) for a non-ISO date format', () => {
    expect(computeDte('2027-7-2', '2027-07-16')).toBeNull()
  })

  it('returns null (never NaN) for a non-date string', () => {
    expect(computeDte('not a date', '2027-07-16')).toBeNull()
  })

  it('counts 2 days across the US spring-forward (2027-03-14)', () => {
    expect(computeDte('2027-03-15', '2027-03-13')).toBe(2)
  })

  it('counts 2 days across the US fall-back (2027-11-07)', () => {
    expect(computeDte('2027-11-08', '2027-11-06')).toBe(2)
  })
})
