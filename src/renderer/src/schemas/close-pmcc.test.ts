// [US-120] The Close Position form's schema: the AC's four invalid-entry rows with the engine's
// exact messages on the right fields, the required sale price, the defaults seeded from the
// LEAPS mid, and the IPC payload mapping.
import { describe, expect, it } from 'vitest'
import {
  beforeLeapsBought,
  beforeShortRetired,
  FEES_NOT_NEGATIVE,
  SALE_PRICE_NOT_POSITIVE
} from '../../../main/core/pmcc-rules'
import { CLOSE_FILL_DATE_IN_FUTURE } from '../../../main/core/fill-date-window'
import {
  closePmccDefaults,
  closePmccSchema,
  toClosePmccPayload,
  type ClosePmccFormContext,
  type ClosePmccFormValues
} from './close-pmcc'

const TODAY = '2027-07-19'

/** The XYZ Background without cycle 9: cycle 8 retired 2027-07-16, after the 2027-07-09 LEAPS roll. */
const CTX: ClosePmccFormContext = {
  floor: { kind: 'previousShort', date: '2027-07-16' },
  today: TODAY
}

/** The LEAPS-only position: bought 2027-06-01, never covered. */
const LEAPS_ONLY_CTX: ClosePmccFormContext = {
  floor: { kind: 'leaps', date: '2027-06-01' },
  today: TODAY
}

/** AC: sold at $24.10 on 2027-07-19, no fees. */
const SALE: ClosePmccFormValues = { salePricePerShare: '24.10', fillDate: TODAY, fees: '0.00' }

/** Every issue as `[path, message]`, in the order the schema reports them. */
function issues(
  patch: Partial<ClosePmccFormValues>,
  ctx: ClosePmccFormContext = CTX
): [string, string][] {
  const result = closePmccSchema(ctx).safeParse({ ...SALE, ...patch })
  if (result.success) return []
  return result.error.issues.map((issue) => [issue.path.join('.'), issue.message])
}

describe('closePmccSchema — sale price', () => {
  it('accepts the $24.10 sale on today', () => {
    expect(issues({})).toEqual([])
  })

  it('accepts a $6.40 sale below the LEAPS cost — a losing close is not an error', () => {
    expect(issues({ salePricePerShare: '6.40' })).toEqual([])
  })

  it.each(['0', '-1'])('rejects a sale price of %j with the engine message', (salePrice) => {
    expect(issues({ salePricePerShare: salePrice })).toEqual([
      ['salePricePerShare', 'Sale price must be greater than zero']
    ])
    expect(SALE_PRICE_NOT_POSITIVE.message).toBe('Sale price must be greater than zero')
  })

  it.each(['', '2.', 'abc'])(
    'requires a sale price: %j reads Enter a sale price and no engine message',
    (salePrice) => {
      expect(issues({ salePricePerShare: salePrice })).toEqual([
        ['salePricePerShare', 'Enter a sale price']
      ])
    }
  )
})

describe('closePmccSchema — fill date', () => {
  it('rejects a fill the day before the last short was retired, naming that day', () => {
    const message = 'Fill date cannot be before the last short call was retired (2027-07-16)'
    expect(issues({ fillDate: '2027-07-15' })).toEqual([['fillDate', message]])
    expect(beforeShortRetired('2027-07-16').message).toBe(message)
  })

  it('accepts a fill on the day the last short was retired', () => {
    expect(issues({ fillDate: '2027-07-16' })).toEqual([])
  })

  it('rejects a fill before a never-covered LEAPS was bought with the LEAPS message', () => {
    const message = 'Fill date cannot be before the LEAPS was bought (2027-06-01)'
    expect(issues({ fillDate: '2027-05-31' }, LEAPS_ONLY_CTX)).toEqual([['fillDate', message]])
    expect(beforeLeapsBought('2027-06-01').message).toBe(message)
  })

  it('accepts a fill on the day a never-covered LEAPS was bought', () => {
    expect(issues({ fillDate: '2027-06-01' }, LEAPS_ONLY_CTX)).toEqual([])
  })

  it('rejects a fill the day after today as in the future', () => {
    expect(issues({ fillDate: '2027-07-20' })).toEqual([
      ['fillDate', 'Fill date cannot be in the future']
    ])
    expect(CLOSE_FILL_DATE_IN_FUTURE.message).toBe('Fill date cannot be in the future')
  })

  it('reports only the format while the fill date is mid-edit', () => {
    expect(issues({ fillDate: '2027-07' })).toEqual([['fillDate', 'Date must be YYYY-MM-DD']])
  })
})

describe('closePmccSchema — fees', () => {
  it.each(['-1', '-0.01'])('rejects fees of %j with the engine message', (fees) => {
    expect(issues({ fees })).toEqual([['fees', 'Fees cannot be negative.']])
    expect(FEES_NOT_NEGATIVE.message).toBe('Fees cannot be negative.')
  })

  it.each(['0', '', '0.65'])('accepts fees of %j — the field is optional', (fees) => {
    expect(issues({ fees })).toEqual([])
  })
})

describe('closePmccSchema — one message per field', () => {
  it('reports each broken field once, in field order', () => {
    expect(issues({ salePricePerShare: '0', fillDate: '2027-07-15', fees: '-1' })).toEqual([
      ['salePricePerShare', 'Sale price must be greater than zero'],
      ['fees', 'Fees cannot be negative.'],
      ['fillDate', 'Fill date cannot be before the last short call was retired (2027-07-16)']
    ])
  })

  it('still judges the fill date while the sale price is empty', () => {
    expect(issues({ salePricePerShare: '', fillDate: '2027-07-20' })).toEqual([
      ['salePricePerShare', 'Enter a sale price'],
      ['fillDate', 'Fill date cannot be in the future']
    ])
  })
})

describe('closePmccDefaults', () => {
  it('seeds the sale price from the mid to 2 dp, today as the fill date and $0.00 fees', () => {
    expect(closePmccDefaults({ mid: '24.1000', today: TODAY })).toEqual({
      salePricePerShare: '24.10',
      fillDate: '2027-07-19',
      fees: '0.00'
    })
  })

  it('rounds a half-cent mid up', () => {
    // ROUND_HALF_EVEN would give 24.10.
    expect(closePmccDefaults({ mid: '24.1050', today: TODAY }).salePricePerShare).toBe('24.11')
  })

  it('leaves the sale price empty with no mid', () => {
    expect(closePmccDefaults({ mid: null, today: TODAY })).toEqual({
      salePricePerShare: '',
      fillDate: '2027-07-19',
      fees: '0.00'
    })
  })
})

describe('toClosePmccPayload', () => {
  it('maps the form values to the IPC payload as numbers', () => {
    expect(
      toClosePmccPayload({ salePricePerShare: '24.10', fillDate: TODAY, fees: '0.65' }, 'pmcc-xyz')
    ).toEqual({
      positionId: 'pmcc-xyz',
      salePricePerShare: 24.1,
      fillDate: '2027-07-19',
      fees: 0.65
    })
  })

  it('sends empty fees as zero', () => {
    expect(toClosePmccPayload({ ...SALE, fees: '' }, 'pmcc-xyz').fees).toBe(0)
  })
})
