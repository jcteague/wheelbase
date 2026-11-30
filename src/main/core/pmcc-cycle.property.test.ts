// Property tests: [US-119] the shared PMCC cycle fold extends one contribution at a time to the
// same net as folding them all, its net is the negated sum of the contributions' dollars in any
// order, an expiry keeps the whole credit, the share of the max captured is a bounded percentage
// defined only for a winning cycle with a positive max, days held is the calendar-day difference,
// and the open cycle a short belongs to is found until that short is ended.
import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import Decimal from 'decimal.js'
import { addDays, differenceInCalendarDays, format, parseISO } from 'date-fns'
import { money4 } from '../../shared/decimal-text'
import type { PmccContribution } from './costbasis'
import type { PmccShortCallTerms } from './lifecycle'
import {
  cycleDaysHeld,
  cycleNet,
  extendCycleNet,
  findOpenCycle,
  percentOfMaxCaptured,
  retireCycle
} from './pmcc-cycle'
import {
  buildPmccTimeline,
  type PmccTimeline,
  type PmccTimelineEvent,
  type PmccTimelineInput
} from './pmcc-timeline'
import {
  contracts,
  orderedDays,
  pmccContribution,
  pmccCycleNet,
  shortCallTerms,
  signedMoney
} from './test-fixtures/arbitraries'

const shares = contracts.map((leapsContracts) => leapsContracts * 100)

/** Received − paid dollars, summed straight from the contributions' fields. */
const receivedMinusPaid = (contributions: PmccContribution[]): Decimal =>
  contributions.reduce(
    (net, { cashPerShare, contracts: count, fees }) =>
      net.minus(new Decimal(cashPerShare).times(count * 100)).minus(fees),
    new Decimal(0)
  )

/** Contributions and the same contributions in another order. */
const contributionsAndShuffle = fc
  .array(pmccContribution, { maxLength: 8 })
  .chain((list) =>
    fc.tuple(
      fc.constant(list),
      fc.shuffledSubarray(list, { minLength: list.length, maxLength: list.length })
    )
  )

const NO_CASH: PmccContribution = {
  side: 'SHORT',
  cashPerShare: '0.0000',
  contracts: 1,
  fees: '0.0000'
}

const money = (unitCount: number): string => new Decimal(unitCount).dividedBy(10_000).toFixed(4)

/** A positive max and a net from zero to that max, as 4-dp strings. */
const netWithinMax = fc
  .integer({ min: 1, max: 10_000 * 10_000 })
  .chain((max) => fc.integer({ min: 0, max }).map((net) => ({ net: money(net), max: money(max) })))

describe('cycleNet', () => {
  it('fold law: extending the net of some contributions by one more equals folding them all', () => {
    fc.assert(
      fc.property(
        fc.array(pmccContribution, { maxLength: 8 }),
        pmccContribution,
        shares,
        (list, next, n) => {
          expect(extendCycleNet(cycleNet(list, n), next, n)).toEqual(cycleNet([...list, next], n))
        }
      )
    )
  })

  it('oracle: the total is the received − paid dollars and the per-share net its quotient', () => {
    fc.assert(
      fc.property(fc.array(pmccContribution, { maxLength: 8 }), shares, (list, n) => {
        const total = receivedMinusPaid(list)
        expect(cycleNet(list, n)).toEqual({
          netPerShare: money4(total.dividedBy(n)),
          netTotal: money4(total)
        })
      })
    )
  })

  it('order independence: the net does not depend on the order of its contributions', () => {
    fc.assert(
      fc.property(contributionsAndShuffle, shares, ([list, shuffled], n) => {
        expect(cycleNet(shuffled, n)).toEqual(cycleNet(list, n))
      })
    )
  })
})

describe('retireCycle', () => {
  it('invariant: an expiry keeps the net and captures 100% of a positive max', () => {
    fc.assert(
      fc.property(
        pmccCycleNet,
        orderedDays(2),
        fc.integer({ min: 0, max: 3 }),
        ({ shares: n, net }, [openedOn, endedOn], rollCount) => {
          const retired = retireCycle({
            cycle: { number: 1, openedOn, rollCount, ...net },
            shares: n,
            outcome: 'EXPIRED',
            endedOn,
            contribution: NO_CASH
          })
          expect(retired).toEqual(
            expect.objectContaining({
              netTotal: net.netTotal,
              netPerShare: net.netPerShare,
              percentOfMax: new Decimal(net.netTotal).gt(0) ? '100.0000' : null
            })
          )
        }
      )
    )
  })
})

describe('percentOfMaxCaptured', () => {
  it('bound: a net from zero to a positive max captures 0–100%', () => {
    fc.assert(
      fc.property(netWithinMax, ({ net, max }) => {
        const percent = percentOfMaxCaptured(net, max)
        if (percent === null) expect.fail(`expected a percentage for ${net} of ${max}`)
        expect(new Decimal(percent).gte(0) && new Decimal(percent).lte(100)).toBe(true)
      })
    )
  })

  it('guard: the percentage is null exactly when the max is not positive or the net is a loss', () => {
    fc.assert(
      fc.property(signedMoney(10_000), signedMoney(10_000), (net, max) => {
        const undefinedRatio = new Decimal(max).lte(0) || new Decimal(net).lt(0)
        expect(percentOfMaxCaptured(net, max) === null).toBe(undefinedRatio)
      })
    )
  })
})

describe('cycleDaysHeld', () => {
  it('oracle: days held is the calendar-day difference from sale to end', () => {
    fc.assert(
      fc.property(orderedDays(2), ([openedOn, endedOn]) => {
        expect(cycleDaysHeld(openedOn, endedOn)).toBe(
          differenceInCalendarDays(parseISO(endedOn), parseISO(openedOn))
        )
      })
    )
  })
})

describe('findOpenCycle', () => {
  /** A LEAPS bought on `bought` that outlasts every drawn short call. */
  const leaps = (bought: string): PmccTimelineEvent => ({
    kind: 'LEAPS_OPEN',
    seq: 0,
    date: bought,
    contracts: 1,
    contract: { strike: '50.0000', expiration: '2037-01-16', pricePerShare: '30.0000' },
    contribution: { side: 'LONG', cashPerShare: '30.0000', contracts: 1, fees: '0.0000' }
  })

  const sale = (
    { strike, expiration, fillDate }: PmccShortCallTerms,
    price: string
  ): PmccTimelineEvent => ({
    kind: 'SHORT_OPEN',
    seq: 1,
    date: fillDate,
    contracts: 1,
    contract: { strike, expiration, pricePerShare: price },
    contribution: { side: 'SHORT', cashPerShare: `-${price}`, contracts: 1, fees: '0.0000' }
  })

  const timelineOf = (input: PmccTimelineInput): PmccTimeline => {
    const timeline = buildPmccTimeline(input)
    if (timeline === null) throw new Error('the history has its LEAPS')
    return timeline
  }

  const valuedAfterSale = fc.record({
    terms: shortCallTerms,
    price: fc.constantFrom('1.0000', '2.4000'),
    /** Days from the sale to the valuation date. */
    valuedAfter: fc.integer({ min: 0, max: 60 })
  })

  const dayAfter = (day: string, days: number): string =>
    format(addDays(parseISO(day), days), 'yyyy-MM-dd')

  it('guard: a short sold and not ended is found, open through its expiration and unrecorded after', () => {
    fc.assert(
      fc.property(valuedAfterSale, ({ terms, price, valuedAfter }) => {
        const valuationDate = dayAfter(terms.fillDate, valuedAfter)
        const timeline = timelineOf({
          events: [leaps(terms.fillDate), sale(terms, price)],
          valuationDate,
          closedDate: null
        })
        expect(findOpenCycle(timeline, terms)).toEqual(
          expect.objectContaining({
            number: 1,
            status: valuationDate <= terms.expiration ? 'OPEN' : 'UNRECORDED'
          })
        )
      })
    )
  })

  it('guard: once the short is ended it is no longer found', () => {
    fc.assert(
      fc.property(valuedAfterSale, ({ terms, price, valuedAfter }) => {
        const end: PmccTimelineEvent = {
          kind: 'SHORT_END',
          seq: 2,
          date: terms.expiration,
          contracts: 1,
          outcome: 'EXPIRED',
          contract: { strike: terms.strike, expiration: terms.expiration },
          pricePerShare: null,
          contribution: NO_CASH
        }
        const timeline = timelineOf({
          events: [leaps(terms.fillDate), sale(terms, price), end],
          valuationDate: dayAfter(terms.expiration, valuedAfter),
          closedDate: null
        })
        expect(findOpenCycle(timeline, terms)).toBeNull()
      })
    )
  })
})
