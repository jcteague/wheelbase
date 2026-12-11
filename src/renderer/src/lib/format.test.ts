import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  fmtCount,
  fmtMoneyGrouped,
  computeDte,
  computeDteFromInput,
  fmtDate,
  fmtMoney,
  fmtPct,
  fmtPct1,
  parseFinite,
  pnlClass,
  pnlColor
} from './format'
import { fmtMoneyGrouped as sharedFmtMoneyGrouped } from '../../../shared/money-text'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('fmtMoney', () => {
  it('formats whole dollar strings to two decimals', () => {
    expect(fmtMoney('180.0000')).toBe('$180.00')
  })

  it('formats fractional dollar strings to two decimals', () => {
    expect(fmtMoney('3.2000')).toBe('$3.20')
  })
})

describe('fmtCount', () => {
  it.each([
    [0, '0 days'],
    [1, '1 day'],
    [2, '2 days']
  ])('%i reads %s', (n, expected) => {
    expect(fmtCount(n, 'day')).toBe(expected)
  })
})

describe('fmtPct', () => {
  it('formats positive percentages without decimal places', () => {
    expect(fmtPct(30)).toBe('30%')
  })

  it('formats negative percentages without decimal places', () => {
    expect(fmtPct(-15)).toBe('-15%')
  })
})

// [US-103] Premium recovered renders as a one-decimal percent, rounded half-up.
describe('fmtPct1', () => {
  it('keeps a trailing zero at one decimal', () => {
    expect(fmtPct1('8.0000')).toBe('8.0%')
  })

  it('rounds a 4-dp value over 100 to one decimal', () => {
    expect(fmtPct1('101.7778')).toBe('101.8%')
  })

  it('formats a one-decimal value unchanged', () => {
    expect(fmtPct1('12.8000')).toBe('12.8%')
  })

  it('rounds a half up rather than to even', () => {
    expect(fmtPct1('0.0500')).toBe('0.1%')
  })
})

describe('fmtDate', () => {
  it('formats an ISO date as a local month and day without timezone shift', () => {
    expect(fmtDate('2026-04-17')).toBe('Apr 17')
  })
})

describe('pnlColor', () => {
  it('uses green for non-negative pnl', () => {
    expect(pnlColor('250.00')).toBe('var(--wb-green)')
  })

  it('uses red for negative pnl', () => {
    expect(pnlColor('-50.00')).toBe('var(--wb-red)')
  })
})

describe('pnlClass', () => {
  it('uses the green token class for non-negative pnl', () => {
    expect(pnlClass('250.00')).toBe('text-wb-green')
    expect(pnlClass('0')).toBe('text-wb-green')
  })

  it('uses the red token class for negative pnl', () => {
    expect(pnlClass('-50.00')).toBe('text-wb-red')
  })
})

// [US-128] DTE counts civil days from the market's `today` (America/New_York), defaulting to the
// app clock's — never the computer's zone or UTC.
describe('computeDte', () => {
  it('counts civil days from an explicit today', () => {
    expect(computeDte('2027-07-23', '2027-07-16')).toBe(7)
  })

  it('is negative after expiration', () => {
    expect(computeDte('2027-07-13', '2027-07-23')).toBe(-10)
  })

  it('defaults today to the app clock: 20:30 ET on the 16th, already the 17th in UTC', () => {
    vi.stubGlobal('api', { testClockNow: () => '2027-07-17T00:30:00.000Z' })

    expect(computeDte('2027-07-23')).toBe(7)
  })
})

// [US-68] The DTE the promoted new-wheel form shows, for a date the trader may still be typing.
describe('computeDteFromInput', () => {
  it('counts civil days from an explicit today', () => {
    expect(computeDteFromInput('2027-07-23', '2027-07-16')).toBe(7)
  })

  it('defaults today to the app clock', () => {
    vi.stubGlobal('api', { testClockNow: () => '2027-07-17T00:30:00.000Z' })

    expect(computeDteFromInput('2027-07-23')).toBe(7)
  })

  it.each([undefined, '', '2027-07', '2026-8-21', '08/21/2026', 'next friday'])(
    'has no DTE while the expiration is unusable (%s)',
    (expiration) => {
      expect(computeDteFromInput(expiration, '2027-07-16')).toBeNull()
    }
  )

  // The shape guard admits it; the calendar rejects it. Must be null, never NaN.
  it('has no DTE for a well-shaped but impossible date', () => {
    expect(computeDteFromInput('2026-13-45', '2027-07-16')).toBeNull()
  })
})

// [US-117] Every figure on the Context strip crosses the IPC as a decimal string. Bare
// `parseFloat` turns an absent one into NaN, which sails past a `!= null` guard and renders
// as "NaN%"; `|| null` fixes that but swallows a legitimate 0, which is a valid delta.
describe('parseFinite', () => {
  const NULL_INPUTS = [undefined, null, '', 'NaN', 'abc', 'Infinity', '-Infinity']

  it.each([
    ['0.2840', 0.284],
    ['-0.05', -0.05],
    ['12.00', 12]
  ])('returns the number for a well-formed decimal string (%s)', (input, expected) => {
    expect(parseFinite(input)).toBe(expected)
  })

  it('returns 0 for "0" rather than nulling a legitimate zero', () => {
    expect(parseFinite('0')).toBe(0)
    expect(parseFinite('0.0000')).toBe(0)
  })

  it.each(NULL_INPUTS)('returns null for %s', (input) => {
    expect(parseFinite(input)).toBeNull()
  })

  it('never returns NaN', () => {
    const inputs = [...NULL_INPUTS, '0', '0.2840', '-0.05']
    for (const input of inputs) {
      expect(Number.isNaN(parseFinite(input))).toBe(false)
    }
  })
})

describe('fmtMoneyGrouped', () => {
  // [US-118] Its cases moved to `src/shared/money-text.test.ts` with the function.
  it('re-exports the shared grouped formatter', () => {
    expect(fmtMoneyGrouped).toBe(sharedFmtMoneyGrouped)
  })
})
