import type { LegRecord } from '../schemas'

const COVERED_CALL_ROLES = new Set(['CC_OPEN', 'ROLL_TO'])

/**
 * [US-126] The covered call that is open now: the CC_OPEN leg, or the ROLL_TO call that
 * replaced it when the call was rolled. A ROLL_TO put is a rolled CSP, not a covered call.
 */
export function openCoveredCallLeg(activeLeg: LegRecord | null): LegRecord | null {
  if (!activeLeg || !COVERED_CALL_ROLES.has(activeLeg.legRole)) {
    return null
  }
  return activeLeg.instrumentType === 'CALL' ? activeLeg : null
}
