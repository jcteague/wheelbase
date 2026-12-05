import { z } from 'zod'

const LEG_ACTION_VALUES = ['SELL', 'BUY', 'EXPIRE', 'ASSIGN', 'EXERCISE'] as const

export const StrategyType = z.enum(['WHEEL', 'PMCC'])
export const WheelStatus = z.enum(['ACTIVE', 'CLOSED'])
export const WheelPhase = z.enum([
  'CSP_OPEN',
  'CSP_EXPIRED',
  'CSP_CLOSED_PROFIT',
  'CSP_CLOSED_LOSS',
  'HOLDING_SHARES',
  'CC_OPEN',
  'CC_EXPIRED',
  'CC_CLOSED_PROFIT',
  'CC_CLOSED_LOSS',
  'WHEEL_COMPLETE',
  'PMCC_OPEN',
  'PMCC_CLOSED'
])
export const LegRole = z.enum([
  'CSP_OPEN',
  'CSP_CLOSE',
  'CC_OPEN',
  'CC_CLOSE',
  'CC_EXPIRED',
  'ASSIGN',
  'CALLED_AWAY',
  'ROLL_FROM',
  'ROLL_TO',
  'EXPIRE',
  'LEAPS_OPEN',
  'SHORT_CALL_OPEN',
  'SHORT_CALL_CLOSE',
  'SHORT_CALL_EXPIRED',
  'LEAPS_CLOSE',
  'SHORT_CALL_ASSIGNED',
  'LEAPS_EXERCISED',
  'ASSIGNMENT_COVER'
])
export const LegAction = z.enum(LEG_ACTION_VALUES)
export const InstrumentType = z.enum(['PUT', 'CALL', 'STOCK'])

export type StrategyType = z.infer<typeof StrategyType>
export type WheelStatus = z.infer<typeof WheelStatus>
export type WheelPhase = z.infer<typeof WheelPhase>
export type PmccPhase = Extract<WheelPhase, 'PMCC_OPEN' | 'PMCC_CLOSED'>
/** What every PMCC write guard accepts: a position that still holds its LEAPS. */
export type PmccOpenPhase = Extract<PmccPhase, 'PMCC_OPEN'>
/** The terminal PMCC phase: the LEAPS is sold and the position is settled. */
export type PmccClosedPhase = Extract<PmccPhase, 'PMCC_CLOSED'>
/** The phases a position of strategy `S` can be in: a PMCC never takes a wheel phase. */
export type StrategyPhase<S extends StrategyType> = S extends 'PMCC'
  ? PmccPhase
  : Exclude<WheelPhase, PmccPhase>
export type LegRole = z.infer<typeof LegRole>
export type LegAction = z.infer<typeof LegAction>
export type InstrumentType = z.infer<typeof InstrumentType>

export type OptionInstrumentType = Extract<InstrumentType, 'PUT' | 'CALL'>

const PMCC_LEG_ROLE_VALUES = [
  'LEAPS_OPEN',
  'LEAPS_CLOSE',
  'SHORT_CALL_OPEN',
  'SHORT_CALL_CLOSE',
  'SHORT_CALL_EXPIRED',
  'SHORT_CALL_ASSIGNED',
  'LEAPS_EXERCISED',
  'ASSIGNMENT_COVER'
] as const satisfies readonly LegRole[]

/** The slice of `LegRole` a PMCC position writes; derived from the one list above. */
export type PmccLegRole = (typeof PMCC_LEG_ROLE_VALUES)[number]

const PMCC_LEG_ROLES: ReadonlySet<LegRole> = new Set(PMCC_LEG_ROLE_VALUES)

export function isPmccLegRole(role: LegRole): role is PmccLegRole {
  return PMCC_LEG_ROLES.has(role)
}

/**
 * The PMCC legs that settle the position rather than move its cost basis: the LEAPS sale, the
 * LEAPS exercise and the shares bought to deliver on an assignment. The one list that names them.
 */
const PMCC_SETTLEMENT_ROLE_VALUES = [
  'LEAPS_CLOSE',
  'LEAPS_EXERCISED',
  'ASSIGNMENT_COVER'
] as const satisfies readonly PmccLegRole[]

/** A PMCC leg that settles the position rather than moving its cost basis. */
export type PmccSettlementLegRole = (typeof PMCC_SETTLEMENT_ROLE_VALUES)[number]
/** A PMCC leg that contributes to the running cost-basis ledger. */
export type PmccBasisLegRole = Exclude<PmccLegRole, PmccSettlementLegRole>

const PMCC_SETTLEMENT_ROLES: ReadonlySet<LegRole> = new Set(PMCC_SETTLEMENT_ROLE_VALUES)

export function isPmccSettlementLegRole(role: LegRole): role is PmccSettlementLegRole {
  return PMCC_SETTLEMENT_ROLES.has(role)
}

/** Every PMCC role that is not a settlement role moves the basis. */
export function isPmccBasisLegRole(role: LegRole): role is PmccBasisLegRole {
  return isPmccLegRole(role) && !isPmccSettlementLegRole(role)
}

export function isOptionInstrument(
  value: string | null | undefined
): value is OptionInstrumentType {
  return value === 'PUT' || value === 'CALL'
}
