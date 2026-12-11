// Grouped money text, shared by core lane reasons [US-118] and the renderer. [US-108] Signed
// money: `+` on a gain, the app's U+2212 `−` on a loss. [US-109] Unsigned money that still reads a
// negative with the U+2212 `−`. [US-129] A strike as a short label: `$90`, but `$107.50`.
import { describe, expect, it } from 'vitest'
import {
  fmtMoneyGrouped,
  fmtStrikeShort,
  minusMoneyGrouped,
  signedMoneyGrouped
} from './money-text'

describe('fmtMoneyGrouped', () => {
  it.each([
    ['2645.0000', '$2,645.00'],
    ['2300.0000', '$2,300.00'],
    ['1234567.8950', '$1,234,567.90'],
    ['200', '$200.00'],
    ['-5', '-$5.00'],
    ['-2302.5000', '-$2,302.50']
  ])('%s → %s', (value, expected) => {
    expect(fmtMoneyGrouped(value)).toBe(expected)
  })
})

describe('signedMoneyGrouped', () => {
  it.each([
    ['1215.0000', '+$1,215.00'],
    ['0', '+$0.00'],
    ['0.0000', '+$0.00'],
    ['-65.0000', '−$65.00'],
    ['-500.0000', '−$500.00'],
    ['-0.0100', '−$0.01'],
    ['-2120.0000', '−$2,120.00']
  ])('%s reads %s', (value, expected) => {
    expect(signedMoneyGrouped(value)).toBe(expected)
  })
})

describe('minusMoneyGrouped', () => {
  it.each([
    ['1', '$1.00'],
    ['1215.0000', '$1,215.00'],
    ['0.0000', '$0.00'],
    ['-0.61', '−$0.61'],
    ['-0.6100', '−$0.61'],
    ['-0.0049', '−$0.00'],
    ['-2120.0000', '−$2,120.00']
  ])('%s reads %s', (value, expected) => {
    expect(minusMoneyGrouped(value)).toBe(expected)
  })
})

describe('fmtStrikeShort', () => {
  it.each([
    ['90.0000', '$90'],
    ['107.5', '$107.50'],
    ['1250', '$1,250'],
    // ROUND_HALF_UP at the third decimal: a half-even or truncating rounding reads $90.00 / $90.
    ['90.005', '$90.01'],
    ['89.995', '$90']
  ])('%s reads %s', (value, expected) => {
    expect(fmtStrikeShort(value)).toBe(expected)
  })
})
