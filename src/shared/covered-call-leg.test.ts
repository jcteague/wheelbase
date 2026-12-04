import { describe, expect, it } from 'vitest'
import { openCoveredCallLeg, type CoveredCallCandidate } from './covered-call-leg'

type Leg = CoveredCallCandidate & { strike: string }

const leg = (overrides: Partial<Leg>): Leg => ({
  legRole: 'CC_OPEN',
  instrumentType: 'CALL',
  strike: '182.0000',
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
