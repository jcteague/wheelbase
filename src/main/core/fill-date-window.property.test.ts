// [US-127] Property tests: the fill-date window — on/after the sale, on/before the expiration,
// not after today — with the expiration issue leading a fill that breaks both upper bounds.
import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import { addDays, format, parseISO } from 'date-fns'
import { ccRollFillDateIssues, fillDateWindowIssues } from './fill-date-window'
import { isoDay, orderedDays } from './test-fixtures/arbitraries'

const shiftDay = (day: string, days: number): string =>
  format(addDays(parseISO(day), days), 'yyyy-MM-dd')

const NEAR_DAYS = 3
const LEG_DAYS = 2
const MAX_DAYS_LATE = 30

/** A day within `NEAR_DAYS` of `day`, so draws land on, just before and just after each bound. */
const near = (day: string): fc.Arbitrary<string> =>
  fc.integer({ min: -NEAR_DAYS, max: NEAR_DAYS }).map((days) => shiftDay(day, days))

const WORDING = {
  beforeOpen: (openedOn: string): string => `before ${openedOn}`,
  afterExpiration: (expiration: string): string => `after ${expiration}`
}

// The open leg's two days in order; the fill and today anywhere, or close to either bound.
const windowInput = orderedDays(LEG_DAYS).chain(([openedOn, expiration]) => {
  const anyOrNearBound = fc.oneof(isoDay, near(openedOn), near(expiration))
  return fc.record({
    openLeg: fc.constant({ fillDate: openedOn, expiration }),
    fillDate: anyOrNearBound,
    today: anyOrNearBound
  })
})

describe('fillDateWindowIssues — window', () => {
  it('reports nothing iff the sale ≤ the fill ≤ the expiration and the fill ≤ today', () => {
    fc.assert(
      fc.property(windowInput, (input) => {
        const { openLeg, fillDate, today } = input
        const inWindow =
          openLeg.fillDate <= fillDate && fillDate <= openLeg.expiration && fillDate <= today
        expect(fillDateWindowIssues(input, WORDING).length === 0).toBe(inWindow)
      })
    )
  })

  it('reports every issue on the fill date', () => {
    fc.assert(
      fc.property(windowInput, (input) => {
        fillDateWindowIssues(input, WORDING).forEach((issue) =>
          expect(issue.field).toBe('fillDate')
        )
      })
    )
  })
})

describe('ccRollFillDateIssues — expiration first', () => {
  // A fill after the expiration (so after the sale), with today anywhere at all.
  const afterExpiration = fc
    .record({
      openLeg: orderedDays(LEG_DAYS).map(([fillDate, expiration]) => ({ fillDate, expiration })),
      lateBy: fc.integer({ min: 1, max: MAX_DAYS_LATE }),
      today: isoDay
    })
    .map(({ openLeg, lateBy, today }) => ({
      openLeg,
      fillDate: shiftDay(openLeg.expiration, lateBy),
      today
    }))

  it('leads with close_date_after_expiration, naming the expiration, whatever today is', () => {
    fc.assert(
      fc.property(afterExpiration, (input) => {
        expect(ccRollFillDateIssues(input)[0]).toEqual({
          field: 'fillDate',
          code: 'close_date_after_expiration',
          message: `Fill date cannot be after the call being rolled expired (${input.openLeg.expiration})`
        })
      })
    )
  })
})
