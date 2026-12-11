// Property tests: the phase guards and field validators of the lifecycle engine hold for
// every input shape, not just the worked examples in lifecycle.test.ts.
import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import Decimal from 'decimal.js'
import { addDays, format, isAfter, parseISO } from 'date-fns'
import { calculateCspClose } from './costbasis'
import { PMCC_ASSIGNMENT_SETTLEMENT, PmccAssignmentSettlement } from '../schemas'
import {
  ValidationError,
  assignPmccShort,
  closeCoveredCall,
  closeCsp,
  closePmccLeaps,
  closePmccShortEarly,
  expireCc,
  expireCsp,
  expirePmccShort,
  openCoveredCall,
  openPmcc,
  openWheel,
  recordAssignment,
  recordCallAway,
  rollCc,
  rollCsp,
  rollPmccLeaps,
  rollPmccShortCall,
  sellPmccShort
} from './lifecycle'
import type {
  AssignPmccShortInput,
  ClosePmccLeapsInput,
  ClosePmccShortEarlyInput,
  OpenPmccInput,
  OpenPmccLegInput,
  PmccField,
  PmccShortCallTerms,
  SellPmccShortInput
} from './lifecycle'
import {
  pmccAssignmentIssues,
  pmccClosingDate,
  pmccCrossLegIssues,
  pmccLeapsCloseIssues,
  pmccShortCloseIssues,
  pmccSubsequentShortIssues
} from './pmcc-rules'
import type { WheelPhase } from './types'
import {
  contracts,
  isoDay,
  nonNegativeMoney,
  nonPositiveMoney,
  orderedDays,
  positiveMoney,
  shortCallTerms,
  signedMoney,
  strictlyOrderedDays,
  ticker,
  wheelPhase
} from './test-fixtures/arbitraries'

function validationErrorOf(run: () => unknown): ValidationError {
  try {
    run()
  } catch (error) {
    if (error instanceof ValidationError) return error
    throw error
  }
  throw new Error('expected a ValidationError')
}

describe('phase guards', () => {
  const DAY = '2026-01-15'
  const guarded: Array<{
    name: string
    requiredPhase: WheelPhase
    run: (currentPhase: WheelPhase) => unknown
  }> = [
    {
      name: 'closeCsp',
      requiredPhase: 'CSP_OPEN',
      run: (currentPhase) =>
        closeCsp({
          currentPhase,
          closePricePerContract: '1',
          openPremiumPerContract: '2',
          closeFillDate: DAY,
          openFillDate: DAY,
          expiration: DAY
        })
    },
    {
      name: 'expireCsp',
      requiredPhase: 'CSP_OPEN',
      run: (currentPhase) => expireCsp({ currentPhase, expirationDate: DAY, referenceDate: DAY })
    },
    {
      name: 'recordAssignment',
      requiredPhase: 'CSP_OPEN',
      run: (currentPhase) =>
        recordAssignment({ currentPhase, assignmentDate: DAY, openFillDate: DAY })
    },
    {
      name: 'rollCsp',
      requiredPhase: 'CSP_OPEN',
      run: (currentPhase) =>
        rollCsp({
          currentPhase,
          currentExpiration: DAY,
          newExpiration: '2026-02-15',
          costToClosePerContract: '1',
          newPremiumPerContract: '2'
        })
    },
    {
      name: 'openCoveredCall',
      requiredPhase: 'HOLDING_SHARES',
      run: (currentPhase) =>
        openCoveredCall({
          currentPhase,
          strike: '100',
          contracts: 1,
          positionContracts: 1,
          premiumPerContract: '1',
          fillDate: DAY,
          assignmentDate: DAY,
          referenceDate: DAY,
          expiration: DAY
        })
    },
    {
      name: 'recordCallAway',
      requiredPhase: 'CC_OPEN',
      run: (currentPhase) =>
        recordCallAway({ currentPhase, contracts: 1, fillDate: DAY, ccOpenFillDate: DAY })
    },
    {
      name: 'expireCc',
      requiredPhase: 'CC_OPEN',
      run: (currentPhase) => expireCc({ currentPhase, expirationDate: DAY, referenceDate: DAY })
    },
    {
      name: 'closeCoveredCall',
      requiredPhase: 'CC_OPEN',
      run: (currentPhase) =>
        closeCoveredCall({
          currentPhase,
          closePricePerContract: '1',
          openFillDate: DAY,
          fillDate: DAY,
          expiration: DAY
        })
    },
    {
      name: 'rollCc',
      requiredPhase: 'CC_OPEN',
      run: (currentPhase) =>
        rollCc({
          currentPhase,
          openCall: { strike: '100', expiration: DAY, fillDate: DAY },
          fillDate: DAY,
          referenceDate: DAY,
          newStrike: '105',
          newExpiration: DAY,
          costToClosePerContract: '1',
          newPremiumPerContract: '2'
        })
    },
    {
      name: 'rollPmccShortCall',
      requiredPhase: 'PMCC_OPEN',
      run: (currentPhase) =>
        rollPmccShortCall({
          currentPhase,
          openShort: { strike: '100', expiration: DAY, fillDate: DAY },
          leapsExpiration: '2027-01-15',
          fillDate: DAY,
          newStrike: '105',
          newExpiration: '2026-02-15',
          costToClosePerContract: '1',
          newPremiumPerContract: '2'
        })
    },
    {
      name: 'rollPmccLeaps',
      requiredPhase: 'PMCC_OPEN',
      run: (currentPhase) =>
        rollPmccLeaps({
          currentPhase,
          currentLeaps: { strike: '80', expiration: '2027-01-15' },
          openShort: { strike: '110', expiration: DAY },
          lastEventDate: DAY,
          fillDate: DAY,
          newStrike: '85',
          newExpiration: '2027-06-18',
          proceedsPerContract: '26',
          replacementDebitPerContract: '23.5'
        })
    },
    {
      name: 'expirePmccShort',
      requiredPhase: 'PMCC_OPEN',
      run: (currentPhase) =>
        expirePmccShort({
          currentPhase,
          openShort: { strike: '100', expiration: DAY, fillDate: '2025-12-15' },
          referenceDate: '2026-01-16'
        })
    },
    {
      name: 'closePmccShortEarly',
      requiredPhase: 'PMCC_OPEN',
      run: (currentPhase) =>
        closePmccShortEarly({
          currentPhase,
          openShort: { strike: '100', expiration: DAY, fillDate: '2025-12-15' },
          costToClosePerContract: '0.5',
          fees: '0',
          fillDate: DAY,
          referenceDate: DAY
        })
    },
    {
      name: 'closePmccLeaps',
      requiredPhase: 'PMCC_OPEN',
      run: (currentPhase) =>
        closePmccLeaps({
          currentPhase,
          openShort: null,
          salePricePerShare: '24.1',
          fees: '0',
          fillDate: DAY,
          floor: { kind: 'leaps', date: '2025-06-01' },
          today: DAY
        })
    },
    {
      name: 'assignPmccShort',
      requiredPhase: 'PMCC_OPEN',
      run: (currentPhase) =>
        assignPmccShort({
          currentPhase,
          settlement: 'EXERCISE',
          openShort: { strike: '100', expiration: DAY, fillDate: '2025-12-15', contracts: 1 },
          leapsContracts: 1,
          lastTradeDate: '2025-12-15',
          today: DAY,
          assignmentDate: DAY,
          settlementDate: DAY
        })
    }
  ]

  it.each(guarded)(
    '$name rejects every phase other than $requiredPhase',
    ({ requiredPhase, run }) => {
      fc.assert(
        fc.property(
          wheelPhase.filter((phase) => phase !== requiredPhase),
          (phase) => {
            const error = validationErrorOf(() => run(phase))
            expect(error.field).toBe('__phase__')
            expect(error.code).toBe('invalid_phase')
          }
        )
      )
    }
  )

  it.each(guarded)(
    '$name accepts $requiredPhase on otherwise valid input',
    ({ requiredPhase, run }) => {
      expect(() => run(requiredPhase)).not.toThrow()
    }
  )
})

describe('openWheel', () => {
  const validOpen = fc
    .tuple(ticker, positiveMoney(), contracts, positiveMoney(), orderedDays(2), isoDay)
    .map(([symbol, strike, n, premium, [fillDate, expiration], later]) => ({
      ticker: symbol,
      strike,
      expiration,
      contracts: n,
      premiumPerContract: premium,
      fillDate,
      referenceDate: later < fillDate ? fillDate : later
    }))

  it('accepts every well-formed input', () => {
    fc.assert(
      fc.property(validOpen, (input) => {
        expect(openWheel(input)).toEqual({ phase: 'CSP_OPEN' })
      })
    )
  })

  it('rejects a non-positive strike or premium on the offending field', () => {
    fc.assert(
      fc.property(validOpen, nonPositiveMoney(), fc.boolean(), (input, bad, onStrike) => {
        const broken = onStrike ? { ...input, strike: bad } : { ...input, premiumPerContract: bad }
        const error = validationErrorOf(() => openWheel(broken))
        expect(error.field).toBe(onStrike ? 'strike' : 'premiumPerContract')
        expect(error.code).toBe('must_be_positive')
      })
    )
  })

  it('rejects a contract count that is not a positive integer', () => {
    const badContracts = fc.oneof(
      fc.integer({ max: 0 }),
      fc.double({ min: 0.01, max: 50, noInteger: true, noNaN: true })
    )
    fc.assert(
      fc.property(validOpen, badContracts, (input, n) => {
        const error = validationErrorOf(() => openWheel({ ...input, contracts: n }))
        expect(error.field).toBe('contracts')
      })
    )
  })

  it('rejects a fill date after the reference date, and an expiration before the fill', () => {
    fc.assert(
      fc.property(
        validOpen,
        orderedDays(2),
        fc.boolean(),
        (input, [earlier, later], futureFill) => {
          fc.pre(earlier !== later)
          const broken = futureFill
            ? { ...input, fillDate: later, referenceDate: earlier, expiration: later }
            : { ...input, fillDate: later, referenceDate: later, expiration: earlier }
          const error = validationErrorOf(() => openWheel(broken))
          expect(error.field).toBe(futureFill ? 'fillDate' : 'expiration')
        }
      )
    )
  })
})

describe('closeCsp', () => {
  it('books a profit exactly when the cost-basis engine reports positive P&L', () => {
    fc.assert(
      fc.property(
        positiveMoney(),
        positiveMoney(),
        orderedDays(3),
        (open, close, [opened, closed, expiration]) => {
          const result = closeCsp({
            currentPhase: 'CSP_OPEN',
            openPremiumPerContract: open,
            closePricePerContract: close,
            openFillDate: opened,
            closeFillDate: closed,
            expiration
          })
          const { finalPnl } = calculateCspClose({
            openPremiumPerContract: open,
            closePricePerContract: close,
            contracts: 1
          })
          expect(result.phase).toBe(
            new Decimal(finalPnl).gt(0) ? 'CSP_CLOSED_PROFIT' : 'CSP_CLOSED_LOSS'
          )
        }
      )
    )
  })
})

describe('openCoveredCall', () => {
  const validCc = fc
    .tuple(positiveMoney(), positiveMoney(), contracts, contracts, orderedDays(3), isoDay)
    .map(([strike, premium, a, b, [assignmentDate, fillDate, referenceDate], expiration]) => ({
      currentPhase: 'HOLDING_SHARES' as const,
      strike,
      premiumPerContract: premium,
      contracts: Math.min(a, b),
      positionContracts: Math.max(a, b),
      assignmentDate,
      fillDate,
      referenceDate,
      expiration: expiration < fillDate ? fillDate : expiration
    }))

  it('accepts any covered call that fits within the shares held', () => {
    fc.assert(
      fc.property(validCc, (input) => {
        expect(openCoveredCall(input)).toEqual({ phase: 'CC_OPEN' })
      })
    )
  })

  it('rejects more contracts than shares held', () => {
    fc.assert(
      fc.property(validCc, fc.integer({ min: 1, max: 50 }), (input, extra) => {
        const error = validationErrorOf(() =>
          openCoveredCall({ ...input, contracts: input.positionContracts + extra })
        )
        expect(error.field).toBe('contracts')
        expect(error.code).toBe('exceeds_shares')
      })
    )
  })
})

describe('rollCc', () => {
  it('rejects a roll only when neither strike nor expiration changes', () => {
    fc.assert(
      fc.property(
        positiveMoney(),
        positiveMoney(),
        orderedDays(2),
        fc.boolean(),
        fc.boolean(),
        positiveMoney(),
        positiveMoney(),
        (
          currentStrike,
          otherStrike,
          [currentExpiration, laterExpiration],
          sameStrike,
          sameExpiration,
          cost,
          premium
        ) => {
          fc.pre(otherStrike !== currentStrike && laterExpiration !== currentExpiration)
          // Sold and rolled on the current expiration day: inside the fill-date window.
          const input = {
            currentPhase: 'CC_OPEN' as const,
            openCall: {
              strike: currentStrike,
              expiration: currentExpiration,
              fillDate: currentExpiration
            },
            fillDate: currentExpiration,
            referenceDate: currentExpiration,
            newStrike: sameStrike ? currentStrike : otherStrike,
            newExpiration: sameExpiration ? currentExpiration : laterExpiration,
            costToClosePerContract: cost,
            newPremiumPerContract: premium
          }
          if (sameStrike && sameExpiration) {
            expect(validationErrorOf(() => rollCc(input)).code).toBe('no_change')
          } else {
            expect(rollCc(input)).toEqual({ phase: 'CC_OPEN' })
          }
        }
      )
    )
  })
})

// [US-127] A covered-call roll's fill date sits between the open call's sale and its expiration,
// and not after today. Every other input is valid, so the window alone decides.
describe('rollCc — fill-date window', () => {
  const NEAR_DAYS = 3
  const WINDOW_DAYS = 3
  const shiftDay = (day: string, days: number): string =>
    format(addDays(parseISO(day), days), 'yyyy-MM-dd')
  // The fill anywhere, or within a few days of one of the three bounds.
  const windowRoll = orderedDays(WINDOW_DAYS).chain(([openedOn, expiration, today]) =>
    fc
      .oneof(
        isoDay,
        ...[openedOn, expiration, today].map((bound) =>
          fc.integer({ min: -NEAR_DAYS, max: NEAR_DAYS }).map((days) => shiftDay(bound, days))
        )
      )
      .map((fillDate) => ({ openedOn, expiration, today, fillDate }))
  )

  it('accepts iff the sale ≤ the fill ≤ the expiration and the fill ≤ today', () => {
    fc.assert(
      fc.property(windowRoll, ({ openedOn, expiration, today, fillDate }) => {
        const roll = (): unknown =>
          rollCc({
            currentPhase: 'CC_OPEN',
            openCall: { strike: '100.0000', expiration, fillDate: openedOn },
            fillDate,
            referenceDate: today,
            newStrike: '105.0000',
            newExpiration: expiration,
            costToClosePerContract: '1.0000',
            newPremiumPerContract: '2.0000'
          })
        const inWindow = openedOn <= fillDate && fillDate <= expiration && fillDate <= today
        if (inWindow) expect(roll()).toEqual({ phase: 'CC_OPEN' })
        else expect(validationErrorOf(roll).field).toBe('fillDate')
      })
    )
  })
})

// [US-104] The PMCC short-call roll: coverage is checked against the LEAPS regardless of the
// current short, and every legal successor (on/after current, before LEAPS, changed) is accepted.
describe('rollPmccShortCall', () => {
  it('accepts exactly the replacement dates before the live LEAPS by independent UTC chronology', () => {
    fc.assert(
      fc.property(isoDay, isoDay, (newExpiration, leapsExpiration) => {
        const input = {
          currentPhase: 'PMCC_OPEN' as const,
          openShort: { strike: '100', expiration: '2019-12-31', fillDate: '2019-12-29' },
          leapsExpiration,
          fillDate: '2019-12-30',
          newStrike: '110',
          newExpiration,
          costToClosePerContract: '1',
          newPremiumPerContract: '2'
        }
        const covered =
          new Date(`${newExpiration}T00:00:00Z`) < new Date(`${leapsExpiration}T00:00:00Z`)
        if (covered) {
          expect(rollPmccShortCall(input).phase).toBe('PMCC_OPEN')
        } else {
          expect(validationErrorOf(() => rollPmccShortCall(input))).toMatchObject({
            field: 'newExpiration',
            code: 'short_not_before_long',
            message: 'Short call must expire before the LEAPS call.'
          })
        }
      })
    )
  })

  it('rejects a replacement expiring on or after the LEAPS, whatever the current short', () => {
    fc.assert(
      fc.property(
        orderedDays(2),
        positiveMoney(),
        positiveMoney(),
        positiveMoney(),
        positiveMoney(),
        // open fill ≤ roll fill ≤ current expiration, so no fill-date rule fires first.
        orderedDays(3),
        (
          [leapsExpiration, newExpiration],
          strike,
          newStrike,
          cost,
          premium,
          [openFillDate, fillDate, currentExpiration]
        ) => {
          const error = validationErrorOf(() =>
            rollPmccShortCall({
              currentPhase: 'PMCC_OPEN',
              openShort: { strike, expiration: currentExpiration, fillDate: openFillDate },
              leapsExpiration,
              fillDate,
              newStrike,
              newExpiration,
              costToClosePerContract: cost,
              newPremiumPerContract: premium
            })
          )
          expect(error.field).toBe('newExpiration')
          expect(error.code).toBe('short_not_before_long')
        }
      )
    )
  })

  it('accepts a changed strike expiring on/after the current short and before the LEAPS', () => {
    fc.assert(
      fc.property(
        // The roll fills strictly before the replacement expires: earlierFill ≤ fill < earlier
        // ≤ new expiration < LEAPS.
        strictlyOrderedDays(5),
        fc.boolean(),
        fc.boolean(),
        fc.uniqueArray(positiveMoney(), { minLength: 2, maxLength: 2 }),
        positiveMoney(),
        positiveMoney(),
        (
          [earlierFill, fillDate, earlier, newExpiration, leapsExpiration],
          sameDay,
          sameFillDay,
          [strike, newStrike],
          cost,
          premium
        ) => {
          const openShort = {
            strike,
            expiration: sameDay ? newExpiration : earlier,
            fillDate: sameFillDay ? fillDate : earlierFill
          }
          expect(
            rollPmccShortCall({
              currentPhase: 'PMCC_OPEN',
              openShort,
              leapsExpiration,
              fillDate,
              newStrike,
              newExpiration,
              costToClosePerContract: cost,
              newPremiumPerContract: premium
            })
          ).toEqual({ phase: 'PMCC_OPEN', openShort, newStrike })
        }
      )
    )
  })
  // The roll fills on/before the current expiration and the replacement expires on/after it,
  // so expiring on/before the fill means all three fall on one day.
  it('rejects a replacement expiring on the roll fill date and the current expiration', () => {
    fc.assert(
      fc.property(
        // open fill ≤ current expiration = new expiration = roll fill < LEAPS
        orderedDays(2),
        fc.integer({ min: 1, max: 730 }),
        fc.uniqueArray(positiveMoney(), { minLength: 2, maxLength: 2 }),
        positiveMoney(),
        positiveMoney(),
        ([openFillDate, fillDate], leapsGap, [strike, newStrike], cost, premium) => {
          const error = validationErrorOf(() =>
            rollPmccShortCall({
              currentPhase: 'PMCC_OPEN',
              openShort: { strike, expiration: fillDate, fillDate: openFillDate },
              leapsExpiration: format(addDays(parseISO(fillDate), leapsGap), 'yyyy-MM-dd'),
              fillDate,
              newStrike,
              newExpiration: fillDate,
              costToClosePerContract: cost,
              newPremiumPerContract: premium
            })
          )
          expect(error.field).toBe('newExpiration')
          expect(error.code).toBe('expiration_not_after_fill')
        }
      )
    )
  })

  it('rejects a roll filled after the open short call expired, whatever the other terms', () => {
    fc.assert(
      fc.property(
        // open fill < current expiration < roll fill; the replacement and money are free.
        strictlyOrderedDays(3),
        isoDay,
        isoDay,
        positiveMoney(),
        positiveMoney(),
        nonNegativeMoney(),
        nonNegativeMoney(),
        (
          [openFillDate, currentExpiration, fillDate],
          newExpiration,
          leapsExpiration,
          strike,
          newStrike,
          cost,
          premium
        ) => {
          const error = validationErrorOf(() =>
            rollPmccShortCall({
              currentPhase: 'PMCC_OPEN',
              openShort: { strike, expiration: currentExpiration, fillDate: openFillDate },
              leapsExpiration,
              fillDate,
              newStrike,
              newExpiration,
              costToClosePerContract: cost,
              newPremiumPerContract: premium
            })
          )
          expect(error.field).toBe('fillDate')
          expect(error.code).toBe('close_date_after_expiration')
        }
      )
    )
  })

  it('rejects a roll filled before the open short call, whatever the other terms', () => {
    fc.assert(
      fc.property(
        strictlyOrderedDays(2),
        orderedDays(3),
        positiveMoney(),
        positiveMoney(),
        positiveMoney(),
        positiveMoney(),
        (
          [fillDate, openFillDate],
          [currentExpiration, newExpiration, leapsExpiration],
          strike,
          newStrike,
          cost,
          premium
        ) => {
          const error = validationErrorOf(() =>
            rollPmccShortCall({
              currentPhase: 'PMCC_OPEN',
              openShort: { strike, expiration: currentExpiration, fillDate: openFillDate },
              leapsExpiration,
              fillDate,
              newStrike,
              newExpiration,
              costToClosePerContract: cost,
              newPremiumPerContract: premium
            })
          )
          expect(error.field).toBe('fillDate')
          expect(error.code).toBe('close_date_before_open')
        }
      )
    )
  })
})

describe('openPmcc', () => {
  const plus = (a: string, b: string): string => new Decimal(a).plus(b).toFixed(4)

  // Four distinct sorted days: long fill ≤ short fill (= reference) < short exp < long exp.
  const validPmcc: fc.Arbitrary<OpenPmccInput> = fc
    .record({
      ticker,
      days: fc.uniqueArray(isoDay, { minLength: 4, maxLength: 4 }).map((days) => [...days].sort()),
      sameFillDay: fc.boolean(),
      longStrike: positiveMoney(),
      strikeGap: positiveMoney(),
      shortFill: positiveMoney(),
      debit: positiveMoney(),
      contracts,
      longFees: nonNegativeMoney(10),
      shortFees: nonNegativeMoney(10)
    })
    .map(({ ticker, days: [first, shortFillDate, shortExpiration, longExpiration], ...r }) => {
      const leg = {
        underlying: ticker,
        instrumentType: 'CALL' as const,
        deliverableShares: 100,
        contracts: r.contracts
      }
      return {
        ticker,
        referenceDate: shortFillDate,
        long: {
          ...leg,
          strike: r.longStrike,
          expiration: longExpiration,
          fillPrice: plus(r.shortFill, r.debit),
          fillDate: r.sameFillDay ? shortFillDate : first,
          fees: r.longFees
        },
        short: {
          ...leg,
          strike: plus(r.longStrike, r.strikeGap),
          expiration: shortExpiration,
          fillPrice: r.shortFill,
          fillDate: shortFillDate,
          fees: r.shortFees
        }
      }
    })

  const withLeg = (
    input: OpenPmccInput,
    side: 'long' | 'short',
    patch: Partial<OpenPmccLegInput>
  ): OpenPmccInput => ({ ...input, [side]: { ...input[side], ...patch } })

  it('accepts every valid PMCC entry', () => {
    fc.assert(
      fc.property(validPmcc, (input) => {
        expect(openPmcc(input)).toEqual({ phase: 'PMCC_OPEN' })
      })
    )
  })

  it('rejects a short strike at or below the LEAPS strike', () => {
    fc.assert(
      fc.property(validPmcc, positiveMoney(), positiveMoney(), (input, a, b) => {
        const [low, high] = new Decimal(a).lte(b) ? [a, b] : [b, a]
        const error = validationErrorOf(() =>
          openPmcc(withLeg(withLeg(input, 'long', { strike: high }), 'short', { strike: low }))
        )
        expect(error.field).toBe('short.strike')
        expect(error.code).toBe('strike_not_above_long')
      })
    )
  })

  it('rejects a short expiration on or after the LEAPS expiration', () => {
    fc.assert(
      fc.property(validPmcc, fc.boolean(), (input, swap) => {
        const shortExp = input.short.expiration
        const longExp = input.long.expiration
        const broken = swap
          ? withLeg(withLeg(input, 'short', { expiration: longExp }), 'long', {
              expiration: shortExp
            })
          : withLeg(input, 'short', { expiration: longExp })
        const error = validationErrorOf(() => openPmcc(broken))
        expect(error.field).toBe('short.expiration')
        expect(error.code).toBe('short_not_before_long')
      })
    )
  })

  it('rejects a short fill at or above the LEAPS fill', () => {
    fc.assert(
      fc.property(validPmcc, nonNegativeMoney(), (input, excess) => {
        const error = validationErrorOf(() =>
          openPmcc(withLeg(input, 'short', { fillPrice: plus(input.long.fillPrice, excess) }))
        )
        expect(error.field).toBe('__pair__')
        expect(error.code).toBe('not_net_debit')
      })
    )
  })

  it('rejects a put on either leg on that leg path', () => {
    fc.assert(
      fc.property(validPmcc, fc.constantFrom('long' as const, 'short' as const), (input, side) => {
        const error = validationErrorOf(() =>
          openPmcc(withLeg(input, side, { instrumentType: 'PUT' }))
        )
        expect(error.field).toBe(`${side}.instrumentType`)
        expect(error.code).toBe('not_a_call')
      })
    )
  })

  // A valid entry with any of its cross-leg values (dates, strikes, fill prices) replaced —
  // each per-leg rule still holds, so only the shared cross-leg rules can reject it.
  const crossLegPerturbed: fc.Arbitrary<OpenPmccInput> = fc
    .record({
      input: validPmcc,
      long: fc.record({
        strike: fc.option(positiveMoney(), { nil: undefined }),
        expiration: fc.option(isoDay, { nil: undefined }),
        fillPrice: fc.option(positiveMoney(), { nil: undefined }),
        fillDate: fc.option(isoDay, { nil: undefined })
      }),
      short: fc.record({
        strike: fc.option(positiveMoney(), { nil: undefined }),
        expiration: fc.option(isoDay, { nil: undefined }),
        fillPrice: fc.option(positiveMoney(), { nil: undefined }),
        fillDate: fc.option(isoDay, { nil: undefined })
      })
    })
    .map(({ input, long, short }) => {
      const merge = (leg: OpenPmccLegInput, patch: typeof long): OpenPmccLegInput => ({
        ...leg,
        strike: patch.strike ?? leg.strike,
        expiration: patch.expiration ?? leg.expiration,
        fillPrice: patch.fillPrice ?? leg.fillPrice,
        fillDate: patch.fillDate ?? leg.fillDate
      })
      return { ...input, long: merge(input.long, long), short: merge(input.short, short) }
    })

  it('accepts exactly when the shared cross-leg rules report no issues, and throws the first', () => {
    fc.assert(
      fc.property(crossLegPerturbed, (input) => {
        const [first] = pmccCrossLegIssues(input)
        if (first === undefined) {
          expect(openPmcc(input)).toEqual({ phase: 'PMCC_OPEN' })
        } else {
          const error = validationErrorOf(() => openPmcc(input))
          expect({ field: error.field, code: error.code, message: error.message }).toEqual(first)
        }
      })
    )
  })

  it('reports each cross-leg rule independently of the others', () => {
    fc.assert(
      fc.property(crossLegPerturbed, (input) => {
        const codes = pmccCrossLegIssues(input).map(({ code }) => code)
        const { long, short } = input
        const expected = {
          strike_not_above_long: new Decimal(short.strike).lte(long.strike),
          not_net_debit: new Decimal(long.fillPrice).lte(short.fillPrice),
          short_not_before_long: short.expiration >= long.expiration,
          long_after_short: long.fillDate > short.fillDate
        }
        Object.entries(expected).forEach(([code, broken]) => {
          expect(codes.includes(code)).toBe(broken)
        })
      })
    )
  })

  it('only ever reports a field in PmccField', () => {
    const legKeys = [
      'underlying',
      'instrumentType',
      'deliverableShares',
      'strike',
      'expiration',
      'contracts',
      'fillPrice',
      'fillDate',
      'fees'
    ] as const satisfies ReadonlyArray<keyof OpenPmccLegInput>
    const pmccFields = new Set<string>([
      'ticker',
      '__pair__',
      ...legKeys.flatMap((key) => [`long.${key}`, `short.${key}`] satisfies PmccField[])
    ])
    const money = fc.integer({ min: -5, max: 150 }).map(String)
    const anyLeg: fc.Arbitrary<OpenPmccLegInput> = fc.record({
      underlying: fc.constantFrom('XYZ', 'ABC'),
      instrumentType: fc.constantFrom('CALL' as const, 'PUT' as const),
      deliverableShares: fc.constantFrom(100, 50),
      strike: money,
      expiration: isoDay,
      contracts: fc.constantFrom(0, 1, 2, 1.5),
      fillPrice: money,
      fillDate: isoDay,
      fees: fc.integer({ min: -2, max: 2 }).map(String)
    })
    fc.assert(
      fc.property(
        fc.record({
          ticker: fc.constantFrom('XYZ', 'xyz'),
          long: anyLeg,
          short: anyLeg,
          referenceDate: isoDay
        }),
        (input) => {
          try {
            openPmcc(input)
          } catch (error) {
            if (!(error instanceof ValidationError)) throw error
            expect(pmccFields).toContain(error.field)
          }
        }
      )
    )
  })
})

// [US-105] The LEAPS roll's shape rules hold for every open short call and are skipped without one.
describe('rollPmccLeaps', () => {
  // Before every `isoDay` (2020+): the LEAPS and the roll fill then, so no fill-date rule fires
  // and no generated replacement expires on or before the fill.
  const BEFORE_EVERY_DAY = '2019-12-31'
  const plus = (a: string, b: string): string => new Decimal(a).plus(b).toFixed(4)

  it('accepts exactly the replacement dates after the live short by independent UTC chronology', () => {
    fc.assert(
      fc.property(isoDay, isoDay, (newExpiration, shortExpiration) => {
        const input = {
          currentPhase: 'PMCC_OPEN' as const,
          currentLeaps: { strike: '80', expiration: '2099-01-01' },
          openShort: { strike: '110', expiration: shortExpiration },
          lastEventDate: BEFORE_EVERY_DAY,
          fillDate: BEFORE_EVERY_DAY,
          newStrike: '85',
          newExpiration,
          proceedsPerContract: '26',
          replacementDebitPerContract: '25'
        }
        const covered =
          new Date(`${shortExpiration}T00:00:00Z`) < new Date(`${newExpiration}T00:00:00Z`)
        if (covered) {
          expect(rollPmccLeaps(input)).toEqual({ phase: 'PMCC_OPEN' })
        } else {
          expect(validationErrorOf(() => rollPmccLeaps(input))).toMatchObject({
            field: 'newExpiration',
            code: 'long_not_after_short',
            message: 'LEAPS call must expire after the short call.'
          })
        }
      })
    )
  })

  it('without an open short, still rejects a replacement expiring on or before its fill', () => {
    fc.assert(
      fc.property(orderedDays(2), ([newExpiration, fillDate]) => {
        expect(
          validationErrorOf(() =>
            rollPmccLeaps({
              currentPhase: 'PMCC_OPEN',
              currentLeaps: { strike: '80', expiration: '2099-01-01' },
              openShort: null,
              lastEventDate: BEFORE_EVERY_DAY,
              fillDate,
              newStrike: '85',
              newExpiration,
              proceedsPerContract: '26',
              replacementDebitPerContract: '25'
            })
          )
        ).toMatchObject({
          field: 'newExpiration',
          code: 'expiration_not_after_fill',
          message: 'Expiration must be after the fill date.'
        })
      })
    )
  })

  /** A current LEAPS and a replacement that differ in strike, expiration, or both. */
  const changedRoll = fc.oneof(
    fc.record({
      strikes: fc.uniqueArray(positiveMoney(), { minLength: 2, maxLength: 2 }),
      days: fc.tuple(isoDay, isoDay)
    }),
    fc.record({
      strikes: positiveMoney().map((strike) => [strike, strike]),
      days: fc.uniqueArray(isoDay, { minLength: 2, maxLength: 2 })
    })
  )

  it('rejects a replacement expiring on or before the open short, whatever the current LEAPS', () => {
    fc.assert(
      fc.property(
        orderedDays(2),
        positiveMoney(),
        positiveMoney(),
        positiveMoney(),
        positiveMoney(),
        positiveMoney(),
        isoDay,
        (
          [newExpiration, shortExpiration],
          newStrike,
          strikeGap,
          currentStrike,
          proceeds,
          debit,
          currentExpiration
        ) => {
          const error = validationErrorOf(() =>
            rollPmccLeaps({
              currentPhase: 'PMCC_OPEN',
              currentLeaps: {
                strike: currentStrike,
                expiration: currentExpiration
              },
              fillDate: BEFORE_EVERY_DAY,
              lastEventDate: BEFORE_EVERY_DAY,
              openShort: { strike: plus(newStrike, strikeGap), expiration: shortExpiration },
              newStrike,
              newExpiration,
              proceedsPerContract: proceeds,
              replacementDebitPerContract: debit
            })
          )
          expect(error.field).toBe('newExpiration')
          expect(error.code).toBe('long_not_after_short')
        }
      )
    )
  })

  it('rejects a replacement strike at or above the open short strike', () => {
    fc.assert(
      fc.property(
        strictlyOrderedDays(2),
        positiveMoney(),
        nonNegativeMoney(),
        positiveMoney(),
        positiveMoney(),
        positiveMoney(),
        isoDay,
        (
          [shortExpiration, newExpiration],
          shortStrike,
          strikeGap,
          currentStrike,
          proceeds,
          debit,
          currentExpiration
        ) => {
          const error = validationErrorOf(() =>
            rollPmccLeaps({
              currentPhase: 'PMCC_OPEN',
              currentLeaps: {
                strike: currentStrike,
                expiration: currentExpiration
              },
              fillDate: BEFORE_EVERY_DAY,
              lastEventDate: BEFORE_EVERY_DAY,
              openShort: { strike: shortStrike, expiration: shortExpiration },
              newStrike: plus(shortStrike, strikeGap),
              newExpiration,
              proceedsPerContract: proceeds,
              replacementDebitPerContract: debit
            })
          )
          expect(error.field).toBe('newStrike')
          expect(error.code).toBe('strike_not_below_short')
        }
      )
    )
  })

  it('applies no shape rule when no short call is open', () => {
    fc.assert(
      fc.property(
        changedRoll,
        positiveMoney(),
        positiveMoney(),
        (
          { strikes: [currentStrike, newStrike], days: [currentExpiration, newExpiration] },
          proceeds,
          debit
        ) => {
          expect(
            rollPmccLeaps({
              currentPhase: 'PMCC_OPEN',
              currentLeaps: {
                strike: currentStrike,
                expiration: currentExpiration
              },
              fillDate: BEFORE_EVERY_DAY,
              lastEventDate: BEFORE_EVERY_DAY,
              openShort: null,
              newStrike,
              newExpiration,
              proceedsPerContract: proceeds,
              replacementDebitPerContract: debit
            })
          ).toEqual({ phase: 'PMCC_OPEN' })
        }
      )
    )
  })

  it('accepts a changed replacement below the short strike and expiring after the short', () => {
    fc.assert(
      fc.property(
        // The current and replacement LEAPS both expire after the short, on distinct days in
        // either order, so the roll changes its expiration even at an unchanged strike.
        strictlyOrderedDays(3),
        fc.boolean(),
        fc.oneof(
          fc.uniqueArray(positiveMoney(), { minLength: 2, maxLength: 2 }),
          positiveMoney().map((strike) => [strike, strike])
        ),
        positiveMoney(),
        positiveMoney(),
        positiveMoney(),
        (
          [shortExpiration, earlier, later],
          extendsCoverage,
          [currentStrike, newStrike],
          strikeGap,
          proceeds,
          debit
        ) => {
          const [currentExpiration, newExpiration] = extendsCoverage
            ? [earlier, later]
            : [later, earlier]
          expect(
            rollPmccLeaps({
              currentPhase: 'PMCC_OPEN',
              currentLeaps: {
                strike: currentStrike,
                expiration: currentExpiration
              },
              fillDate: BEFORE_EVERY_DAY,
              lastEventDate: BEFORE_EVERY_DAY,
              openShort: { strike: plus(newStrike, strikeGap), expiration: shortExpiration },
              newStrike,
              newExpiration,
              proceedsPerContract: proceeds,
              replacementDebitPerContract: debit
            })
          ).toEqual({ phase: 'PMCC_OPEN' })
        }
      )
    )
  })
})

// [US-115] Selling a subsequent short call: the two guards win over everything else, and past
// them the engine agrees with the rules it shares with the form.
describe('sellPmccShort', () => {
  const plus = (a: string, b: string): string => new Decimal(a).plus(b).toFixed(4)

  const filledLeg = fc.record({ strike: positiveMoney(), expiration: isoDay, fillDate: isoDay })

  // Every field drawn freely, shape-invalid values included; the phase and open short are set
  // per property.
  const anySale = (
    currentPhase: fc.Arbitrary<WheelPhase>,
    openShort: fc.Arbitrary<SellPmccShortInput['openShort']>
  ): fc.Arbitrary<SellPmccShortInput> =>
    fc.record({
      currentPhase,
      openShort,
      leaps: fc.record({
        strike: positiveMoney(),
        expiration: isoDay,
        fillDate: isoDay,
        contracts
      }),
      previousShortRetiredOn: fc.option(isoDay, { nil: null }),
      today: isoDay,
      strike: signedMoney(),
      expiration: isoDay,
      contracts: fc.constantFrom(-1, 0, 1, 1.5, 2, 60),
      fillPrice: signedMoney(),
      fees: signedMoney(10),
      fillDate: isoDay
    })

  // A valid sale: floors ≤ fill ≤ today ≤ expiration, fill < expiration < LEAPS expiration,
  // contracts within the LEAPS count and the strike above the LEAPS strike.
  const validSale: fc.Arbitrary<SellPmccShortInput> = fc
    .record({
      days: strictlyOrderedDays(4),
      leapsFilledEarly: fc.boolean(),
      previousShort: fc.constantFrom('early' as const, 'fill' as const, 'none' as const),
      todayIsExpiration: fc.boolean(),
      leapsStrike: positiveMoney(),
      strikeGap: positiveMoney(),
      leapsContracts: contracts,
      coveredShare: fc.double({ min: 0, max: 1, noNaN: true }),
      fillPrice: positiveMoney(),
      fees: nonNegativeMoney(10)
    })
    .map(({ days: [early, fillDate, expiration, leapsExpiration], ...r }) => ({
      currentPhase: 'PMCC_OPEN' as const,
      openShort: null,
      leaps: {
        strike: r.leapsStrike,
        expiration: leapsExpiration,
        fillDate: r.leapsFilledEarly ? early : fillDate,
        contracts: r.leapsContracts
      },
      previousShortRetiredOn: { early, fill: fillDate, none: null }[r.previousShort],
      today: r.todayIsExpiration ? expiration : fillDate,
      strike: plus(r.leapsStrike, r.strikeGap),
      expiration,
      contracts: Math.max(1, Math.ceil(r.coveredShare * r.leapsContracts)),
      fillPrice: r.fillPrice,
      fees: r.fees,
      fillDate
    }))

  // Each value is replaced one time in four, so about one draw in eight keeps the whole valid
  // sale and the property sees both outcomes.
  const sometimes = <T>(replacement: fc.Arbitrary<T>): fc.Arbitrary<T | undefined> =>
    fc.oneof(
      { arbitrary: fc.constant(undefined), weight: 3 },
      { arbitrary: replacement, weight: 1 }
    )

  // A valid sale with any of the values the shared rules read replaced — the shape rules still
  // hold, so only pmccSubsequentShortIssues can reject it.
  const sharedRulePerturbed: fc.Arbitrary<SellPmccShortInput> = fc
    .record({
      sale: validSale,
      contracts: sometimes(contracts),
      strike: sometimes(positiveMoney()),
      expiration: sometimes(isoDay),
      fillDate: sometimes(isoDay),
      today: sometimes(isoDay),
      leapsFillDate: sometimes(isoDay),
      previousShortRetiredOn: sometimes(fc.option(isoDay, { nil: null }))
    })
    .map(({ sale, leapsFillDate, ...patch }) => ({
      ...sale,
      contracts: patch.contracts ?? sale.contracts,
      strike: patch.strike ?? sale.strike,
      expiration: patch.expiration ?? sale.expiration,
      fillDate: patch.fillDate ?? sale.fillDate,
      today: patch.today ?? sale.today,
      previousShortRetiredOn:
        patch.previousShortRetiredOn === undefined
          ? sale.previousShortRetiredOn
          : patch.previousShortRetiredOn,
      leaps: { ...sale.leaps, fillDate: leapsFillDate ?? sale.leaps.fillDate }
    }))

  it('rejects every phase other than PMCC_OPEN, whatever the rest of the input', () => {
    fc.assert(
      fc.property(
        anySale(
          wheelPhase.filter((phase) => phase !== 'PMCC_OPEN'),
          fc.option(filledLeg, { nil: null })
        ),
        (input) => {
          const error = validationErrorOf(() => sellPmccShort(input))
          expect({ field: error.field, code: error.code }).toEqual({
            field: '__phase__',
            code: 'invalid_phase'
          })
        }
      )
    )
  })

  it('rejects a PMCC_OPEN position with an open short call, whatever the rest of the input', () => {
    fc.assert(
      fc.property(anySale(fc.constant('PMCC_OPEN'), filledLeg), (input) => {
        const error = validationErrorOf(() => sellPmccShort(input))
        expect({ field: error.field, code: error.code, message: error.message }).toEqual({
          field: '__root__',
          code: 'short_call_already_open',
          message: 'This PMCC already has an open short call — roll it instead.'
        })
      })
    )
  })
  it('accepts exactly when the shared rules report no issues, and throws the first', () => {
    fc.assert(
      fc.property(sharedRulePerturbed, (input) => {
        const [first] = pmccSubsequentShortIssues({ ...input, short: input })
        if (first === undefined) {
          expect(sellPmccShort(input)).toEqual({ phase: 'PMCC_OPEN' })
        } else {
          const error = validationErrorOf(() => sellPmccShort(input))
          expect({ field: error.field, code: error.code, message: error.message }).toEqual(first)
        }
      })
    )
  })
})

// [US-119] Retiring a PMCC short call: record its expiration, or buy it back early.
describe('PMCC short-call retirement', () => {
  const shift = (day: string, days: number): string =>
    format(addDays(parseISO(day), days), 'yyyy-MM-dd')

  // A richer leg than PmccShortCallTerms, as the service passes its own PmccShortLeg.
  const richShort = fc
    .record({ terms: shortCallTerms, id: fc.uuid(), contracts })
    .map(({ terms, ...extra }) => ({ ...terms, ...extra }))

  // The reference date falls a few days either side of the expiration (the boundary is drawn
  // often), or anywhere at all.
  const expiryAttempt = fc
    .record({
      openShort: shortCallTerms,
      offset: fc.integer({ min: -3, max: 3 }),
      anyDay: isoDay,
      nearExpiration: fc.boolean()
    })
    .map(({ openShort, offset, anyDay, nearExpiration }) => ({
      currentPhase: 'PMCC_OPEN' as const,
      openShort,
      referenceDate: nearExpiration ? shift(openShort.expiration, offset) : anyDay
    }))

  // A close with its short known to be open, so a property can read the short's dates.
  type OpenShortClose<S extends PmccShortCallTerms> = ClosePmccShortEarlyInput<S> & {
    openShort: S
  }

  // sold ≤ fill ≤ min(expiration, today): the fill and both upper bounds drawn in order, then
  // the two bounds assigned either way round.
  const inWindowClose = <S extends PmccShortCallTerms>(
    short: fc.Arbitrary<S>
  ): fc.Arbitrary<OpenShortClose<S>> =>
    fc
      .record({
        short,
        days: orderedDays(4),
        expirationFirst: fc.boolean(),
        cost: positiveMoney(),
        fees: nonNegativeMoney(10)
      })
      .map(({ short: s, days: [sold, fillDate, a, b], expirationFirst, cost, fees }) => ({
        currentPhase: 'PMCC_OPEN' as const,
        openShort: {
          ...s,
          fillDate: sold,
          expiration: expirationFirst ? a : b
        },
        costToClosePerContract: cost,
        fees,
        fillDate,
        referenceDate: expirationFirst ? b : a
      }))

  it('expirePmccShort accepts exactly when the reference date is after the expiration', () => {
    fc.assert(
      fc.property(expiryAttempt, (input) => {
        const { expiration } = input.openShort
        if (isAfter(parseISO(input.referenceDate), parseISO(expiration))) {
          expect(expirePmccShort(input).fillDate).toBe(expiration)
        } else {
          const error = validationErrorOf(() => expirePmccShort(input))
          expect({ field: error.field, code: error.code, message: error.message }).toEqual({
            field: 'expiration',
            code: 'too_early',
            message: `Cannot record expiration until after the expiration date (${expiration})`
          })
        }
      })
    )
  })

  it("expirePmccShort returns PMCC_OPEN and the caller's own short, by reference", () => {
    fc.assert(
      fc.property(richShort, fc.integer({ min: 1, max: 400 }), (openShort, daysAfter) => {
        const accepted = expirePmccShort({
          currentPhase: 'PMCC_OPEN',
          openShort,
          referenceDate: shift(openShort.expiration, daysAfter)
        })
        expect(accepted.phase).toBe('PMCC_OPEN')
        expect(accepted.openShort).toBe(openShort)
      })
    )
  })

  // The cost runs to $1,000 a share, above any credit, so a losing buyback is accepted too.
  it("closePmccShortEarly accepts any positive cost with an in-window fill, returning PMCC_OPEN and the caller's own short by reference", () => {
    fc.assert(
      fc.property(inWindowClose(richShort), (input) => {
        const accepted = closePmccShortEarly(input)
        expect(accepted.phase).toBe('PMCC_OPEN')
        expect(accepted.openShort).toBe(input.openShort)
      })
    )
  })

  it('closePmccShortEarly rejects a non-positive cost before any fee or fill-date rule', () => {
    fc.assert(
      fc.property(
        shortCallTerms,
        nonPositiveMoney(),
        signedMoney(10),
        isoDay,
        isoDay,
        (openShort, cost, fees, fillDate, referenceDate) => {
          const error = validationErrorOf(() =>
            closePmccShortEarly({
              currentPhase: 'PMCC_OPEN',
              openShort,
              costToClosePerContract: cost,
              fees,
              fillDate,
              referenceDate
            })
          )
          expect({ field: error.field, code: error.code }).toEqual({
            field: 'costToClosePerContract',
            code: 'must_be_positive'
          })
        }
      )
    )
  })

  it('closePmccShortEarly accepts exactly when the shared fill-date rules report none, and throws the first', () => {
    // An in-window close with the fill date moved anywhere, so only the shared rules can reject.
    const anyFill = fc
      .record({ close: inWindowClose(shortCallTerms), fillDate: isoDay, moved: fc.boolean() })
      .map(({ close, fillDate, moved }) => (moved ? { ...close, fillDate } : close))
    fc.assert(
      fc.property(anyFill, (input) => {
        const [first] = pmccShortCloseIssues({
          openShort: input.openShort,
          fillDate: input.fillDate,
          today: input.referenceDate
        })
        if (first === undefined) {
          expect(closePmccShortEarly(input).phase).toBe('PMCC_OPEN')
        } else {
          const error = validationErrorOf(() => closePmccShortEarly(input))
          expect({ field: error.field, code: error.code, message: error.message }).toEqual(first)
        }
      })
    )
  })

  it.each([
    {
      name: 'expirePmccShort',
      run: (referenceDate: string) =>
        expirePmccShort({ currentPhase: 'PMCC_OPEN', openShort: null, referenceDate })
    },
    {
      name: 'closePmccShortEarly',
      run: (referenceDate: string) =>
        closePmccShortEarly({
          currentPhase: 'PMCC_OPEN',
          openShort: null,
          costToClosePerContract: '0',
          fees: '-1',
          fillDate: referenceDate,
          referenceDate
        })
    }
  ])('$name rejects a PMCC with no open short call, whatever the reference date', ({ run }) => {
    fc.assert(
      fc.property(isoDay, (referenceDate) => {
        const error = validationErrorOf(() => run(referenceDate))
        expect({ field: error.field, code: error.code, message: error.message }).toEqual({
          field: '__root__',
          code: 'no_open_short_call',
          message: 'This PMCC has no open short call to retire.'
        })
      })
    )
  })
})

// [US-120] Selling the LEAPS ends the PMCC — but never under an open short call.
describe('closePmccLeaps', () => {
  const shift = (day: string, days: number): string =>
    format(addDays(parseISO(day), days), 'yyyy-MM-dd')

  // Any sale of a PMCC_OPEN position holding only its LEAPS: the floor a few days either side of
  // today and the fill a few days either side of the floor, price and fees of either sign.
  const leapsSale: fc.Arbitrary<ClosePmccLeapsInput> = fc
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
      const floorDate = shift(today, -floorBack)
      return {
        currentPhase: 'PMCC_OPEN' as const,
        openShort: null,
        salePricePerShare,
        fees,
        fillDate: shift(floorDate, fillAfterFloor),
        floor: { kind, date: floorDate },
        today
      }
    })

  it('refuses every sale under an open short call, whatever its other values', () => {
    fc.assert(
      fc.property(leapsSale, shortCallTerms, (sale, openShort) => {
        const error = validationErrorOf(() => closePmccLeaps({ ...sale, openShort }))
        expect({ field: error.field, code: error.code, message: error.message }).toEqual({
          field: '__root__',
          code: 'short_call_open',
          message:
            'This PMCC has an open short call — selling the LEAPS would leave it naked. Retire or roll the short call first.'
        })
      })
    )
  })

  it('closes in PMCC_CLOSED exactly when the shared rules report none, and throws the first', () => {
    fc.assert(
      fc.property(leapsSale, (sale) => {
        const [first] = pmccLeapsCloseIssues(sale)
        if (first === undefined) {
          expect(closePmccLeaps(sale)).toEqual({ phase: 'PMCC_CLOSED' })
        } else {
          const error = validationErrorOf(() => closePmccLeaps(sale))
          expect({ field: error.field, code: error.code, message: error.message }).toEqual(first)
        }
      })
    )
  })
})

describe('assignPmccShort', () => {
  const shift = (day: string, days: number): string =>
    format(addDays(parseISO(day), days), 'yyyy-MM-dd')

  // A day offset inside [lo, hi] in most draws, else 1–5 days past either end.
  const offsetAround = (lo: number, hi: number): fc.Arbitrary<number> =>
    fc.oneof(
      { arbitrary: fc.integer({ min: lo, max: hi }), weight: 4 },
      { arbitrary: fc.integer({ min: 1, max: 5 }).map((n) => lo - n), weight: 1 },
      { arbitrary: fc.integer({ min: 1, max: 5 }).map((n) => hi + n), weight: 1 }
    )

  // Valid in most draws (weight 9), the guarded bad value otherwise.
  const mostly = (
    valid: fc.Arbitrary<string>,
    invalid: fc.Arbitrary<string>
  ): fc.Arbitrary<string> =>
    fc.oneof({ arbitrary: valid, weight: 9 }, { arbitrary: invalid, weight: 1 })

  // Any assignment of a PMCC_OPEN position's open short call, sold on a day and expiring up to
  // 60 days on. Each date sits mostly inside its window and otherwise just past one end (the
  // assignment around [sale, min(expiration, today)], the settlement around [assignment, today],
  // the last trade up to 30 days before the closing date); prices and fees are mostly valid, and
  // the LEAPS mostly match the short contracts — so roughly a third of draws are accepted and
  // every rule breaks in some.
  const assignment: fc.Arbitrary<AssignPmccShortInput> = fc
    .record({
      settlement: fc.constantFrom(...PmccAssignmentSettlement.options),
      soldOn: isoDay,
      strike: positiveMoney(500),
      life: fc.integer({ min: 1, max: 60 }),
      todayAfterSale: fc.integer({ min: 0, max: 90 }),
      shortContracts: fc.integer({ min: 1, max: 5 }),
      extraLeaps: fc.oneof(
        { arbitrary: fc.constant(0), weight: 3 },
        { arbitrary: fc.integer({ min: -4, max: 4 }), weight: 1 }
      ),
      salePricePerShare: mostly(positiveMoney(100), nonPositiveMoney(100)),
      sharePricePerShare: mostly(positiveMoney(500), nonPositiveMoney(500)),
      leapsFees: mostly(nonNegativeMoney(10), nonPositiveMoney(10)),
      shareFees: mostly(nonNegativeMoney(10), nonPositiveMoney(10))
    })
    .chain((draw) =>
      offsetAround(0, Math.min(draw.life, draw.todayAfterSale)).chain((assignmentAfterSale) =>
        fc.record({
          draw: fc.constant(draw),
          assignmentAfterSale: fc.constant(assignmentAfterSale),
          settlementAfterAssignment: offsetAround(
            0,
            Math.max(0, draw.todayAfterSale - assignmentAfterSale)
          ),
          lastTradeBeforeClosing: offsetAround(0, 30)
        })
      )
    )
    .map(({ draw, assignmentAfterSale, settlementAfterAssignment, lastTradeBeforeClosing }) => {
      const assignmentDate = shift(draw.soldOn, assignmentAfterSale)
      const settlementDate = shift(assignmentDate, settlementAfterAssignment)
      const closingDate = draw.settlement === 'EXERCISE' ? assignmentDate : settlementDate
      return {
        currentPhase: 'PMCC_OPEN' as const,
        settlement: draw.settlement,
        openShort: {
          strike: draw.strike,
          expiration: shift(draw.soldOn, draw.life),
          fillDate: draw.soldOn,
          contracts: draw.shortContracts
        },
        leapsContracts: Math.max(1, draw.shortContracts + draw.extraLeaps),
        lastTradeDate: shift(closingDate, -lastTradeBeforeClosing),
        today: shift(draw.soldOn, draw.todayAfterSale),
        assignmentDate,
        settlementDate,
        salePricePerShare: draw.salePricePerShare,
        sharePricePerShare: draw.sharePricePerShare,
        leapsFees: draw.leapsFees,
        shareFees: draw.shareFees
      }
    })

  it('refuses every assignment of a PMCC with no open short call, whatever its other values', () => {
    fc.assert(
      fc.property(assignment, (input) => {
        const error = validationErrorOf(() => assignPmccShort({ ...input, openShort: null }))
        expect({ field: error.field, code: error.code, message: error.message }).toEqual({
          field: '__root__',
          code: 'no_open_short_call',
          message: 'This PMCC has no open short call to assign.'
        })
      })
    )
  })

  it('throws exactly when the shared rules report an issue, and throws the first', () => {
    fc.assert(
      fc.property(assignment, ({ openShort, ...input }) => {
        if (openShort === null) throw new Error('the generator always draws an open short')
        const [first] = pmccAssignmentIssues({ ...input, openShort })
        if (first === undefined) {
          expect(() => assignPmccShort({ ...input, openShort })).not.toThrow()
        } else {
          const error = validationErrorOf(() => assignPmccShort({ ...input, openShort }))
          expect({ field: error.field, code: error.code, message: error.message }).toEqual(first)
        }
      })
    )
  })

  it("when accepted, returns the settlement map's phase and closes, and pmccClosingDate", () => {
    fc.assert(
      fc.property(assignment, ({ openShort, ...input }) => {
        if (openShort === null) throw new Error('the generator always draws an open short')
        if (pmccAssignmentIssues({ ...input, openShort }).length > 0) return
        const { closes, phase } = PMCC_ASSIGNMENT_SETTLEMENT[input.settlement]
        expect(assignPmccShort({ ...input, openShort })).toEqual({
          settlement: input.settlement,
          phase,
          closes,
          closingDate: pmccClosingDate(input)
        })
      })
    )
  })
})
