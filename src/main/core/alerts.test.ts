import { describe, expect, expectTypeOf, it } from 'vitest'
import {
  earningsProximitySummary,
  evaluatePosition,
  expirationImminentSummary,
  isEarningsProximate,
  isExpirationImminent,
  isInLeapsRollWindow,
  isInManagementWindow,
  isNumeric,
  isPmccAssignmentRisk,
  managementWindowSummary,
  percentBelowStrike,
  RULE_LEG
} from './alerts'
import type { AlertEvaluationInput, AlertMatch, RuleCode, RuleLeg, SkippedRule } from './alerts'
import { WheelPhase } from './types'

function makeInput(overrides: Partial<AlertEvaluationInput> = {}): AlertEvaluationInput {
  return {
    positionId: 'pos-1',
    ticker: 'XYZ',
    phase: 'CSP_OPEN',
    instrumentType: 'PUT',
    strike: '180.0000',
    dte: 5,
    // Inert defaults for the market-data rules: PROFIT_TARGET sees a 0%-captured
    // position (mid === entry) and STRIKE_PROXIMITY sees a price far from strike,
    // so neither fires nor skips unless a test overrides these fields.
    entryPremiumPerContract: '3.5000',
    contracts: 1,
    currentOptionMid: '3.5000',
    profitTargetPercentOverride: null,
    currentUnderlyingPrice: '200.0000',
    // Inert default for EARNINGS_PROXIMITY: earnings far beyond the 10-day
    // window and a present expiration, so the rule neither fires nor skips
    // unless a test overrides it.
    daysToEarnings: 45,
    expiration: '2026-12-18',
    // Inert default for the US-57/58 resolved-thresholds behavior: no
    // per-position management-window override, so MANAGEMENT_WINDOW resolves
    // purely from managementWindowDte/DEFAULT_MANAGEMENT_WINDOW_DTE unless a
    // test overrides it.
    managementWindowDteOverride: null,
    // Inert default for PMCC_LEAPS_ROLL_WINDOW (US-107): no LEAPS leg, so the
    // rule has nothing to read unless a test supplies one.
    leapsDte: null,
    leapsStrike: null,
    ...overrides
  }
}

describe('evaluatePosition', () => {
  it('fires EXPIRATION_IMMINENT at dte = 5 with high urgency, story summary text, and Review position quick action', () => {
    const { matches, skipped } = evaluatePosition(makeInput({ dte: 5 }))
    expect(skipped).toEqual([])
    expect(matches).toEqual([
      {
        ruleCode: 'EXPIRATION_IMMINENT',
        urgency: 'high',
        summary: 'Expires in 5 days at $180.00 strike',
        quickAction: 'Review position'
      }
    ])
  })

  it('updates the expiration-imminent summary to the live dte value inside the final window', () => {
    const { matches } = evaluatePosition(makeInput({ dte: 3 }))
    expect(matches).toHaveLength(1)
    expect(matches[0].summary).toBe('Expires in 3 days at $180.00 strike')
  })

  it('does not match expiration imminent at dte = 6', () => {
    const { matches, skipped } = evaluatePosition(makeInput({ dte: 6 }))
    expect(skipped).toEqual([])
    expect(matches).toEqual([
      {
        ruleCode: 'MANAGEMENT_WINDOW',
        urgency: 'medium',
        summary: '6 DTE remaining — review for roll or close',
        quickAction: 'Review position'
      }
    ])
  })

  it('fires MANAGEMENT_WINDOW at the default threshold dte = 21', () => {
    const { matches } = evaluatePosition(makeInput({ dte: 21 }))
    expect(matches).toHaveLength(1)
    expect(matches[0].ruleCode).toBe('MANAGEMENT_WINDOW')
  })

  it('produces no matches and no skips at dte = 22', () => {
    const { matches, skipped } = evaluatePosition(makeInput({ dte: 22 }))
    expect(matches).toEqual([])
    expect(skipped).toEqual([])
  })

  it('does not emit both EXPIRATION_IMMINENT and MANAGEMENT_WINDOW inside 5 dte', () => {
    const { matches } = evaluatePosition(makeInput({ dte: 4 }))
    expect(matches).toHaveLength(1)
    expect(matches[0].ruleCode).toBe('EXPIRATION_IMMINENT')
  })

  it('fires EXPIRATION_IMMINENT at the dte = 0 boundary (expires today)', () => {
    const { matches } = evaluatePosition(makeInput({ dte: 0 }))
    expect(matches).toHaveLength(1)
    expect(matches[0].ruleCode).toBe('EXPIRATION_IMMINENT')
    expect(matches[0].summary).toBe('Expires in 0 days at $180.00 strike')
  })

  it('produces no matches for an already-expired position (dte < 0)', () => {
    const { matches, skipped } = evaluatePosition(makeInput({ dte: -2 }))
    expect(matches).toEqual([])
    expect(skipped).toEqual([])
  })

  it('skips the DTE-dependent rules with reason missing_dte when dte is null', () => {
    const { matches, skipped } = evaluatePosition(makeInput({ dte: null }))
    expect(matches).toEqual([])
    expect(skipped).toEqual([
      { ruleCode: 'EXPIRATION_IMMINENT', reason: 'missing_dte' },
      { ruleCode: 'MANAGEMENT_WINDOW', reason: 'missing_dte' },
      { ruleCode: 'EARNINGS_PROXIMITY', reason: 'missing_dte' }
    ])
  })

  it('respects a tighter managementWindowDte = 14: no match at dte = 18', () => {
    const { matches, skipped } = evaluatePosition(makeInput({ dte: 18, managementWindowDte: 14 }))
    expect(matches).toEqual([])
    expect(skipped).toEqual([])
  })

  it('respects a tighter managementWindowDte = 14: MANAGEMENT_WINDOW at dte = 14', () => {
    const { matches } = evaluatePosition(makeInput({ dte: 14, managementWindowDte: 14 }))
    expect(matches).toHaveLength(1)
    expect(matches[0].ruleCode).toBe('MANAGEMENT_WINDOW')
  })

  it('formats fractional strikes to two decimals: 7.5000 → $7.50', () => {
    const { matches } = evaluatePosition(makeInput({ dte: 5, strike: '7.5000' }))
    expect(matches[0].summary).toBe('Expires in 5 days at $7.50 strike')
  })

  it('formats large strikes to two decimals: 1250.0000 → $1250.00', () => {
    const { matches } = evaluatePosition(makeInput({ dte: 5, strike: '1250.0000' }))
    expect(matches[0].summary).toBe('Expires in 5 days at $1250.00 strike')
  })
})

describe('evaluatePosition — PROFIT_TARGET (US-54)', () => {
  it('PROFIT_TARGET fires when captured percent reaches the target', () => {
    const { matches } = evaluatePosition(
      makeInput({
        dte: 30,
        entryPremiumPerContract: '3.5000',
        currentOptionMid: '1.7000',
        contracts: 1,
        profitTargetPercentOverride: null
      })
    )
    const match = matches.find((m) => m.ruleCode === 'PROFIT_TARGET')
    expect(match).toEqual({
      ruleCode: 'PROFIT_TARGET',
      urgency: 'low',
      summary: '51.4% of max profit captured — consider closing',
      quickAction: 'Review position'
    })
  })

  it('PROFIT_TARGET does not fire below the target', () => {
    const { matches } = evaluatePosition(
      makeInput({
        dte: 30,
        entryPremiumPerContract: '3.5000',
        currentOptionMid: '2.4000',
        contracts: 1,
        profitTargetPercentOverride: null
      })
    )
    expect(matches.find((m) => m.ruleCode === 'PROFIT_TARGET')).toBeUndefined()
  })

  it('PROFIT_TARGET honors a per-position override', () => {
    const fires = evaluatePosition(
      makeInput({
        dte: 30,
        entryPremiumPerContract: '3.5000',
        currentOptionMid: '1.7000',
        contracts: 1,
        profitTargetPercentOverride: 25
      })
    )
    expect(fires.matches.find((m) => m.ruleCode === 'PROFIT_TARGET')).toBeDefined()

    const doesNotFire = evaluatePosition(
      makeInput({
        dte: 30,
        entryPremiumPerContract: '3.5000',
        currentOptionMid: '1.7000',
        contracts: 1,
        profitTargetPercentOverride: 60
      })
    )
    expect(doesNotFire.matches.find((m) => m.ruleCode === 'PROFIT_TARGET')).toBeUndefined()
  })

  it('PROFIT_TARGET skips with missing_option_mark when the mid is absent', () => {
    const { matches, skipped } = evaluatePosition(
      makeInput({
        dte: 30,
        entryPremiumPerContract: '3.5000',
        currentOptionMid: null,
        contracts: 1
      })
    )
    expect(matches.find((m) => m.ruleCode === 'PROFIT_TARGET')).toBeUndefined()
    expect(skipped).toContainEqual({ ruleCode: 'PROFIT_TARGET', reason: 'missing_option_mark' })
  })

  it('PROFIT_TARGET skips (never throws) on a non-positive entry premium, preserving other rules', () => {
    const { matches, skipped } = evaluatePosition(
      makeInput({
        dte: 4, // EXPIRATION_IMMINENT must still fire despite the bad premium
        entryPremiumPerContract: '0.0000',
        currentOptionMid: '1.0000',
        contracts: 1
      })
    )
    expect(skipped).toContainEqual({
      ruleCode: 'PROFIT_TARGET',
      reason: 'invalid_profit_target_input'
    })
    expect(matches.find((m) => m.ruleCode === 'PROFIT_TARGET')).toBeUndefined()
    // The would-be throw must not suppress the high-urgency expiration rule.
    expect(matches.find((m) => m.ruleCode === 'EXPIRATION_IMMINENT')).toBeDefined()
  })

  it('PROFIT_TARGET skips when contracts is not a positive integer', () => {
    const { skipped } = evaluatePosition(
      makeInput({
        dte: 30,
        entryPremiumPerContract: '3.5000',
        currentOptionMid: '1.0000',
        contracts: 0
      })
    )
    expect(skipped).toContainEqual({
      ruleCode: 'PROFIT_TARGET',
      reason: 'invalid_profit_target_input'
    })
  })

  it('PROFIT_TARGET summary rounds captured percent to one decimal', () => {
    const { matches } = evaluatePosition(
      makeInput({
        phase: 'CC_OPEN',
        instrumentType: 'CALL',
        dte: 30,
        entryPremiumPerContract: '4.0000',
        currentOptionMid: '1.9000',
        contracts: 1
      })
    )
    const match = matches.find((m) => m.ruleCode === 'PROFIT_TARGET')
    expect(match?.summary).toBe('52.5% of max profit captured — consider closing')
  })
})

describe('evaluatePosition — STRIKE_PROXIMITY (US-55)', () => {
  it('STRIKE_PROXIMITY fires above the strike within 1 percent', () => {
    const { matches } = evaluatePosition(
      makeInput({
        phase: 'CSP_OPEN',
        dte: 30,
        strike: '180.0000',
        currentUnderlyingPrice: '181.20'
      })
    )
    const match = matches.find((m) => m.ruleCode === 'STRIKE_PROXIMITY')
    expect(match).toEqual({
      ruleCode: 'STRIKE_PROXIMITY',
      urgency: 'medium',
      summary: 'Stock is 0.7% above the $180.00 put strike',
      quickAction: 'Review position'
    })
  })

  it('STRIKE_PROXIMITY fires below the strike and flags in the money', () => {
    const { matches } = evaluatePosition(
      makeInput({
        phase: 'CSP_OPEN',
        dte: 30,
        strike: '180.0000',
        currentUnderlyingPrice: '179.10'
      })
    )
    const match = matches.find((m) => m.ruleCode === 'STRIKE_PROXIMITY')
    expect(match?.summary).toBe('Stock is 0.5% below the $180.00 put strike — now in the money')
  })

  it('STRIKE_PROXIMITY does not fire outside 1 percent', () => {
    const { matches } = evaluatePosition(
      makeInput({
        phase: 'CSP_OPEN',
        dte: 30,
        strike: '180.0000',
        currentUnderlyingPrice: '183.80'
      })
    )
    expect(matches.find((m) => m.ruleCode === 'STRIKE_PROXIMITY')).toBeUndefined()
  })

  it('STRIKE_PROXIMITY does not apply to CC_OPEN', () => {
    const { matches, skipped } = evaluatePosition(
      makeInput({
        phase: 'CC_OPEN',
        instrumentType: 'CALL',
        dte: 30,
        strike: '420.0000',
        currentUnderlyingPrice: '419.60'
      })
    )
    expect(matches.find((m) => m.ruleCode === 'STRIKE_PROXIMITY')).toBeUndefined()
    expect(skipped.find((s) => s.ruleCode === 'STRIKE_PROXIMITY')).toBeUndefined()
  })

  it('STRIKE_PROXIMITY skips with missing_underlying_price for a CSP without a price', () => {
    const { matches, skipped } = evaluatePosition(
      makeInput({
        phase: 'CSP_OPEN',
        dte: 30,
        strike: '180.0000',
        currentUnderlyingPrice: null
      })
    )
    expect(matches.find((m) => m.ruleCode === 'STRIKE_PROXIMITY')).toBeUndefined()
    expect(skipped).toContainEqual({
      ruleCode: 'STRIKE_PROXIMITY',
      reason: 'missing_underlying_price'
    })
  })

  it('STRIKE_PROXIMITY skips (never throws) when the price is non-numeric', () => {
    const { matches, skipped } = evaluatePosition(
      makeInput({
        phase: 'CSP_OPEN',
        dte: 30,
        strike: '180.0000',
        currentUnderlyingPrice: 'N/A'
      })
    )
    expect(matches.find((m) => m.ruleCode === 'STRIKE_PROXIMITY')).toBeUndefined()
    expect(skipped).toContainEqual({
      ruleCode: 'STRIKE_PROXIMITY',
      reason: 'missing_underlying_price'
    })
  })

  it('STRIKE_PROXIMITY skips with missing_strike when the strike is null but a price is present', () => {
    const { matches, skipped } = evaluatePosition(
      makeInput({
        phase: 'CSP_OPEN',
        dte: 30,
        strike: null,
        currentUnderlyingPrice: '180.0000'
      })
    )
    expect(matches.find((m) => m.ruleCode === 'STRIKE_PROXIMITY')).toBeUndefined()
    expect(skipped).toContainEqual({
      ruleCode: 'STRIKE_PROXIMITY',
      reason: 'missing_strike'
    })
  })
})

describe('evaluatePosition — EARNINGS_PROXIMITY (US-56)', () => {
  it('EARNINGS_PROXIMITY fires when earnings fall within 10 days and before expiration', () => {
    const { matches, skipped } = evaluatePosition(
      makeInput({
        dte: 13,
        daysToEarnings: 6,
        expiration: '2026-08-21'
      })
    )
    const match = matches.find((m) => m.ruleCode === 'EARNINGS_PROXIMITY')
    expect(match).toEqual({
      ruleCode: 'EARNINGS_PROXIMITY',
      urgency: 'medium',
      summary: 'Earnings in 6 days before your 2026-08-21 expiration',
      quickAction: 'Review position'
    })
    expect(skipped.find((s) => s.ruleCode === 'EARNINGS_PROXIMITY')).toBeUndefined()
  })

  it('EARNINGS_PROXIMITY fires at the daysToEarnings = 10 inclusive upper bound', () => {
    const { matches } = evaluatePosition(
      makeInput({ dte: 30, daysToEarnings: 10, expiration: '2026-09-07' })
    )
    expect(matches.find((m) => m.ruleCode === 'EARNINGS_PROXIMITY')).toBeDefined()
  })

  it('EARNINGS_PROXIMITY fires at the daysToEarnings = 0 boundary with "today" copy', () => {
    const { matches } = evaluatePosition(
      makeInput({ dte: 13, daysToEarnings: 0, expiration: '2026-08-21' })
    )
    const match = matches.find((m) => m.ruleCode === 'EARNINGS_PROXIMITY')
    expect(match?.summary).toBe('Earnings today before your 2026-08-21 expiration')
  })

  it('EARNINGS_PROXIMITY uses singular copy at daysToEarnings = 1', () => {
    const { matches } = evaluatePosition(
      makeInput({ dte: 13, daysToEarnings: 1, expiration: '2026-08-21' })
    )
    const match = matches.find((m) => m.ruleCode === 'EARNINGS_PROXIMITY')
    expect(match?.summary).toBe('Earnings in 1 day before your 2026-08-21 expiration')
  })

  it('EARNINGS_PROXIMITY fires when earnings land on expiration day (daysToEarnings === dte)', () => {
    const { matches } = evaluatePosition(
      makeInput({ dte: 8, daysToEarnings: 8, expiration: '2026-08-16' })
    )
    expect(matches.find((m) => m.ruleCode === 'EARNINGS_PROXIMITY')).toBeDefined()
  })

  it('EARNINGS_PROXIMITY does not fire at daysToEarnings = 11', () => {
    const { matches, skipped } = evaluatePosition(
      makeInput({ dte: 30, daysToEarnings: 11, expiration: '2026-09-07' })
    )
    expect(matches.find((m) => m.ruleCode === 'EARNINGS_PROXIMITY')).toBeUndefined()
    expect(skipped.find((s) => s.ruleCode === 'EARNINGS_PROXIMITY')).toBeUndefined()
  })

  it('EARNINGS_PROXIMITY does not fire at daysToEarnings = 13 with dte = 19', () => {
    const { matches, skipped } = evaluatePosition(
      makeInput({ dte: 19, daysToEarnings: 13, expiration: '2026-08-27' })
    )
    expect(matches.find((m) => m.ruleCode === 'EARNINGS_PROXIMITY')).toBeUndefined()
    expect(skipped.find((s) => s.ruleCode === 'EARNINGS_PROXIMITY')).toBeUndefined()
  })

  it('EARNINGS_PROXIMITY does not fire (and records no skip) when earnings fall after expiration', () => {
    const { matches, skipped } = evaluatePosition(
      makeInput({ dte: 5, daysToEarnings: 8, expiration: '2026-08-15' })
    )
    expect(matches.find((m) => m.ruleCode === 'EARNINGS_PROXIMITY')).toBeUndefined()
    expect(skipped.find((s) => s.ruleCode === 'EARNINGS_PROXIMITY')).toBeUndefined()
  })

  it('EARNINGS_PROXIMITY does not fire (and records no skip) for negative daysToEarnings', () => {
    const { matches, skipped } = evaluatePosition(
      makeInput({ dte: 13, daysToEarnings: -2, expiration: '2026-08-21' })
    )
    expect(matches.find((m) => m.ruleCode === 'EARNINGS_PROXIMITY')).toBeUndefined()
    expect(skipped.find((s) => s.ruleCode === 'EARNINGS_PROXIMITY')).toBeUndefined()
  })

  it('EARNINGS_PROXIMITY skips with missing_earnings_date when daysToEarnings is null', () => {
    const { matches, skipped } = evaluatePosition(
      makeInput({ dte: 13, daysToEarnings: null, expiration: '2026-08-21' })
    )
    expect(matches.find((m) => m.ruleCode === 'EARNINGS_PROXIMITY')).toBeUndefined()
    expect(skipped).toContainEqual({
      ruleCode: 'EARNINGS_PROXIMITY',
      reason: 'missing_earnings_date'
    })
  })

  it('EARNINGS_PROXIMITY skips with missing_expiration when expiration is null, never rendering "null expiration"', () => {
    const { matches, skipped } = evaluatePosition(
      makeInput({ dte: 13, daysToEarnings: 6, expiration: null })
    )
    expect(matches.find((m) => m.ruleCode === 'EARNINGS_PROXIMITY')).toBeUndefined()
    expect(skipped).toContainEqual({ ruleCode: 'EARNINGS_PROXIMITY', reason: 'missing_expiration' })
  })

  it('EARNINGS_PROXIMITY skips with missing_dte when dte is null', () => {
    const { matches, skipped } = evaluatePosition(
      makeInput({ dte: null, daysToEarnings: 6, expiration: '2026-08-21' })
    )
    expect(matches.find((m) => m.ruleCode === 'EARNINGS_PROXIMITY')).toBeUndefined()
    expect(skipped).toContainEqual({ ruleCode: 'EARNINGS_PROXIMITY', reason: 'missing_dte' })
  })

  it('EARNINGS_PROXIMITY co-fires with EXPIRATION_IMMINENT', () => {
    const { matches } = evaluatePosition(
      makeInput({ dte: 4, daysToEarnings: 2, expiration: '2026-08-12' })
    )
    expect(matches.find((m) => m.ruleCode === 'EXPIRATION_IMMINENT')).toBeDefined()
    expect(matches.find((m) => m.ruleCode === 'EARNINGS_PROXIMITY')).toBeDefined()
  })

  it('EARNINGS_PROXIMITY is phase-agnostic: matches identically for CSP_OPEN and CC_OPEN', () => {
    const overrides = { dte: 13, daysToEarnings: 6, expiration: '2026-08-21' }
    const csp = evaluatePosition(makeInput({ ...overrides, phase: 'CSP_OPEN' }))
    const cc = evaluatePosition(
      makeInput({ ...overrides, phase: 'CC_OPEN', instrumentType: 'CALL' })
    )
    const cspMatch = csp.matches.find((m) => m.ruleCode === 'EARNINGS_PROXIMITY')
    const ccMatch = cc.matches.find((m) => m.ruleCode === 'EARNINGS_PROXIMITY')
    expect(cspMatch).toBeDefined()
    expect(ccMatch).toEqual(cspMatch)
  })
})

describe('evaluatePosition — COVERED_CALL_BREACH (US-62)', () => {
  it('fires at/above the strike with medium urgency, story summary text, and Review position quick action', () => {
    const { matches } = evaluatePosition(
      makeInput({
        phase: 'CC_OPEN',
        instrumentType: 'CALL',
        dte: 30,
        strike: '420.0000',
        currentUnderlyingPrice: '427.40'
      })
    )
    const match = matches.find((m) => m.ruleCode === 'COVERED_CALL_BREACH')
    expect(match).toEqual({
      ruleCode: 'COVERED_CALL_BREACH',
      urgency: 'medium',
      summary: 'Stock is 1.8% above the $420.00 call strike — shares may be called away',
      quickAction: 'Review position'
    })
  })

  it('fires exactly at the strike (0.0%) — covers the ≥ boundary', () => {
    const { matches } = evaluatePosition(
      makeInput({
        phase: 'CC_OPEN',
        instrumentType: 'CALL',
        dte: 30,
        strike: '420.0000',
        currentUnderlyingPrice: '420.00'
      })
    )
    const match = matches.find((m) => m.ruleCode === 'COVERED_CALL_BREACH')
    expect(match?.summary).toBe(
      'Stock is 0.0% above the $420.00 call strike — shares may be called away'
    )
  })

  it('does not fire below the strike', () => {
    const { matches } = evaluatePosition(
      makeInput({
        phase: 'CC_OPEN',
        instrumentType: 'CALL',
        dte: 30,
        strike: '420.0000',
        currentUnderlyingPrice: '416.00'
      })
    )
    expect(matches.find((m) => m.ruleCode === 'COVERED_CALL_BREACH')).toBeUndefined()
  })

  it('does not apply to CSP_OPEN (neither a match nor a skip)', () => {
    const { matches, skipped } = evaluatePosition(
      makeInput({
        phase: 'CSP_OPEN',
        dte: 30,
        strike: '180.0000',
        currentUnderlyingPrice: '185.00'
      })
    )
    expect(matches.find((m) => m.ruleCode === 'COVERED_CALL_BREACH')).toBeUndefined()
    expect(skipped.find((s) => s.ruleCode === 'COVERED_CALL_BREACH')).toBeUndefined()
  })

  it('skips with missing_underlying_price for a CC without a price', () => {
    const { matches, skipped } = evaluatePosition(
      makeInput({
        phase: 'CC_OPEN',
        instrumentType: 'CALL',
        dte: 30,
        strike: '420.0000',
        currentUnderlyingPrice: null
      })
    )
    expect(matches.find((m) => m.ruleCode === 'COVERED_CALL_BREACH')).toBeUndefined()
    expect(skipped).toContainEqual({
      ruleCode: 'COVERED_CALL_BREACH',
      reason: 'missing_underlying_price'
    })
  })

  it('skips (never throws) when the price is non-numeric for a CC', () => {
    const { matches, skipped } = evaluatePosition(
      makeInput({
        phase: 'CC_OPEN',
        instrumentType: 'CALL',
        dte: 30,
        strike: '420.0000',
        currentUnderlyingPrice: 'N/A'
      })
    )
    expect(matches.find((m) => m.ruleCode === 'COVERED_CALL_BREACH')).toBeUndefined()
    expect(skipped).toContainEqual({
      ruleCode: 'COVERED_CALL_BREACH',
      reason: 'missing_underlying_price'
    })
  })

  it('skips with missing_strike when the strike is null but a price is present for a CC', () => {
    const { matches, skipped } = evaluatePosition(
      makeInput({
        phase: 'CC_OPEN',
        instrumentType: 'CALL',
        dte: 30,
        strike: null,
        currentUnderlyingPrice: '427.40'
      })
    )
    expect(matches.find((m) => m.ruleCode === 'COVERED_CALL_BREACH')).toBeUndefined()
    expect(skipped).toContainEqual({
      ruleCode: 'COVERED_CALL_BREACH',
      reason: 'missing_strike'
    })
  })

  it('co-fires with DTE rules on a CC_OPEN position', () => {
    const { matches } = evaluatePosition(
      makeInput({
        phase: 'CC_OPEN',
        instrumentType: 'CALL',
        dte: 4,
        strike: '420.0000',
        currentUnderlyingPrice: '427.40'
      })
    )
    expect(matches.find((m) => m.ruleCode === 'EXPIRATION_IMMINENT')).toBeDefined()
    expect(matches.find((m) => m.ruleCode === 'COVERED_CALL_BREACH')).toBeDefined()
  })
})

describe('evaluatePosition — new rules co-fire with DTE rules', () => {
  it('New rules co-fire with DTE rules', () => {
    const { matches } = evaluatePosition(
      makeInput({
        phase: 'CSP_OPEN',
        dte: 4,
        strike: '180.0000',
        entryPremiumPerContract: '3.5000',
        currentOptionMid: '1.7000',
        contracts: 1,
        currentUnderlyingPrice: '181.20'
      })
    )
    const codes = matches.map((m) => m.ruleCode).sort()
    expect(codes).toEqual(['EXPIRATION_IMMINENT', 'PROFIT_TARGET', 'STRIKE_PROXIMITY'])
  })
})

describe('evaluatePosition — resolved thresholds (US-57/58)', () => {
  it('applies the batch-level global default when no per-position override is set', () => {
    const { matches } = evaluatePosition(makeInput({ dte: 16, managementWindowDte: 14 }))
    expect(matches.find((m) => m.ruleCode === 'MANAGEMENT_WINDOW')).toBeUndefined()
  })

  it('a tighter per-position override wins over a wider global default', () => {
    const { matches } = evaluatePosition(
      makeInput({ dte: 16, managementWindowDte: 21, managementWindowDteOverride: 10 })
    )
    expect(matches.find((m) => m.ruleCode === 'MANAGEMENT_WINDOW')).toBeUndefined()
  })

  it('a wider per-position override wins over a narrower global default', () => {
    const { matches } = evaluatePosition(
      makeInput({ dte: 16, managementWindowDte: 21, managementWindowDteOverride: 30 })
    )
    expect(matches.find((m) => m.ruleCode === 'MANAGEMENT_WINDOW')).toBeDefined()
  })

  it('PROFIT_TARGET fires against the batch-level global default when no per-position override is set', () => {
    const { matches } = evaluatePosition(
      makeInput({
        dte: 30,
        entryPremiumPerContract: '3.5000',
        currentOptionMid: '1.9250', // 45% captured
        contracts: 1,
        profitTargetPercentOverride: null,
        profitTargetPercentDefault: 40
      })
    )
    expect(matches.find((m) => m.ruleCode === 'PROFIT_TARGET')).toBeDefined()
  })

  it('a higher per-position override wins over a lower global default', () => {
    const { matches } = evaluatePosition(
      makeInput({
        dte: 30,
        entryPremiumPerContract: '3.5000',
        currentOptionMid: '1.9250', // 45% captured
        contracts: 1,
        profitTargetPercentOverride: 60,
        profitTargetPercentDefault: 40
      })
    )
    expect(matches.find((m) => m.ruleCode === 'PROFIT_TARGET')).toBeUndefined()
  })

  it('pre-existing default-50 PROFIT_TARGET behavior is unchanged when no default is passed', () => {
    const fires = evaluatePosition(
      makeInput({
        dte: 30,
        entryPremiumPerContract: '3.5000',
        currentOptionMid: '1.7000',
        contracts: 1,
        profitTargetPercentOverride: null
      })
    )
    expect(fires.matches.find((m) => m.ruleCode === 'PROFIT_TARGET')).toBeDefined()
  })

  it('pre-existing default-21 MANAGEMENT_WINDOW behavior is unchanged when no override is passed', () => {
    const { matches } = evaluatePosition(makeInput({ dte: 21 }))
    expect(matches.find((m) => m.ruleCode === 'MANAGEMENT_WINDOW')).toBeDefined()
  })
})

// [US-106] PMCC short-call assignment-risk alert
describe('evaluatePosition — PMCC_ASSIGNMENT_RISK (US-106)', () => {
  const pmccInput = (overrides: Partial<AlertEvaluationInput> = {}): AlertEvaluationInput =>
    makeInput({
      phase: 'PMCC_OPEN',
      instrumentType: 'CALL',
      strike: '110.0000',
      dte: 18,
      expiration: '2026-10-16',
      currentUnderlyingPrice: '105.00',
      ...overrides
    })

  const pmccMatch = (input: AlertEvaluationInput): AlertMatch | undefined =>
    evaluatePosition(input).matches.find((m) => m.ruleCode === 'PMCC_ASSIGNMENT_RISK')

  const pmccSkip = (input: AlertEvaluationInput): SkippedRule | undefined =>
    evaluatePosition(input).skipped.find((s) => s.ruleCode === 'PMCC_ASSIGNMENT_RISK')

  it.each([
    ['107.80', 'Stock is 2.0% below the $110.00 short-call strike — approaching assignment'],
    ['108.35', 'Stock is 1.5% below the $110.00 short-call strike — approaching assignment'],
    [
      '110.00',
      'Stock is 0.0% above the $110.00 short-call strike — in the money, LEAPS would have to cover'
    ],
    [
      '112.53',
      'Stock is 2.3% above the $110.00 short-call strike — in the money, LEAPS would have to cover'
    ],
    [
      '118.80',
      'Stock is 8.0% above the $110.00 short-call strike — in the money, LEAPS would have to cover'
    ]
  ])('fires at price %s with medium urgency and the story summary', (price, summary) => {
    expect(pmccMatch(pmccInput({ currentUnderlyingPrice: price }))).toEqual({
      ruleCode: 'PMCC_ASSIGNMENT_RISK',
      urgency: 'medium',
      summary,
      quickAction: 'Review position'
    })
  })

  it.each(['107.70', '105.00'])('does not fire at price %s (more than 2%% below)', (price) => {
    expect(pmccMatch(pmccInput({ currentUnderlyingPrice: price }))).toBeUndefined()
  })

  it('does not fire at 107.7999 — a value that only displays as 2.0% below must not enter through rounding', () => {
    expect(pmccMatch(pmccInput({ currentUnderlyingPrice: '107.7999' }))).toBeUndefined()
  })

  it.each([null, 'N/A', 'NaN', 'Infinity'])(
    'skips with missing_underlying_price (never throws) when the price is %s',
    (price) => {
      const input = pmccInput({ currentUnderlyingPrice: price })
      expect(pmccMatch(input)).toBeUndefined()
      expect(pmccSkip(input)).toEqual({
        ruleCode: 'PMCC_ASSIGNMENT_RISK',
        reason: 'missing_underlying_price'
      })
    }
  )

  it.each([null, 'bad'])(
    'skips with missing_strike when the strike is %s but the price is valid',
    (strike) => {
      const input = pmccInput({ strike, currentUnderlyingPrice: '112.53' })
      expect(pmccMatch(input)).toBeUndefined()
      expect(pmccSkip(input)).toEqual({
        ruleCode: 'PMCC_ASSIGNMENT_RISK',
        reason: 'missing_strike'
      })
    }
  )

  it.each(WheelPhase.options.filter((phase) => phase !== 'PMCC_OPEN'))(
    'produces neither a match nor a skip for %s, even without a quote',
    (phase) => {
      for (const price of ['118.80', null]) {
        const input = pmccInput({ phase, currentUnderlyingPrice: price })
        expect(pmccMatch(input)).toBeUndefined()
        expect(pmccSkip(input)).toBeUndefined()
      }
    }
  )

  it('co-fires with EXPIRATION_IMMINENT at 4 DTE and never fires the wheel price-vs-strike rules', () => {
    const { matches } = evaluatePosition(pmccInput({ dte: 4, currentUnderlyingPrice: '112.53' }))
    const codes = matches.map((m) => m.ruleCode).sort()
    expect(codes).toEqual(['EXPIRATION_IMMINENT', 'PMCC_ASSIGNMENT_RISK'])
    expect(matches.find((m) => m.ruleCode === 'EXPIRATION_IMMINENT')?.summary).toBe(
      'Expires in 4 days at $110.00 strike'
    )
  })

  it('leaves the wheel rules unchanged: MSFT CC $420 at $415 has no breach, AAPL CSP $180 at $178.50 keeps its put summary', () => {
    const msft = evaluatePosition(
      makeInput({
        phase: 'CC_OPEN',
        instrumentType: 'CALL',
        dte: 30,
        strike: '420.0000',
        currentUnderlyingPrice: '415.00'
      })
    )
    expect(msft.matches.map((m) => m.ruleCode)).toEqual([])

    const aapl = evaluatePosition(
      makeInput({ dte: 30, strike: '180.0000', currentUnderlyingPrice: '178.50' })
    )
    expect(aapl.matches).toEqual([
      {
        ruleCode: 'STRIKE_PROXIMITY',
        urgency: 'medium',
        summary: 'Stock is 0.8% below the $180.00 put strike — now in the money',
        quickAction: 'Review position'
      }
    ])
  })
})

// [US-107] Fire alert when LEAPS DTE drops below 60 days
describe('evaluatePosition — PMCC_LEAPS_ROLL_WINDOW (US-107)', () => {
  // Short call far from expiration and well below the stock, so only the LEAPS
  // rule has anything to say unless a test moves the short leg.
  const leapsInput = (overrides: Partial<AlertEvaluationInput> = {}): AlertEvaluationInput =>
    makeInput({
      phase: 'PMCC_OPEN',
      instrumentType: 'CALL',
      strike: '112.0000',
      dte: 42,
      expiration: '2027-08-20',
      currentUnderlyingPrice: '100.00',
      leapsDte: 70,
      leapsStrike: '80.0000',
      ...overrides
    })

  const leapsMatches = (input: AlertEvaluationInput): AlertMatch[] =>
    evaluatePosition(input).matches.filter((m) => m.ruleCode === 'PMCC_LEAPS_ROLL_WINDOW')

  const leapsSkips = (input: AlertEvaluationInput): SkippedRule[] =>
    evaluatePosition(input).skipped.filter((s) => s.ruleCode === 'PMCC_LEAPS_ROLL_WINDOW')

  it.each([
    [60, 'LEAPS expires in 60 days at $80.00 strike — review for roll or close'],
    [59, 'LEAPS expires in 59 days at $80.00 strike — review for roll or close'],
    [30, 'LEAPS expires in 30 days at $80.00 strike — review for roll or close'],
    [2, 'LEAPS expires in 2 days at $80.00 strike — review for roll or close'],
    [1, 'LEAPS expires in 1 day at $80.00 strike — review for roll or close'],
    [0, 'LEAPS expires today at $80.00 strike — review for roll or close']
  ])('fires once at leapsDte %i with medium urgency and the story summary', (leapsDte, summary) => {
    const input = leapsInput({ leapsDte })
    expect(leapsMatches(input)).toEqual([
      {
        ruleCode: 'PMCC_LEAPS_ROLL_WINDOW',
        urgency: 'medium',
        summary,
        quickAction: 'Review position'
      }
    ])
    expect(leapsSkips(input)).toEqual([])
  })

  it.each([61, 70, 185, -1])('neither matches nor skips at leapsDte %i', (leapsDte) => {
    const input = leapsInput({ leapsDte })
    expect(leapsMatches(input)).toEqual([])
    expect(leapsSkips(input)).toEqual([])
  })

  it('skips with missing_leaps_dte when the LEAPS DTE is unknown', () => {
    const input = leapsInput({ leapsDte: null })
    expect(leapsMatches(input)).toEqual([])
    expect(leapsSkips(input)).toEqual([
      { ruleCode: 'PMCC_LEAPS_ROLL_WINDOW', reason: 'missing_leaps_dte' }
    ])
  })

  it.each([null, 'bad'])(
    'skips with missing_strike (no $0.00 summary) when the LEAPS strike is %s',
    (leapsStrike) => {
      const input = leapsInput({ leapsDte: 30, leapsStrike })
      expect(leapsSkips(input)).toEqual([
        { ruleCode: 'PMCC_LEAPS_ROLL_WINDOW', reason: 'missing_strike' }
      ])
      expect(leapsMatches(input)).toEqual([])
      expect(evaluatePosition(input).matches.some((m) => m.summary.includes('$0.00'))).toBe(false)
    }
  )

  it.each(['CSP_OPEN', 'CC_OPEN'] as const)(
    'produces neither a match nor a skip for %s, with or without a LEAPS DTE',
    (phase) => {
      for (const leapsDte of [59, null]) {
        const input = makeInput({ phase, leapsDte, leapsStrike: '80.0000' })
        expect(leapsMatches(input)).toEqual([])
        expect(leapsSkips(input)).toEqual([])
      }
    }
  )

  it('reads the LEAPS strike only for the LEAPS rule and the short strike for the short-leg rules', () => {
    const { matches } = evaluatePosition(
      leapsInput({ dte: 2, strike: '112.0000', leapsDte: 30, leapsStrike: '80.0000' })
    )
    const summaryOf = (code: RuleCode): string | undefined =>
      matches.find((m) => m.ruleCode === code)?.summary
    expect(summaryOf('EXPIRATION_IMMINENT')).toBe('Expires in 2 days at $112.00 strike')
    expect(summaryOf('PMCC_LEAPS_ROLL_WINDOW')).toBe(
      'LEAPS expires in 30 days at $80.00 strike — review for roll or close'
    )
    const shortLegSummaries = matches
      .filter((m) => m.ruleCode === 'EXPIRATION_IMMINENT' || m.ruleCode === 'MANAGEMENT_WINDOW')
      .map((m) => m.summary)
    expect(shortLegSummaries).toHaveLength(1)
    expect(shortLegSummaries.some((summary) => summary.includes('$80.00'))).toBe(false)
  })
})

// [US-107] Rules declare the leg they read; a rule whose leg is absent is inapplicable
describe('evaluatePosition — leg applicability (US-107)', () => {
  // A PMCC whose short call has expired or closed: only the LEAPS remains, so
  // every short-leg field is null. The stock sits deep above the absent $112 short.
  const leapsOnlyInput = (overrides: Partial<AlertEvaluationInput> = {}): AlertEvaluationInput =>
    makeInput({
      phase: 'PMCC_OPEN',
      instrumentType: null,
      strike: null,
      dte: null,
      expiration: null,
      entryPremiumPerContract: null,
      contracts: null,
      currentOptionMid: null,
      currentUnderlyingPrice: '118.80',
      daysToEarnings: 3,
      leapsDte: 2,
      leapsStrike: '80.0000',
      ...overrides
    })

  it('evaluates only the LEAPS-leg rules when the PMCC has no short call: the LEAPS window and NO_SHORT_OPEN, no skips', () => {
    expect(evaluatePosition(leapsOnlyInput())).toEqual({
      matches: [
        {
          ruleCode: 'PMCC_LEAPS_ROLL_WINDOW',
          urgency: 'medium',
          summary: 'LEAPS expires in 2 days at $80.00 strike — review for roll or close',
          quickAction: 'Review position'
        },
        {
          ruleCode: 'NO_SHORT_OPEN',
          urgency: 'medium',
          summary: 'No short call open — the XYZ $80.00 LEAPS is uncovered.',
          quickAction: 'Review position'
        }
      ],
      skipped: []
    })
  })

  it.each(['118.80', null])(
    'records neither a PMCC_ASSIGNMENT_RISK match nor a skip for the absent short at price %s',
    (price) => {
      const { matches, skipped } = evaluatePosition(
        leapsOnlyInput({ currentUnderlyingPrice: price })
      )
      expect(matches.filter((m) => m.ruleCode === 'PMCC_ASSIGNMENT_RISK')).toEqual([])
      expect(skipped.filter((s) => s.ruleCode === 'PMCC_ASSIGNMENT_RISK')).toEqual([])
    }
  )

  it('still skips the short-leg DTE rules with missing_dte on a wheel CC_OPEN whose dte is unknown', () => {
    const { skipped } = evaluatePosition(
      makeInput({ phase: 'CC_OPEN', instrumentType: 'CALL', dte: null })
    )
    expect(skipped).toEqual([
      { ruleCode: 'EXPIRATION_IMMINENT', reason: 'missing_dte' },
      { ruleCode: 'MANAGEMENT_WINDOW', reason: 'missing_dte' },
      { ruleCode: 'EARNINGS_PROXIMITY', reason: 'missing_dte' }
    ])
  })
})

// [US-123] RULE_LEG is the one statement of the leg each rule reads
describe('RULE_LEG', () => {
  it.each([
    ['PMCC_LEAPS_ROLL_WINDOW', 'leaps'],
    ['NO_SHORT_OPEN', 'leaps'],
    ['EXPIRATION_IMMINENT', 'short'],
    ['MANAGEMENT_WINDOW', 'short'],
    ['PROFIT_TARGET', 'short'],
    ['STRIKE_PROXIMITY', 'short'],
    ['EARNINGS_PROXIMITY', 'short'],
    ['COVERED_CALL_BREACH', 'short'],
    ['PMCC_ASSIGNMENT_RISK', 'short']
  ] as const)('%s reads the %s leg', (code, leg) => {
    expect(RULE_LEG[code]).toBe(leg)
  })

  it('is exhaustive over RuleCode', () => {
    expectTypeOf(RULE_LEG).toMatchTypeOf<Readonly<Record<RuleCode, RuleLeg>>>()
    // @ts-expect-error — a table missing a rule code is not a Record<RuleCode, RuleLeg>
    const missing: Record<RuleCode, RuleLeg> = {
      EXPIRATION_IMMINENT: 'short',
      MANAGEMENT_WINDOW: 'short',
      PROFIT_TARGET: 'short',
      STRIKE_PROXIMITY: 'short',
      EARNINGS_PROXIMITY: 'short',
      COVERED_CALL_BREACH: 'short',
      PMCC_ASSIGNMENT_RISK: 'short',
      NO_SHORT_OPEN: 'leaps'
    }
    expect(Object.keys(missing)).not.toContain('PMCC_LEAPS_ROLL_WINDOW')
  })
})

// [US-123] Flag a PMCC with no open short call
describe('evaluatePosition — NO_SHORT_OPEN (US-123)', () => {
  // XYZ PMCC after its last short call expired: only the $80 LEAPS remains.
  const noShortInput = (overrides: Partial<AlertEvaluationInput> = {}): AlertEvaluationInput =>
    makeInput({
      phase: 'PMCC_OPEN',
      instrumentType: null,
      strike: null,
      dte: null,
      expiration: null,
      entryPremiumPerContract: null,
      contracts: null,
      currentOptionMid: null,
      currentUnderlyingPrice: '100.00',
      leapsDte: 287,
      leapsStrike: '80.0000',
      ...overrides
    })

  const noShortMatches = (input: AlertEvaluationInput): AlertMatch[] =>
    evaluatePosition(input).matches.filter((m) => m.ruleCode === 'NO_SHORT_OPEN')

  const noShortSkips = (input: AlertEvaluationInput): SkippedRule[] =>
    evaluatePosition(input).skipped.filter((s) => s.ruleCode === 'NO_SHORT_OPEN')

  it('matches a LEAPS-only PMCC once, medium urgency, with the story summary and no skips', () => {
    expect(evaluatePosition(noShortInput())).toEqual({
      matches: [
        {
          ruleCode: 'NO_SHORT_OPEN',
          urgency: 'medium',
          summary: 'No short call open — the XYZ $80.00 LEAPS is uncovered.',
          quickAction: 'Review position'
        }
      ],
      skipped: []
    })
  })

  it('names the ticker the input carries', () => {
    expect(noShortMatches(noShortInput({ ticker: 'ABC', leapsStrike: '42.5000' }))).toEqual([
      {
        ruleCode: 'NO_SHORT_OPEN',
        urgency: 'medium',
        summary: 'No short call open — the ABC $42.50 LEAPS is uncovered.',
        quickAction: 'Review position'
      }
    ])
  })

  it('does not read the LEAPS DTE: an unknown DTE still matches, and only the LEAPS window skips', () => {
    const { matches, skipped } = evaluatePosition(noShortInput({ leapsDte: null }))
    expect(matches).toEqual([
      {
        ruleCode: 'NO_SHORT_OPEN',
        urgency: 'medium',
        summary: 'No short call open — the XYZ $80.00 LEAPS is uncovered.',
        quickAction: 'Review position'
      }
    ])
    expect(skipped).toEqual([{ ruleCode: 'PMCC_LEAPS_ROLL_WINDOW', reason: 'missing_leaps_dte' }])
  })

  it.each([null, 'abc'])(
    'skips with missing_strike (no $0.00 summary) when the LEAPS strike is %s',
    (leapsStrike) => {
      const input = noShortInput({ leapsStrike })
      expect(noShortSkips(input)).toEqual([{ ruleCode: 'NO_SHORT_OPEN', reason: 'missing_strike' }])
      expect(noShortMatches(input)).toEqual([])
      expect(evaluatePosition(input).matches.some((m) => m.summary.includes('$0.00'))).toBe(false)
    }
  )

  it.each(['80.0000', null])(
    'neither matches nor skips while a short call is open (LEAPS strike %s)',
    (leapsStrike) => {
      const input = noShortInput({
        instrumentType: 'CALL',
        strike: '112.0000',
        dte: 30,
        expiration: '2026-11-20',
        leapsStrike
      })
      expect(noShortMatches(input)).toEqual([])
      expect(noShortSkips(input)).toEqual([])
    }
  )

  it('neither matches nor skips while an expired short is still recorded as open', () => {
    const input = noShortInput({ instrumentType: 'CALL', strike: '112.0000', dte: -3 })
    expect(noShortMatches(input)).toEqual([])
    expect(noShortSkips(input)).toEqual([])
  })

  it.each([
    ['CSP_OPEN', 'PUT'],
    ['CC_OPEN', 'CALL'],
    ['CC_OPEN', null],
    ['HOLDING_SHARES', null]
  ] as const)(
    'neither matches nor skips for a wheel in %s (instrument %s), even with LEAPS fields',
    (phase, instrumentType) => {
      const input = makeInput({ phase, instrumentType, leapsDte: 287, leapsStrike: '80.0000' })
      expect(noShortMatches(input)).toEqual([])
      expect(noShortSkips(input)).toEqual([])
    }
  )

  it('co-fires with the LEAPS roll window, in registry order', () => {
    expect(evaluatePosition(noShortInput({ leapsDte: 30 }))).toEqual({
      matches: [
        {
          ruleCode: 'PMCC_LEAPS_ROLL_WINDOW',
          urgency: 'medium',
          summary: 'LEAPS expires in 30 days at $80.00 strike — review for roll or close',
          quickAction: 'Review position'
        },
        {
          ruleCode: 'NO_SHORT_OPEN',
          urgency: 'medium',
          summary: 'No short call open — the XYZ $80.00 LEAPS is uncovered.',
          quickAction: 'Review position'
        }
      ],
      skipped: []
    })
  })
})

describe('isNumeric', () => {
  it.each([
    { value: '180.0000', expected: true },
    { value: '-0.0001', expected: true },
    { value: null, expected: false },
    { value: '', expected: false },
    { value: 'n/a', expected: false },
    { value: 'Infinity', expected: false },
    { value: 'NaN', expected: false }
  ])('$value → $expected', ({ value, expected }) => {
    expect(isNumeric(value)).toBe(expected)
  })
})

describe('exported short-leg summaries (US-108)', () => {
  it('expirationImminentSummary names the DTE and the strike to 2 dp', () => {
    expect(expirationImminentSummary({ dte: 4, strike: '108.0000' })).toBe(
      'Expires in 4 days at $108.00 strike'
    )
  })

  it('managementWindowSummary names the DTE remaining', () => {
    expect(managementWindowSummary({ dte: 14 })).toBe('14 DTE remaining — review for roll or close')
  })

  it('earningsProximitySummary names the days to earnings and the expiration', () => {
    expect(earningsProximitySummary({ daysToEarnings: 2, expiration: '2026-11-20' })).toBe(
      'Earnings in 2 days before your 2026-11-20 expiration'
    )
  })
})

describe('percentBelowStrike (US-108)', () => {
  it('is the unrounded percent the price sits below the strike', () => {
    // (108 − 106.10) / 108 × 100 = 1.759259…
    expect(
      percentBelowStrike({ strike: '108.0000', currentUnderlyingPrice: '106.10' }).toFixed(4)
    ).toBe('1.7593')
  })

  it('is negative once the price is above the strike', () => {
    // (108 − 111.40) / 108 × 100 = −3.148148…
    expect(
      percentBelowStrike({ strike: '108.0000', currentUnderlyingPrice: '111.40' }).toFixed(4)
    ).toBe('-3.1481')
  })
})

// [US-108] The bound predicates the alert rules and the PMCC card both call, so the
// card's ◷ ◆ ▲ ⚑ states cannot drift from the queue's thresholds.
describe('isExpirationImminent', () => {
  it.each([
    [-1, false],
    [0, true],
    [1, true],
    [4, true],
    [5, true],
    [6, false]
  ])('dte %i → %s', (dte, expected) => {
    expect(isExpirationImminent(dte)).toBe(expected)
  })
})

describe('isInManagementWindow', () => {
  it.each([
    [5, 21, false],
    [6, 21, true],
    [7, 21, true],
    [20, 21, true],
    [21, 21, true],
    [22, 21, false],
    [30, 30, true],
    [31, 30, false]
  ])('dte %i with a %i-day window → %s', (dte, windowDte, expected) => {
    expect(isInManagementWindow(dte, windowDte)).toBe(expected)
  })
})

describe('isEarningsProximate', () => {
  it.each([
    [-1, 30, false],
    [0, 30, true],
    [1, 30, true],
    [9, 30, true],
    [10, 30, true],
    [11, 30, false],
    [3, 2, false],
    [3, 3, true],
    [3, 4, true]
  ])('%i days to earnings with dte %i → %s', (daysToEarnings, dte, expected) => {
    expect(isEarningsProximate(daysToEarnings, dte)).toBe(expected)
  })
})

describe('isInLeapsRollWindow', () => {
  it.each([
    [-1, false],
    [0, true],
    [1, true],
    [59, true],
    [60, true],
    [61, false]
  ])('LEAPS dte %i → %s', (leapsDte, expected) => {
    expect(isInLeapsRollWindow(leapsDte)).toBe(expected)
  })
})

describe('isPmccAssignmentRisk', () => {
  it.each([
    // (100 − price) / 100 × 100 = percent below the $100 strike
    ['97.9900', false], // 2.01% below
    ['98.0000', true], // exactly 2% below
    ['98.0100', true], // 1.99% below
    ['100.0000', true], // at the money
    ['103.0000', true] // above the strike
  ])('price %s against a $100 strike → %s', (price, expected) => {
    expect(isPmccAssignmentRisk({ strike: '100.0000', currentUnderlyingPrice: price })).toBe(
      expected
    )
  })
})
