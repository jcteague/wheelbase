import { describe, expect, expectTypeOf, it } from 'vitest'
import {
  InstrumentType,
  LegAction,
  LegRole,
  WheelPhase,
  isPmccBasisLegRole,
  isPmccLegRole,
  isPmccSettlementLegRole,
  type PmccBasisLegRole,
  type PmccClosedPhase,
  type PmccLegRole,
  type PmccOpenPhase,
  type PmccPhase,
  type PmccSettlementLegRole
} from './types'

describe('InstrumentType', () => {
  it('accepts STOCK as a valid instrument type', () => {
    expect(InstrumentType.parse('STOCK')).toBe('STOCK')
  })

  it('continues accepting PUT and CALL instrument types', () => {
    expect(InstrumentType.parse('PUT')).toBe('PUT')
    expect(InstrumentType.parse('CALL')).toBe('CALL')
  })

  it('rejects unsupported instrument types', () => {
    expect(() => InstrumentType.parse('BOND')).toThrow()
    expect(() => InstrumentType.parse('OPTION')).toThrow()
  })
})

describe('LegAction', () => {
  it('accepts ASSIGN as a valid leg action', () => {
    expect(LegAction.parse('ASSIGN')).toBe('ASSIGN')
  })

  it('accepts EXERCISE as a valid leg action', () => {
    expect(LegAction.parse('EXERCISE')).toBe('EXERCISE')
  })

  it('rejects invalid leg actions', () => {
    expect(() => LegAction.parse('INVALID')).toThrow()
  })
})

describe('LegRole', () => {
  it('accepts CC_EXPIRED as a valid leg role', () => {
    expect(LegRole.parse('CC_EXPIRED')).toBe('CC_EXPIRED')
  })

  it('accepts CALLED_AWAY as a valid leg role', () => {
    expect(LegRole.parse('CALLED_AWAY')).toBe('CALLED_AWAY')
  })

  it('accepts the PMCC roles LEAPS_OPEN and SHORT_CALL_OPEN', () => {
    expect(LegRole.parse('LEAPS_OPEN')).toBe('LEAPS_OPEN')
    expect(LegRole.parse('SHORT_CALL_OPEN')).toBe('SHORT_CALL_OPEN')
  })
})

const PMCC_LEG_ROLES = [
  'LEAPS_OPEN',
  'LEAPS_CLOSE',
  'SHORT_CALL_OPEN',
  'SHORT_CALL_CLOSE',
  'SHORT_CALL_EXPIRED',
  'SHORT_CALL_ASSIGNED',
  'LEAPS_EXERCISED',
  'ASSIGNMENT_COVER'
] as const

const WHEEL_LEG_ROLES = [
  'CSP_OPEN',
  'CSP_CLOSE',
  'CC_OPEN',
  'CC_CLOSE',
  'CC_EXPIRED',
  'ASSIGN',
  'CALLED_AWAY',
  'ROLL_FROM',
  'ROLL_TO',
  'EXPIRE'
] as const

describe('LegRole — PMCC roles', () => {
  it('contains all eight PMCC leg roles', () => {
    expect(LegRole.options).toEqual(expect.arrayContaining([...PMCC_LEG_ROLES]))
  })

  it('still contains every wheel leg role', () => {
    expect(LegRole.options).toEqual(expect.arrayContaining([...WHEEL_LEG_ROLES]))
  })
})

describe('isPmccLegRole', () => {
  it.each(PMCC_LEG_ROLES)('returns true for %s', (role) => {
    expect(isPmccLegRole(role)).toBe(true)
  })

  it.each(['CSP_OPEN', 'ROLL_FROM', 'ROLL_TO', 'ASSIGN'] as const)(
    'returns false for %s',
    (role) => {
      expect(isPmccLegRole(role)).toBe(false)
    }
  )
})

const SETTLEMENT_ROLES = ['LEAPS_CLOSE', 'LEAPS_EXERCISED', 'ASSIGNMENT_COVER'] as const

describe('isPmccBasisLegRole', () => {
  it.each(SETTLEMENT_ROLES)(
    'returns false for %s, a PMCC role that settles the position instead',
    (role) => {
      expect(isPmccLegRole(role)).toBe(true)
      expect(isPmccBasisLegRole(role)).toBe(false)
    }
  )

  it.each([
    'LEAPS_OPEN',
    'SHORT_CALL_OPEN',
    'SHORT_CALL_CLOSE',
    'SHORT_CALL_EXPIRED',
    'SHORT_CALL_ASSIGNED'
  ] as const)('returns true for %s', (role) => {
    expect(isPmccBasisLegRole(role)).toBe(true)
  })

  it.each(['CSP_OPEN', 'CC_CLOSE', 'ROLL_FROM', 'ROLL_TO', 'ASSIGN', 'CALLED_AWAY'] as const)(
    'returns false for the wheel role %s',
    (role) => {
      expect(isPmccBasisLegRole(role)).toBe(false)
    }
  )

  it('splits PmccLegRole into the settlement roles and the basis roles', () => {
    expectTypeOf<PmccSettlementLegRole>().toEqualTypeOf<
      'LEAPS_CLOSE' | 'LEAPS_EXERCISED' | 'ASSIGNMENT_COVER'
    >()
    expectTypeOf<PmccBasisLegRole>().toEqualTypeOf<
      | 'LEAPS_OPEN'
      | 'SHORT_CALL_OPEN'
      | 'SHORT_CALL_CLOSE'
      | 'SHORT_CALL_EXPIRED'
      | 'SHORT_CALL_ASSIGNED'
    >()
    expectTypeOf<'LEAPS_CLOSE'>().not.toExtend<PmccBasisLegRole>()
    expectTypeOf<'LEAPS_EXERCISED'>().not.toExtend<PmccBasisLegRole>()
    expectTypeOf<'ASSIGNMENT_COVER'>().not.toExtend<PmccBasisLegRole>()
    expectTypeOf<PmccBasisLegRole | PmccSettlementLegRole>().toEqualTypeOf<PmccLegRole>()
  })
})

describe('isPmccSettlementLegRole', () => {
  it('is true for exactly the three settlement roles', () => {
    expect(LegRole.options.filter((role) => isPmccSettlementLegRole(role))).toEqual(
      expect.arrayContaining([...SETTLEMENT_ROLES])
    )
    expect(LegRole.options.filter((role) => isPmccSettlementLegRole(role))).toHaveLength(3)
  })
})

describe('WheelPhase', () => {
  it('accepts PMCC_OPEN as a valid phase', () => {
    expect(WheelPhase.parse('PMCC_OPEN')).toBe('PMCC_OPEN')
  })

  it('lists the terminal PMCC_CLOSED phase exactly once', () => {
    expect(WheelPhase.options.filter((phase) => phase === 'PMCC_CLOSED')).toEqual(['PMCC_CLOSED'])
  })

  it('splits PmccPhase into the open and the closed phase', () => {
    expectTypeOf<PmccPhase>().toEqualTypeOf<'PMCC_OPEN' | 'PMCC_CLOSED'>()
    expectTypeOf<PmccOpenPhase>().toEqualTypeOf<'PMCC_OPEN'>()
    expectTypeOf<PmccClosedPhase>().toEqualTypeOf<'PMCC_CLOSED'>()
  })

  it('rejects the reserved PMCC_LEAPS_ONLY phase, which is not added yet', () => {
    expect(() => WheelPhase.parse('PMCC_LEAPS_ONLY')).toThrow()
  })
})
