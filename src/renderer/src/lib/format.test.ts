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

describe('computeDte', () => {
  it('returns a positive integer for a future expiration date', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(Date.UTC(2026, 3, 7, 12, 0, 0)))

    expect(computeDte('2026-04-17')).toBe(10)
  })

  it('returns a negative integer for a past expiration date', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(Date.UTC(2026, 3, 27, 12, 0, 0)))

    expect(computeDte('2026-04-17')).toBe(-10)
  })
})

// [US-68] The DTE the promoted new-wheel form shows. Counted in local calendar days
// so it agrees with the screener row it was promoted from — the engine
// (src/main/core/dte.ts) counts the same way.
describe('computeDteFromInput', () => {
  it('counts the subsequent-short review from the explicit market day (US-102)', () => {
    expect(computeDteFromInput('2026-11-20', new Date(2026, 8, 14))).toBe(67)
  })

  it('counts local calendar days to a future expiration', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 6, 15, 23, 30)) // 15 Jul, late local evening

    expect(computeDteFromInput('2026-08-21')).toBe(37)
  })

  // The UTC arithmetic in `computeDte` rolls the day over at 17:00 in New York, so
  // a candidate the screener scored at 37 DTE would read 36 on the promoted form.
  it('does not roll the day over early for a timezone behind UTC', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 6, 15, 23, 30))

    expect(computeDteFromInput('2026-07-16')).toBe(1)
  })

  it.each([undefined, '', '2026-8-21', '08/21/2026', 'next friday'])(
    'has no DTE while the expiration is unusable (%s)',
    (expiration) => {
      expect(computeDteFromInput(expiration)).toBeNull()
    }
  )

  // The shape guard admits it; `parseISO` rejects it. Must be null, never NaN.
  it('has no DTE for a well-shaped but impossible date', () => {
    expect(computeDteFromInput('2026-13-45')).toBeNull()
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
