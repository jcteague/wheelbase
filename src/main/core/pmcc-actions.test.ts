// [US-118] The PMCC header action map: which actions a PMCC offers in each state, in one order.
import { describe, expect, expectTypeOf, it } from 'vitest'
import { pmccActionsFor, pmccShortState, type PmccActionId } from './pmcc-actions'

describe('pmccActionsFor — an open PMCC', () => {
  it('with an open short offers roll, close early, record assignment, then roll LEAPS', () => {
    expect(pmccActionsFor({ phase: 'PMCC_OPEN', short: 'OPEN' })).toEqual([
      'rollShort',
      'closeShortEarly',
      'recordAssignment',
      'rollLeaps'
    ])
  })

  it('with an expired short offers record expiration, record assignment, then roll LEAPS', () => {
    expect(pmccActionsFor({ phase: 'PMCC_OPEN', short: 'EXPIRED' })).toEqual([
      'recordExpiration',
      'recordAssignment',
      'rollLeaps'
    ])
  })

  it('with no short offers sell short, roll LEAPS, then close position', () => {
    expect(pmccActionsFor({ phase: 'PMCC_OPEN', short: 'NONE' })).toEqual([
      'sellShort',
      'rollLeaps',
      'closePosition'
    ])
  })
})

describe('pmccActionsFor — any other phase', () => {
  it.each([
    ['PMCC_CLOSED', 'OPEN'],
    ['PMCC_CLOSED', 'NONE'],
    ['PMCC_ASSIGNED', 'NONE'],
    ['CC_OPEN', 'OPEN']
  ] as const)('%s with short %s offers nothing', (phase, short) => {
    expect(pmccActionsFor({ phase, short })).toEqual([])
  })
})

describe('pmccShortState', () => {
  it('is NONE with no open short', () => {
    expect(pmccShortState(null, '2027-07-19')).toBe('NONE')
  })

  it.each([
    ['2027-08-13', 'OPEN'],
    ['2027-08-19', 'OPEN'],
    ['2027-08-20', 'OPEN'],
    ['2027-08-21', 'EXPIRED'],
    ['2027-08-23', 'EXPIRED']
  ] as const)('a short expiring 2027-08-20, valued %s, is %s', (valuationDate, expected) => {
    expect(pmccShortState({ expiration: '2027-08-20' }, valuationDate)).toBe(expected)
  })
})

describe('PmccActionId', () => {
  it('is exactly the seven PMCC actions — no wheel action', () => {
    expectTypeOf<PmccActionId>().toEqualTypeOf<
      | 'sellShort'
      | 'recordExpiration'
      | 'rollShort'
      | 'closeShortEarly'
      | 'recordAssignment'
      | 'rollLeaps'
      | 'closePosition'
    >()
  })
})
