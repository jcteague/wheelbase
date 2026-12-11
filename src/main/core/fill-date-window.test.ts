// [US-127] The fill-date window a closing fill must sit in: on/after the open leg was sold,
// on/before it expired, and not in the future.
import { describe, expect, it } from 'vitest'
import {
  ccRollFillDateIssues,
  fillDateWindowIssues,
  type FillDateIssue,
  type FillDateWindowInput
} from './fill-date-window'

// The AAPL covered call: sold 2027-03-22, expires 2027-04-16; today is 2027-04-19.
const AAPL_CALL: FillDateWindowInput = {
  openLeg: { fillDate: '2027-03-22', expiration: '2027-04-16' },
  fillDate: '2027-03-22',
  today: '2027-04-19'
}

const BEFORE_SALE: FillDateIssue = {
  field: 'fillDate',
  code: 'close_date_before_open',
  message: 'Fill date cannot be before the call being rolled was sold (2027-03-22)'
}
const AFTER_EXPIRY: FillDateIssue = {
  field: 'fillDate',
  code: 'close_date_after_expiration',
  message: 'Fill date cannot be after the call being rolled expired (2027-04-16)'
}
const IN_FUTURE: FillDateIssue = {
  field: 'fillDate',
  code: 'cannot_be_future',
  message: 'Fill date cannot be in the future'
}

describe('ccRollFillDateIssues', () => {
  const issues = (patch: Partial<FillDateWindowInput>): FillDateIssue[] =>
    ccRollFillDateIssues({ ...AAPL_CALL, ...patch })

  it('refuses a fill the day before the call was sold, naming the sale date', () => {
    expect(issues({ fillDate: '2027-03-21' })).toEqual([BEFORE_SALE])
  })

  it('accepts a fill on the day the call was sold', () => {
    expect(issues({ fillDate: '2027-03-22' })).toEqual([])
  })

  it('accepts a fill the day after the call was sold', () => {
    expect(issues({ fillDate: '2027-03-23' })).toEqual([])
  })

  it('accepts a fill the day before the expiration', () => {
    expect(issues({ fillDate: '2027-04-15' })).toEqual([])
  })

  it('accepts a fill on the expiration day', () => {
    expect(issues({ fillDate: '2027-04-16' })).toEqual([])
  })

  it('refuses a fill the day after the expiration, naming the expiration', () => {
    expect(issues({ fillDate: '2027-04-17' })).toEqual([AFTER_EXPIRY])
  })

  it('accepts a fill on today', () => {
    expect(issues({ fillDate: '2027-04-01', today: '2027-04-01' })).toEqual([])
  })

  it('refuses a fill the day after today as in the future', () => {
    expect(issues({ fillDate: '2027-04-02', today: '2027-04-01' })).toEqual([IN_FUTURE])
  })

  it('lists the expiration issue before the future one for a fill after both', () => {
    expect(issues({ fillDate: '2027-04-19', today: '2027-04-01' })).toEqual([
      AFTER_EXPIRY,
      IN_FUTURE
    ])
  })
})

describe('fillDateWindowIssues', () => {
  const STUB_WORDING = {
    beforeOpen: (openedOn: string): string => `B ${openedOn}`,
    afterExpiration: (expiration: string): string => `A ${expiration}`
  }

  it('words the two dated issues with the caller wording and keeps the codes', () => {
    expect(fillDateWindowIssues({ ...AAPL_CALL, fillDate: '2027-03-21' }, STUB_WORDING)).toEqual([
      { field: 'fillDate', code: 'close_date_before_open', message: 'B 2027-03-22' }
    ])
    expect(fillDateWindowIssues({ ...AAPL_CALL, fillDate: '2027-04-17' }, STUB_WORDING)).toEqual([
      { field: 'fillDate', code: 'close_date_after_expiration', message: 'A 2027-04-16' }
    ])
  })

  it('keeps the shared future wording whatever the caller wording', () => {
    expect(
      fillDateWindowIssues(
        { ...AAPL_CALL, fillDate: '2027-04-02', today: '2027-04-01' },
        STUB_WORDING
      )
    ).toEqual([IN_FUTURE])
  })
})
