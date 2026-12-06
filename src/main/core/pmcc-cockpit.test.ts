// [US-118] The PMCC cockpit's two lanes: each lane's status, tone and one-sentence reason from
// plain values, walked through an ordered registry, plus the hero's worse-tone pick and the
// current uncovered stretch. Every expected value is a literal from plans/us-118/data-model.md.
import { describe, expect, it } from 'vitest'
import {
  CLOSED_LANE,
  LEAPS_LANE_RULES,
  SHORT_LANE_RULES,
  currentUncoveredDays,
  isLeapsBroken,
  leapsLaneStatus,
  shortLaneStatus,
  worseTone,
  type LeapsLaneInput,
  type OpenShortFacts,
  type ShortLaneInput
} from './pmcc-cockpit'
import type { PmccGap } from './pmcc-timeline-types'

type OpenInput = Extract<ShortLaneInput, { kind: 'OPEN' }>

/** The Background open short on 2027-08-13: cycle 9, a $118 call at 7 DTE over an $85 LEAPS. */
const open = (
  overrides: Partial<Omit<OpenInput, 'kind' | 'short'>> & { short?: Partial<OpenShortFacts> } = {}
): OpenInput => {
  const { short, ...rest } = overrides
  return {
    kind: 'OPEN',
    short: {
      strike: '118.0000',
      expiration: '2027-08-20',
      dte: 7,
      entryPremium: '1.9500',
      contracts: 1,
      mid: '0.2000',
      ...short
    },
    price: '104.20',
    leapsStrike: '85.0000',
    basisPerShare: '6.5500',
    profitTargetPercent: 50,
    managementWindowDte: 21,
    ...rest
  }
}

/** The below-breakeven fixture: an $80 LEAPS, basis $19.65, a $99 short sold at $1.55. */
const belowBreakeven = (overrides: Parameters<typeof open>[0] = {}): OpenInput =>
  open({
    leapsStrike: '80.0000',
    basisPerShare: '19.6500',
    price: '99.40',
    ...overrides,
    short: { strike: '99.0000', entryPremium: '1.5500', ...overrides.short }
  })

const leaps = (overrides: Partial<LeapsLaneInput> = {}): LeapsLaneInput => ({
  strike: '85.0000',
  dte: 161,
  delta: '0.82',
  price: '104.20',
  ...overrides
})

describe('shortLaneStatus — acceptance figures', () => {
  it('Background: TAKE PROFIT, gold', () => {
    expect(shortLaneStatus(open())).toEqual({
      status: 'TAKE PROFIT',
      tone: 'gold',
      reason: '89.7% of max captured · 11.7% below strike'
    })
  })

  it('stock through the strike: red ASSIGNMENT RISK', () => {
    expect(shortLaneStatus(open({ price: '121.40', short: { mid: '3.6000' } }))).toEqual({
      status: 'ASSIGNMENT RISK',
      tone: 'red',
      reason: 'in the money by $3.40 · −84.6% of max · LEAPS would have to cover'
    })
  })

  it('stock just under the strike: gold ASSIGNMENT RISK', () => {
    expect(shortLaneStatus(open({ price: '116.10', short: { mid: '1.2000' } }))).toEqual({
      status: 'ASSIGNMENT RISK',
      tone: 'gold',
      reason: '1.6% below strike · 38.5% of max captured'
    })
  })

  it('a short strike under the effective share cost: BELOW BREAKEVEN, red', () => {
    expect(shortLaneStatus(belowBreakeven())).toEqual({
      status: 'BELOW BREAKEVEN',
      tone: 'red',
      reason:
        'strike $99.00 is $0.65 under your effective share cost · call-away locks in −$65.00 · stock is through the strike'
    })
  })

  it('expired below the strike: EXPIRED · RECORD IT, gold', () => {
    expect(shortLaneStatus(open({ short: { dte: -3 } }))).toEqual({
      status: 'EXPIRED · RECORD IT',
      tone: 'gold',
      reason: 'expired 2027-08-20 below the strike · record the expiration'
    })
  })

  it('expired at or above the strike: red ASSIGNMENT RISK', () => {
    expect(shortLaneStatus(open({ price: '118.00', short: { dte: -3 } }))).toEqual({
      status: 'ASSIGNMENT RISK',
      tone: 'red',
      reason: 'expired 2027-08-20 at or above the strike · record the assignment'
    })
  })

  it('expired with no stock quote: EXPIRED · RECORD IT, gold, and says it cannot tell', () => {
    expect(shortLaneStatus(open({ price: null, short: { dte: -3 } }))).toEqual({
      status: 'EXPIRED · RECORD IT',
      tone: 'gold',
      reason: 'expired 2027-08-20 · record the expiration or the assignment'
    })
  })

  it('no short open: NO SHORT CALL, gold', () => {
    expect(shortLaneStatus({ kind: 'NONE', uncoveredDays: 3 })).toEqual({
      status: 'NO SHORT CALL',
      tone: 'gold',
      reason: '3 days uncovered · sell one to resume income'
    })
  })

  it.each([
    [1, '1 day uncovered · sell one to resume income'],
    [0, '0 days uncovered · sell one to resume income']
  ])('NO SHORT CALL counts %i uncovered day(s) in the singular or plural', (days, reason) => {
    expect(shortLaneStatus({ kind: 'NONE', uncoveredDays: days }).reason).toBe(reason)
  })
})

describe('shortLaneStatus — boundaries', () => {
  // A mid of 1.50 captures 23.1%, so TAKE PROFIT stays out of the DTE boundaries.
  const uncaptured = { mid: '1.5000' }

  it('2.0% below the strike (115.64) is gold ASSIGNMENT RISK', () => {
    expect(shortLaneStatus(open({ price: '115.64' }))).toEqual({
      status: 'ASSIGNMENT RISK',
      tone: 'gold',
      reason: '2.0% below strike · 89.7% of max captured'
    })
  })

  it('2.1% below the strike (115.52) is not ASSIGNMENT RISK', () => {
    expect(shortLaneStatus(open({ price: '115.52' })).status).toBe('TAKE PROFIT')
  })

  it('at the strike (118.00) is red, and says so', () => {
    expect(shortLaneStatus(open({ price: '118.00' }))).toEqual({
      status: 'ASSIGNMENT RISK',
      tone: 'red',
      reason: 'at the $118.00 strike · 89.7% of max · LEAPS would have to cover'
    })
  })

  it('a red reason drops the captured clause with no mid', () => {
    expect(shortLaneStatus(open({ price: '121.40', short: { mid: null } })).reason).toBe(
      'in the money by $3.40 · LEAPS would have to cover'
    )
  })

  it('a gold reason drops the captured clause with no mid', () => {
    expect(shortLaneStatus(open({ price: '116.10', short: { mid: null } })).reason).toBe(
      '1.6% below strike'
    )
  })

  it('50.0% captured (mid 0.9750) is TAKE PROFIT', () => {
    expect(shortLaneStatus(open({ short: { mid: '0.9750' } }))).toEqual({
      status: 'TAKE PROFIT',
      tone: 'gold',
      reason: '50.0% of max captured · 11.7% below strike'
    })
  })

  it('49.9% captured (mid 0.9770) is not TAKE PROFIT', () => {
    expect(shortLaneStatus(open({ short: { mid: '0.9770' } })).status).toBe('MANAGEMENT WINDOW')
  })

  it('TAKE PROFIT drops the price clause with no stock quote', () => {
    expect(shortLaneStatus(open({ price: null })).reason).toBe('89.7% of max captured')
  })

  it('TAKE PROFIT reads the target it is given', () => {
    expect(shortLaneStatus(open({ profitTargetPercent: 90 })).status).toBe('MANAGEMENT WINDOW')
  })

  it('5 DTE is EXPIRING', () => {
    expect(shortLaneStatus(open({ short: { ...uncaptured, dte: 5 } }))).toEqual({
      status: 'EXPIRING',
      tone: 'gold',
      reason: '5d left · roll, close or let it expire'
    })
  })

  it('6 DTE is not EXPIRING', () => {
    expect(shortLaneStatus(open({ short: { ...uncaptured, dte: 6 } })).status).toBe(
      'MANAGEMENT WINDOW'
    )
  })

  it('21 DTE is MANAGEMENT WINDOW', () => {
    expect(shortLaneStatus(open({ short: { ...uncaptured, dte: 21 } }))).toEqual({
      status: 'MANAGEMENT WINDOW',
      tone: 'gold',
      reason: '21d left · inside the 21-day management window'
    })
  })

  it('22 DTE is HOLD', () => {
    expect(shortLaneStatus(open({ short: { ...uncaptured, dte: 22 } })).status).toBe('HOLD')
  })

  it('MANAGEMENT WINDOW reads the window it is given', () => {
    expect(
      shortLaneStatus(open({ managementWindowDte: 30, short: { ...uncaptured, dte: 30 } }))
    ).toEqual({
      status: 'MANAGEMENT WINDOW',
      tone: 'gold',
      reason: '30d left · inside the 30-day management window'
    })
  })

  it('a strike at the breakeven ($91.55) is not BELOW BREAKEVEN', () => {
    expect(shortLaneStatus(open({ price: '80.00', short: { strike: '91.5500' } })).status).toBe(
      'TAKE PROFIT'
    )
  })

  it('a strike a cent under the breakeven ($91.54) is BELOW BREAKEVEN, without the through clause below it', () => {
    expect(shortLaneStatus(open({ price: '80.00', short: { strike: '91.5400' } }))).toEqual({
      status: 'BELOW BREAKEVEN',
      tone: 'red',
      reason: 'strike $91.54 is $0.01 under your effective share cost · call-away locks in −$1.00'
    })
  })

  it('the expiration day (0 DTE) is not expired', () => {
    expect(shortLaneStatus(open({ short: { ...uncaptured, dte: 0 } }))).toEqual({
      status: 'EXPIRING',
      tone: 'gold',
      reason: '0d left · roll, close or let it expire'
    })
  })
})

describe('shortLaneStatus — precedence', () => {
  it('BELOW BREAKEVEN with the stock through the strike beats ASSIGNMENT RISK', () => {
    expect(shortLaneStatus(belowBreakeven({ price: '101.00' })).status).toBe('BELOW BREAKEVEN')
  })

  it('red ASSIGNMENT RISK beats TAKE PROFIT at 89.7% captured', () => {
    expect(shortLaneStatus(open({ price: '118.00' })).status).toBe('ASSIGNMENT RISK')
  })

  it('gold ASSIGNMENT RISK beats EXPIRING', () => {
    expect(shortLaneStatus(open({ price: '116.10', short: { mid: '1.2000', dte: 3 } }))).toEqual({
      status: 'ASSIGNMENT RISK',
      tone: 'gold',
      reason: '1.6% below strike · 38.5% of max captured'
    })
  })

  it('EXPIRED below the strike beats a stale 89.7% captured', () => {
    expect(shortLaneStatus(open({ short: { mid: '0.2000', dte: -1 } })).status).toBe(
      'EXPIRED · RECORD IT'
    )
  })

  it('expired below the breakeven with the stock below the strike reads EXPIRED, not BELOW BREAKEVEN', () => {
    expect(shortLaneStatus(belowBreakeven({ price: '95.00', short: { dte: -3 } }))).toEqual({
      status: 'EXPIRED · RECORD IT',
      tone: 'gold',
      reason: 'expired 2027-08-20 below the strike · record the expiration'
    })
  })

  it('expired below the breakeven with the stock through the strike stays BELOW BREAKEVEN', () => {
    expect(shortLaneStatus(belowBreakeven({ short: { dte: -3 } })).status).toBe('BELOW BREAKEVEN')
  })

  it('expired below the breakeven with no stock quote reads EXPIRED', () => {
    expect(shortLaneStatus(belowBreakeven({ price: null, short: { dte: -3 } })).status).toBe(
      'EXPIRED · RECORD IT'
    )
  })

  it('TAKE PROFIT beats EXPIRING at 5 DTE', () => {
    expect(shortLaneStatus(open({ short: { dte: 5 } })).status).toBe('TAKE PROFIT')
  })

  it('an open-but-expiring short never reads EXPIRED, however much it captured', () => {
    expect(shortLaneStatus(open({ short: { mid: '1.5000', dte: 1 } })).status).toBe('EXPIRING')
  })
})

describe('shortLaneStatus — HOLD copy', () => {
  it('reads captured, distance and the hold advice', () => {
    expect(shortLaneStatus(open({ short: { mid: '1.5000', dte: 30 } }))).toEqual({
      status: 'HOLD',
      tone: 'green',
      reason: '23.1% of max captured · 11.7% below strike · let theta work'
    })
  })

  it('drops the captured clause with no mid', () => {
    expect(shortLaneStatus(open({ short: { mid: null, dte: 30 } })).reason).toBe(
      '11.7% below strike · let theta work'
    )
  })

  it('drops the distance clause with no stock quote', () => {
    expect(shortLaneStatus(open({ price: null, short: { mid: '1.5000', dte: 30 } })).reason).toBe(
      '23.1% of max captured · let theta work'
    )
  })

  it('rounds a captured 12.25% half up to 12.3% (entry $4.00, mid $3.51)', () => {
    // (4.00 − 3.51) / 4.00 = 12.25%
    expect(
      shortLaneStatus(open({ short: { entryPremium: '4.0000', mid: '3.5100', dte: 30 } })).reason
    ).toBe('12.3% of max captured · 11.7% below strike · let theta work')
  })

  it('rounds a captured −12.25% half up to −12.3%, with the U+2212 minus (mid $4.49)', () => {
    // (4.00 − 4.49) / 4.00 = −12.25%
    expect(
      shortLaneStatus(open({ short: { entryPremium: '4.0000', mid: '4.4900', dte: 30 } })).reason
    ).toBe('−12.3% of max captured · 11.7% below strike · let theta work')
  })

  it('reads a captured −0.04% as 0.0%, never −0.0% (mid $4.0016)', () => {
    // (4.00 − 4.0016) / 4.00 = −0.04%
    expect(
      shortLaneStatus(open({ short: { entryPremium: '4.0000', mid: '4.0016', dte: 30 } })).reason
    ).toBe('0.0% of max captured · 11.7% below strike · let theta work')
  })

  it('a non-positive entry has no captured clause and never throws', () => {
    expect(shortLaneStatus(open({ short: { entryPremium: '0', dte: 30 } })).reason).toBe(
      '11.7% below strike · let theta work'
    )
  })
})

describe('leapsLaneStatus', () => {
  it('Background: HEALTHY, green, tracking as synthetic stock', () => {
    expect(leapsLaneStatus(leaps())).toEqual({
      status: 'HEALTHY',
      tone: 'green',
      reason: 'tracking as synthetic stock · 22.6% above strike'
    })
  })

  it('no delta: HEALTHY with the distance alone', () => {
    expect(leapsLaneStatus(leaps({ delta: null }))).toEqual({
      status: 'HEALTHY',
      tone: 'green',
      reason: '22.6% above strike'
    })
  })

  it('no delta and no quote: HEALTHY, no quote this poll', () => {
    expect(leapsLaneStatus(leaps({ delta: null, price: null }))).toEqual({
      status: 'HEALTHY',
      tone: 'green',
      reason: 'no quote this poll'
    })
  })

  it('a delta but no stock quote: HEALTHY, tracking alone', () => {
    expect(leapsLaneStatus(leaps({ price: null })).reason).toBe('tracking as synthetic stock')
  })

  it('35 DTE: ROLL WINDOW, gold', () => {
    expect(leapsLaneStatus(leaps({ dte: 35, delta: '0.85', price: '104.00' }))).toEqual({
      status: 'ROLL WINDOW',
      tone: 'gold',
      reason: '35d · roll while it still has time value to sell'
    })
  })

  it('delta 0.54: DELTA DECAYING, gold', () => {
    expect(leapsLaneStatus(leaps({ delta: '0.54', price: '86.50' }))).toEqual({
      status: 'DELTA DECAYING',
      tone: 'gold',
      reason: 'Δ 0.54 below 0.60 · no longer tracking as synthetic stock'
    })
  })

  it('stock below the LEAPS strike: BROKEN, red', () => {
    expect(leapsLaneStatus(leaps({ delta: '0.42', price: '83.10' }))).toEqual({
      status: 'BROKEN',
      tone: 'red',
      reason: 'stock $1.90 below the $85.00 strike · the LEAPS is all extrinsic'
    })
  })

  it('stock at the LEAPS strike: BROKEN, and says at', () => {
    expect(leapsLaneStatus(leaps({ price: '85.00' }))).toEqual({
      status: 'BROKEN',
      tone: 'red',
      reason: 'stock at the $85.00 strike · the LEAPS is all extrinsic'
    })
  })

  it('a cent above the LEAPS strike is not BROKEN', () => {
    expect(leapsLaneStatus(leaps({ price: '85.01' })).status).toBe('HEALTHY')
  })

  it.each([
    [60, 'ROLL WINDOW'],
    [61, 'HEALTHY'],
    [0, 'ROLL WINDOW']
  ] as const)('LEAPS dte %i → %s', (dte, status) => {
    expect(leapsLaneStatus(leaps({ dte })).status).toBe(status)
  })

  it.each([
    ['0.60', 'HEALTHY'],
    ['0.59', 'DELTA DECAYING']
  ] as const)('delta %s → %s', (delta, status) => {
    expect(leapsLaneStatus(leaps({ delta })).status).toBe(status)
  })

  it('BROKEN beats DELTA DECAYING and ROLL WINDOW', () => {
    expect(leapsLaneStatus(leaps({ dte: 35, delta: '0.42', price: '83.10' })).status).toBe('BROKEN')
  })

  it('DELTA DECAYING beats ROLL WINDOW', () => {
    expect(leapsLaneStatus(leaps({ dte: 35, delta: '0.54', price: '86.50' })).status).toBe(
      'DELTA DECAYING'
    )
  })
})

describe('isLeapsBroken', () => {
  it.each([
    ['83.10', true],
    ['85.00', true],
    ['85.01', false],
    [null, false],
    ['abc', false]
  ])('stock %s against an $85.00 LEAPS → %s', (price, expected) => {
    expect(isLeapsBroken({ strike: '85.0000', price })).toBe(expected)
  })
})

describe('worseTone', () => {
  it.each([
    ['green', 'red', 'red'],
    ['red', 'gold', 'red'],
    ['gold', 'green', 'gold'],
    ['muted', 'green', 'green'],
    ['muted', 'muted', 'muted']
  ] as const)('%s and %s → %s', (a, b, expected) => {
    expect(worseTone(a, b)).toBe(expected)
  })
})

describe('CLOSED_LANE', () => {
  it('is a muted CLOSED verdict with no reason', () => {
    expect(CLOSED_LANE).toEqual({ status: 'CLOSED', tone: 'muted', reason: '' })
  })
})

describe('the lane registries', () => {
  it('walk the short statuses in precedence order', () => {
    expect(SHORT_LANE_RULES.map((rule) => rule.status)).toEqual([
      'NO SHORT CALL',
      'BELOW BREAKEVEN',
      'ASSIGNMENT RISK',
      'ASSIGNMENT RISK',
      'ASSIGNMENT RISK',
      'EXPIRED · RECORD IT',
      'TAKE PROFIT',
      'EXPIRING',
      'MANAGEMENT WINDOW',
      'HOLD'
    ])
  })

  it('fire only NO SHORT CALL on a lane with no short: no open-short rule reads it', () => {
    const none: ShortLaneInput = { kind: 'NONE', uncoveredDays: 3 }
    expect(
      SHORT_LANE_RULES.map((rule) => rule.evaluate(none)).filter((verdict) => verdict !== null)
    ).toEqual([
      {
        status: 'NO SHORT CALL',
        tone: 'gold',
        reason: '3 days uncovered · sell one to resume income'
      }
    ])
  })

  it('walk the LEAPS statuses in precedence order', () => {
    expect(LEAPS_LANE_RULES.map((rule) => rule.status)).toEqual([
      'BROKEN',
      'DELTA DECAYING',
      'ROLL WINDOW',
      'HEALTHY'
    ])
  })
})

describe('currentUncoveredDays', () => {
  const gap = (kind: PmccGap['kind'], days: number): PmccGap =>
    kind === 'WHOLE_WINDOW'
      ? { kind, from: '2027-05-01', to: '2027-07-14', days }
      : kind === 'TRAILING'
        ? { kind, afterCycle: 8, from: '2027-07-16', to: '2027-07-19', days }
        : kind === 'LEADING'
          ? { kind, beforeCycle: 1, from: '2027-05-01', to: '2027-05-03', days }
          : { kind, afterCycle: 7, beforeCycle: 8, from: '2027-06-18', to: '2027-06-21', days }

  it('is the trailing gap’s days when the window ends uncovered', () => {
    expect(currentUncoveredDays({ gaps: [gap('BETWEEN', 4), gap('TRAILING', 3)] })).toBe(3)
  })

  it('is the whole window’s days when no cycle was ever sold', () => {
    expect(currentUncoveredDays({ gaps: [gap('WHOLE_WINDOW', 74)] })).toBe(74)
  })

  it('is 0 when the last gap lies between cycles', () => {
    expect(currentUncoveredDays({ gaps: [gap('LEADING', 2), gap('BETWEEN', 4)] })).toBe(0)
  })

  it('is 0 with no gap at all', () => {
    expect(currentUncoveredDays({ gaps: [] })).toBe(0)
  })
})
