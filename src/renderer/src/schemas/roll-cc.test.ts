// [US-127] The Roll Covered Call sheet's schema: the fill date is judged against the call being
// rolled with the engine's wording, a blank date is judged as today, and an incomplete one waits.
import { describe, expect, it } from 'vitest'
import { rollCcSchema, type RollCcFormValues, type RollCcSchemaContext } from './roll-cc'

/** The $182.00 · 2027-04-16 AAPL call, sold 2027-03-22. */
const CTX: RollCcSchemaContext = {
  openCall: { fillDate: '2027-03-22', expiration: '2027-04-16' },
  today: '2027-04-10'
}

const ROLL_TO_185: RollCcFormValues = {
  new_strike: '185.00',
  new_expiration: '2027-05-21',
  cost_to_close: '1.00',
  new_premium: '2.80',
  fill_date: '2027-04-01'
}

const fillDateMessages = (ctx: RollCcSchemaContext, fill_date: string): string[] => {
  const result = rollCcSchema(ctx).safeParse({ ...ROLL_TO_185, fill_date })
  return result.success
    ? []
    : result.error.issues.filter((i) => i.path[0] === 'fill_date').map((i) => i.message)
}

describe('rollCcSchema — fill date (US-127)', () => {
  it('accepts a fill inside the call window', () => {
    expect(rollCcSchema(CTX).safeParse(ROLL_TO_185).success).toBe(true)
  })

  it('refuses a fill before the call was sold on fill_date, naming the sale date', () => {
    expect(fillDateMessages(CTX, '2027-03-21')).toEqual([
      'Fill date cannot be before the call being rolled was sold (2027-03-22)'
    ])
  })

  it('judges a blank fill date as today: refused once today is past the expiration', () => {
    expect(fillDateMessages({ ...CTX, today: '2027-04-19' }, '')).toEqual([
      'Fill date cannot be after the call being rolled expired (2027-04-16)'
    ])
  })

  it('judges a blank fill date as today: accepted while today is inside the window', () => {
    expect(fillDateMessages(CTX, '')).toEqual([])
  })

  it('does not judge an incomplete fill date yet', () => {
    expect(fillDateMessages(CTX, '2027-03')).toEqual([])
  })
})
