// [US-119] The Close Short Early form's schema: defaults, the AC's invalid-entry rows with their
// exact messages on the right fields, one message per field, and the IPC payload mapping.
import { describe, expect, it } from 'vitest'
import {
  closePmccShortSchema,
  EMPTY_CLOSE_PMCC_SHORT_DEFAULTS,
  toClosePmccShortPayload,
  type ClosePmccShortFormContext,
  type ClosePmccShortFormValues
} from './close-pmcc-short'

const TODAY = '2027-04-02'

/** `atCycle5Open`: the $114 · 2027-04-16 call sold 2027-03-15, bought back on 2027-04-02. */
const CTX: ClosePmccShortFormContext = {
  openShort: { fillDate: '2027-03-15', expiration: '2027-04-16' },
  today: TODAY
}

/** AC: bought back at $0.55 on 2027-04-02, no fees. */
const BUYBACK: ClosePmccShortFormValues = {
  costToClosePerContract: '0.55',
  fillDate: TODAY,
  fees: '0.00'
}

/** Every issue as `[path, message]`, in the order the schema reports them. */
function issues(
  patch: Partial<ClosePmccShortFormValues>,
  ctx: ClosePmccShortFormContext = CTX
): [string, string][] {
  const result = closePmccShortSchema(ctx).safeParse({ ...BUYBACK, ...patch })
  if (result.success) return []
  return result.error.issues.map((issue) => [issue.path.join('.'), issue.message])
}

describe('EMPTY_CLOSE_PMCC_SHORT_DEFAULTS', () => {
  it('starts with no cost, the passed today as the fill date and no fees', () => {
    expect(EMPTY_CLOSE_PMCC_SHORT_DEFAULTS(TODAY)).toEqual({
      costToClosePerContract: '',
      fillDate: '2027-04-02',
      fees: '0.00'
    })
  })
})

describe('closePmccShortSchema — cost to close', () => {
  it('accepts the $0.55 buyback on today', () => {
    expect(issues({})).toEqual([])
  })

  it('accepts a $3.10 buyback above the $2.20 credit — a losing cycle is not an error', () => {
    expect(issues({ costToClosePerContract: '3.10' })).toEqual([])
  })

  it('accepts the smallest positive cost, $0.01', () => {
    expect(issues({ costToClosePerContract: '0.01' })).toEqual([])
  })

  it.each(['', '0'])('rejects a cost of %j as not greater than zero', (cost) => {
    expect(issues({ costToClosePerContract: cost })).toEqual([
      ['costToClosePerContract', 'Cost to close must be greater than zero']
    ])
  })
})

describe('closePmccShortSchema — fill date', () => {
  it('rejects a fill the day before the short was sold, naming the sale date', () => {
    expect(issues({ fillDate: '2027-03-14' })).toEqual([
      ['fillDate', 'Fill date cannot be before the short call was sold (2027-03-15)']
    ])
  })

  it('accepts a fill on the day the short was sold', () => {
    expect(issues({ fillDate: '2027-03-15' })).toEqual([])
  })

  it('rejects a fill the day after the expiration with only the expiration message', () => {
    // 2027-04-17 is also after today; the expiration rule leads, as the engine throws it.
    expect(issues({ fillDate: '2027-04-17' })).toEqual([
      ['fillDate', 'Fill date cannot be after the expiration (2027-04-16)']
    ])
  })

  it('accepts a fill on the expiration once today has passed it', () => {
    expect(issues({ fillDate: '2027-04-16' }, { ...CTX, today: '2027-04-20' })).toEqual([])
  })

  it('rejects a fill the day after today as in the future', () => {
    expect(issues({ fillDate: '2027-04-03' })).toEqual([
      ['fillDate', 'Fill date cannot be in the future']
    ])
  })

  it('reports only the format while the fill date is mid-edit', () => {
    expect(issues({ fillDate: '2027-04' })).toEqual([['fillDate', 'Date must be YYYY-MM-DD']])
  })
})

describe('closePmccShortSchema — fees', () => {
  it('rejects negative fees with the engine message', () => {
    expect(issues({ fees: '-1' })).toEqual([['fees', 'Fees cannot be negative.']])
  })

  it.each(['0', ''])('accepts fees of %j — the field is optional', (fees) => {
    expect(issues({ fees })).toEqual([])
  })
})

describe('toClosePmccShortPayload', () => {
  it('maps the form values to the IPC payload as numbers', () => {
    expect(toClosePmccShortPayload('pmcc-xyz', { ...BUYBACK, fees: '1.25' })).toEqual({
      positionId: 'pmcc-xyz',
      costToClosePerContract: 0.55,
      fillDate: '2027-04-02',
      fees: 1.25
    })
  })

  it('sends empty fees as zero', () => {
    expect(toClosePmccShortPayload('pmcc-xyz', { ...BUYBACK, fees: '' }).fees).toBe(0)
  })
})
