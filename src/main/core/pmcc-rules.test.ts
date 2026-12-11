import { describe, expect, expectTypeOf, it } from 'vitest'
import {
  ASSIGNMENT_DATE_IN_FUTURE,
  beforeLeapsBought,
  beforePreviousShortRetired,
  beforeShortRetired,
  exceedsLeapsContracts,
  EXPIRATION_NOT_AFTER_FILL,
  expirationNotPassedMessage,
  FEES_NOT_NEGATIVE,
  latestFillDate,
  LEAPS_SALE_PRICE_NOT_POSITIVE,
  leapsStrikeNotBelowShortMessage,
  LONG_NOT_AFTER_SHORT,
  NO_OPEN_SHORT_TO_ASSIGN,
  NO_OPEN_SHORT_TO_RETIRE,
  pmccAssignmentIssues,
  pmccClosingDate,
  pmccCrossLegIssues,
  pmccFillDateFloor,
  pmccLeapsCloseIssues,
  pmccLeapsRollIssues,
  pmccShortCloseIssues,
  pmccShortRollIssues,
  pmccSubsequentShortIssues,
  ROLL_NO_CHANGE,
  SALE_PRICE_NOT_POSITIVE,
  SETTLEMENT_DATE_IN_FUTURE,
  SHARE_PRICE_NOT_POSITIVE,
  SHORT_CALL_OPEN,
  SHORT_NOT_BEFORE_LONG,
  shortExpiresBeforeLeaps,
  shortStrikeAboveLeaps,
  STRIKE_NOT_BELOW_SHORT_CODE,
  type PmccAssignmentField,
  type PmccAssignmentValues,
  type PmccCrossLegInput,
  type PmccCrossLegValues,
  type PmccIssue,
  type PmccLeapsCloseField,
  type PmccLeapsCloseValues,
  type PmccLeapsRollField,
  type PmccLeapsRollInput,
  type PmccShortCloseField,
  type PmccShortCloseInput,
  type PmccShortRollField,
  type PmccShortRollInput,
  type PmccSubsequentShortContext,
  type PmccSubsequentShortInput,
  type PmccSubsequentShortValues
} from './pmcc-rules'
import { CLOSE_FILL_DATE_IN_FUTURE } from './fill-date-window'

const TODAY = '2026-09-14'

const LONG: PmccCrossLegValues = {
  strike: '80',
  expiration: '2027-09-17',
  fillPrice: '25.00',
  fillDate: TODAY
}
const SHORT: PmccCrossLegValues = {
  strike: '110',
  expiration: '2026-10-16',
  fillPrice: '2.00',
  fillDate: TODAY
}

function input(
  patch: { long?: Partial<PmccCrossLegValues>; short?: Partial<PmccCrossLegValues> } = {}
): PmccCrossLegInput {
  return {
    long: { ...LONG, ...patch.long },
    short: { ...SHORT, ...patch.short },
    referenceDate: TODAY
  }
}

const UNDECIDED: PmccCrossLegValues = {
  strike: undefined,
  expiration: undefined,
  fillPrice: undefined,
  fillDate: undefined
}

describe('pmccCrossLegIssues', () => {
  it('returns no issues for a valid pair', () => {
    expect(pmccCrossLegIssues(input())).toEqual([])
  })

  it.each<[string, Parameters<typeof input>[0], string, string, string]>([
    [
      'a future short fill date',
      { long: { fillDate: '2026-09-01' }, short: { fillDate: '2026-09-15' } },
      'short.fillDate',
      'cannot_be_future',
      'Fill date cannot be in the future.'
    ],
    [
      'a LEAPS acquired after the short-call fill',
      { short: { fillDate: '2026-09-10' } },
      'short.fillDate',
      'long_after_short',
      'LEAPS must be acquired no later than the short-call fill.'
    ],
    [
      'an expired short call',
      {
        long: { fillDate: '2026-09-01' },
        short: { fillDate: '2026-09-01', expiration: '2026-09-11' }
      },
      'short.expiration',
      'expired_contract',
      'Use an unexpired contract for opening a current position.'
    ],
    [
      'a short expiration on its fill date',
      { short: { expiration: TODAY } },
      'short.expiration',
      'expiration_not_after_fill',
      'Expiration must be after the fill date.'
    ],
    [
      'a short call expiring with the LEAPS',
      { short: { expiration: '2027-09-17' } },
      'short.expiration',
      'short_not_before_long',
      'Short call must expire before the LEAPS call.'
    ],
    [
      'a short strike at the LEAPS strike',
      { short: { strike: '80' } },
      'short.strike',
      'strike_not_above_long',
      'Short-call strike must be above the LEAPS strike.'
    ],
    [
      'a pair that is not a net debit',
      { short: { fillPrice: '25.00' } },
      '__pair__',
      'not_net_debit',
      'This PMCC entry requires a net debit before fees.'
    ]
  ])('reports %s', (_label, patch, field, code, message) => {
    expect(pmccCrossLegIssues(input(patch))).toEqual([{ field, code, message }])
  })

  it('reports every broken rule, not just the first, in engine order', () => {
    const issues = pmccCrossLegIssues(
      input({
        long: { fillDate: '2026-09-15' },
        short: { strike: '70', fillPrice: '30.00', expiration: '2027-12-17' }
      })
    )
    expect(issues.map(({ field, code }) => [field, code])).toEqual([
      ['long.fillDate', 'cannot_be_future'],
      ['short.fillDate', 'long_after_short'],
      ['short.expiration', 'short_not_before_long'],
      ['short.strike', 'strike_not_above_long'],
      ['__pair__', 'not_net_debit']
    ])
  })

  it('reports an expired contract before an expiration on or before its fill date', () => {
    const issues = pmccCrossLegIssues(input({ long: { expiration: '2026-09-13' } }))
    const atLongExpiration = issues.filter(({ field }) => field === 'long.expiration')
    expect(atLongExpiration.map(({ field, code }) => [field, code])).toEqual([
      ['long.expiration', 'expired_contract'],
      ['long.expiration', 'expiration_not_after_fill']
    ])
  })

  it('skips every rule that reads an undecided value', () => {
    expect(pmccCrossLegIssues({ long: UNDECIDED, short: UNDECIDED, referenceDate: TODAY })).toEqual(
      []
    )
  })

  it('still judges the values that are decided', () => {
    const issues = pmccCrossLegIssues({
      long: { ...UNDECIDED, strike: '80' },
      short: { ...UNDECIDED, strike: '75', fillDate: '2026-09-15' },
      referenceDate: TODAY
    })
    expect(issues.map(({ code }) => code)).toEqual(['cannot_be_future', 'strike_not_above_long'])
  })
})

describe('shortExpiresBeforeLeaps', () => {
  it('accepts a short call expiring before the LEAPS', () => {
    expect(shortExpiresBeforeLeaps('2026-10-16', '2027-09-17')).toBe(true)
  })

  it('rejects a short call expiring with the LEAPS', () => {
    expect(shortExpiresBeforeLeaps('2027-09-17', '2027-09-17')).toBe(false)
  })

  it('rejects a short call expiring after the LEAPS', () => {
    expect(shortExpiresBeforeLeaps('2027-10-15', '2027-09-17')).toBe(false)
  })

  it.each([
    ['2026-10-15', '2026-10-16'],
    ['2026-09-30', '2026-10-01'],
    ['2026-12-31', '2027-01-01'],
    ['2028-02-28', '2028-02-29'],
    ['2028-02-29', '2028-03-01']
  ])('preserves strict coverage across calendar boundaries (%s, %s)', (earlier, later) => {
    expect(shortExpiresBeforeLeaps(earlier, later)).toBe(true)
    expect(shortExpiresBeforeLeaps(later, earlier)).toBe(false)
    expect(shortExpiresBeforeLeaps(earlier, earlier)).toBe(false)
  })

  it.each([
    ['2027-02-29', '2027-03-01'],
    ['2027-04-31', '2027-05-01'],
    ['2027-09-17', '2027-13-01'],
    ['', '2027-09-17'],
    ['2027-09-17', 'not-a-date']
  ])('cannot establish coverage with an invalid calendar date (%s, %s)', (short, long) => {
    expect(shortExpiresBeforeLeaps(short, long)).toBe(false)
  })
})

describe('SHORT_NOT_BEFORE_LONG', () => {
  it('is the code and message the cross-leg rule reports', () => {
    expect(SHORT_NOT_BEFORE_LONG).toEqual({
      code: 'short_not_before_long',
      message: 'Short call must expire before the LEAPS call.'
    })
  })

  it('is what pmccCrossLegIssues reports for a short call outlasting the LEAPS', () => {
    expect(pmccCrossLegIssues(input({ short: { expiration: '2027-10-15' } }))).toEqual([
      { field: 'short.expiration', ...SHORT_NOT_BEFORE_LONG }
    ])
  })
})

// [US-105] The strike-ordering predicate and the long-side comparator, shared with the LEAPS roll.
describe('shortStrikeAboveLeaps', () => {
  it('accepts a short strike above the LEAPS strike', () => {
    expect(shortStrikeAboveLeaps('112.0000', '85.0000')).toBe(true)
  })

  it('rejects equal strikes, compared numerically', () => {
    expect(shortStrikeAboveLeaps('112.0000', '112')).toBe(false)
  })

  it('rejects a short strike below the LEAPS strike', () => {
    expect(shortStrikeAboveLeaps('80.0000', '85.0000')).toBe(false)
  })
})

describe('LONG_NOT_AFTER_SHORT', () => {
  it('is the code and message for a LEAPS that does not outlast the short call', () => {
    expect(LONG_NOT_AFTER_SHORT).toEqual({
      code: 'long_not_after_short',
      message: 'LEAPS call must expire after the short call.'
    })
  })
})

describe('STRIKE_NOT_BELOW_SHORT_CODE', () => {
  it('is the stable code for a LEAPS strike not below the short strike', () => {
    expect(STRIKE_NOT_BELOW_SHORT_CODE).toBe('strike_not_below_short')
  })
})

describe('leapsStrikeNotBelowShortMessage', () => {
  it('formats the short strike to cents', () => {
    expect(leapsStrikeNotBelowShortMessage('112.0000')).toBe(
      'LEAPS strike must be below the short-call strike ($112.00).'
    )
  })

  it('pads a one-decimal strike', () => {
    expect(leapsStrikeNotBelowShortMessage('112.5')).toBe(
      'LEAPS strike must be below the short-call strike ($112.50).'
    )
  })
})

describe('pmccShortRollIssues', () => {
  const OPEN_SHORT = { strike: '108.0000', expiration: '2026-11-20', fillDate: '2026-10-02' }
  const VALID: PmccShortRollInput = {
    openShort: OPEN_SHORT,
    leapsExpiration: '2027-09-17',
    fillDate: '2026-10-09',
    newStrike: '112',
    newExpiration: '2026-12-18'
  }
  const issues = (patch: Partial<PmccShortRollInput>): PmccIssue<PmccShortRollField>[] =>
    pmccShortRollIssues({ ...VALID, ...patch })

  it('returns no issues for a valid roll up and out', () => {
    expect(issues({})).toEqual([])
  })

  it('reports a fill date before the open short call was filled', () => {
    expect(issues({ fillDate: '2026-10-01' })).toEqual([
      {
        field: 'fillDate',
        code: 'close_date_before_open',
        message: 'Fill date cannot be before the short call open date'
      }
    ])
  })

  it('accepts a fill date on the open short call fill date', () => {
    expect(issues({ fillDate: '2026-10-02' })).toEqual([])
  })

  it('reports a fill date after the open short call expired', () => {
    expect(issues({ fillDate: '2026-11-21' })).toEqual([
      {
        field: 'fillDate',
        code: 'close_date_after_expiration',
        message: 'Fill date cannot be after the short call expiration date'
      }
    ])
  })

  it('accepts a fill date on the open short call expiration', () => {
    expect(issues({ fillDate: '2026-11-20' })).toEqual([])
  })

  it('reports a replacement on the LEAPS expiration with the shared coverage rule', () => {
    expect(issues({ newExpiration: '2027-09-17' })).toEqual([
      { field: 'newExpiration', ...SHORT_NOT_BEFORE_LONG }
    ])
  })

  it('reports a replacement before the current expiration with the formatted date', () => {
    expect(issues({ newExpiration: '2026-11-13' })).toEqual([
      {
        field: 'newExpiration',
        code: 'must_be_on_or_after_current',
        message: 'Replacement expiration must be on or after the current expiration (Nov 20, 2026)'
      }
    ])
  })

  it('accepts a replacement on the current expiration when the strike changes', () => {
    expect(issues({ newExpiration: '2026-11-20' })).toEqual([])
  })

  it('reports a replacement expiring on the roll fill date', () => {
    // Once the fill is on/before the current expiration, the replacement can only share the
    // fill date by expiring on the current expiration too.
    expect(
      issues({
        openShort: { ...OPEN_SHORT, expiration: '2026-12-18' },
        fillDate: '2026-12-18',
        newExpiration: '2026-12-18'
      })
    ).toEqual([{ field: 'newExpiration', ...EXPIRATION_NOT_AFTER_FILL }])
  })

  it('reports a roll that changes neither strike nor expiration, comparing strikes as numbers', () => {
    expect(issues({ newStrike: '108.00', newExpiration: '2026-11-20' })).toEqual([
      {
        field: '__roll__',
        code: 'no_change',
        message: 'Roll must change the strike, the expiration, or both'
      }
    ])
  })

  it('lists every broken rule in the engine order', () => {
    expect(
      issues({ fillDate: '2026-12-01', newStrike: '108', newExpiration: '2026-11-13' }).map(
        ({ code }) => code
      )
    ).toEqual([
      'close_date_after_expiration',
      'must_be_on_or_after_current',
      'expiration_not_after_fill'
    ])
    expect(
      issues({ fillDate: '2026-10-01', newExpiration: '2027-10-15' }).map(({ code }) => code)
    ).toEqual(['close_date_before_open', 'short_not_before_long'])
    expect(
      issues({
        openShort: { ...OPEN_SHORT, expiration: '2026-09-25' },
        fillDate: '2026-09-28'
      }).map(({ code }) => code)
    ).toEqual(['close_date_before_open', 'close_date_after_expiration'])
  })

  it('skips every rule that reads an undecided value', () => {
    expect(issues({ fillDate: undefined, newStrike: undefined, newExpiration: undefined })).toEqual(
      []
    )
    expect(issues({ fillDate: undefined, newExpiration: '2026-11-27' })).toEqual([])
    expect(issues({ newStrike: undefined, newExpiration: '2026-11-20' })).toEqual([])
  })
})

describe('latestFillDate', () => {
  it('returns the latest fill date, whatever the leg order', () => {
    expect(
      latestFillDate([
        { fillDate: '2026-09-14' },
        { fillDate: '2026-11-16' },
        { fillDate: '2026-10-16' }
      ])
    ).toBe('2026-11-16')
  })

  it('returns an empty string, before every date, for no legs', () => {
    expect(latestFillDate([])).toBe('')
  })
})

// [US-105] The LEAPS roll's rules: fill-date ordering against the LEAPS being sold, the two shape
// rules against the open short, the replacement's own expiry, and no-change.
describe('pmccLeapsRollIssues', () => {
  const CURRENT_LEAPS = { strike: '80.0000', expiration: '2027-09-17', fillDate: '2026-09-14' }
  const OPEN_SHORT = { strike: '112.0000', expiration: '2027-07-16' }
  const VALID: PmccLeapsRollInput = {
    currentLeaps: CURRENT_LEAPS,
    openShort: OPEN_SHORT,
    lastEventDate: '2027-06-18',
    fillDate: '2027-07-09',
    newStrike: '85',
    newExpiration: '2028-01-21'
  }
  const issues = (patch: Partial<PmccLeapsRollInput>): PmccIssue<PmccLeapsRollField>[] =>
    pmccLeapsRollIssues({ ...VALID, ...patch })
  const codes = (patch: Partial<PmccLeapsRollInput>): string[] =>
    issues(patch).map(({ code }) => code)

  it('returns no issues for a valid roll up and out', () => {
    expect(issues({})).toEqual([])
  })

  it('reports a fill date before the last recorded event, naming that date', () => {
    expect(issues({ fillDate: '2027-06-17' })).toEqual([
      {
        field: 'fillDate',
        code: 'before_last_event',
        message: 'Fill date cannot be before the last recorded event (Jun 18, 2027)'
      }
    ])
  })

  it('with no recorded event, applies no last-event rule', () => {
    expect(issues({ lastEventDate: '' })).toEqual([])
  })

  it('accepts a fill date on the last recorded event', () => {
    expect(issues({ fillDate: '2027-06-18' })).toEqual([])
  })

  it('reports a fill date before the LEAPS was filled as before the last event', () => {
    expect(
      issues({ lastEventDate: CURRENT_LEAPS.fillDate, fillDate: '2026-09-13' }).map(
        ({ code }) => code
      )
    ).toEqual(['before_last_event'])
  })

  it('accepts a fill date on the LEAPS fill date when nothing has happened since', () => {
    expect(issues({ lastEventDate: CURRENT_LEAPS.fillDate, fillDate: '2026-09-14' })).toEqual([])
  })

  it('reports a fill date after the LEAPS expired', () => {
    expect(issues({ openShort: null, fillDate: '2027-09-18' })).toEqual([
      {
        field: 'fillDate',
        code: 'close_date_after_expiration',
        message: 'Fill date cannot be after the LEAPS expiration date'
      }
    ])
  })

  it('accepts a fill date on the LEAPS expiration', () => {
    expect(issues({ openShort: null, fillDate: '2027-09-17' })).toEqual([])
  })

  it('reports a replacement on or before the open short expiration with the coverage rule', () => {
    expect(issues({ newExpiration: '2027-07-16' })).toEqual([
      { field: 'newExpiration', ...LONG_NOT_AFTER_SHORT }
    ])
  })

  it('reports a strike at the open short strike with its formatted message', () => {
    expect(issues({ newStrike: '112' })).toEqual([
      {
        field: 'newStrike',
        code: STRIKE_NOT_BELOW_SHORT_CODE,
        message: leapsStrikeNotBelowShortMessage('112.0000')
      }
    ])
  })

  it('with no short open, applies neither shape rule', () => {
    expect(issues({ openShort: null, newStrike: '112', newExpiration: '2027-07-16' })).toEqual([])
  })

  it('reports a replacement expiring on or before the roll fill date', () => {
    expect(issues({ openShort: null, newExpiration: '2027-07-09' })).toEqual([
      { field: 'newExpiration', ...EXPIRATION_NOT_AFTER_FILL }
    ])
    expect(codes({ openShort: null, newExpiration: '2027-07-01' })).toEqual([
      EXPIRATION_NOT_AFTER_FILL.code
    ])
  })

  it('reports a roll that changes neither strike nor expiration, comparing strikes as numbers', () => {
    expect(issues({ newStrike: '80.00', newExpiration: '2027-09-17' })).toEqual([
      { field: '__roll__', ...ROLL_NO_CHANGE }
    ])
  })

  it('lists every broken rule in the engine order', () => {
    expect(
      codes({ fillDate: '2026-09-01', newStrike: '112', newExpiration: '2027-07-16' })
    ).toEqual(['before_last_event', 'long_not_after_short', 'strike_not_below_short'])
    expect(codes({ fillDate: '2027-10-01', newExpiration: '2027-07-16' })).toEqual([
      'close_date_after_expiration',
      'long_not_after_short',
      'expiration_not_after_fill'
    ])
    expect(
      codes({
        openShort: { strike: '80.0000', expiration: '2027-07-16' },
        newStrike: '80',
        newExpiration: '2027-09-17'
      })
    ).toEqual(['strike_not_below_short', 'no_change'])
  })

  it('skips every rule that reads an undecided value', () => {
    expect(issues({ fillDate: undefined, newStrike: undefined, newExpiration: undefined })).toEqual(
      []
    )
    expect(issues({ fillDate: undefined, newExpiration: '2027-07-01', openShort: null })).toEqual(
      []
    )
    expect(issues({ newStrike: undefined, newExpiration: '2027-09-17' })).toEqual([])
    expect(issues({ newExpiration: undefined, newStrike: '80' })).toEqual([])
  })
})

// [US-115] Selling the next short call against an open LEAPS. Background: LEAPS $85.00 expiring
// 2028-01-21, 1 contract, filled 2027-07-09; the previous short retired 2027-07-16; today is
// 2027-07-23.
const SALE_CONTEXT: PmccSubsequentShortContext = {
  leaps: { strike: '85.0000', expiration: '2028-01-21', contracts: 1, fillDate: '2027-07-09' },
  previousShortRetiredOn: '2027-07-16',
  today: '2027-07-23'
}
const SALE: PmccSubsequentShortValues = {
  strike: '118.0000',
  expiration: '2027-08-20',
  contracts: 1,
  fillDate: '2027-07-23'
}

function sale({
  short,
  leaps,
  ...context
}: {
  short?: Partial<PmccSubsequentShortValues>
  leaps?: Partial<PmccSubsequentShortContext['leaps']>
  previousShortRetiredOn?: string | null
} = {}): PmccSubsequentShortInput {
  return {
    ...SALE_CONTEXT,
    ...context,
    leaps: { ...SALE_CONTEXT.leaps, ...leaps },
    short: { ...SALE, ...short }
  }
}

const BEFORE_PREVIOUS_SHORT = {
  field: 'fillDate',
  code: 'before_previous_short',
  message: 'Fill date cannot be before the previous short call was retired (2027-07-16).'
}
const LEAPS_FILLED_AFTER_SALE = {
  field: 'fillDate',
  code: 'long_after_short',
  message: 'LEAPS must be acquired no later than the short-call fill.'
}
const STRIKE_AT_OR_BELOW_LEAPS = {
  field: 'strike',
  code: 'strike_not_above_long',
  message: 'Short-call strike must be above the LEAPS strike.'
}

describe('pmccSubsequentShortIssues', () => {
  it('accepts the Background sale', () => {
    expect(pmccSubsequentShortIssues(sale())).toEqual([])
  })

  describe('contracts cap', () => {
    it('reports more contracts than the LEAPS holds, naming the LEAPS count', () => {
      expect(pmccSubsequentShortIssues(sale({ short: { contracts: 2 } }))).toEqual([
        {
          field: 'contracts',
          code: 'exceeds_leaps_contracts',
          message: 'Cannot sell more short calls than LEAPS contracts held (1).'
        }
      ])
    })

    it('accepts as many contracts as the LEAPS holds', () => {
      expect(
        pmccSubsequentShortIssues(sale({ leaps: { contracts: 3 }, short: { contracts: 3 } }))
      ).toEqual([])
    })

    it('names a three-contract LEAPS when four are sold', () => {
      expect(
        pmccSubsequentShortIssues(sale({ leaps: { contracts: 3 }, short: { contracts: 4 } }))
      ).toEqual([
        {
          field: 'contracts',
          code: 'exceeds_leaps_contracts',
          message: 'Cannot sell more short calls than LEAPS contracts held (3).'
        }
      ])
    })
  })

  it('reports a fill date after today', () => {
    expect(pmccSubsequentShortIssues(sale({ short: { fillDate: '2027-07-24' } }))).toEqual([
      { field: 'fillDate', code: 'cannot_be_future', message: 'Fill date cannot be in the future.' }
    ])
  })

  describe('fill-date floor', () => {
    it('reports a fill the day before the previous short was retired, naming that date', () => {
      expect(pmccSubsequentShortIssues(sale({ short: { fillDate: '2027-07-15' } }))).toEqual([
        BEFORE_PREVIOUS_SHORT
      ])
    })

    it.each(['2027-07-16', '2027-07-17'])(
      'accepts a fill on %s, on or after the retirement',
      (fillDate) => {
        expect(pmccSubsequentShortIssues(sale({ short: { fillDate } }))).toEqual([])
      }
    )

    it('reports only the LEAPS floor when the LEAPS was bought after the retirement', () => {
      expect(
        pmccSubsequentShortIssues(
          sale({ leaps: { fillDate: '2027-07-20' }, short: { fillDate: '2027-07-18' } })
        )
      ).toEqual([LEAPS_FILLED_AFTER_SALE])
    })

    it('accepts a fill on the LEAPS fill date when that floor binds', () => {
      expect(
        pmccSubsequentShortIssues(
          sale({ leaps: { fillDate: '2027-07-20' }, short: { fillDate: '2027-07-20' } })
        )
      ).toEqual([])
    })

    it('reports only the previous-short floor when both floors fall on the same day', () => {
      expect(
        pmccSubsequentShortIssues(
          sale({ leaps: { fillDate: '2027-07-16' }, short: { fillDate: '2027-07-15' } })
        )
      ).toEqual([BEFORE_PREVIOUS_SHORT])
    })

    it('judges the fill against the LEAPS alone when no short was ever retired', () => {
      expect(
        pmccSubsequentShortIssues(
          sale({ previousShortRetiredOn: null, short: { fillDate: '2027-07-08' } })
        )
      ).toEqual([LEAPS_FILLED_AFTER_SALE])
      expect(
        pmccSubsequentShortIssues(
          sale({ previousShortRetiredOn: null, short: { fillDate: '2027-07-09' } })
        )
      ).toEqual([])
    })
  })

  describe('expiration', () => {
    it('reports an expired contract, and not an expiration on or before the fill', () => {
      expect(
        pmccSubsequentShortIssues(
          sale({ short: { expiration: '2027-07-22', fillDate: '2027-07-20' } })
        )
      ).toEqual([
        {
          field: 'expiration',
          code: 'expired_contract',
          message: 'Use an unexpired contract for opening a current position.'
        }
      ])
    })

    it('reports an expiration on the fill date, which today does not count as expired', () => {
      expect(
        pmccSubsequentShortIssues(
          sale({ short: { expiration: '2027-07-23', fillDate: '2027-07-23' } })
        )
      ).toEqual([
        {
          field: 'expiration',
          code: 'expiration_not_after_fill',
          message: 'Expiration must be after the fill date.'
        }
      ])
    })

    it.each(['2028-01-21', '2028-02-18'])(
      "reports a short call expiring on %s, not before the LEAPS, with US-102's message",
      (expiration) => {
        const issues = pmccSubsequentShortIssues(sale({ short: { expiration } }))
        expect(issues).toEqual([
          {
            field: 'expiration',
            code: 'short_not_before_long',
            message: 'Short call must expire before the LEAPS call.'
          }
        ])
        expect(issues[0].message).toBe(SHORT_NOT_BEFORE_LONG.message)
      }
    )

    it('accepts a short call expiring the day before the LEAPS', () => {
      expect(pmccSubsequentShortIssues(sale({ short: { expiration: '2028-01-20' } }))).toEqual([])
    })
  })

  describe('strike', () => {
    it.each(['85.0000', '80.0000'])(
      'reports a short strike of %s, not above the LEAPS',
      (strike) => {
        expect(pmccSubsequentShortIssues(sale({ short: { strike } }))).toEqual([
          STRIKE_AT_OR_BELOW_LEAPS
        ])
      }
    )

    it('accepts a short strike one hundredth of a cent above the LEAPS', () => {
      expect(pmccSubsequentShortIssues(sale({ short: { strike: '85.0001' } }))).toEqual([])
    })
  })

  it('reports contracts, expiration and strike issues in that order', () => {
    const issues = pmccSubsequentShortIssues(
      sale({ short: { contracts: 2, expiration: '2028-02-18', strike: '80.0000' } })
    )
    expect(issues.map(({ field, code }) => [field, code])).toEqual([
      ['contracts', 'exceeds_leaps_contracts'],
      ['expiration', 'short_not_before_long'],
      ['strike', 'strike_not_above_long']
    ])
  })

  it('reports the fill-date issues before the expiration issues', () => {
    const issues = pmccSubsequentShortIssues(
      sale({ short: { fillDate: '2027-07-15', expiration: '2027-07-15' } })
    )
    expect(issues.map(({ field, code }) => [field, code])).toEqual([
      ['fillDate', 'before_previous_short'],
      ['expiration', 'expired_contract'],
      ['expiration', 'expiration_not_after_fill']
    ])
  })

  describe('undecided values', () => {
    it('skips the contracts cap only, when contracts is undecided', () => {
      expect(
        pmccSubsequentShortIssues(sale({ short: { contracts: undefined, strike: '80.0000' } }))
      ).toEqual([STRIKE_AT_OR_BELOW_LEAPS])
    })

    it('skips the strike rule only, when the strike is undecided', () => {
      expect(
        pmccSubsequentShortIssues(sale({ short: { strike: undefined, contracts: 2 } })).map(
          ({ code }) => code
        )
      ).toEqual(['exceeds_leaps_contracts'])
    })

    it('skips the fill-date rules only, when the fill date is undecided', () => {
      // With a fill on today, the expired expiration would also be on/before the fill.
      expect(
        pmccSubsequentShortIssues(
          sale({ short: { fillDate: undefined, expiration: '2027-07-22' } })
        ).map(({ code }) => code)
      ).toEqual(['expired_contract'])
    })

    it('skips the expiration rules only, when the expiration is undecided', () => {
      expect(
        pmccSubsequentShortIssues(
          sale({ short: { expiration: undefined, fillDate: '2027-07-15', strike: '80.0000' } })
        ).map(({ code }) => code)
      ).toEqual(['before_previous_short', 'strike_not_above_long'])
    })

    it('reports nothing while every value is undecided', () => {
      expect(
        pmccSubsequentShortIssues(
          sale({
            short: {
              contracts: undefined,
              strike: undefined,
              expiration: undefined,
              fillDate: undefined
            }
          })
        )
      ).toEqual([])
    })
  })
})

describe('pmccFillDateFloor', () => {
  it.each<[string, string | null, string, ReturnType<typeof pmccFillDateFloor>]>([
    [
      'the previous short retired after the LEAPS fill',
      '2027-07-16',
      '2027-07-09',
      { kind: 'previousShort', date: '2027-07-16' }
    ],
    [
      'both on the same day (tie)',
      '2027-07-16',
      '2027-07-16',
      { kind: 'previousShort', date: '2027-07-16' }
    ],
    [
      'the LEAPS filled one day earlier',
      '2027-07-16',
      '2027-07-15',
      { kind: 'previousShort', date: '2027-07-16' }
    ],
    [
      'the LEAPS filled one day later',
      '2027-07-16',
      '2027-07-17',
      { kind: 'leaps', date: '2027-07-17' }
    ],
    ['no short ever retired', null, '2027-07-09', { kind: 'leaps', date: '2027-07-09' }]
  ])('picks the binding floor when %s', (_label, previousShortRetiredOn, leapsFillDate, floor) => {
    expect(pmccFillDateFloor({ previousShortRetiredOn, leapsFillDate })).toEqual(floor)
  })
})

describe('value-carrying rule builders', () => {
  it('keep their fixed code as a literal type, like the constant rules beside them', () => {
    expectTypeOf(exceedsLeapsContracts(3).code).toEqualTypeOf<'exceeds_leaps_contracts'>()
    expectTypeOf(
      beforePreviousShortRetired('2027-07-16').code
    ).toEqualTypeOf<'before_previous_short'>()
  })
})

// [US-119] Close Short Early — cycle 5: the short was sold 2027-03-15 and expires 2027-04-16.
describe('pmccShortCloseIssues', () => {
  const CYCLE_5: PmccShortCloseInput = {
    openShort: { fillDate: '2027-03-15', expiration: '2027-04-16' },
    fillDate: '2027-04-02',
    today: '2027-04-02'
  }
  const issues = (patch: Partial<PmccShortCloseInput>): PmccIssue<PmccShortCloseField>[] =>
    pmccShortCloseIssues({ ...CYCLE_5, ...patch })

  const BEFORE_OPEN = {
    field: 'fillDate',
    code: 'close_date_before_open',
    message: 'Fill date cannot be before the short call was sold (2027-03-15)'
  }
  const AFTER_EXPIRATION = {
    field: 'fillDate',
    code: 'close_date_after_expiration',
    message: 'Fill date cannot be after the expiration (2027-04-16)'
  }
  const IN_FUTURE = {
    field: 'fillDate',
    code: 'cannot_be_future',
    message: 'Fill date cannot be in the future'
  }

  it('reports a fill the day before the short call was sold, naming the sale date', () => {
    expect(issues({ fillDate: '2027-03-14' })).toEqual([BEFORE_OPEN])
  })

  it('accepts a fill on the day the short call was sold', () => {
    expect(issues({ fillDate: '2027-03-15' })).toEqual([])
  })

  it('accepts a fill on today', () => {
    expect(issues({ fillDate: '2027-04-02' })).toEqual([])
  })

  it('reports a fill the day after today as in the future', () => {
    expect(issues({ fillDate: '2027-04-03' })).toEqual([IN_FUTURE])
  })

  it('lists the expiration issue before the future one for a fill after both', () => {
    expect(issues({ fillDate: '2027-04-17' })).toEqual([AFTER_EXPIRATION, IN_FUTURE])
  })

  it('accepts a fill on the expiration day once today is past it', () => {
    expect(issues({ fillDate: '2027-04-16', today: '2027-04-20' })).toEqual([])
  })

  it('reports a fill the day after the expiration even when today is later still', () => {
    expect(issues({ fillDate: '2027-04-17', today: '2027-04-20' })).toEqual([AFTER_EXPIRATION])
  })

  it('keys its one field off the input, so the form routes it to a real input', () => {
    expectTypeOf<PmccShortCloseField>().toEqualTypeOf<'fillDate'>()
  })
})

describe('retire-short rule constants', () => {
  it('reports a missing open short call on retire with its own message', () => {
    expect(NO_OPEN_SHORT_TO_RETIRE).toEqual({
      code: 'no_open_short_call',
      message: 'This PMCC has no open short call to retire.'
    })
  })

  it('reports negative fees with the code and message US-101 and US-115 already use', () => {
    expect(FEES_NOT_NEGATIVE).toEqual({
      code: 'must_be_non_negative',
      message: 'Fees cannot be negative.'
    })
  })

  it('names the expiration a Record Expiration must wait past', () => {
    expect(expirationNotPassedMessage('2027-07-16')).toBe(
      'Cannot record expiration until after the expiration date (2027-07-16)'
    )
  })
})

// [US-120] Close a PMCC by selling the LEAPS — the XYZ Background: cycle 8 expired 2027-07-16,
// after the LEAPS roll's buy on 2027-07-09, and the sale is recorded on 2027-07-19.
describe('pmccLeapsCloseIssues', () => {
  const XYZ: PmccLeapsCloseValues = {
    salePricePerShare: '24.1000',
    fees: '0.0000',
    fillDate: '2027-07-19',
    floor: { kind: 'previousShort', date: '2027-07-16' },
    today: '2027-07-19'
  }
  const LEAPS_ONLY_FLOOR = { kind: 'leaps', date: '2027-06-01' } as const
  const issues = (patch: Partial<PmccLeapsCloseValues>): PmccIssue<PmccLeapsCloseField>[] =>
    pmccLeapsCloseIssues({ ...XYZ, ...patch })

  const PRICE_NOT_POSITIVE = {
    field: 'salePricePerShare',
    code: 'must_be_positive',
    message: 'Sale price must be greater than zero'
  }
  const FEES_NEGATIVE = {
    field: 'fees',
    code: 'must_be_non_negative',
    message: 'Fees cannot be negative.'
  }
  const BEFORE_SHORT_RETIRED = {
    field: 'fillDate',
    code: 'before_short_retired',
    message: 'Fill date cannot be before the last short call was retired (2027-07-16)'
  }
  const BEFORE_LEAPS_OPEN = {
    field: 'fillDate',
    code: 'before_leaps_open',
    message: 'Fill date cannot be before the LEAPS was bought (2027-06-01)'
  }
  const IN_FUTURE = {
    field: 'fillDate',
    code: 'cannot_be_future',
    message: 'Fill date cannot be in the future'
  }

  it('accepts the XYZ sale at 24.10 on 2027-07-19', () => {
    expect(issues({})).toEqual([])
  })

  describe('sale price', () => {
    it.each(['0.0000', '-1.0000'])('reports a sale price of %s', (salePricePerShare) => {
      expect(issues({ salePricePerShare })).toEqual([PRICE_NOT_POSITIVE])
    })

    it('accepts the smallest positive sale price', () => {
      expect(issues({ salePricePerShare: '0.0001' })).toEqual([])
    })
  })

  describe('fees', () => {
    it.each(['-1.0000', '-0.0001'])('reports fees of %s', (fees) => {
      expect(issues({ fees })).toEqual([FEES_NEGATIVE])
    })

    it('accepts fees of zero', () => {
      expect(issues({ fees: '0.0000' })).toEqual([])
    })
  })

  describe('fill-date floor', () => {
    it('reports a fill the day before the last short call was retired, naming that day', () => {
      expect(issues({ fillDate: '2027-07-15' })).toEqual([BEFORE_SHORT_RETIRED])
    })

    it('accepts a fill on the day the last short call was retired', () => {
      expect(issues({ fillDate: '2027-07-16' })).toEqual([])
    })

    it('reports a fill the day before a LEAPS that never had a short call was bought', () => {
      expect(issues({ floor: LEAPS_ONLY_FLOOR, fillDate: '2027-05-31' })).toEqual([
        BEFORE_LEAPS_OPEN
      ])
    })

    it('accepts a fill on the day the LEAPS was bought', () => {
      expect(issues({ floor: LEAPS_ONLY_FLOOR, fillDate: '2027-06-01' })).toEqual([])
    })

    it('reports the short-call message, not the LEAPS one, when both floors fall on the same day', () => {
      const floor = pmccFillDateFloor({
        previousShortRetiredOn: '2027-07-16',
        leapsFillDate: '2027-07-16'
      })
      expect(issues({ floor, fillDate: '2027-07-15' })).toEqual([BEFORE_SHORT_RETIRED])
    })
  })

  describe('future fill', () => {
    it('reports a fill the day after today', () => {
      expect(issues({ fillDate: '2027-07-20' })).toEqual([IN_FUTURE])
    })

    it('accepts a fill on today', () => {
      expect(issues({ fillDate: '2027-07-19' })).toEqual([])
    })
  })

  // Every rule broken at once: today 2027-07-14 < fill 2027-07-15 < floor 2027-07-16.
  const ALL_BROKEN: Partial<PmccLeapsCloseValues> = {
    salePricePerShare: '0.0000',
    fees: '-1.0000',
    fillDate: '2027-07-15',
    today: '2027-07-14'
  }

  it('lists the issues in the order price → fees → floor → future', () => {
    expect(issues(ALL_BROKEN)).toEqual([
      PRICE_NOT_POSITIVE,
      FEES_NEGATIVE,
      BEFORE_SHORT_RETIRED,
      IN_FUTURE
    ])
  })

  describe('undecided values', () => {
    it('reports nothing for a sale price, fees and fill date all undecided', () => {
      expect(
        issues({ salePricePerShare: undefined, fees: undefined, fillDate: undefined })
      ).toEqual([])
    })

    it('skips the sale-price rule for an undecided sale price', () => {
      expect(issues({ ...ALL_BROKEN, salePricePerShare: undefined })).toEqual([
        FEES_NEGATIVE,
        BEFORE_SHORT_RETIRED,
        IN_FUTURE
      ])
    })

    it('skips the fees rule for undecided fees', () => {
      expect(issues({ ...ALL_BROKEN, fees: undefined })).toEqual([
        PRICE_NOT_POSITIVE,
        BEFORE_SHORT_RETIRED,
        IN_FUTURE
      ])
    })

    it('skips both fill-date rules for an undecided fill date', () => {
      expect(issues({ ...ALL_BROKEN, fillDate: undefined })).toEqual([
        PRICE_NOT_POSITIVE,
        FEES_NEGATIVE
      ])
    })
  })

  it('keys its issues off the Close Position form fields', () => {
    expectTypeOf<PmccLeapsCloseField>().toEqualTypeOf<'salePricePerShare' | 'fees' | 'fillDate'>()
  })
})

describe('LEAPS-sale rule constants', () => {
  it('refuses a sale under an open short call with the story message', () => {
    expect(SHORT_CALL_OPEN).toEqual({
      code: 'short_call_open',
      message:
        'This PMCC has an open short call — selling the LEAPS would leave it naked. Retire or roll the short call first.'
    })
  })

  it('reports a non-positive sale price', () => {
    expect(SALE_PRICE_NOT_POSITIVE).toEqual({
      code: 'must_be_positive',
      message: 'Sale price must be greater than zero'
    })
  })

  it('reports a future fill with the unpunctuated wording the close actions use', () => {
    expect(CLOSE_FILL_DATE_IN_FUTURE).toEqual({
      code: 'cannot_be_future',
      message: 'Fill date cannot be in the future'
    })
  })

  it('names the day the last short call was retired', () => {
    expect(beforeShortRetired('2027-07-16')).toEqual({
      code: 'before_short_retired',
      message: 'Fill date cannot be before the last short call was retired (2027-07-16)'
    })
  })

  it('names the day the LEAPS was bought', () => {
    expect(beforeLeapsBought('2027-06-01')).toEqual({
      code: 'before_leaps_open',
      message: 'Fill date cannot be before the LEAPS was bought (2027-06-01)'
    })
  })

  it('keep their fixed codes as literal types', () => {
    expectTypeOf(beforeShortRetired('2027-07-16').code).toEqualTypeOf<'before_short_retired'>()
    expectTypeOf(beforeLeapsBought('2027-06-01').code).toEqualTypeOf<'before_leaps_open'>()
  })
})

// [US-111] Record the assignment of the XYZ short call — the Background: the $118 short
// expiring 2027-08-20 was sold on 2027-07-23 (the last recorded trade) against 1 LEAPS, and the
// assignment is recorded on 2027-08-24.
describe('pmccAssignmentIssues', () => {
  const COMMON = {
    openShort: {
      strike: '118.0000',
      expiration: '2027-08-20',
      contracts: 1,
      fillDate: '2027-07-23'
    },
    leapsContracts: 1,
    lastTradeDate: '2027-07-23',
    today: '2027-08-24',
    assignmentDate: '2027-08-20'
  }
  const VALID: Record<PmccAssignmentValues['settlement'], PmccAssignmentValues> = {
    EXERCISE: {
      ...COMMON,
      settlement: 'EXERCISE',
      settlementDate: '2027-08-20',
      leapsFees: '0.0000'
    },
    SELL_AND_COVER: {
      ...COMMON,
      settlement: 'SELL_AND_COVER',
      settlementDate: '2027-08-23',
      salePricePerShare: '37.2000',
      sharePricePerShare: '121.4000',
      leapsFees: '0.0000',
      shareFees: '0.0000'
    },
    COVER_AND_KEEP: {
      ...COMMON,
      settlement: 'COVER_AND_KEEP',
      settlementDate: '2027-08-23',
      sharePricePerShare: '121.4000',
      shareFees: '0.0000'
    }
  }
  const SETTLEMENTS = ['EXERCISE', 'SELL_AND_COVER', 'COVER_AND_KEEP'] as const
  const issues = (
    settlement: PmccAssignmentValues['settlement'],
    patch: Partial<PmccAssignmentValues> = {}
  ): PmccIssue<PmccAssignmentField>[] => pmccAssignmentIssues({ ...VALID[settlement], ...patch })

  const BEFORE_OPEN = {
    field: 'assignmentDate',
    code: 'assignment_before_open',
    message: 'Assignment date cannot be before the short call was sold (2027-07-23)'
  }
  const AFTER_EXPIRATION = {
    field: 'assignmentDate',
    code: 'assignment_after_expiration',
    message: 'Assignment date cannot be after the expiration (2027-08-20)'
  }
  const ASSIGNMENT_IN_FUTURE = {
    field: 'assignmentDate',
    code: 'cannot_be_future',
    message: 'Assignment date cannot be in the future'
  }
  const BEFORE_ASSIGNMENT = {
    field: 'settlementDate',
    code: 'before_assignment',
    message: 'Settlement date cannot be before the assignment date'
  }
  const SETTLEMENT_IN_FUTURE = {
    field: 'settlementDate',
    code: 'cannot_be_future',
    message: 'Settlement date cannot be in the future'
  }
  const SALE_NOT_POSITIVE = {
    field: 'salePricePerShare',
    code: 'must_be_positive',
    message: 'LEAPS sale price must be greater than zero'
  }
  const SHARE_NOT_POSITIVE = {
    field: 'sharePricePerShare',
    code: 'must_be_positive',
    message: 'Share purchase price must be greater than zero'
  }
  const feesNegative = (field: 'leapsFees' | 'shareFees'): PmccIssue<PmccAssignmentField> => ({
    field,
    code: 'must_be_non_negative',
    message: 'Fees cannot be negative.'
  })

  it.each(SETTLEMENTS)('accepts the XYZ %s', (settlement) => {
    expect(issues(settlement)).toEqual([])
  })

  describe('the outline rows, each the only issue', () => {
    it.each(SETTLEMENTS)(
      'reports a %s assigned 2027-07-22, the day before the short call was sold',
      (settlement) => {
        expect(issues(settlement, { assignmentDate: '2027-07-22' })).toEqual([BEFORE_OPEN])
      }
    )

    it.each(SETTLEMENTS)(
      'reports a %s assigned 2027-08-21, the day after the expiration',
      (settlement) => {
        expect(issues(settlement, { assignmentDate: '2027-08-21' })).toEqual([AFTER_EXPIRATION])
      }
    )

    it('reports an assignment on 2027-08-25 as in the future, not as after the expiration', () => {
      expect(issues('EXERCISE', { assignmentDate: '2027-08-25' })).toEqual([ASSIGNMENT_IN_FUTURE])
    })

    it('leads with the future message for a 2027-08-25 assignment of every settlement', () => {
      for (const settlement of SETTLEMENTS) {
        expect(issues(settlement, { assignmentDate: '2027-08-25' })[0]).toEqual(
          ASSIGNMENT_IN_FUTURE
        )
      }
    })

    it.each(['SELL_AND_COVER', 'COVER_AND_KEEP'] as const)(
      'reports a %s settled 2027-08-19, the day before the 2027-08-20 assignment',
      (settlement) => {
        expect(issues(settlement, { settlementDate: '2027-08-19' })).toEqual([BEFORE_ASSIGNMENT])
      }
    )

    it('reports a LEAPS sale price of 0.0000', () => {
      expect(issues('SELL_AND_COVER', { salePricePerShare: '0.0000' })).toEqual([SALE_NOT_POSITIVE])
    })

    it.each(['SELL_AND_COVER', 'COVER_AND_KEEP'] as const)(
      'reports a %s share price of 0.0000',
      (settlement) => {
        expect(issues(settlement, { sharePricePerShare: '0.0000' })).toEqual([SHARE_NOT_POSITIVE])
      }
    )
  })

  describe('boundaries', () => {
    it.each(['2027-07-23', '2027-08-20', '2027-08-11'])(
      'accepts an assignment on %s for every settlement',
      (assignmentDate) => {
        for (const settlement of SETTLEMENTS) {
          expect(issues(settlement, { assignmentDate })).toEqual([])
        }
      }
    )

    it('accepts a settlement on the assignment date', () => {
      expect(issues('SELL_AND_COVER', { settlementDate: '2027-08-20' })).toEqual([])
      expect(issues('COVER_AND_KEEP', { settlementDate: '2027-08-20' })).toEqual([])
    })

    it('accepts a settlement on today', () => {
      expect(issues('SELL_AND_COVER', { settlementDate: '2027-08-24' })).toEqual([])
      expect(issues('COVER_AND_KEEP', { settlementDate: '2027-08-24' })).toEqual([])
    })

    it.each(['-0.0001', '-1.0000'])('reports prices of %s as not positive', (price) => {
      expect(
        issues('SELL_AND_COVER', { salePricePerShare: price, sharePricePerShare: price })
      ).toEqual([SALE_NOT_POSITIVE, SHARE_NOT_POSITIVE])
    })

    it('accepts the smallest positive prices', () => {
      expect(
        issues('SELL_AND_COVER', { salePricePerShare: '0.0001', sharePricePerShare: '0.0001' })
      ).toEqual([])
    })
  })

  describe('settlement date in the future', () => {
    it.each(['SELL_AND_COVER', 'COVER_AND_KEEP'] as const)(
      'reports a %s settled 2027-08-25',
      (settlement) => {
        expect(issues(settlement, { settlementDate: '2027-08-25' })).toEqual([SETTLEMENT_IN_FUTURE])
      }
    )
  })

  describe('before the last recorded trade', () => {
    const LATER_TRADE = { lastTradeDate: '2027-08-01' }

    it('reports a sell and cover settled 2027-07-30 on the settlement date', () => {
      expect(
        issues('SELL_AND_COVER', {
          ...LATER_TRADE,
          assignmentDate: '2027-07-30',
          settlementDate: '2027-07-30'
        })
      ).toEqual([
        {
          field: 'settlementDate',
          code: 'before_last_trade',
          message: 'Settlement date cannot be before the last recorded trade (2027-08-01)'
        }
      ])
    })

    it('reports an exercise on 2027-07-30 on the assignment date', () => {
      expect(issues('EXERCISE', { ...LATER_TRADE, assignmentDate: '2027-07-30' })).toEqual([
        {
          field: 'assignmentDate',
          code: 'before_last_trade',
          message: 'Assignment date cannot be before the last recorded trade (2027-08-01)'
        }
      ])
    })

    it('judges a sell and cover by its settlement date, not its assignment date', () => {
      expect(
        issues('SELL_AND_COVER', {
          ...LATER_TRADE,
          assignmentDate: '2027-07-30',
          settlementDate: '2027-08-01'
        })
      ).toEqual([])
    })

    it('accepts an exercise on the last recorded trade date', () => {
      expect(issues('EXERCISE', { ...LATER_TRADE, assignmentDate: '2027-08-01' })).toEqual([])
    })
  })

  describe('fees', () => {
    it('reports negative LEAPS fees on an exercise and a sell and cover', () => {
      expect(issues('EXERCISE', { leapsFees: '-1' })).toEqual([feesNegative('leapsFees')])
      expect(issues('SELL_AND_COVER', { leapsFees: '-1' })).toEqual([feesNegative('leapsFees')])
    })

    it('reports negative share fees on a sell and cover and a cover and keep', () => {
      expect(issues('SELL_AND_COVER', { shareFees: '-1' })).toEqual([feesNegative('shareFees')])
      expect(issues('COVER_AND_KEEP', { shareFees: '-1' })).toEqual([feesNegative('shareFees')])
    })

    it('ignores the fee a settlement does not charge', () => {
      expect(issues('EXERCISE', { shareFees: '-1' })).toEqual([])
      expect(issues('COVER_AND_KEEP', { leapsFees: '-1' })).toEqual([])
    })

    it('accepts fees of zero and skips fees not yet typed', () => {
      expect(issues('SELL_AND_COVER', { leapsFees: undefined, shareFees: undefined })).toEqual([])
    })
  })

  describe('contracts', () => {
    it('refuses to exercise 1 LEAPS against 2 short contracts', () => {
      expect(issues('EXERCISE', { openShort: { ...COMMON.openShort, contracts: 2 } })).toEqual([
        {
          field: 'settlement',
          code: 'leaps_cannot_cover',
          message:
            '1 LEAPS contract cannot deliver 200 shares — sell and cover, or cover from the market'
        }
      ])
    })

    it('names the plural for 2 LEAPS against 3 short contracts', () => {
      expect(
        issues('EXERCISE', {
          leapsContracts: 2,
          openShort: { ...COMMON.openShort, contracts: 3 }
        })
      ).toEqual([
        {
          field: 'settlement',
          code: 'leaps_cannot_cover',
          message:
            '2 LEAPS contracts cannot deliver 300 shares — sell and cover, or cover from the market'
        }
      ])
    })

    it.each(['SELL_AND_COVER', 'COVER_AND_KEEP'] as const)(
      'accepts a %s with 1 LEAPS against 2 short contracts',
      (settlement) => {
        expect(issues(settlement, { openShort: { ...COMMON.openShort, contracts: 2 } })).toEqual([])
      }
    )

    it('refuses to exercise 1 short contract against 2 LEAPS', () => {
      expect(issues('EXERCISE', { leapsContracts: 2 })).toEqual([
        {
          field: 'settlement',
          code: 'exercise_leaves_leaps_open',
          message:
            'Exercising 1 of 2 LEAPS contracts would leave 1 open — sell and cover, or cover from the market'
        }
      ])
    })

    it('accepts an exercise with as many LEAPS as short contracts', () => {
      expect(
        issues('EXERCISE', { leapsContracts: 3, openShort: { ...COMMON.openShort, contracts: 3 } })
      ).toEqual([])
    })
  })

  describe('values a settlement does not read', () => {
    it.each(['salePricePerShare', 'sharePricePerShare'] as const)(
      'gives no price issue for a %s not yet typed',
      (field) => {
        expect(issues('SELL_AND_COVER', { [field]: undefined })).toEqual([])
      }
    )

    it('ignores the sale price, the share price and the settlement date on an exercise', () => {
      expect(
        issues('EXERCISE', {
          salePricePerShare: '0.0000',
          sharePricePerShare: '0.0000',
          settlementDate: '2027-08-19'
        })
      ).toEqual([])
      expect(issues('EXERCISE', { settlementDate: '2027-08-25' })).toEqual([])
    })

    it('ignores the sale price on a cover and keep', () => {
      expect(issues('COVER_AND_KEEP', { salePricePerShare: '0.0000' })).toEqual([])
    })
  })

  describe('order', () => {
    it('lists assignment date → settlement date → sale → share → LEAPS fees → share fees', () => {
      expect(
        issues('SELL_AND_COVER', {
          assignmentDate: '2027-07-22',
          settlementDate: '2027-07-21',
          salePricePerShare: '0.0000',
          sharePricePerShare: '0.0000',
          leapsFees: '-1',
          shareFees: '-1'
        })
      ).toEqual([
        BEFORE_OPEN,
        BEFORE_ASSIGNMENT,
        SALE_NOT_POSITIVE,
        SHARE_NOT_POSITIVE,
        feesNegative('leapsFees'),
        feesNegative('shareFees')
      ])
    })

    it('lists an exercise’s assignment date → LEAPS fees → contracts', () => {
      expect(
        issues('EXERCISE', { assignmentDate: '2027-08-21', leapsFees: '-1', leapsContracts: 2 })
      ).toEqual([
        AFTER_EXPIRATION,
        feesNegative('leapsFees'),
        expect.objectContaining({ field: 'settlement', code: 'exercise_leaves_leaps_open' })
      ])
    })

    it('reports one issue per date field: the first broken rule of each', () => {
      // Each date breaks two rules of its field: only the first is reported.
      expect(
        issues('EXERCISE', { lastTradeDate: '2027-08-01', assignmentDate: '2027-07-22' })
      ).toEqual([BEFORE_OPEN])
      expect(
        issues('SELL_AND_COVER', {
          lastTradeDate: '2027-08-22',
          assignmentDate: '2027-08-21',
          settlementDate: '2027-08-20'
        })
      ).toEqual([AFTER_EXPIRATION, BEFORE_ASSIGNMENT])
    })
  })

  it('keys its issues off the Record Assignment form fields', () => {
    expectTypeOf<PmccAssignmentField>().toEqualTypeOf<
      | 'assignmentDate'
      | 'settlementDate'
      | 'salePricePerShare'
      | 'sharePricePerShare'
      | 'leapsFees'
      | 'shareFees'
      | 'settlement'
    >()
  })
})

describe('pmccClosingDate', () => {
  const DATES = { assignmentDate: '2027-08-20', settlementDate: '2027-08-23' }

  it('closes an exercise on the assignment date', () => {
    expect(pmccClosingDate({ settlement: 'EXERCISE', ...DATES })).toBe('2027-08-20')
  })

  it.each(['SELL_AND_COVER', 'COVER_AND_KEEP'] as const)(
    'closes a %s on the settlement date',
    (settlement) => {
      expect(pmccClosingDate({ settlement, ...DATES })).toBe('2027-08-23')
    }
  )
})

describe('assignment rule constants', () => {
  it('reports a missing open short call on assignment with its own message', () => {
    expect(NO_OPEN_SHORT_TO_ASSIGN).toEqual({
      code: 'no_open_short_call',
      message: 'This PMCC has no open short call to assign.'
    })
  })

  it('names each date and price rule as the acceptance criteria word it', () => {
    expect(ASSIGNMENT_DATE_IN_FUTURE).toEqual({
      code: 'cannot_be_future',
      message: 'Assignment date cannot be in the future'
    })
    expect(SETTLEMENT_DATE_IN_FUTURE).toEqual({
      code: 'cannot_be_future',
      message: 'Settlement date cannot be in the future'
    })
    expect(LEAPS_SALE_PRICE_NOT_POSITIVE).toEqual({
      code: 'must_be_positive',
      message: 'LEAPS sale price must be greater than zero'
    })
    expect(SHARE_PRICE_NOT_POSITIVE).toEqual({
      code: 'must_be_positive',
      message: 'Share purchase price must be greater than zero'
    })
  })
})
