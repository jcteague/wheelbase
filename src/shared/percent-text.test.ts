// [US-118] One percent formatter for the PMCC cockpit lane reasons (core) and the PMCC card's
// short-call cue (renderer), so the two can never disagree on rounding or on the minus sign.
import Decimal from 'decimal.js'
import { afterEach, describe, expect, it } from 'vitest'
import { minusPct1 } from './percent-text'

describe('minusPct1', () => {
  afterEach(() => {
    Decimal.set({ rounding: Decimal.ROUND_HALF_UP })
  })

  it.each([
    ['89.7436', '89.7%'],
    ['0', '0.0%'],
    ['-84.6154', '−84.6%'],
    ['101.7778', '101.8%']
  ])('%s → %s', (value, expected) => {
    expect(minusPct1(value)).toBe(expected)
  })

  it('rounds a second decimal of 5 half up, away from zero on both sides', () => {
    expect(minusPct1('12.25')).toBe('12.3%')
    expect(minusPct1('-12.25')).toBe('−12.3%')
  })

  it('rounds half up regardless of the global Decimal rounding mode', () => {
    Decimal.set({ rounding: Decimal.ROUND_HALF_EVEN })
    expect(minusPct1('12.25')).toBe('12.3%')
    expect(minusPct1('-12.25')).toBe('−12.3%')
  })

  it('reads a small negative that rounds to zero as 0.0%, never −0.0%', () => {
    expect(minusPct1('-0.04')).toBe('0.0%')
    expect(minusPct1(new Decimal('-0.0389'))).toBe('0.0%')
  })

  it('keeps the minus on a negative that rounds to −0.1', () => {
    expect(minusPct1('-0.05')).toBe('−0.1%')
  })
})
