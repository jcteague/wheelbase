// Property tests: the shared coverage comparator — a PMCC short call must expire strictly
// before its LEAPS — and the cross-leg rule that reports it.
import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import Decimal from 'decimal.js'
import { addDays, format, isAfter, isBefore, max, parseISO } from 'date-fns'
import {
  pmccCrossLegIssues,
  pmccFillDateFloor,
  pmccLeapsCloseIssues,
  pmccLeapsRollIssues,
  pmccShortCloseIssues,
  pmccShortRollIssues,
  pmccSubsequentShortIssues,
  SHORT_NOT_BEFORE_LONG,
  shortExpiresBeforeLeaps,
  shortStrikeAboveLeaps,
  type PmccCrossLegValues,
  type PmccIssue,
  type PmccLeapsCloseField,
  type PmccLeapsCloseValues,
  type PmccSubsequentShortContext,
  type PmccSubsequentShortField,
  type PmccSubsequentShortInput,
  type PmccSubsequentShortValues
} from './pmcc-rules'
import {
  isoDay,
  nonNegativeMoney,
  nonPositiveMoney,
  positiveMoney,
  strictlyOrderedDays
} from './test-fixtures/arbitraries'

// Before every `isoDay` (2020+), so no generated expiration is expired or on/before its fill.
const REFERENCE_DATE = '2019-12-31'

const leg = (strike: string, fillPrice: string, expiration: string): PmccCrossLegValues => ({
  strike,
  expiration,
  fillPrice,
  fillDate: REFERENCE_DATE
})

describe('shortExpiresBeforeLeaps', () => {
  it('holds exactly when the short expiration is the earlier calendar day', () => {
    fc.assert(
      fc.property(isoDay, isoDay, (short, long) => {
        const earlier = new Date(`${short}T00:00:00Z`) < new Date(`${long}T00:00:00Z`)
        expect(shortExpiresBeforeLeaps(short, long)).toBe(earlier)
      })
    )
  })

  it('always rejects equal expiration dates', () => {
    fc.assert(
      fc.property(isoDay, (expiration) => {
        expect(shortExpiresBeforeLeaps(expiration, expiration)).toBe(false)
      })
    )
  })
})

describe('pmccCrossLegIssues — coverage rule', () => {
  it('reports short_not_before_long iff the short call does not expire before the LEAPS', () => {
    fc.assert(
      fc.property(isoDay, isoDay, (shortExpiration, longExpiration) => {
        const issues = pmccCrossLegIssues({
          long: leg('80', '25.00', longExpiration),
          short: leg('110', '2.00', shortExpiration),
          referenceDate: REFERENCE_DATE
        })
        const reported = issues.some(({ code }) => code === SHORT_NOT_BEFORE_LONG.code)
        const onOrAfter =
          new Date(`${shortExpiration}T00:00:00Z`) >= new Date(`${longExpiration}T00:00:00Z`)
        expect(reported).toBe(onOrAfter)
      })
    )
  })
})

// [US-105] The strike-ordering predicate shared by the entry rule and the LEAPS roll.
describe('shortStrikeAboveLeaps', () => {
  // Two distinct strikes, built apart by a positive gap rather than filtered for inequality.
  const strikePair = fc
    .tuple(positiveMoney(), positiveMoney(100))
    .map(([lower, gap]) => ({ lower, higher: new Decimal(lower).plus(gap).toFixed(4) }))

  it('holds when the LEAPS strike sits a positive gap below the short strike', () => {
    fc.assert(
      fc.property(strikePair, ({ lower, higher }) => {
        expect(shortStrikeAboveLeaps(higher, lower)).toBe(true)
      })
    )
  })

  it('is antisymmetric: for distinct strikes exactly one order holds', () => {
    fc.assert(
      fc.property(strikePair, ({ lower, higher }) => {
        expect(shortStrikeAboveLeaps(lower, higher)).toBe(false)
        expect(shortStrikeAboveLeaps(higher, lower)).not.toBe(shortStrikeAboveLeaps(lower, higher))
      })
    )
  })

  it('is irreflexive, however the equal strikes are formatted', () => {
    fc.assert(
      fc.property(positiveMoney(), (strike) => {
        // '112.0000' and its trimmed form '112' are the same strike.
        const trimmed = new Decimal(strike).toString()
        expect(shortStrikeAboveLeaps(strike, strike)).toBe(false)
        expect(shortStrikeAboveLeaps(strike, trimmed)).toBe(false)
        expect(shortStrikeAboveLeaps(trimmed, strike)).toBe(false)
      })
    )
  })
})

describe('pmccCrossLegIssues — strike-ordering rule', () => {
  it('reports strike_not_above_long iff the short strike is not above the LEAPS strike', () => {
    fc.assert(
      fc.property(positiveMoney(), positiveMoney(), (shortStrike, longStrike) => {
        // Debit and expirations fixed valid, so only the strike rule can fire.
        const issues = pmccCrossLegIssues({
          long: leg(longStrike, '25.00', '2099-01-16'),
          short: leg(shortStrike, '2.00', '2098-12-18'),
          referenceDate: REFERENCE_DATE
        })
        const reported = issues.some(({ code }) => code === 'strike_not_above_long')
        expect(reported).toBe(new Decimal(shortStrike).lte(longStrike))
      })
    )
  })
})

describe('pmccShortRollIssues — fill-after-expiration rule', () => {
  it('reports close_date_after_expiration iff the roll fills after the open short expires', () => {
    fc.assert(
      fc.property(isoDay, isoDay, (fillDate, expiration) => {
        // Opened before every generated day, with the replacement undecided, so only this
        // rule can fire.
        const issues = pmccShortRollIssues({
          openShort: { strike: '100', expiration, fillDate: REFERENCE_DATE },
          leapsExpiration: '2099-01-01',
          fillDate,
          newStrike: undefined,
          newExpiration: undefined
        })
        const after = new Date(`${fillDate}T00:00:00Z`) > new Date(`${expiration}T00:00:00Z`)
        expect(issues.map(({ code }) => code)).toEqual(after ? ['close_date_after_expiration'] : [])
      })
    )
  })
})

describe('pmccShortRollIssues — no-change rule', () => {
  // Strictly ordered: open fill < roll fill < current expiration < later expiration < LEAPS, so
  // every date rule holds and only the no-change rule can fire.
  const roll = fc.record({
    days: strictlyOrderedDays(5),
    currentStrike: positiveMoney(500),
    otherStrike: positiveMoney(500),
    sameStrike: fc.boolean(),
    sameExpiration: fc.boolean()
  })

  it('reports no_change iff the strike and the expiration both equal the open short', () => {
    fc.assert(
      fc.property(roll, ({ days, currentStrike, otherStrike, sameStrike, sameExpiration }) => {
        const [openFill, rollFill, currentExpiration, laterExpiration, leapsExpiration] = days
        // The same strike re-spelled without trailing zeros, so equality must be numeric.
        const newStrike = sameStrike ? new Decimal(currentStrike).toString() : otherStrike
        const newExpiration = sameExpiration ? currentExpiration : laterExpiration
        const issues = pmccShortRollIssues({
          openShort: { strike: currentStrike, expiration: currentExpiration, fillDate: openFill },
          leapsExpiration,
          fillDate: rollFill,
          newStrike,
          newExpiration
        })
        const unchanged =
          Number(newStrike) === Number(currentStrike) && newExpiration === currentExpiration
        expect(issues.map(({ code }) => code)).toEqual(unchanged ? ['no_change'] : [])
      })
    )
  })
})

// [US-105] The LEAPS roll's date rules: a roll can neither precede the position's last recorded
// event (which is never before the LEAPS it sells) nor leave an already-expired replacement as
// the open LEAPS.
describe('pmccLeapsRollIssues — before-last-event rule', () => {
  it('reports before_last_event whenever the roll fills strictly before the last recorded event', () => {
    fc.assert(
      fc.property(
        strictlyOrderedDays(2),
        isoDay,
        isoDay,
        positiveMoney(),
        positiveMoney(),
        fc.option(fc.record({ strike: positiveMoney(), expiration: isoDay }), { nil: null }),
        (
          [fillDate, lastEventDate],
          leapsExpiration,
          newExpiration,
          leapsStrike,
          newStrike,
          openShort
        ) => {
          const issues = pmccLeapsRollIssues({
            currentLeaps: { strike: leapsStrike, expiration: leapsExpiration },
            openShort,
            lastEventDate,
            fillDate,
            newStrike,
            newExpiration
          })
          expect(issues).toContainEqual(
            expect.objectContaining({ field: 'fillDate', code: 'before_last_event' })
          )
        }
      )
    )
  })
})

describe('pmccLeapsRollIssues — replacement-expiry rule', () => {
  it('with no short open, reports expiration_not_after_fill iff the replacement expires on or before the fill', () => {
    fc.assert(
      fc.property(isoDay, isoDay, positiveMoney(), (fillDate, newExpiration, newStrike) => {
        // The LEAPS was filled before and expires after every generated day, so only this
        // rule can fire.
        const issues = pmccLeapsRollIssues({
          currentLeaps: { strike: '80', expiration: '2099-01-01' },
          openShort: null,
          lastEventDate: REFERENCE_DATE,
          fillDate,
          newStrike,
          newExpiration
        })
        const onOrBefore =
          new Date(`${newExpiration}T00:00:00Z`) <= new Date(`${fillDate}T00:00:00Z`)
        expect(issues.map(({ code }) => code)).toEqual(
          onOrBefore ? ['expiration_not_after_fill'] : []
        )
      })
    )
  })
})

// [US-115] Selling a subsequent short call against an open LEAPS.

const shiftDay = (day: string, days: number): string =>
  format(addDays(parseISO(day), days), 'yyyy-MM-dd')

/** A sale with every value decided, so the oracle reads them without guards. */
type DecidedSale = PmccSubsequentShortContext & {
  short: { [K in keyof PmccSubsequentShortValues]: NonNullable<PmccSubsequentShortValues[K]> }
}

// Each date sits a few days either side of the date it is judged against, and contracts and
// strike sit near the LEAPS', so every rule holds in most draws and breaks in some.
const subsequentSale: fc.Arbitrary<DecidedSale> = fc
  .record({
    today: isoDay,
    fillBack: fc.integer({ min: -2, max: 10 }),
    previousBeforeFill: fc.option(fc.integer({ min: -3, max: 10 }), { nil: null }),
    leapsFillBeforeFill: fc.integer({ min: -3, max: 10 }),
    expirationAhead: fc.integer({ min: -3, max: 40 }),
    leapsAfterShort: fc.integer({ min: -3, max: 300 }),
    leapsContracts: fc.integer({ min: 1, max: 5 }),
    extraContracts: fc.integer({ min: -3, max: 1 }),
    leapsStrike: positiveMoney(200),
    strikeGap: fc.oneof(
      { arbitrary: positiveMoney(50), weight: 3 },
      { arbitrary: nonPositiveMoney(50), weight: 1 }
    )
  })
  .map((draw) => {
    const fillDate = shiftDay(draw.today, -draw.fillBack)
    const expiration = shiftDay(draw.today, draw.expirationAhead)
    return {
      leaps: {
        strike: draw.leapsStrike,
        expiration: shiftDay(expiration, draw.leapsAfterShort),
        contracts: draw.leapsContracts,
        fillDate: shiftDay(fillDate, -draw.leapsFillBeforeFill)
      },
      previousShortRetiredOn:
        draw.previousBeforeFill === null ? null : shiftDay(fillDate, -draw.previousBeforeFill),
      today: draw.today,
      short: {
        strike: new Decimal(draw.leapsStrike).plus(draw.strikeGap).toFixed(4),
        expiration,
        contracts: Math.max(1, draw.leapsContracts + draw.extraContracts),
        fillDate
      }
    }
  })

const FLOOR_CODES = ['before_previous_short', 'long_after_short']
const floorIssues = (input: PmccSubsequentShortInput): PmccIssue<PmccSubsequentShortField>[] =>
  pmccSubsequentShortIssues(input).filter(
    ({ field, code }) => field === 'fillDate' && FLOOR_CODES.includes(code)
  )

describe('pmccSubsequentShortIssues — agreement', () => {
  it('reports nothing iff every subsequent-short rule holds by an independent oracle', () => {
    fc.assert(
      fc.property(subsequentSale, (input) => {
        const { leaps, previousShortRetiredOn, today, short } = input
        const fill = parseISO(short.fillDate)
        const expiration = parseISO(short.expiration)
        const floor = max(
          [leaps.fillDate, previousShortRetiredOn]
            .filter((day): day is string => day !== null)
            .map((day) => parseISO(day))
        )
        const valid =
          short.contracts <= leaps.contracts &&
          !isAfter(fill, parseISO(today)) &&
          !isBefore(fill, floor) &&
          !isBefore(expiration, parseISO(today)) &&
          isAfter(expiration, fill) &&
          shortExpiresBeforeLeaps(short.expiration, leaps.expiration) &&
          shortStrikeAboveLeaps(short.strike, leaps.strike)
        expect(pmccSubsequentShortIssues(input).length === 0).toBe(valid)
      })
    )
  })
})

describe('pmccSubsequentShortIssues — one floor', () => {
  it('reports at most one fill-date floor issue', () => {
    fc.assert(
      fc.property(subsequentSale, (input) => {
        expect(floorIssues(input).length).toBeLessThanOrEqual(1)
      })
    )
  })

  it('clears the floor once the fill moves to the date a before_previous_short message names', () => {
    // The fill is before the previous short's retirement, which is on or after the LEAPS fill.
    const beforePrevious = fc
      .record({
        sale: subsequentSale,
        retiredOn: isoDay,
        fillBefore: fc.integer({ min: 1, max: 30 }),
        leapsFillBefore: fc.integer({ min: 0, max: 30 })
      })
      .map(({ sale, retiredOn, fillBefore, leapsFillBefore }) => ({
        ...sale,
        previousShortRetiredOn: retiredOn,
        leaps: { ...sale.leaps, fillDate: shiftDay(retiredOn, -leapsFillBefore) },
        short: { ...sale.short, fillDate: shiftDay(retiredOn, -fillBefore) }
      }))

    fc.assert(
      fc.property(beforePrevious, (input) => {
        const [issue] = floorIssues(input)
        expect(issue.code).toBe('before_previous_short')
        const named = /\((\d{4}-\d{2}-\d{2})\)\.$/.exec(issue.message)?.[1]
        expect(named).toBe(input.previousShortRetiredOn)
        expect(floorIssues({ ...input, short: { ...input.short, fillDate: named } })).toEqual([])
      })
    )
  })
})

describe('pmccSubsequentShortIssues — fields', () => {
  // A Record, so adding a field to the union without listing it here is a type error.
  const FIELDS: Record<PmccSubsequentShortField, true> = {
    contracts: true,
    fillDate: true,
    expiration: true,
    strike: true
  }

  it('reports every issue on a field of PmccSubsequentShortField', () => {
    fc.assert(
      fc.property(subsequentSale, (input) => {
        pmccSubsequentShortIssues(input).forEach(({ field }) => {
          expect(Object.keys(FIELDS)).toContain(field)
        })
      })
    )
  })
})

describe('pmccFillDateFloor', () => {
  // A tie is drawn deliberately: independent days almost never coincide.
  const floors = fc
    .tuple(fc.option(isoDay, { nil: null }), isoDay, fc.boolean())
    .map(([previous, leapsFillDate, tie]) => ({
      previousShortRetiredOn: tie && previous !== null ? leapsFillDate : previous,
      leapsFillDate
    }))

  it('binds on the later date, and on the previous short when it is not before the LEAPS fill', () => {
    fc.assert(
      fc.property(floors, ({ previousShortRetiredOn, leapsFillDate }) => {
        const leaps = parseISO(leapsFillDate)
        const later =
          previousShortRetiredOn === null ? leaps : max([parseISO(previousShortRetiredOn), leaps])
        const previousBinds =
          previousShortRetiredOn !== null && !isBefore(parseISO(previousShortRetiredOn), leaps)
        expect(pmccFillDateFloor({ previousShortRetiredOn, leapsFillDate })).toEqual({
          kind: previousBinds ? 'previousShort' : 'leaps',
          date: format(later, 'yyyy-MM-dd')
        })
      })
    )
  })
})

// [US-119] Close Short Early: the fill must sit between the sale and the earlier of the
// expiration and today.

// The short expires after it was sold; today and the fill each fall a few days either side of
// the window, so every rule holds in most draws and breaks in some.
const shortClose = fc
  .record({
    soldOn: isoDay,
    life: fc.integer({ min: 1, max: 60 }),
    todayAfterSale: fc.integer({ min: 0, max: 90 }),
    fillAfterSale: fc.integer({ min: -5, max: 95 })
  })
  .map(({ soldOn, life, todayAfterSale, fillAfterSale }) => ({
    openShort: { fillDate: soldOn, expiration: shiftDay(soldOn, life) },
    today: shiftDay(soldOn, todayAfterSale),
    fillDate: shiftDay(soldOn, fillAfterSale)
  }))

describe('pmccShortCloseIssues — window', () => {
  it('reports nothing iff the sale ≤ the fill ≤ the earlier of the expiration and today', () => {
    fc.assert(
      fc.property(shortClose, (input) => {
        const fill = parseISO(input.fillDate)
        const inWindow =
          !isBefore(fill, parseISO(input.openShort.fillDate)) &&
          !isAfter(fill, parseISO(input.openShort.expiration)) &&
          !isAfter(fill, parseISO(input.today))
        expect(pmccShortCloseIssues(input).length === 0).toBe(inWindow)
      })
    )
  })
})

describe('pmccShortCloseIssues — expiration first', () => {
  // A fill after the expiration (so after the sale), with today anywhere at all.
  const afterExpiration = fc
    .record({
      soldOn: isoDay,
      life: fc.integer({ min: 1, max: 60 }),
      lateBy: fc.integer({ min: 1, max: 30 }),
      today: isoDay
    })
    .map(({ soldOn, life, lateBy, today }) => {
      const expiration = shiftDay(soldOn, life)
      return {
        openShort: { fillDate: soldOn, expiration },
        fillDate: shiftDay(expiration, lateBy),
        today
      }
    })

  it('leads with close_date_after_expiration, naming the expiration, whatever today is', () => {
    fc.assert(
      fc.property(afterExpiration, (input) => {
        expect(pmccShortCloseIssues(input)[0]).toEqual({
          field: 'fillDate',
          code: 'close_date_after_expiration',
          message: `Fill date cannot be after the expiration (${input.openShort.expiration})`
        })
      })
    )
  })
})

// [US-120] Selling the LEAPS: price > 0, fees ≥ 0 and floor ≤ fill ≤ today.

/** A sale with every value decided, so the oracle reads them without guards. */
type DecidedLeapsClose = PmccLeapsCloseValues & {
  [K in PmccLeapsCloseField]: NonNullable<PmccLeapsCloseValues[K]>
}

// The floor sits a few days either side of today and the fill a few days either side of the
// floor, and price and fees are mostly valid, so every rule holds in most draws and breaks in some.
const leapsClose: fc.Arbitrary<DecidedLeapsClose> = fc
  .record({
    today: isoDay,
    floorBack: fc.integer({ min: -2, max: 10 }),
    fillAfterFloor: fc.integer({ min: -3, max: 12 }),
    kind: fc.constantFrom('previousShort' as const, 'leaps' as const),
    salePricePerShare: fc.oneof(
      { arbitrary: positiveMoney(100), weight: 3 },
      { arbitrary: nonPositiveMoney(100), weight: 1 }
    ),
    fees: fc.oneof(
      { arbitrary: nonNegativeMoney(10), weight: 3 },
      { arbitrary: nonPositiveMoney(10), weight: 1 }
    )
  })
  .map(({ today, floorBack, fillAfterFloor, kind, salePricePerShare, fees }) => {
    const floorDate = shiftDay(today, -floorBack)
    return {
      salePricePerShare,
      fees,
      fillDate: shiftDay(floorDate, fillAfterFloor),
      floor: { kind, date: floorDate },
      today
    }
  })

describe('pmccLeapsCloseIssues — agreement', () => {
  it('reports nothing iff price > 0, fees ≥ 0 and floor ≤ fill ≤ today by an independent oracle', () => {
    fc.assert(
      fc.property(leapsClose, (values) => {
        const fill = parseISO(values.fillDate)
        const valid =
          new Decimal(values.salePricePerShare).gt(0) &&
          new Decimal(values.fees).gte(0) &&
          !isBefore(fill, parseISO(values.floor.date)) &&
          !isAfter(fill, parseISO(values.today))
        expect(pmccLeapsCloseIssues(values).length === 0).toBe(valid)
      })
    )
  })
})

describe('pmccLeapsCloseIssues — undecided values', () => {
  it('drops exactly the undecided field’s issues and adds none', () => {
    const field = fc.constantFrom<PmccLeapsCloseField>('salePricePerShare', 'fees', 'fillDate')
    fc.assert(
      fc.property(leapsClose, field, (values, undecided) => {
        const decided = pmccLeapsCloseIssues(values)
        expect(pmccLeapsCloseIssues({ ...values, [undecided]: undefined })).toEqual(
          decided.filter((issue) => issue.field !== undecided)
        )
      })
    )
  })
})

describe('pmccLeapsCloseIssues — floor message', () => {
  it('reports a fill before the floor once, with the code of the binding floor and naming its date', () => {
    const beforeFloor = fc
      .record({ close: leapsClose, earlyBy: fc.integer({ min: 1, max: 30 }) })
      .map(({ close, earlyBy }) => ({ ...close, fillDate: shiftDay(close.floor.date, -earlyBy) }))
    fc.assert(
      fc.property(beforeFloor, (values) => {
        const floorIssues = pmccLeapsCloseIssues(values).filter(
          ({ code }) => code === 'before_short_retired' || code === 'before_leaps_open'
        )
        expect(floorIssues).toHaveLength(1)
        const [issue] = floorIssues
        expect(issue.field).toBe('fillDate')
        expect(issue.code).toBe(
          values.floor.kind === 'previousShort' ? 'before_short_retired' : 'before_leaps_open'
        )
        expect(issue.message.endsWith(`(${values.floor.date})`)).toBe(true)
      })
    )
  })
})
