// Property tests: algebraic invariants of the cost-basis engine that hold for any input,
// complementing the worked examples in costbasis.test.ts.
import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import Decimal from 'decimal.js'
import { differenceInCalendarDays, parseISO } from 'date-fns'
import {
  calculateAssignmentBasis,
  calculateCallAway,
  calculateCcClose,
  calculateCcOpenBasis,
  calculateCspClose,
  calculateCspExpiration,
  calculateInitialCspBasis,
  calculateRollBasis,
  computeUnrealizedPnl,
  calculatePmccOpeningDebit,
  calculatePmccLedger,
  computePmccUnrealizedPnl,
  projectPmccLedger,
  contributionDollars,
  settlePmccAssignment,
  settlePmccClose
} from './costbasis'
import type {
  PmccAssignmentSettlementInput,
  PmccCloseSettlementInput,
  PmccContribution,
  PmccLedgerInput,
  PmccLedgerTotals,
  PmccLedgerWithStrike,
  PmccOpeningDebitInput,
  PmccUnrealizedPnlInput
} from './costbasis'
import {
  contracts,
  isoDay,
  nonNegativeMoney,
  nonPositiveMoney,
  pmccContribution,
  pmccMarkedLeg,
  positiveMoney,
  signedMoney
} from './test-fixtures/arbitraries'
import { pmccMaxIfCalled } from './pmcc-card'

const SHARES_PER_CONTRACT = 100

const money = (value: string | number | Decimal): Decimal => new Decimal(value)

/** Engines return money as strings of varying precision; compare them as exact 4-dp amounts. */
function expectSameAmount(actual: string, expected: string | Decimal): void {
  expect(money(actual).toFixed(4)).toBe(money(expected).toFixed(4))
}

describe('calculateInitialCspBasis', () => {
  it('total premium is linear in contracts while basis per share ignores them', () => {
    fc.assert(
      fc.property(positiveMoney(), positiveMoney(), contracts, (strike, premium, n) => {
        const one = calculateInitialCspBasis({ strike, premiumPerContract: premium, contracts: 1 })
        const many = calculateInitialCspBasis({ strike, premiumPerContract: premium, contracts: n })
        expectSameAmount(many.totalPremiumCollected, money(one.totalPremiumCollected).times(n))
        expectSameAmount(many.basisPerShare, one.basisPerShare)
      })
    )
  })

  it('basis plus premium recovers the strike, and total premium scales by shares', () => {
    fc.assert(
      fc.property(positiveMoney(), positiveMoney(), contracts, (strike, premium, n) => {
        const result = calculateInitialCspBasis({
          strike,
          premiumPerContract: premium,
          contracts: n
        })
        expectSameAmount(money(result.basisPerShare).plus(premium).toString(), strike)
        expectSameAmount(
          result.totalPremiumCollected,
          money(premium).times(SHARES_PER_CONTRACT * n)
        )
      })
    )
  })
})

describe('calculateCspClose', () => {
  it('P&L is the per-contract spread times shares, and its percentage is relative to the open premium', () => {
    fc.assert(
      fc.property(positiveMoney(), nonNegativeMoney(), contracts, (open, close, n) => {
        const result = calculateCspClose({
          openPremiumPerContract: open,
          closePricePerContract: close,
          contracts: n
        })
        const spread = money(open).minus(close)
        expectSameAmount(result.finalPnl, spread.times(SHARES_PER_CONTRACT * n))
        expectSameAmount(result.pnlPercentage, spread.div(open).times(100).toDecimalPlaces(4))
      })
    )
  })

  it('closing at zero is the same P&L as letting the put expire', () => {
    fc.assert(
      fc.property(positiveMoney(), contracts, (open, n) => {
        const closed = calculateCspClose({
          openPremiumPerContract: open,
          closePricePerContract: '0',
          contracts: n
        })
        const expired = calculateCspExpiration({ openPremiumPerContract: open, contracts: n })
        expect(closed).toEqual(expired)
      })
    )
  })

  it('a covered-call close books the same leg P&L as a put close on the same fills', () => {
    fc.assert(
      fc.property(positiveMoney(), nonNegativeMoney(), contracts, (open, close, n) => {
        const input = { openPremiumPerContract: open, closePricePerContract: close, contracts: n }
        expect(calculateCcClose(input).ccLegPnl).toBe(calculateCspClose(input).finalPnl)
      })
    )
  })
})

describe('calculateAssignmentBasis', () => {
  const premiumLeg = fc.record({
    legRole: fc.constantFrom('CSP_OPEN', 'ROLL_TO'),
    premiumPerContract: positiveMoney(),
    contracts
  })

  it('basis is strike less every premium per share; total sums each leg by its own shares', () => {
    fc.assert(
      fc.property(
        positiveMoney(),
        contracts,
        fc.array(premiumLeg, { minLength: 1, maxLength: 6 }),
        (strike, n, premiumLegs) => {
          const result = calculateAssignmentBasis({ strike, contracts: n, premiumLegs })
          const perShare = premiumLegs.reduce(
            (sum, leg) => sum.plus(leg.premiumPerContract),
            money(0)
          )
          const total = premiumLegs.reduce(
            (sum, leg) =>
              sum.plus(money(leg.premiumPerContract).times(SHARES_PER_CONTRACT * leg.contracts)),
            money(0)
          )
          expectSameAmount(result.basisPerShare, money(strike).minus(perShare))
          expectSameAmount(result.totalPremiumCollected, total)
          expect(result.sharesHeld).toBe(SHARES_PER_CONTRACT * n)
          expect(result.premiumWaterfall.map((entry) => entry.amount)).toEqual(
            premiumLegs.map((leg) => leg.premiumPerContract)
          )
        }
      )
    )
  })

  it('a single CSP leg agrees with the initial CSP basis', () => {
    fc.assert(
      fc.property(positiveMoney(), positiveMoney(), contracts, (strike, premium, n) => {
        const initial = calculateInitialCspBasis({
          strike,
          premiumPerContract: premium,
          contracts: n
        })
        const assigned = calculateAssignmentBasis({
          strike,
          contracts: n,
          premiumLegs: [{ legRole: 'CSP_OPEN', premiumPerContract: premium, contracts: n }]
        })
        expectSameAmount(assigned.basisPerShare, initial.basisPerShare)
        expectSameAmount(assigned.totalPremiumCollected, initial.totalPremiumCollected)
      })
    )
  })
})

describe('calculateCcOpenBasis', () => {
  const ccOpen = fc
    .tuple(positiveMoney(), nonNegativeMoney(100_000), positiveMoney(), contracts, contracts)
    .map(([prev, prevTotal, premium, a, b]) => ({
      prevBasisPerShare: prev,
      prevTotalPremiumCollected: prevTotal,
      ccPremiumPerContract: premium,
      contracts: Math.min(a, b),
      positionContracts: Math.max(a, b)
    }))

  it('never raises the basis and always books the full premium', () => {
    fc.assert(
      fc.property(ccOpen, (input) => {
        const result = calculateCcOpenBasis(input)
        const basis = money(result.basisPerShare)
        expect(basis.lte(input.prevBasisPerShare)).toBe(true)
        expect(basis.gte(money(input.prevBasisPerShare).minus(input.ccPremiumPerContract))).toBe(
          true
        )
        expectSameAmount(
          result.totalPremiumCollected,
          money(input.prevTotalPremiumCollected).plus(
            money(input.ccPremiumPerContract).times(SHARES_PER_CONTRACT * input.contracts)
          )
        )
      })
    )
  })

  it('covering the whole position lowers the basis by exactly the premium', () => {
    fc.assert(
      fc.property(ccOpen, (partial) => {
        const input = { ...partial, contracts: partial.positionContracts }
        const result = calculateCcOpenBasis(input)
        expectSameAmount(
          result.basisPerShare,
          money(input.prevBasisPerShare).minus(input.ccPremiumPerContract)
        )
      })
    )
  })
})

describe('calculateRollBasis', () => {
  const roll = fc.record({
    prevBasisPerShare: positiveMoney(),
    prevTotalPremiumCollected: nonNegativeMoney(100_000),
    costToClosePerContract: positiveMoney(),
    newPremiumPerContract: positiveMoney(),
    contracts,
    prevStrike: positiveMoney(),
    newStrike: positiveMoney()
  })

  const netOf = (input: {
    newPremiumPerContract: string
    costToClosePerContract: string
  }): Decimal => money(input.newPremiumPerContract).minus(input.costToClosePerContract)

  it('total premium moves by the net credit times shares, for either leg type', () => {
    fc.assert(
      fc.property(roll, fc.constantFrom('CSP', 'CC'), (base, legType) => {
        const input = { ...base, legType, positionContracts: base.contracts } as const
        const result = calculateRollBasis(input)
        expectSameAmount(
          result.totalPremiumCollected,
          money(base.prevTotalPremiumCollected).plus(
            netOf(base).times(SHARES_PER_CONTRACT * base.contracts)
          )
        )
      })
    )
  })

  it('a CSP roll shifts the basis by the strike change less the net credit', () => {
    fc.assert(
      fc.property(roll, fc.boolean(), (base, sameStrike) => {
        const input = {
          ...base,
          legType: 'CSP',
          newStrike: sameStrike ? base.prevStrike : base.newStrike
        } as const
        const result = calculateRollBasis(input)
        const strikeShift = money(input.newStrike).minus(input.prevStrike)
        expectSameAmount(
          result.basisPerShare,
          money(base.prevBasisPerShare).plus(strikeShift).minus(netOf(base))
        )
      })
    )
  })

  it('a CC roll is a CC open at the net premium, on the same position', () => {
    fc.assert(
      fc.property(roll, (base) => {
        fc.pre(money(base.newPremiumPerContract).gt(base.costToClosePerContract))
        const rolled = calculateRollBasis({
          ...base,
          legType: 'CC',
          positionContracts: base.contracts
        })
        const opened = calculateCcOpenBasis({
          prevBasisPerShare: base.prevBasisPerShare,
          prevTotalPremiumCollected: base.prevTotalPremiumCollected,
          ccPremiumPerContract: netOf(base).toFixed(4),
          contracts: base.contracts,
          positionContracts: base.contracts
        })
        expect(rolled).toEqual(opened)
      })
    )
  })

  it('a CC roll over the whole position shifts the basis by exactly the net credit', () => {
    fc.assert(
      fc.property(roll, (base) => {
        const result = calculateRollBasis({
          ...base,
          legType: 'CC',
          positionContracts: base.contracts
        })
        expectSameAmount(result.basisPerShare, money(base.prevBasisPerShare).minus(netOf(base)))
      })
    )
  })
})

describe('computeUnrealizedPnl', () => {
  it('P&L plus the cost to close equals max profit; 100% at a zero mid; signed like the spread', () => {
    fc.assert(
      fc.property(positiveMoney(), nonNegativeMoney(), contracts, (entry, mid, n) => {
        const result = computeUnrealizedPnl({ entryPremium: entry, currentMid: mid, contracts: n })
        const shares = SHARES_PER_CONTRACT * n
        expectSameAmount(
          money(result.pnl).plus(money(mid).times(shares)).toString(),
          result.maxProfit
        )
        expectSameAmount(result.maxProfit, money(entry).times(shares))
        expect(money(result.pnlPercent).lte(100)).toBe(true)
        // Only one direction: a mid of 0.0001 on a large premium also rounds to 100.0000.
        if (money(mid).isZero()) expect(money(result.pnlPercent).equals(100)).toBe(true)
        expect(money(result.pnl).comparedTo(0)).toBe(money(entry).comparedTo(mid))
      })
    )
  })

  it('rejects a non-positive entry, a negative mid, or a non-positive-integer contract count', () => {
    const valid = { entryPremium: '1.0000', currentMid: '0.5000', contracts: 1 }
    const invalid = fc.oneof(
      nonPositiveMoney().map((entryPremium) => ({ ...valid, entryPremium })),
      positiveMoney().map((m) => ({ ...valid, currentMid: money(m).neg().toFixed(4) })),
      fc
        .oneof(
          fc.integer({ max: 0 }),
          fc.double({ min: 0.5, max: 50, noInteger: true, noNaN: true })
        )
        .map((n) => ({ ...valid, contracts: n }))
    )
    fc.assert(
      fc.property(invalid, (input) => {
        expect(() => computeUnrealizedPnl(input)).toThrow()
      })
    )
  })
})

describe('calculateCallAway', () => {
  const callAway = fc.record({
    ccStrike: positiveMoney(),
    basisPerShare: positiveMoney(),
    contracts,
    positionOpenedDate: isoDay,
    fillDate: isoDay
  })

  it('P&L and capital scale with shares; cycle days agree with date-fns', () => {
    fc.assert(
      fc.property(callAway, (input) => {
        const result = calculateCallAway(input)
        const shares = SHARES_PER_CONTRACT * input.contracts
        expectSameAmount(
          result.finalPnl,
          money(input.ccStrike).minus(input.basisPerShare).times(shares)
        )
        expectSameAmount(result.capitalDeployed, money(input.basisPerShare).times(shares))
        expect(result.cycleDays).toBe(
          differenceInCalendarDays(parseISO(input.fillDate), parseISO(input.positionOpenedDate))
        )
      })
    )
  })

  it('annualized return is a rate: zero without elapsed days, signed like the P&L, and independent of size', () => {
    fc.assert(
      fc.property(callAway, contracts, (input, otherContracts) => {
        const result = calculateCallAway(input)
        const annualized = money(result.annualizedReturn)
        if (result.cycleDays <= 0) {
          expect(annualized.isZero()).toBe(true)
          return
        }
        // Rounding to 4 dp can flatten a tiny spread over a long cycle to 0.0000 —
        // the sign is only meaningful when something survived the rounding.
        if (!annualized.isZero()) {
          expect(annualized.comparedTo(0)).toBe(money(result.finalPnl).comparedTo(0))
        }
        const resized = calculateCallAway({ ...input, contracts: otherContracts })
        expect(resized.annualizedReturn).toBe(result.annualizedReturn)
      })
    )
  })
})

describe('full wheel cycle', () => {
  it('call-away P&L equals the strike gain plus every premium collected', () => {
    fc.assert(
      fc.property(
        positiveMoney(),
        positiveMoney(),
        positiveMoney(),
        contracts,
        fc.array(positiveMoney(), { minLength: 0, maxLength: 5 }),
        isoDay,
        isoDay,
        (assignmentStrike, ccStrike, cspPremium, n, ccPremiums, opened, filled) => {
          const assigned = calculateAssignmentBasis({
            strike: assignmentStrike,
            contracts: n,
            premiumLegs: [{ legRole: 'CSP_OPEN', premiumPerContract: cspPremium, contracts: n }]
          })
          const afterCalls = ccPremiums.reduce(
            (state, premium) =>
              calculateCcOpenBasis({
                prevBasisPerShare: state.basisPerShare,
                prevTotalPremiumCollected: state.totalPremiumCollected,
                ccPremiumPerContract: premium,
                contracts: n,
                positionContracts: n
              }),
            {
              basisPerShare: assigned.basisPerShare,
              totalPremiumCollected: assigned.totalPremiumCollected
            }
          )
          const callAway = calculateCallAway({
            ccStrike,
            basisPerShare: afterCalls.basisPerShare,
            contracts: n,
            positionOpenedDate: opened,
            fillDate: filled
          })

          const strikeGain = money(ccStrike)
            .minus(assignmentStrike)
            .times(SHARES_PER_CONTRACT * n)
          expectSameAmount(callAway.finalPnl, strikeGain.plus(afterCalls.totalPremiumCollected))
        }
      )
    )
  })
})

describe('calculatePmccOpeningDebit', () => {
  const FOUR_DP = /^-?\d+\.\d{4}$/

  const pmccInput: fc.Arbitrary<PmccOpeningDebitInput> = fc.record({
    contracts,
    long: fc.record({
      strike: positiveMoney(),
      fillPrice: positiveMoney(),
      fees: nonNegativeMoney(50)
    }),
    short: fc.record({
      strike: positiveMoney(),
      fillPrice: positiveMoney(),
      fees: nonNegativeMoney(50)
    })
  })

  it('net debits are exact sums of the leg cash flows', () => {
    fc.assert(
      fc.property(pmccInput, (input) => {
        const result = calculatePmccOpeningDebit(input)
        const beforeFees = money(result.leapsCost).minus(result.shortCredit)
        expect(money(result.netDebitBeforeFees).eq(beforeFees)).toBe(true)
        expect(money(result.initialNetDebit).eq(beforeFees.plus(result.fees))).toBe(true)
        expect(money(result.fees).eq(money(input.long.fees).plus(input.short.fees))).toBe(true)
      })
    )
  })

  it('leg cash flows are fill × 100 × contracts', () => {
    fc.assert(
      fc.property(pmccInput, (input) => {
        const result = calculatePmccOpeningDebit(input)
        const shares = SHARES_PER_CONTRACT * input.contracts
        expectSameAmount(result.leapsCost, money(input.long.fillPrice).times(shares))
        expectSameAmount(result.shortCredit, money(input.short.fillPrice).times(shares))
      })
    )
  })

  it('basis per share and ratio are invariant when the position is scaled by contracts', () => {
    fc.assert(
      fc.property(pmccInput, contracts, (input, n) => {
        const scaleFees = (fees: string): string => money(fees).times(n).toFixed(4)
        const one = calculatePmccOpeningDebit({ ...input, contracts: 1 })
        const many = calculatePmccOpeningDebit({
          contracts: n,
          long: { ...input.long, fees: scaleFees(input.long.fees) },
          short: { ...input.short, fees: scaleFees(input.short.fees) }
        })
        expect(many.basisPerShare).toBe(one.basisPerShare)
        expect(many.debitToWidthPercent).toBe(one.debitToWidthPercent)
      })
    )
  })

  it('ratio is null exactly when the short strike is not above the long strike', () => {
    fc.assert(
      fc.property(pmccInput, (input) => {
        const result = calculatePmccOpeningDebit(input)
        const widthNotPositive = money(input.short.strike).lte(input.long.strike)
        expect(result.debitToWidthPercent === null).toBe(widthNotPositive)
      })
    )
  })

  it('ratio ignores fees', () => {
    fc.assert(
      fc.property(pmccInput, nonNegativeMoney(50), nonNegativeMoney(50), (input, lf, sf) => {
        const base = calculatePmccOpeningDebit(input)
        const refeed = calculatePmccOpeningDebit({
          ...input,
          long: { ...input.long, fees: lf },
          short: { ...input.short, fees: sf }
        })
        expect(refeed.debitToWidthPercent).toBe(base.debitToWidthPercent)
      })
    )
  })

  it('every output is a 4-dp decimal string', () => {
    fc.assert(
      fc.property(pmccInput, (input) => {
        const result = calculatePmccOpeningDebit(input)
        Object.values(result)
          .filter((value): value is string => value !== null)
          .forEach((value) => expect(value).toMatch(FOUR_DP))
      })
    )
  })
})

describe('calculatePmccLedger', () => {
  const ledgerInput: fc.Arbitrary<PmccLedgerInput> = fc.record({
    leapsContracts: contracts,
    longStrike: fc.option(positiveMoney(), { nil: null }),
    contributions: fc.array(pmccContribution, { maxLength: 8 })
  })

  /** Independent dollar amount of one contribution: cash × contracts × 100 + fees. */
  const dollars = (c: PmccContribution): Decimal =>
    money(c.cashPerShare)
      .times(SHARES_PER_CONTRACT * c.contracts)
      .plus(c.fees)

  const sumOf = (contributions: PmccContribution[]): Decimal =>
    contributions.reduce((total, c) => total.plus(dollars(c)), money(0))

  it('basis total equals an independent fold of every contribution in dollars', () => {
    fc.assert(
      fc.property(ledgerInput, (input) => {
        const result = calculatePmccLedger(input)
        const longs = input.contributions.filter((c) => c.side === 'LONG')
        const shorts = input.contributions.filter((c) => c.side === 'SHORT')
        expectSameAmount(result.leapsCostTotal, sumOf(longs))
        expectSameAmount(result.shortCreditsTotal, sumOf(shorts).negated())
        expectSameAmount(result.basisTotal, sumOf(input.contributions))
      })
    )
  })

  it('basis is LEAPS cost minus credits, and per-share figures divide by the LEAPS shares', () => {
    fc.assert(
      fc.property(ledgerInput, (input) => {
        const result = calculatePmccLedger(input)
        const shares = SHARES_PER_CONTRACT * input.leapsContracts
        // Round before formatting, so a tiny negative reads 0.0000, never -0.0000.
        const perShare = (total: string): string =>
          money(total).div(shares).toDecimalPlaces(4).toFixed(4)
        expectSameAmount(
          result.basisTotal,
          money(result.leapsCostTotal).minus(result.shortCreditsTotal)
        )
        expect(result.basisPerShare).toBe(perShare(result.basisTotal))
        expect(result.leapsCostPerShare).toBe(perShare(result.leapsCostTotal))
        expect(result.shortCreditsPerShare).toBe(perShare(result.shortCreditsTotal))
      })
    )
  })

  it('is independent of contribution order', () => {
    fc.assert(
      fc.property(
        ledgerInput.chain((input) =>
          fc.tuple(
            fc.constant(input),
            fc.shuffledSubarray(input.contributions, {
              minLength: input.contributions.length,
              maxLength: input.contributions.length
            })
          )
        ),
        ([input, shuffled]) => {
          expect(calculatePmccLedger({ ...input, contributions: shuffled })).toEqual(
            calculatePmccLedger(input)
          )
        }
      )
    )
  })

  it('scaling every contract count by n scales totals and leaves per-share figures unchanged', () => {
    fc.assert(
      fc.property(ledgerInput, fc.integer({ min: 2, max: 20 }), (input, n) => {
        const feeless = input.contributions.map((c) => ({ ...c, fees: '0.0000' }))
        const one = calculatePmccLedger({ ...input, contributions: feeless })
        const many = calculatePmccLedger({
          ...input,
          leapsContracts: input.leapsContracts * n,
          contributions: feeless.map((c) => ({ ...c, contracts: c.contracts * n }))
        })
        expectSameAmount(many.basisTotal, money(one.basisTotal).times(n))
        expectSameAmount(many.leapsCostTotal, money(one.leapsCostTotal).times(n))
        expectSameAmount(many.shortCreditsTotal, money(one.shortCreditsTotal).times(n))
        expect(many.basisPerShare).toBe(one.basisPerShare)
        expect(many.leapsCostPerShare).toBe(one.leapsCostPerShare)
        expect(many.shortCreditsPerShare).toBe(one.shortCreditsPerShare)
        expect(many.effectiveShareCost).toBe(one.effectiveShareCost)
        expect(many.premiumRecoveredPercent).toBe(one.premiumRecoveredPercent)
      })
    )
  })

  it('recovered percent is null iff LEAPS cost is not positive; effective cost iff no strike', () => {
    fc.assert(
      fc.property(ledgerInput, (input) => {
        const result = calculatePmccLedger(input)
        expect(result.premiumRecoveredPercent === null).toBe(money(result.leapsCostTotal).lte(0))
        expect(result.effectiveShareCost === null).toBe(input.longStrike === null)
      })
    )
  })
})

describe('projectPmccLedger', () => {
  const contributionList = fc.array(pmccContribution, { maxLength: 8 })
  const totals: fc.Arbitrary<PmccLedgerTotals> = fc.record({
    leapsCostTotal: signedMoney(100_000),
    shortCreditsTotal: signedMoney(100_000)
  })

  it('projecting b onto the ledger of a equals the ledger of a ++ b', () => {
    fc.assert(
      fc.property(
        contracts,
        positiveMoney(),
        contributionList,
        contributionList,
        (leapsContracts, longStrike, a, b) => {
          const ledger = calculatePmccLedger({ leapsContracts, longStrike, contributions: a })
          expect(
            projectPmccLedger({ ledger, leapsContracts, longStrike, contributions: b })
          ).toEqual(
            calculatePmccLedger({ leapsContracts, longStrike, contributions: [...a, ...b] })
          )
        }
      )
    )
  })

  it('projecting b then c equals projecting b ++ c', () => {
    fc.assert(
      fc.property(
        totals,
        contracts,
        positiveMoney(),
        contributionList,
        contributionList,
        (ledger, leapsContracts, longStrike, b, c) => {
          const project = (
            from: PmccLedgerTotals,
            contributions: PmccContribution[]
          ): PmccLedgerWithStrike =>
            projectPmccLedger({ ledger: from, leapsContracts, longStrike, contributions })
          expect(project(project(ledger, b), c)).toEqual(project(ledger, [...b, ...c]))
        }
      )
    )
  })
})

describe('computePmccUnrealizedPnl', () => {
  /** At least one LONG leg, followed by any mix of further LONG and SHORT legs. */
  const markedInput: fc.Arbitrary<PmccUnrealizedPnlInput> = fc.record({
    legs: fc
      .tuple(
        pmccMarkedLeg('LONG'),
        fc.array(fc.oneof(pmccMarkedLeg('LONG'), pmccMarkedLeg('SHORT')), { maxLength: 4 })
      )
      .map(([first, rest]) => [first, ...rest]),
    basisTotal: signedMoney(10_000)
  })

  it('P&L is the long mid less the short mid, times shares, less the basis', () => {
    fc.assert(
      fc.property(
        nonNegativeMoney(100),
        nonNegativeMoney(100),
        contracts,
        signedMoney(10_000),
        (midL, midS, c, basisTotal) => {
          const result = computePmccUnrealizedPnl({
            legs: [
              { side: 'LONG', mid: midL, contracts: c },
              { side: 'SHORT', mid: midS, contracts: c }
            ],
            basisTotal
          })
          const gross = money(midL)
            .minus(midS)
            .times(SHARES_PER_CONTRACT * c)
          const pnl = gross.minus(basisTotal)
          expectSameAmount(result.gross, gross)
          expectSameAmount(result.pnl, pnl)
          expect(result.pnlPercentOfBasis).toBe(
            money(basisTotal).gt(0)
              ? pnl
                  .dividedBy(basisTotal)
                  .times(100)
                  .toDecimalPlaces(4, Decimal.ROUND_HALF_UP)
                  .toFixed(4)
              : null
          )
        }
      )
    )
  })

  it('is independent of leg order', () => {
    fc.assert(
      fc.property(
        markedInput.chain((input) =>
          fc.tuple(
            fc.constant(input),
            fc.shuffledSubarray(input.legs, {
              minLength: input.legs.length,
              maxLength: input.legs.length
            })
          )
        ),
        ([input, shuffled]) => {
          expect(computePmccUnrealizedPnl({ ...input, legs: shuffled })).toEqual(
            computePmccUnrealizedPnl(input)
          )
        }
      )
    )
  })

  it('scaling every contract count and the basis by k scales gross and P&L and keeps the percent', () => {
    fc.assert(
      fc.property(markedInput, fc.integer({ min: 2, max: 20 }), (input, k) => {
        const one = computePmccUnrealizedPnl(input)
        const many = computePmccUnrealizedPnl({
          legs: input.legs.map((leg) => ({ ...leg, contracts: leg.contracts * k })),
          basisTotal: money(input.basisTotal).times(k).toFixed(4)
        })
        expectSameAmount(many.gross, money(one.gross).times(k))
        expectSameAmount(many.pnl, money(one.pnl).times(k))
        expect(many.pnlPercentOfBasis).toBe(one.pnlPercentOfBasis)
      })
    )
  })

  it('rejects any legs without a LONG leg', () => {
    fc.assert(
      fc.property(
        fc.array(pmccMarkedLeg('SHORT'), { maxLength: 4 }),
        signedMoney(10_000),
        (legs, basisTotal) => {
          expect(() => computePmccUnrealizedPnl({ legs, basisTotal })).toThrow(
            'legs must include a LONG leg'
          )
        }
      )
    )
  })
})

describe('settlePmccClose', () => {
  /** A basis of either sign, with exactly zero drawn often enough to exercise the null edge. */
  const basisTotal = fc.oneof(
    positiveMoney(100_000),
    nonPositiveMoney(100_000),
    fc.constant('0.0000')
  )

  const settlementInput: fc.Arbitrary<PmccCloseSettlementInput> = fc.record({
    salePricePerShare: positiveMoney(500),
    contracts,
    fees: nonNegativeMoney(50),
    basisTotal
  })

  it('reconciles: cash is proceeds less fees, P&L is cash less basis, percent is P&L over basis', () => {
    fc.assert(
      fc.property(settlementInput, (input) => {
        const result = settlePmccClose(input)
        const proceeds = money(input.salePricePerShare).times(SHARES_PER_CONTRACT * input.contracts)
        const cash = proceeds.minus(input.fees)
        const pnl = cash.minus(input.basisTotal)
        expectSameAmount(result.proceeds, proceeds)
        expectSameAmount(result.settlementCash, cash)
        expectSameAmount(result.finalPnl, pnl)
        if (money(input.basisTotal).gt(0)) {
          expect(result.percentOfBasis).toBe(
            pnl
              .div(input.basisTotal)
              .times(100)
              .toDecimalPlaces(4, Decimal.ROUND_HALF_UP)
              .toFixed(4)
          )
        }
      })
    )
  })

  it('scaling contracts, fees and basis by k scales proceeds and P&L and keeps the percent', () => {
    fc.assert(
      fc.property(settlementInput, fc.integer({ min: 2, max: 20 }), (input, k) => {
        const one = settlePmccClose(input)
        const many = settlePmccClose({
          salePricePerShare: input.salePricePerShare,
          contracts: input.contracts * k,
          fees: money(input.fees).times(k).toFixed(4),
          basisTotal: money(input.basisTotal).times(k).toFixed(4)
        })
        expectSameAmount(many.proceeds, money(one.proceeds).times(k))
        expectSameAmount(many.finalPnl, money(one.finalPnl).times(k))
        expect(many.percentOfBasis).toBe(one.percentOfBasis)
      })
    )
  })

  it('P&L is non-decreasing in the sale price', () => {
    fc.assert(
      fc.property(
        settlementInput,
        fc.tuple(positiveMoney(500), positiveMoney(500)),
        (input, prices) => {
          const [low, high] = [...prices].sort((a, b) => money(a).comparedTo(b))
          const atLow = settlePmccClose({ ...input, salePricePerShare: low })
          const atHigh = settlePmccClose({ ...input, salePricePerShare: high })
          expect(money(atHigh.finalPnl).gte(atLow.finalPnl)).toBe(true)
        }
      )
    )
  })

  it('P&L is non-increasing in fees', () => {
    fc.assert(
      fc.property(
        settlementInput,
        fc.tuple(nonNegativeMoney(50), nonNegativeMoney(50)),
        (input, fees) => {
          const [low, high] = [...fees].sort((a, b) => money(a).comparedTo(b))
          const atLow = settlePmccClose({ ...input, fees: low })
          const atHigh = settlePmccClose({ ...input, fees: high })
          expect(money(atHigh.finalPnl).lte(atLow.finalPnl)).toBe(true)
        }
      )
    )
  })

  it('percent is null exactly when the basis is not positive, and never opposes the P&L sign', () => {
    fc.assert(
      fc.property(settlementInput, (input) => {
        const result = settlePmccClose(input)
        expect(result.percentOfBasis === null).toBe(money(input.basisTotal).lte(0))
        if (result.percentOfBasis !== null) {
          // A tiny P&L over a large basis rounds to 0.0000, so the sign may be zero but never flips.
          const percent = money(result.percentOfBasis)
          const pnl = money(result.finalPnl)
          expect(percent.isZero() || percent.isNegative() === pnl.isNegative()).toBe(true)
          if (pnl.isZero()) expect(percent.isZero()).toBe(true)
        }
      })
    )
  })
})

describe('settlePmccAssignment', () => {
  type ExerciseInput = Extract<PmccAssignmentSettlementInput, { settlement: 'EXERCISE' }>
  type SellAndCoverInput = Extract<PmccAssignmentSettlementInput, { settlement: 'SELL_AND_COVER' }>
  type CoverAndKeepInput = Extract<PmccAssignmentSettlementInput, { settlement: 'COVER_AND_KEEP' }>

  /** A basis of either sign: credits can exceed the LEAPS cost. */
  const basisTotal = fc.oneof(positiveMoney(100_000), nonPositiveMoney(100_000))

  const leapsMark = fc.option(
    fc.record({ midPerShare: nonNegativeMoney(200), underlyingPrice: positiveMoney(500) }),
    { nil: null }
  )

  const exerciseInput: fc.Arbitrary<ExerciseInput> = fc.record({
    settlement: fc.constant('EXERCISE' as const),
    shortStrike: positiveMoney(500),
    shortContracts: contracts,
    leapsStrike: positiveMoney(500),
    fees: nonNegativeMoney(50),
    basisTotal,
    leapsMark
  })

  const sellAndCoverInput: fc.Arbitrary<SellAndCoverInput> = fc.record({
    settlement: fc.constant('SELL_AND_COVER' as const),
    shortStrike: positiveMoney(500),
    shortContracts: contracts,
    leapsStrike: positiveMoney(500),
    leapsContracts: contracts,
    salePricePerShare: positiveMoney(500),
    sharePricePerShare: positiveMoney(500),
    leapsFees: nonNegativeMoney(50),
    shareFees: nonNegativeMoney(50),
    basisTotal
  })

  const coverAndKeepInput: fc.Arbitrary<CoverAndKeepInput> = fc.record({
    settlement: fc.constant('COVER_AND_KEEP' as const),
    shortStrike: positiveMoney(500),
    shortContracts: contracts,
    sharePricePerShare: positiveMoney(500),
    shareFees: nonNegativeMoney(50)
  })

  /** Two 4-dp amounts drawn from `amount`, lowest first. */
  const ordered = (amount: fc.Arbitrary<string>): fc.Arbitrary<[string, string]> =>
    fc.tuple(amount, amount).map(([a, b]) => (money(a).lte(b) ? [a, b] : [b, a]))

  /** `value` × k as a 4-dp string (exact: k is an integer). */
  const scaledBy = (value: string, k: number): string => money(value).times(k).toFixed(4)

  it('an exercise without fees realizes exactly the max if called (pmccMaxIfCalled)', () => {
    // Basis per share is drawn as 4-dp money so basisTotal ÷ (100 × S) is exact.
    fc.assert(
      fc.property(exerciseInput, signedMoney(100), (input, basisPerShare) => {
        const shares = SHARES_PER_CONTRACT * input.shortContracts
        const result = settlePmccAssignment({
          ...input,
          fees: '0.0000',
          basisTotal: money(basisPerShare).times(shares).toFixed(4)
        })
        expectSameAmount(
          result.realizedPnl,
          pmccMaxIfCalled({
            shortStrike: input.shortStrike,
            leapsStrike: input.leapsStrike,
            basisPerShare,
            shortContracts: input.shortContracts
          })
        )
      })
    )
  })

  it('sell-and-cover beats exercise by exactly the extrinsic captured (equal contracts, no fees)', () => {
    fc.assert(
      fc.property(sellAndCoverInput, (drawn) => {
        const input = { ...drawn, leapsContracts: drawn.shortContracts }
        const sold = settlePmccAssignment({ ...input, leapsFees: '0.0000', shareFees: '0.0000' })
        const exercised = settlePmccAssignment({
          settlement: 'EXERCISE',
          shortStrike: input.shortStrike,
          shortContracts: input.shortContracts,
          leapsStrike: input.leapsStrike,
          fees: '0.0000',
          basisTotal: input.basisTotal,
          leapsMark: null
        })
        expectSameAmount(
          sold.extrinsicCaptured,
          money(sold.realizedPnl).minus(exercised.realizedPnl)
        )
      })
    )
  })

  it('reconciles an exercise: cash lines from the strikes, cash less fees, P&L against basis', () => {
    fc.assert(
      fc.property(exerciseInput, (input) => {
        const result = settlePmccAssignment(input)
        const shares = SHARES_PER_CONTRACT * input.shortContracts
        expectSameAmount(result.exerciseCost, money(input.leapsStrike).times(shares))
        expectSameAmount(result.deliveryCash, money(input.shortStrike).times(shares))
        expectSameAmount(result.fees, input.fees)
        expectSameAmount(
          result.settlementCash,
          money(result.deliveryCash).minus(result.exerciseCost).minus(result.fees)
        )
        expectSameAmount(result.realizedPnl, money(result.settlementCash).minus(input.basisTotal))
      })
    )
  })

  it('reconciles a sell-and-cover: cash lines from the prices, signed sum less fees, P&L against basis', () => {
    fc.assert(
      fc.property(sellAndCoverInput, (input) => {
        const result = settlePmccAssignment(input)
        const shares = SHARES_PER_CONTRACT * input.shortContracts
        const leapsShares = SHARES_PER_CONTRACT * input.leapsContracts
        expectSameAmount(result.saleProceeds, money(input.salePricePerShare).times(leapsShares))
        expectSameAmount(result.shareCost, money(input.sharePricePerShare).times(shares))
        expectSameAmount(result.deliveryCash, money(input.shortStrike).times(shares))
        expectSameAmount(result.fees, money(input.leapsFees).plus(input.shareFees))
        expectSameAmount(
          result.settlementCash,
          money(result.saleProceeds)
            .plus(result.deliveryCash)
            .minus(result.shareCost)
            .minus(result.fees)
        )
        expectSameAmount(result.realizedPnl, money(result.settlementCash).minus(input.basisTotal))
      })
    )
  })

  it('reconciles a cover-and-keep: the cover is the share cost less the delivery cash', () => {
    fc.assert(
      fc.property(coverAndKeepInput, (input) => {
        const result = settlePmccAssignment(input)
        const shares = SHARES_PER_CONTRACT * input.shortContracts
        expectSameAmount(result.shareCost, money(input.sharePricePerShare).times(shares))
        expectSameAmount(result.deliveryCash, money(input.shortStrike).times(shares))
        expectSameAmount(result.coverCost, money(result.shareCost).minus(result.deliveryCash))
        expectSameAmount(
          result.coverPerShare,
          money(input.sharePricePerShare).minus(input.shortStrike)
        )
        const cover = money(result.coverPerShare)
        const direction = cover.isZero() ? 'even' : cover.isPositive() ? 'debit' : 'credit'
        expect(result.coverDirection).toBe(direction)
      })
    )
  })

  it('a cover-and-keep contribution adds exactly the cover cost and the share fees', () => {
    fc.assert(
      fc.property(coverAndKeepInput, (input) => {
        const result = settlePmccAssignment(input)
        expect(result.contribution.side).toBe('SHORT')
        expect(result.contribution.contracts).toBe(input.shortContracts)
        expectSameAmount(
          contributionDollars(result.contribution).toFixed(4),
          money(result.coverCost).plus(input.shareFees)
        )
      })
    )
  })

  describe('scaling every contract count, fee and the basis by k', () => {
    const k = fc.integer({ min: 2, max: 20 })

    it('scales every exercise dollar figure by k', () => {
      fc.assert(
        fc.property(exerciseInput, k, (input, k) => {
          const one = settlePmccAssignment(input)
          const many = settlePmccAssignment({
            ...input,
            shortContracts: input.shortContracts * k,
            fees: scaledBy(input.fees, k),
            basisTotal: scaledBy(input.basisTotal, k)
          })
          for (const field of [
            'exerciseCost',
            'deliveryCash',
            'fees',
            'settlementCash',
            'realizedPnl'
          ] as const) {
            expectSameAmount(many[field], money(one[field]).times(k))
          }
          if (one.extrinsicForfeited !== null && many.extrinsicForfeited !== null) {
            expectSameAmount(many.extrinsicForfeited, money(one.extrinsicForfeited).times(k))
          }
          expect(many.extrinsicForfeited === null).toBe(one.extrinsicForfeited === null)
        })
      )
    })

    it('scales every sell-and-cover dollar figure by k', () => {
      fc.assert(
        fc.property(sellAndCoverInput, k, (input, k) => {
          const one = settlePmccAssignment(input)
          const many = settlePmccAssignment({
            ...input,
            shortContracts: input.shortContracts * k,
            leapsContracts: input.leapsContracts * k,
            leapsFees: scaledBy(input.leapsFees, k),
            shareFees: scaledBy(input.shareFees, k),
            basisTotal: scaledBy(input.basisTotal, k)
          })
          for (const field of [
            'saleProceeds',
            'shareCost',
            'deliveryCash',
            'fees',
            'settlementCash',
            'realizedPnl',
            'extrinsicCaptured'
          ] as const) {
            expectSameAmount(many[field], money(one[field]).times(k))
          }
        })
      )
    })

    it('scales the cover-and-keep dollars by k and leaves the cover per share unchanged', () => {
      fc.assert(
        fc.property(coverAndKeepInput, k, (input, k) => {
          const one = settlePmccAssignment(input)
          const many = settlePmccAssignment({
            ...input,
            shortContracts: input.shortContracts * k,
            shareFees: scaledBy(input.shareFees, k)
          })
          for (const field of ['shareCost', 'deliveryCash', 'coverCost'] as const) {
            expectSameAmount(many[field], money(one[field]).times(k))
          }
          expectSameAmount(
            contributionDollars(many.contribution).toFixed(4),
            contributionDollars(one.contribution).times(k)
          )
          expect(many.coverPerShare).toBe(one.coverPerShare)
          expect(many.coverDirection).toBe(one.coverDirection)
        })
      )
    })
  })

  describe('monotonicity', () => {
    const fee = nonNegativeMoney(50)

    it('exercise P&L is non-increasing in the fee', () => {
      fc.assert(
        fc.property(exerciseInput, ordered(fee), (input, [low, high]) => {
          const atLow = settlePmccAssignment({ ...input, fees: low })
          const atHigh = settlePmccAssignment({ ...input, fees: high })
          expect(money(atHigh.realizedPnl).lte(atLow.realizedPnl)).toBe(true)
        })
      )
    })

    it.each(['leapsFees', 'shareFees'] as const)(
      'sell-and-cover P&L is non-increasing in %s',
      (field) => {
        fc.assert(
          fc.property(sellAndCoverInput, ordered(fee), (input, [low, high]) => {
            const atLow = settlePmccAssignment({ ...input, [field]: low })
            const atHigh = settlePmccAssignment({ ...input, [field]: high })
            expect(money(atHigh.realizedPnl).lte(atLow.realizedPnl)).toBe(true)
          })
        )
      }
    )

    it('sell-and-cover P&L is non-increasing in the share price', () => {
      fc.assert(
        fc.property(sellAndCoverInput, ordered(positiveMoney(500)), (input, [low, high]) => {
          const atLow = settlePmccAssignment({ ...input, sharePricePerShare: low })
          const atHigh = settlePmccAssignment({ ...input, sharePricePerShare: high })
          expect(money(atHigh.realizedPnl).lte(atLow.realizedPnl)).toBe(true)
        })
      )
    })

    it('sell-and-cover P&L is non-decreasing in the sale price', () => {
      fc.assert(
        fc.property(sellAndCoverInput, ordered(positiveMoney(500)), (input, [low, high]) => {
          const atLow = settlePmccAssignment({ ...input, salePricePerShare: low })
          const atHigh = settlePmccAssignment({ ...input, salePricePerShare: high })
          expect(money(atHigh.realizedPnl).gte(atLow.realizedPnl)).toBe(true)
        })
      )
    })

    it('the cover per share is strictly increasing in the share price', () => {
      const distinctPrices = fc
        .uniqueArray(positiveMoney(500), { minLength: 2, maxLength: 2 })
        .map(([a, b]) => (money(a).lt(b) ? [a, b] : [b, a]))
      fc.assert(
        fc.property(coverAndKeepInput, distinctPrices, (input, [low, high]) => {
          const atLow = settlePmccAssignment({ ...input, sharePricePerShare: low })
          const atHigh = settlePmccAssignment({ ...input, sharePricePerShare: high })
          expect(money(atHigh.coverPerShare).gt(atLow.coverPerShare)).toBe(true)
        })
      )
    })
  })
})
