// [US-119] The retire sheets' rules and previews: when Record Expiration is offered, the
// closing-price advisory and the close-early / expiration previews (plans/us-119/data-model.md
// § 7, § 9).
import { beforeAll, describe, expect, it } from 'vitest'
import type { PmccUnendedCycle } from '../../../main/core/pmcc-cycle'
import {
  CYCLE_2_CLOSED,
  CYCLE_5_CLOSED,
  CYCLE_5_LOSING,
  CYCLE_8_EXPIRED,
  xyzCycle2Open,
  xyzCycle5Open,
  xyzCycle8Unrecorded
} from '../test-fixtures/pmcc-retire'
import {
  closeEarlyPreview,
  expiredCyclePreview,
  isShortExpirationPassed,
  pmccCloseAdvisory,
  type CloseEarlyPreviewInput
} from './pmcc-retire'

describe('isShortExpirationPassed', () => {
  it('is false on the expiration day itself', () => {
    expect(isShortExpirationPassed('2027-07-16', '2027-07-16')).toBe(false)
  })

  it('is true the day after the expiration', () => {
    expect(isShortExpirationPassed('2027-07-16', '2027-07-17')).toBe(true)
  })

  it('is false the day before the expiration', () => {
    expect(isShortExpirationPassed('2027-07-16', '2027-07-15')).toBe(false)
  })
})

describe('pmccCloseAdvisory', () => {
  const advisory = (close: string | null): ReturnType<typeof pmccCloseAdvisory> =>
    pmccCloseAdvisory({ ticker: 'XYZ', strike: '112.0000', expiration: '2027-07-16', close })

  it('warns that a close above the strike may mean the call was assigned', () => {
    expect(advisory('114.3000')).toEqual({
      kind: 'at_or_above_strike',
      message:
        'XYZ closed at $114.30 on 2027-07-16, at or above the $112.00 strike — this call may have been assigned. Check with your broker; if it was, record an assignment instead.'
    })
  })

  it('warns at a close exactly on the strike', () => {
    expect(advisory('112.0000')).toEqual({
      kind: 'at_or_above_strike',
      message:
        'XYZ closed at $112.00 on 2027-07-16, at or above the $112.00 strike — this call may have been assigned. Check with your broker; if it was, record an assignment instead.'
    })
  })

  it('reads a close one cent below the strike as below it', () => {
    expect(advisory('111.9900')).toEqual({
      kind: 'below_strike',
      message:
        'XYZ closed at $111.99 on 2027-07-16 — below the $112.00 strike. Confirm with your broker that this call was not assigned.'
    })
  })

  it('reads a close well below the strike as below it', () => {
    expect(advisory('104.2000')).toEqual({
      kind: 'below_strike',
      message:
        'XYZ closed at $104.20 on 2027-07-16 — below the $112.00 strike. Confirm with your broker that this call was not assigned.'
    })
  })

  it('asks for a broker check when no close is known', () => {
    expect(advisory(null)).toEqual({
      kind: 'no_close',
      message: 'Confirm with your broker that this call was not assigned'
    })
  })
})

describe('closeEarlyPreview', () => {
  let cycle5: PmccUnendedCycle
  let cycle2: PmccUnendedCycle

  beforeAll(() => {
    cycle5 = xyzCycle5Open()
    cycle2 = xyzCycle2Open()
  })

  const cycle5Input = (cost: string, fees = '0.00'): CloseEarlyPreviewInput => ({
    cycle: cycle5,
    ledger: { basisPerShare: '16.3500', effectiveShareCost: '96.3500' },
    leaps: { strike: '80.0000', contracts: 1 },
    shortContracts: 1,
    draft: { cost, fillDate: '2027-04-02', fees }
  })

  it('previews cycle 5 bought back at 0.55', () => {
    expect(closeEarlyPreview(cycle5Input('0.55'))).toEqual({
      cycle: CYCLE_5_CLOSED,
      basisBefore: '16.3500',
      basisAfter: '16.9000',
      effectiveBefore: '96.3500',
      effectiveAfter: '96.9000',
      losing: false
    })
  })

  it('counts the fees against the cycle and the basis', () => {
    expect(closeEarlyPreview(cycle5Input('0.55', '1.00'))).toEqual(
      expect.objectContaining({
        cycle: expect.objectContaining({ netPerShare: '1.6400', netTotal: '164.0000' }),
        basisAfter: '16.9100',
        effectiveAfter: '96.9100'
      })
    )
  })

  it('previews a buyback above the credit as a losing cycle', () => {
    expect(closeEarlyPreview(cycle5Input('3.10'))).toEqual({
      cycle: CYCLE_5_LOSING,
      basisBefore: '16.3500',
      basisAfter: '19.4500',
      effectiveBefore: '96.3500',
      effectiveAfter: '99.4500',
      losing: true
    })
  })

  it('is not losing when the buyback takes the whole credit back', () => {
    expect(closeEarlyPreview(cycle5Input('2.20'))).toEqual(
      expect.objectContaining({
        cycle: expect.objectContaining({ netTotal: '0.0000', percentOfMax: '0.0000' }),
        losing: false
      })
    )
  })

  it('is losing one cent past the whole credit', () => {
    expect(closeEarlyPreview(cycle5Input('2.21'))).toEqual(
      expect.objectContaining({
        cycle: expect.objectContaining({ netTotal: '-1.0000', percentOfMax: null }),
        losing: true
      })
    )
  })

  it('measures a rolled cycle against its net credit', () => {
    expect(
      closeEarlyPreview({
        cycle: cycle2,
        ledger: { basisPerShare: '21.8000', effectiveShareCost: '101.8000' },
        leaps: { strike: '80.0000', contracts: 1 },
        shortContracts: 1,
        draft: { cost: '0.30', fillDate: '2026-11-30', fees: '0.00' }
      })
    ).toEqual(
      expect.objectContaining({
        cycle: CYCLE_2_CLOSED,
        basisAfter: '22.1000',
        effectiveAfter: '102.1000'
      })
    )
  })

  it.each([
    ['an empty', ''],
    ['a zero', '0'],
    ['a half-typed', '0.']
  ])('is null for %s cost', (_label, cost) => {
    expect(closeEarlyPreview(cycle5Input(cost))).toBeNull()
  })

  it('is null for negative fees', () => {
    expect(closeEarlyPreview(cycle5Input('0.55', '-1'))).toBeNull()
  })

  it('reads empty fees as $0.00, as the confirmed close sends them', () => {
    expect(closeEarlyPreview(cycle5Input('0.55', ''))).toEqual({
      cycle: CYCLE_5_CLOSED,
      basisBefore: '16.3500',
      basisAfter: '16.9000',
      effectiveBefore: '96.3500',
      effectiveAfter: '96.9000',
      losing: false
    })
  })

  it('is null while the fill date is half-typed', () => {
    expect(
      closeEarlyPreview({
        ...cycle5Input('0.55'),
        draft: { cost: '0.55', fillDate: '2027-04', fees: '0' }
      })
    ).toBeNull()
  })
})

describe('expiredCyclePreview', () => {
  it('retires cycle 8 on its expiration with nothing paid', () => {
    expect(
      expiredCyclePreview({ cycle: xyzCycle8Unrecorded(), leapsContracts: 1, shortContracts: 1 })
    ).toEqual(CYCLE_8_EXPIRED)
  })
})
