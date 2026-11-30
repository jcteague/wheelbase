// [US-119] The shared PMCC cycle fold: a cycle's net, days held, the share of its max credit
// captured, the open cycle a short belongs to, and what a retired cycle netted. Expected values
// are the US-109 Background literals (plans/us-119/data-model.md § 9).
import { beforeAll, describe, expect, expectTypeOf, it } from 'vitest'
import type { PmccContribution } from './costbasis'
import {
  cycleDaysHeld,
  cycleNet,
  extendCycleNet,
  findOpenCycle,
  percentOfMaxCaptured,
  retireCycle,
  type PmccRetiredCycle
} from './pmcc-cycle'
import { buildPmccTimeline, type PmccTimeline, type PmccTimelineInput } from './pmcc-timeline'
import {
  leapsOnlyInput,
  shortOpenEvent,
  withEvents,
  xyzBackground
} from './test-fixtures/pmcc-timeline-events'

const shortCash = (cashPerShare: string, fees = '0.0000', contracts = 1): PmccContribution => ({
  side: 'SHORT',
  cashPerShare,
  contracts,
  fees
})

/** Cycle 5's sale: the $114 · 2027-04-16 sold 2027-03-15 at 2.20. */
const CYCLE_5_SALE = shortCash('-2.2000')
/** Cycle 5's buyback at 0.55. */
const CYCLE_5_BUYBACK = shortCash('0.5500')
/** An expiry: no cash, no fees. */
const EXPIRY = shortCash('0.0000')

describe('cycleNet', () => {
  it('is the credit of cycle 5’s opening sale', () => {
    expect(cycleNet([CYCLE_5_SALE], 100)).toEqual({
      netPerShare: '2.2000',
      netTotal: '220.0000'
    })
  })

  it('subtracts a buyback debit', () => {
    expect(cycleNet([CYCLE_5_SALE, CYCLE_5_BUYBACK], 100)).toEqual({
      netPerShare: '1.6500',
      netTotal: '165.0000'
    })
  })

  it('subtracts a buyback’s fees', () => {
    expect(cycleNet([CYCLE_5_SALE, shortCash('0.5500', '1.0000')], 100)).toEqual({
      netPerShare: '1.6400',
      netTotal: '164.0000'
    })
  })

  it('nets cycle 2’s sale and its roll debit to the US-109 figure', () => {
    expect(cycleNet([shortCash('-1.8000'), shortCash('0.6000')], 100)).toEqual({
      netPerShare: '1.2000',
      netTotal: '120.0000'
    })
  })

  it('divides by the LEAPS shares, not the short’s own contracts', () => {
    expect(cycleNet([CYCLE_5_SALE], 200)).toEqual({ netPerShare: '1.1000', netTotal: '220.0000' })
  })

  it('rounds a per-share credit half up at the fifth decimal', () => {
    // 0.01 dollars over 200 shares is 0.00005 per share.
    expect(cycleNet([shortCash('-0.0001')], 200)).toEqual({
      netPerShare: '0.0001',
      netTotal: '0.0100'
    })
  })

  it('rounds a per-share debit half away from zero at the fifth decimal', () => {
    expect(cycleNet([shortCash('0.0001')], 200)).toEqual({
      netPerShare: '-0.0001',
      netTotal: '-0.0100'
    })
  })

  it('is zero over no contributions', () => {
    expect(cycleNet([], 100)).toEqual({ netPerShare: '0.0000', netTotal: '0.0000' })
  })
})

describe('extendCycleNet', () => {
  it('adds cycle 5’s buyback to its opening net', () => {
    expect(
      extendCycleNet({ netPerShare: '2.2000', netTotal: '220.0000' }, CYCLE_5_BUYBACK, 100)
    ).toEqual({ netPerShare: '1.6500', netTotal: '165.0000' })
  })

  it('re-divides the extended total rather than the per-share figure', () => {
    // 0.0100 + 0.0100 = 0.0200 over 300 shares is 0.0000667; summing the rounded per-share
    // 0.0000 + 0.0000 would give 0.0000.
    expect(
      extendCycleNet({ netPerShare: '0.0000', netTotal: '0.0100' }, shortCash('-0.0001'), 300)
    ).toEqual({ netPerShare: '0.0001', netTotal: '0.0200' })
  })
})

describe('cycleDaysHeld', () => {
  it('counts cycle 8’s 24 days from sale to expiration', () => {
    expect(cycleDaysHeld('2027-06-22', '2027-07-16')).toBe(24)
  })

  it('counts cycle 5’s 18 days from sale to buyback', () => {
    expect(cycleDaysHeld('2027-03-15', '2027-04-02')).toBe(18)
  })

  it('is zero for a short retired the day it was sold', () => {
    expect(cycleDaysHeld('2027-03-15', '2027-03-15')).toBe(0)
  })
})

describe('percentOfMaxCaptured', () => {
  it('is 75% for cycle 5 bought back at 0.55', () => {
    expect(percentOfMaxCaptured('165.0000', '220.0000')).toBe('75.0000')
  })

  it('is 100% when the whole credit is kept', () => {
    expect(percentOfMaxCaptured('240.0000', '240.0000')).toBe('100.0000')
  })

  it('is 0% for a cycle that nets exactly nothing', () => {
    expect(percentOfMaxCaptured('0.0000', '220.0000')).toBe('0.0000')
  })

  it('is null for a losing cycle', () => {
    expect(percentOfMaxCaptured('-90.0000', '220.0000')).toBeNull()
  })

  it('is null for a loss of the smallest amount', () => {
    expect(percentOfMaxCaptured('-0.0001', '220.0000')).toBeNull()
  })

  it('is null when the max is zero', () => {
    expect(percentOfMaxCaptured('0.0000', '0.0000')).toBeNull()
  })

  it('is null when the max is negative', () => {
    expect(percentOfMaxCaptured('5.0000', '-10.0000')).toBeNull()
  })

  it('is defined for the smallest positive max', () => {
    expect(percentOfMaxCaptured('0.0000', '0.0001')).toBe('0.0000')
  })

  it('rounds to 4 dp rather than truncating', () => {
    expect(percentOfMaxCaptured('2.0000', '3.0000')).toBe('66.6667')
  })

  it('rounds a fifth decimal of 5 half up', () => {
    // 0.0001 ÷ 200 × 100 = 0.00005.
    expect(percentOfMaxCaptured('0.0001', '200.0000')).toBe('0.0001')
  })
})

describe('retireCycle', () => {
  it('retires cycle 8 by expiration keeping its whole credit', () => {
    const retired = retireCycle({
      cycle: {
        number: 8,
        openedOn: '2027-06-22',
        netPerShare: '2.4000',
        netTotal: '240.0000',
        rollCount: 0
      },
      shares: 100,
      outcome: 'EXPIRED',
      endedOn: '2027-07-16',
      contribution: EXPIRY
    })

    expect(retired).toStrictEqual({
      number: 8,
      outcome: 'EXPIRED',
      netPerShare: '2.4000',
      netTotal: '240.0000',
      percentOfMax: '100.0000',
      rollCount: 0,
      daysHeld: 24,
      endedOn: '2027-07-16'
    })
    expectTypeOf(retired).toEqualTypeOf<PmccRetiredCycle<'EXPIRED'>>()
  })

  const cycle5 = {
    number: 5,
    openedOn: '2027-03-15',
    netPerShare: '2.2000',
    netTotal: '220.0000',
    rollCount: 0
  }

  it('retires cycle 5 bought back at 0.55 with 75% of its max captured', () => {
    expect(
      retireCycle({
        cycle: cycle5,
        shares: 100,
        outcome: 'CLOSED',
        endedOn: '2027-04-02',
        contribution: CYCLE_5_BUYBACK
      })
    ).toStrictEqual({
      number: 5,
      outcome: 'CLOSED',
      netPerShare: '1.6500',
      netTotal: '165.0000',
      percentOfMax: '75.0000',
      rollCount: 0,
      daysHeld: 18,
      endedOn: '2027-04-02'
    })
  })

  it('retires cycle 5 bought back at 3.10 as a loss with no percentage', () => {
    expect(
      retireCycle({
        cycle: cycle5,
        shares: 100,
        outcome: 'CLOSED',
        endedOn: '2027-04-02',
        contribution: shortCash('3.1000')
      })
    ).toStrictEqual({
      number: 5,
      outcome: 'CLOSED',
      netPerShare: '-0.9000',
      netTotal: '-90.0000',
      percentOfMax: null,
      rollCount: 0,
      daysHeld: 18,
      endedOn: '2027-04-02'
    })
  })

  it('retires rolled cycle 2 bought back at 0.30, keeping its roll count', () => {
    expect(
      retireCycle({
        cycle: {
          number: 2,
          openedOn: '2026-10-23',
          netPerShare: '1.2000',
          netTotal: '120.0000',
          rollCount: 1
        },
        shares: 100,
        outcome: 'CLOSED',
        endedOn: '2026-11-30',
        contribution: shortCash('0.3000')
      })
    ).toStrictEqual({
      number: 2,
      outcome: 'CLOSED',
      netPerShare: '0.9000',
      netTotal: '90.0000',
      percentOfMax: '75.0000',
      rollCount: 1,
      daysHeld: 38,
      endedOn: '2026-11-30'
    })
  })
})

describe('findOpenCycle', () => {
  /** The Background with nothing after cycle 8's sale and the LEAPS roll, valued 2027-07-19. */
  const atCycle8Open = (): PmccTimelineInput => {
    const background = xyzBackground({ valuationDate: '2027-07-19' })
    return { ...background, events: background.events.filter((event) => event.seq < 18) }
  }

  const timelineOf = (input: PmccTimelineInput): PmccTimeline => {
    const timeline = buildPmccTimeline(input)
    if (timeline === null) throw new Error('expected a timeline: the history has no LEAPS')
    return timeline
  }

  let cut: PmccTimeline
  let full: PmccTimeline

  beforeAll(() => {
    cut = timelineOf(atCycle8Open())
    full = timelineOf(xyzBackground())
  })

  const CYCLE_8_SHORT = { strike: '112.0000', expiration: '2027-07-16' }

  it('finds cycle 8 unrecorded past its expiration on the cut Background', () => {
    expect(findOpenCycle(cut, CYCLE_8_SHORT)).toEqual(
      expect.objectContaining({
        number: 8,
        status: 'UNRECORDED',
        expiredOn: '2027-07-16',
        netTotal: '240.0000'
      })
    )
  })

  it('compares the strike as money, not as text', () => {
    expect(findOpenCycle(cut, { strike: '112', expiration: '2027-07-16' })).toEqual(
      expect.objectContaining({ number: 8 })
    )
  })

  it('finds open cycle 9 on the full Background', () => {
    expect(findOpenCycle(full, { strike: '118.0000', expiration: '2027-08-20' })).toEqual(
      expect.objectContaining({ number: 9, status: 'OPEN' })
    )
  })

  it('does not return cycle 8 once its expiration is recorded', () => {
    expect(findOpenCycle(full, CYCLE_8_SHORT)).toBeNull()
  })

  it('needs the expiration to match as well as the strike', () => {
    expect(findOpenCycle(full, { strike: '118.0000', expiration: '2027-08-27' })).toBeNull()
  })

  it('needs the strike to match as well as the expiration', () => {
    expect(findOpenCycle(full, { strike: '120.0000', expiration: '2027-08-20' })).toBeNull()
  })

  it('picks the later of two open cycles holding the same contract, as the timeline ends it', () => {
    const twice = withEvents(
      leapsOnlyInput('2027-07-01'),
      shortOpenEvent(1, '2027-06-10'),
      shortOpenEvent(2, '2027-06-20')
    )
    expect(
      findOpenCycle(timelineOf(twice), { strike: '118.0000', expiration: '2027-07-16' })
    ).toEqual(expect.objectContaining({ number: 2, status: 'OPEN', openedOn: '2027-06-20' }))
  })
})
