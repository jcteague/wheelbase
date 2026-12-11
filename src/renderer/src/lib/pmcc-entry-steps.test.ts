// [US-129] The PMCC entry's steps: when a leg is set, which steps are reachable, which step an
// error belongs to, the tab's pick label and the Fills step's fees and fill-dates line.
import { describe, expect, it } from 'vitest'
import {
  fillDetailsSummary,
  legIsSet,
  pickLabel,
  reachableSteps,
  stepErrorFlags,
  stepWithError,
  type FillDetailsInput,
  type LegPickValues
} from './pmcc-entry-steps'

const TODAY = '2026-12-05'
const SEP_90: LegPickValues = { strike: '90.00', expiration: '2027-09-17' }
const JAN_110: LegPickValues = { strike: '110.00', expiration: '2027-01-15' }
const UNSET: LegPickValues = { strike: '', expiration: '' }

describe('legIsSet', () => {
  it('is set once the strike is positive and the expiration a decided date', () => {
    expect(legIsSet(SEP_90)).toBe(true)
  })

  it.each([
    ['no strike', { strike: '', expiration: '2027-09-17' }],
    ['no expiration', { strike: '90', expiration: '' }],
    ['a zero strike', { strike: '0', expiration: '2027-09-17' }],
    ['an undecided expiration', { strike: '90', expiration: '2027-09' }]
  ])('is not set with %s', (_, leg) => {
    expect(legIsSet(leg)).toBe(false)
  })
})

describe('reachableSteps', () => {
  it('reaches only the LEAPS step while neither leg is set', () => {
    expect(reachableSteps({ long: UNSET, short: UNSET })).toEqual(['leaps'])
  })

  it('reaches the short call once the LEAPS is set', () => {
    expect(reachableSteps({ long: SEP_90, short: UNSET })).toEqual(['leaps', 'short'])
  })

  it('reaches Fills once both legs are set', () => {
    expect(reachableSteps({ long: SEP_90, short: JAN_110 })).toEqual(['leaps', 'short', 'fills'])
  })

  it('reaches only the LEAPS step while only the short call is set', () => {
    expect(reachableSteps({ long: UNSET, short: JAN_110 })).toEqual(['leaps'])
  })
})

describe('stepWithError', () => {
  it.each([
    [['short.expiration'], 'short'],
    [['long.strike', 'short.fillPrice'], 'leaps'],
    [['short.fillPrice', 'long.strike'], 'leaps'],
    [['__pair__'], 'fills'],
    [['long.fees'], 'fills'],
    [['ticker'], 'fills']
  ])('sends %j to %s', (paths, step) => {
    expect(stepWithError(paths)).toBe(step)
  })

  it('is null with no errors', () => {
    expect(stepWithError([])).toBeNull()
  })
})

describe('stepErrorFlags', () => {
  it("marks only the steps owning an error's path", () => {
    expect(stepErrorFlags(['short.expiration'])).toEqual({
      leaps: false,
      short: true,
      fills: false
    })
  })

  it('marks no step for a path no step owns', () => {
    expect(stepErrorFlags(['ticker'])).toEqual({ leaps: false, short: false, fills: false })
  })

  it('marks Fills for a fee and the LEAPS step for its strike', () => {
    expect(stepErrorFlags(['long.strike', 'short.fees'])).toEqual({
      leaps: true,
      short: false,
      fills: true
    })
  })
})

describe('pickLabel', () => {
  it("reads a whole-dollar strike without cents: Sep 17 '27 $90", () => {
    expect(pickLabel(SEP_90)).toBe("Sep 17 '27 $90")
  })

  it('keeps the cents of a strike that has them', () => {
    expect(pickLabel({ strike: '107.50', expiration: '2027-01-15' })).toBe("Jan 15 '27 $107.50")
  })

  it('is null for an unset leg', () => {
    expect(pickLabel({ strike: '90', expiration: '' })).toBeNull()
  })
})

describe('fillDetailsSummary', () => {
  const defaults: FillDetailsInput = {
    longFillDate: TODAY,
    shortFillDate: TODAY,
    longFees: '0.00',
    shortFees: '0.00',
    today: TODAY
  }

  it('reads "Filled today · $0.00 fees" with both legs filled today and no fees', () => {
    expect(fillDetailsSummary(defaults)).toBe('Filled today · $0.00 fees')
  })

  it('names both days, LEAPS first, when the legs filled on different days', () => {
    expect(fillDetailsSummary({ ...defaults, longFillDate: '2026-12-04', shortFees: '0.65' })).toBe(
      'Filled Dec 4 / Dec 5 · $0.65 fees'
    )
  })

  it('names the day once when both legs filled on the same earlier day', () => {
    expect(
      fillDetailsSummary({
        ...defaults,
        longFillDate: '2026-12-04',
        shortFillDate: '2026-12-04',
        longFees: '1.00',
        shortFees: '1.00'
      })
    ).toBe('Filled Dec 4 · $2.00 fees')
  })

  it("names both days when only the short leg's day is today's", () => {
    expect(fillDetailsSummary({ ...defaults, shortFillDate: '2026-12-04' })).toBe(
      'Filled Dec 5 / Dec 4 · $0.00 fees'
    )
  })

  it.each(['', '-', '1.'])('dashes the fee total while a fee reads %j', (fee) => {
    expect(fillDetailsSummary({ ...defaults, shortFees: fee })).toBe('Filled today · — fees')
  })

  it('dashes a fill date that is not yet decided', () => {
    expect(fillDetailsSummary({ ...defaults, longFillDate: '' })).toBe(
      'Filled — / Dec 5 · $0.00 fees'
    )
  })

  it('dashes both fill dates when neither is decided', () => {
    expect(fillDetailsSummary({ ...defaults, longFillDate: '', shortFillDate: '' })).toBe(
      'Filled — / — · $0.00 fees'
    )
  })
})
