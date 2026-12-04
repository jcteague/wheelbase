import { describe, expect, it } from 'vitest'
import type { LegRecord } from '../schemas'
import { openCoveredCallLeg } from './covered-call-leg'

const leg = (overrides: Partial<LegRecord>): LegRecord => ({
  id: 'leg-1',
  positionId: 'pos-1',
  legRole: 'CC_OPEN',
  action: 'SELL',
  instrumentType: 'CALL',
  strike: '182.0000',
  expiration: '2027-04-16',
  contracts: 1,
  premiumPerContract: '2.3000',
  fillPrice: '2.3000',
  fillDate: '2027-03-22',
  rollChainId: null,
  fees: '0.0000',
  createdAt: '2027-03-22T12:00:00.000Z',
  updatedAt: '2027-03-22T12:00:00.000Z',
  ...overrides
})

describe('[US-126] openCoveredCallLeg', () => {
  it('is the CC_OPEN call when the call was never rolled', () => {
    const ccOpen = leg({})
    expect(openCoveredCallLeg(ccOpen)).toBe(ccOpen)
  })

  it('is the ROLL_TO call once the call was rolled', () => {
    const rolledCall = leg({ legRole: 'ROLL_TO', strike: '185.0000' })
    expect(openCoveredCallLeg(rolledCall)).toBe(rolledCall)
  })

  it('is nothing for a rolled CSP: a ROLL_TO put is not a covered call', () => {
    expect(openCoveredCallLeg(leg({ legRole: 'ROLL_TO', instrumentType: 'PUT' }))).toBeNull()
  })

  it.each(['CSP_OPEN', 'ASSIGN', 'ROLL_FROM', 'CC_CLOSE'] as const)(
    'is nothing when the active leg is %s',
    (legRole) => {
      expect(openCoveredCallLeg(leg({ legRole }))).toBeNull()
    }
  )

  it('is nothing when there is no active leg', () => {
    expect(openCoveredCallLeg(null)).toBeNull()
  })
})
