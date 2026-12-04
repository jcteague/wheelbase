import type { LegRole } from '../main/core/types'
import type { LegRecord } from '../main/schemas'

/** The two fields of a leg that say whether it is a covered call. */
export type CoveredCallCandidate = Pick<LegRecord, 'legRole' | 'instrumentType'>

const COVERED_CALL_ROLES: ReadonlySet<LegRole> = new Set<LegRole>(['CC_OPEN', 'ROLL_TO'])

/**
 * [US-126] The covered call that is open now: the CC_OPEN leg, or the ROLL_TO call that
 * replaced it when the call was rolled. A ROLL_TO put is a rolled CSP, not a covered call.
 * Pass the position's active leg: the leg list keeps every call ever written.
 */
export function openCoveredCallLeg<T extends CoveredCallCandidate>(
  activeLeg: T | null
): (T & { instrumentType: 'CALL' }) | null {
  if (!activeLeg || !COVERED_CALL_ROLES.has(activeLeg.legRole)) {
    return null
  }
  return isCall(activeLeg) ? activeLeg : null
}

function isCall<T extends CoveredCallCandidate>(leg: T): leg is T & { instrumentType: 'CALL' } {
  return leg.instrumentType === 'CALL'
}
