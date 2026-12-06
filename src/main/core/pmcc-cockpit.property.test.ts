// Property tests: [US-118] the PMCC cockpit lanes are total over any finite input, pair each
// status only with its allowed tones, let BELOW BREAKEVEN and BROKEN dominate, read an expired
// short only from the stock, never claim assignment or a broken LEAPS without a quote, and return
// the first matching rule of their registries; `worseTone` is a commutative, associative,
// idempotent join with red absorbing.
import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import Decimal from 'decimal.js'
import {
  LEAPS_LANE_RULES,
  SHORT_LANE_RULES,
  leapsLaneStatus,
  shortLaneStatus,
  worseTone,
  type LaneTone,
  type LeapsLaneInput,
  type LeapsLaneStatus,
  type ShortLaneInput,
  type ShortLaneStatus
} from './pmcc-cockpit'
import {
  contracts,
  nonNegativeMoney,
  positiveMoney,
  signedMoney
} from './test-fixtures/arbitraries'

type OpenInput = Extract<ShortLaneInput, { kind: 'OPEN' }>

const openShortInput: fc.Arbitrary<OpenInput> = fc.record({
  kind: fc.constant('OPEN' as const),
  short: fc.record({
    strike: positiveMoney(500),
    expiration: fc.constant('2027-08-20'),
    dte: fc.integer({ min: -30, max: 400 }),
    // Either sign and exactly zero, so the captured-percent guard is exercised.
    entryPremium: fc.oneof(signedMoney(50), fc.constant('0.0000')),
    contracts,
    mid: fc.option(nonNegativeMoney(100))
  }),
  price: fc.option(nonNegativeMoney(600)),
  leapsStrike: positiveMoney(500),
  basisPerShare: signedMoney(100),
  profitTargetPercent: fc.integer({ min: 0, max: 100 }),
  managementWindowDte: fc.integer({ min: 6, max: 60 })
})

const shortLaneInput: fc.Arbitrary<ShortLaneInput> = fc.oneof(
  openShortInput,
  fc.record({ kind: fc.constant('NONE' as const), uncoveredDays: fc.nat({ max: 1000 }) })
)

const leapsLaneInput: fc.Arbitrary<LeapsLaneInput> = fc.record({
  strike: positiveMoney(500),
  dte: fc.integer({ min: -30, max: 800 }),
  delta: fc.option(nonNegativeMoney(1)),
  price: fc.option(nonNegativeMoney(600))
})

const laneTone = fc.constantFrom<LaneTone>('red', 'gold', 'green', 'muted')

const SHORT_TONES: Record<ShortLaneStatus, readonly LaneTone[]> = {
  'BELOW BREAKEVEN': ['red'],
  'ASSIGNMENT RISK': ['red', 'gold'],
  'EXPIRED · RECORD IT': ['gold'],
  'TAKE PROFIT': ['gold'],
  EXPIRING: ['gold'],
  'MANAGEMENT WINDOW': ['gold'],
  HOLD: ['green'],
  'NO SHORT CALL': ['gold']
}

const LEAPS_TONES: Record<LeapsLaneStatus, readonly LaneTone[]> = {
  BROKEN: ['red'],
  'DELTA DECAYING': ['gold'],
  'ROLL WINDOW': ['gold'],
  HEALTHY: ['green']
}

/** A reason a trader can read: non-empty, with no leaked `NaN` or `undefined`. */
const expectReadable = (reason: string): void => {
  expect(reason).not.toBe('')
  expect(reason).not.toMatch(/NaN|undefined|null|Infinity/)
}

describe('shortLaneStatus properties', () => {
  it('is total: never throws and always gives a readable reason', () => {
    fc.assert(
      fc.property(shortLaneInput, (input) => {
        expectReadable(shortLaneStatus(input).reason)
      })
    )
  })

  it('pairs each status only with its allowed tones', () => {
    fc.assert(
      fc.property(shortLaneInput, (input) => {
        const { status, tone } = shortLaneStatus(input)
        expect(SHORT_TONES[status]).toContain(tone)
      })
    )
  })

  it('an unexpired short under the breakeven is always BELOW BREAKEVEN', () => {
    fc.assert(
      fc.property(openShortInput, (input) => {
        const breakeven = new Decimal(input.leapsStrike).plus(input.basisPerShare)
        if (input.short.dte >= 0 && new Decimal(input.short.strike).lt(breakeven)) {
          expect(shortLaneStatus(input)).toMatchObject({ status: 'BELOW BREAKEVEN', tone: 'red' })
        }
      })
    )
  })

  it('an expired short reads only BELOW BREAKEVEN, red ASSIGNMENT RISK or EXPIRED · RECORD IT', () => {
    fc.assert(
      fc.property(openShortInput, (input) => {
        if (input.short.dte >= 0) return
        const { status, tone } = shortLaneStatus(input)
        expect([
          'BELOW BREAKEVEN/red',
          'ASSIGNMENT RISK/red',
          'EXPIRED · RECORD IT/gold'
        ]).toContain(`${status}/${tone}`)
      })
    )
  })

  it('with no stock quote, a short is never ASSIGNMENT RISK', () => {
    fc.assert(
      fc.property(openShortInput, (input) => {
        expect(shortLaneStatus({ ...input, price: null }).status).not.toBe('ASSIGNMENT RISK')
      })
    )
  })

  it('is the first rule in SHORT_LANE_RULES that matches', () => {
    fc.assert(
      fc.property(shortLaneInput, (input) => {
        const first = SHORT_LANE_RULES.map((rule) => rule.evaluate(input)).find((v) => v !== null)
        expect(shortLaneStatus(input)).toEqual(first)
      })
    )
  })
})

describe('leapsLaneStatus properties', () => {
  it('is total: never throws and always gives a readable reason', () => {
    fc.assert(
      fc.property(leapsLaneInput, (input) => {
        expectReadable(leapsLaneStatus(input).reason)
      })
    )
  })

  it('pairs each status only with its allowed tones', () => {
    fc.assert(
      fc.property(leapsLaneInput, (input) => {
        const { status, tone } = leapsLaneStatus(input)
        expect(LEAPS_TONES[status]).toContain(tone)
      })
    )
  })

  it('a stock at or below the LEAPS strike is always BROKEN', () => {
    fc.assert(
      fc.property(leapsLaneInput, (input) => {
        if (input.price !== null && new Decimal(input.price).lte(input.strike)) {
          expect(leapsLaneStatus(input)).toMatchObject({ status: 'BROKEN', tone: 'red' })
        }
      })
    )
  })

  it('with no stock quote, the LEAPS is never BROKEN', () => {
    fc.assert(
      fc.property(leapsLaneInput, (input) => {
        expect(leapsLaneStatus({ ...input, price: null }).status).not.toBe('BROKEN')
      })
    )
  })

  it('is the first rule in LEAPS_LANE_RULES that matches', () => {
    fc.assert(
      fc.property(leapsLaneInput, (input) => {
        const first = LEAPS_LANE_RULES.map((rule) => rule.evaluate(input)).find((v) => v !== null)
        expect(leapsLaneStatus(input)).toEqual(first)
      })
    )
  })
})

describe('worseTone properties', () => {
  it('is commutative', () => {
    fc.assert(
      fc.property(laneTone, laneTone, (a, b) => {
        expect(worseTone(a, b)).toBe(worseTone(b, a))
      })
    )
  })

  it('is associative', () => {
    fc.assert(
      fc.property(laneTone, laneTone, laneTone, (a, b, c) => {
        expect(worseTone(worseTone(a, b), c)).toBe(worseTone(a, worseTone(b, c)))
      })
    )
  })

  it('is idempotent', () => {
    fc.assert(
      fc.property(laneTone, (a) => {
        expect(worseTone(a, a)).toBe(a)
      })
    )
  })

  it('red absorbs every tone, and muted yields to every tone', () => {
    fc.assert(
      fc.property(laneTone, (a) => {
        expect(worseTone('red', a)).toBe('red')
        expect(worseTone('muted', a)).toBe(a)
      })
    )
  })

  it('returns one of its two tones', () => {
    fc.assert(
      fc.property(laneTone, laneTone, (a, b) => {
        expect([a, b]).toContain(worseTone(a, b))
      })
    )
  })
})
