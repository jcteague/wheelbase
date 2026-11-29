// [US-119] The retire sheets' copy builders (plans/us-119/data-model.md § 7): every line the
// Record Expiration and Close Short Early sheets print.
import { beforeAll, describe, expect, it } from 'vitest'
import type { PmccUnendedCycle } from '../../../main/core/pmcc-cycle'
import {
  CYCLE_2_CLOSED,
  CYCLE_2_EXPIRED,
  CYCLE_5_CLOSED,
  CYCLE_5_LOSING,
  CYCLE_8_EXPIRED,
  xyzCycle2Unrecorded,
  xyzCycle5Open,
  xyzCycle8Unrecorded
} from '../test-fixtures/pmcc-retire'
import {
  basisAfterLine,
  closedCycleNetLine,
  effectiveAfterLine,
  expiredCreditLine,
  expiredCycleNetLine,
  leapsContextLine,
  previewNetLine,
  retireTitle,
  rolledCycleLine,
  shortSoldLine
} from './pmcc-retire-copy'

describe('retireTitle', () => {
  it('names the ticker, the strike and the expiration', () => {
    expect(retireTitle('XYZ', { strike: '112.0000', expiration: '2027-07-16' })).toBe(
      'XYZ $112.00 call · 2027-07-16'
    )
  })
})

describe('previewNetLine', () => {
  it('reads the cycle net and the share of max captured', () => {
    expect(previewNetLine(CYCLE_5_CLOSED)).toBe('Cycle net +$1.65 / share · 75.0% of max captured')
  })

  it('reads a rolled cycle against its net credit', () => {
    expect(previewNetLine(CYCLE_2_CLOSED)).toBe(
      'Cycle net +$0.90 / share · 75.0% of cycle net credit captured'
    )
  })

  it('reads a losing cycle as the loss alone, in dollars too', () => {
    expect(previewNetLine(CYCLE_5_LOSING)).toBe('Cycle net −$0.90 / share (−$90.00)')
  })
})

describe('expiredCycleNetLine', () => {
  it('reads cycle 8 kept in full, as a whole percent of max', () => {
    expect(expiredCycleNetLine(CYCLE_8_EXPIRED)).toBe(
      'Cycle 8 net +$2.40 / share (+$240.00) · 100% of max'
    )
  })

  it('reads a rolled cycle against its net credit', () => {
    expect(expiredCycleNetLine(CYCLE_2_EXPIRED)).toBe(
      'Cycle 2 net +$1.20 / share (+$120.00) · 100% of cycle net credit'
    )
  })

  it('omits the percentage when there is none', () => {
    // A cycle whose rolls already cost more than its credit: nothing to measure against.
    expect(
      expiredCycleNetLine({
        ...CYCLE_2_EXPIRED,
        netPerShare: '-0.3000',
        netTotal: '-30.0000',
        percentOfMax: null
      })
    ).toBe('Cycle 2 net −$0.30 / share (−$30.00)')
  })
})

describe('closedCycleNetLine', () => {
  it('reads the net, the share of max captured and the days held', () => {
    expect(closedCycleNetLine(CYCLE_5_CLOSED)).toBe(
      '+$1.65 / share (+$165.00) · 75.0% of max captured · 18 days held'
    )
  })

  it('reads a losing cycle with no percentage', () => {
    expect(closedCycleNetLine(CYCLE_5_LOSING)).toBe('−$0.90 / share (−$90.00) · 18 days held')
  })

  it('reads a rolled cycle against its net credit', () => {
    expect(closedCycleNetLine(CYCLE_2_CLOSED)).toBe(
      '+$0.90 / share (+$90.00) · 75.0% of cycle net credit captured · 38 days held'
    )
  })

  it('rounds the percentage half up to one decimal', () => {
    expect(closedCycleNetLine({ ...CYCLE_5_CLOSED, percentOfMax: '66.6500' })).toBe(
      '+$1.65 / share (+$165.00) · 66.7% of max captured · 18 days held'
    )
  })
})

describe('basisAfterLine', () => {
  it('reads the basis after the buyback and before it', () => {
    expect(basisAfterLine('16.9000', '16.3500')).toBe(
      'Cost basis after: $16.90 / share (from $16.35)'
    )
  })

  it('reads a negative basis with the app’s minus', () => {
    expect(basisAfterLine('-0.6100', '-1.1600')).toBe(
      'Cost basis after: −$0.61 / share (from −$1.16)'
    )
  })
})

describe('effectiveAfterLine', () => {
  it('reads the effective share cost after the buyback and before it', () => {
    expect(effectiveAfterLine('96.9000', '96.3500')).toBe(
      'Effective share cost after: $96.90 (from $96.35)'
    )
  })
})

describe('shortSoldLine and rolledCycleLine', () => {
  let cycle8: PmccUnendedCycle
  let cycle2Unrecorded: PmccUnendedCycle
  let cycle5Open: PmccUnendedCycle

  beforeAll(() => {
    cycle8 = xyzCycle8Unrecorded()
    cycle2Unrecorded = xyzCycle2Unrecorded()
    cycle5Open = xyzCycle5Open()
  })

  it('reads the expiring contract, its sale and the days held', () => {
    expect(shortSoldLine(cycle8)).toBe('$112.00 · 2027-07-16 · sold at $2.40 · 24 days held')
  })

  it('reads a rolled cycle’s expiring contract and its roll sale, not the opening sale', () => {
    expect(shortSoldLine(cycle2Unrecorded)).toBe('$112.00 · 2026-12-18 · sold at $2.40')
  })

  it('counts an open cycle’s days so far as held', () => {
    expect(shortSoldLine(cycle5Open)).toBe('$114.00 · 2027-04-16 · sold at $2.20 · 18 days held')
  })

  it('sums a rolled cycle up in one line', () => {
    expect(rolledCycleLine(cycle2Unrecorded)).toBe(
      'opened 2026-10-23 · rolled 1× · cycle net +$1.20 / share'
    )
  })

  it('is null for a cycle that was never rolled', () => {
    expect(rolledCycleLine(cycle8)).toBeNull()
  })
})

describe('leapsContextLine', () => {
  it('reads the LEAPS strike, expiration and DTE', () => {
    expect(leapsContextLine({ strike: '85.0000', expiration: '2028-01-21' }, 186)).toBe(
      '$85.00 · 2028-01-21 · 186 DTE'
    )
  })
})

describe('expiredCreditLine', () => {
  it('moves the cycle credit, in dollars, from open to realized', () => {
    expect(expiredCreditLine(CYCLE_8_EXPIRED)).toBe(
      'Credit $240.00 moves from open to realized · basis unchanged'
    )
  })

  it('reads a rolled cycle by its net credit, not the expiring sale', () => {
    expect(expiredCreditLine(CYCLE_2_EXPIRED)).toBe(
      'Credit $120.00 moves from open to realized · basis unchanged'
    )
  })
})
