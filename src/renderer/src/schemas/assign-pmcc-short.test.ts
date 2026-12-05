// [US-111] The Record Assignment form's schema: the AC's rejections from `pmccAssignmentIssues` on
// the field that owns each, only the selected settlement's fields judged, an untyped price that
// keeps the form invalid without the positivity message, the defaults, and the payload each
// settlement sends.
import { describe, expect, it } from 'vitest'
import { XYZ_ASSIGNMENT_CONTEXT } from '../test-fixtures/pmcc-assignment'
import {
  assignPmccDefaults,
  assignPmccShortSchema,
  toAssignPmccShortPayload,
  type AssignPmccFormContext,
  type AssignPmccFormValues
} from './assign-pmcc-short'

/** XYZ: the $118 · 2027-08-20 short sold 2027-07-23, one LEAPS, judged on 2027-08-24. */
const CTX: AssignPmccFormContext = {
  openShort: XYZ_ASSIGNMENT_CONTEXT.openShort,
  leapsContracts: 1,
  lastTradeDate: '2027-07-23',
  today: '2027-08-24'
}

/** The AC's sell and cover: LEAPS at $37.20, shares at $121.40, settled 2027-08-23, no fees. */
const SELL_AND_COVER: AssignPmccFormValues = {
  settlement: 'SELL_AND_COVER',
  assignmentDate: '2027-08-20',
  settlementDate: '2027-08-23',
  salePricePerShare: '37.20',
  sharePricePerShare: '121.40',
  leapsFees: '0.00',
  shareFees: '0.00'
}

const EXERCISE: AssignPmccFormValues = { ...SELL_AND_COVER, settlement: 'EXERCISE' }
const COVER_AND_KEEP: AssignPmccFormValues = { ...SELL_AND_COVER, settlement: 'COVER_AND_KEEP' }

type Issue = { path: PropertyKey[]; message: string }

function issuesOf(values: AssignPmccFormValues, ctx: AssignPmccFormContext = CTX): Issue[] {
  const result = assignPmccShortSchema(ctx).safeParse(values)
  return result.success ? [] : result.error.issues.map(({ path, message }) => ({ path, message }))
}

describe('assignPmccShortSchema — a valid value for each settlement', () => {
  it.each([
    ['exercise', EXERCISE],
    ['sell and cover', SELL_AND_COVER],
    ['cover and keep', COVER_AND_KEEP]
  ])('passes %s', (_name, values) => {
    expect(issuesOf(values)).toEqual([])
  })
})

describe('assignPmccShortSchema — Reject invalid settlement input', () => {
  it.each<[string, Partial<AssignPmccFormValues>, Issue]>([
    [
      'assignment date 2027-07-22',
      { assignmentDate: '2027-07-22' },
      {
        path: ['assignmentDate'],
        message: 'Assignment date cannot be before the short call was sold (2027-07-23)'
      }
    ],
    [
      'assignment date 2027-08-21',
      { assignmentDate: '2027-08-21', settlementDate: '2027-08-23' },
      {
        path: ['assignmentDate'],
        message: 'Assignment date cannot be after the expiration (2027-08-20)'
      }
    ],
    [
      'assignment date 2027-08-25',
      { assignmentDate: '2027-08-25', settlementDate: '2027-08-25' },
      // Also past the expiration, and the settlement date shares the future day: each date field
      // carries its own first broken rule.
      { path: ['assignmentDate'], message: 'Assignment date cannot be in the future' }
    ],
    [
      'settlement date 2027-08-19',
      { assignmentDate: '2027-08-20', settlementDate: '2027-08-19' },
      {
        path: ['settlementDate'],
        message: 'Settlement date cannot be before the assignment date'
      }
    ],
    [
      'LEAPS sale price $0.00',
      { salePricePerShare: '0.00' },
      { path: ['salePricePerShare'], message: 'LEAPS sale price must be greater than zero' }
    ],
    [
      'share purchase price $0.00',
      { sharePricePerShare: '0.00' },
      { path: ['sharePricePerShare'], message: 'Share purchase price must be greater than zero' }
    ]
  ])('%s', (_name, patch, issue) => {
    expect(issuesOf({ ...SELL_AND_COVER, ...patch })).toContainEqual(issue)
  })

  it('the 2027-08-25 assignment names only the future, not the expiration', () => {
    const issues = issuesOf({ ...EXERCISE, assignmentDate: '2027-08-25' })
    expect(issues).toEqual([
      { path: ['assignmentDate'], message: 'Assignment date cannot be in the future' }
    ])
  })

  it('a negative fee is rejected on its own field', () => {
    expect(issuesOf({ ...SELL_AND_COVER, leapsFees: '-1' })).toEqual([
      { path: ['leapsFees'], message: 'Fees cannot be negative.' }
    ])
  })

  it('an exercise with 1 LEAPS against a 2-contract short is rejected on the settlement', () => {
    const ctx = { ...CTX, openShort: { ...CTX.openShort, contracts: 2 } }
    expect(issuesOf(EXERCISE, ctx)).toEqual([
      {
        path: ['settlement'],
        message:
          '1 LEAPS contract cannot deliver 200 shares — sell and cover, or cover from the market'
      }
    ])
    // Positive control: the other settlements deliver from the market.
    expect(issuesOf(SELL_AND_COVER, ctx)).toEqual([])
  })
})

describe('assignPmccShortSchema — only the selected settlement is judged', () => {
  it('an empty sale price does not block cover and keep', () => {
    expect(issuesOf({ ...COVER_AND_KEEP, salePricePerShare: '' })).toEqual([])
  })

  it('an exercise reads neither price nor the settlement date', () => {
    expect(
      issuesOf({
        ...EXERCISE,
        salePricePerShare: '0',
        sharePricePerShare: '',
        settlementDate: '2027-08-19',
        shareFees: '-1'
      })
    ).toEqual([])
  })

  it('cover and keep reads neither the sale price nor the LEAPS fee', () => {
    expect(issuesOf({ ...COVER_AND_KEEP, salePricePerShare: '0', leapsFees: '-1' })).toEqual([])
  })
})

describe('assignPmccShortSchema — a price not yet typed', () => {
  it('an empty sale price keeps sell and cover invalid without the positivity message', () => {
    const issues = issuesOf({ ...SELL_AND_COVER, salePricePerShare: '' })
    expect(issues).toEqual([{ path: ['salePricePerShare'], message: 'Enter a LEAPS sale price' }])
  })

  it('an empty share price keeps cover and keep invalid without the positivity message', () => {
    const issues = issuesOf({ ...COVER_AND_KEEP, sharePricePerShare: '' })
    expect(issues).toEqual([
      { path: ['sharePricePerShare'], message: 'Enter a share purchase price' }
    ])
  })

  it('an empty fee is no fee', () => {
    expect(issuesOf({ ...SELL_AND_COVER, leapsFees: '', shareFees: '' })).toEqual([])
  })

  it('an incomplete assignment date is reported as a date, and the cross-date rules wait for it', () => {
    expect(issuesOf({ ...SELL_AND_COVER, assignmentDate: '2027-08' })).toEqual([
      { path: ['assignmentDate'], message: 'Date must be YYYY-MM-DD' }
    ])
  })
})

describe('assignPmccDefaults', () => {
  it('defaults to the expiration once it has passed, the prices to the quotes to the cent and no fees', () => {
    expect(
      assignPmccDefaults({
        expiration: '2027-08-20',
        today: '2027-08-24',
        settlement: 'SELL_AND_COVER',
        mid: '37.2000',
        underlyingPrice: '121.4000'
      })
    ).toEqual({
      settlement: 'SELL_AND_COVER',
      assignmentDate: '2027-08-20',
      settlementDate: '2027-08-20',
      salePricePerShare: '37.20',
      sharePricePerShare: '121.40',
      leapsFees: '0.00',
      shareFees: '0.00'
    })
  })

  it('defaults to today while the short has not expired', () => {
    const values = assignPmccDefaults({
      expiration: '2027-08-20',
      today: '2027-08-15',
      settlement: 'EXERCISE',
      mid: null,
      underlyingPrice: null
    })
    expect(values).toMatchObject({ assignmentDate: '2027-08-15', settlementDate: '2027-08-15' })
  })

  it('defaults to the expiration on the expiration day itself', () => {
    const values = assignPmccDefaults({
      expiration: '2027-08-20',
      today: '2027-08-20',
      settlement: 'EXERCISE',
      mid: null,
      underlyingPrice: null
    })
    expect(values.assignmentDate).toBe('2027-08-20')
  })

  it('leaves a price empty without its quote, and rounds a quote half up to the cent', () => {
    const values = assignPmccDefaults({
      expiration: '2027-08-20',
      today: '2027-08-24',
      settlement: 'EXERCISE',
      mid: null,
      underlyingPrice: '121.4050'
    })
    expect(values).toMatchObject({ salePricePerShare: '', sharePricePerShare: '121.41' })
  })
})

describe('toAssignPmccShortPayload', () => {
  it('sends an exercise with its LEAPS fee and no settlement date or prices', () => {
    expect(toAssignPmccShortPayload({ ...EXERCISE, leapsFees: '0.65' }, 'pmcc-xyz')).toStrictEqual({
      positionId: 'pmcc-xyz',
      settlement: 'EXERCISE',
      assignmentDate: '2027-08-20',
      leapsFees: 0.65
    })
  })

  it('sends a sell and cover with its prices as numbers', () => {
    expect(toAssignPmccShortPayload(SELL_AND_COVER, 'pmcc-xyz')).toStrictEqual({
      positionId: 'pmcc-xyz',
      settlement: 'SELL_AND_COVER',
      assignmentDate: '2027-08-20',
      settlementDate: '2027-08-23',
      salePricePerShare: 37.2,
      sharePricePerShare: 121.4,
      leapsFees: 0,
      shareFees: 0
    })
  })

  it('sends a cover and keep with the share price and its fee only', () => {
    expect(
      toAssignPmccShortPayload({ ...COVER_AND_KEEP, shareFees: '1.00' }, 'pmcc-xyz')
    ).toStrictEqual({
      positionId: 'pmcc-xyz',
      settlement: 'COVER_AND_KEEP',
      assignmentDate: '2027-08-20',
      settlementDate: '2027-08-23',
      sharePricePerShare: 121.4,
      shareFees: 1
    })
  })

  it('sends an empty fee as 0', () => {
    expect(toAssignPmccShortPayload({ ...EXERCISE, leapsFees: '' }, 'pmcc-xyz')).toMatchObject({
      leapsFees: 0
    })
  })
})
