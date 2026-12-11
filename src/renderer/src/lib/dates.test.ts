import { describe, expect, it } from 'vitest'
import { newYorkToday } from './dates'

describe('newYorkToday (US-102)', () => {
  it.each([
    ['2026-09-15T02:30:00Z', '2026-09-14'],
    ['2027-01-01T02:30:00Z', '2026-12-31'],
    ['2026-03-08T06:59:00Z', '2026-03-08'],
    ['2026-03-08T07:01:00Z', '2026-03-08'],
    ['2026-11-01T05:59:00Z', '2026-11-01'],
    ['2026-11-01T06:01:00Z', '2026-11-01']
  ])('uses the New York calendar day at %s', (instant, expected) => {
    expect(newYorkToday(new Date(instant))).toBe(expected)
  })

  // [US-128] EDT starts 2027-03-14 at 02:00 local (07:00Z).
  it.each([
    ['2027-03-14T06:30:00.000Z', '2027-03-14'],
    ['2027-03-14T04:30:00.000Z', '2027-03-13']
  ])('reads the New York day across the spring-forward at %s', (instant, expected) => {
    expect(newYorkToday(new Date(instant))).toBe(expected)
  })
})
