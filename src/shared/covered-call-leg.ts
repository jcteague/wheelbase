/** The two fields that say whether a leg is a covered call. */
export interface CoveredCallCandidate {
  legRole: string
  instrumentType: string | null
}

const COVERED_CALL_ROLES: ReadonlySet<string> = new Set(['CC_OPEN', 'ROLL_TO'])

/**
 * [US-126] The covered call that is open now: the CC_OPEN leg, or the ROLL_TO call that
 * replaced it when the call was rolled. A ROLL_TO put is a rolled CSP, not a covered call.
 * Pass the position's active leg: the leg list keeps every call ever written.
 */
export function openCoveredCallLeg<T extends CoveredCallCandidate>(activeLeg: T | null): T | null {
  if (!activeLeg || !COVERED_CALL_ROLES.has(activeLeg.legRole)) {
    return null
  }
  return activeLeg.instrumentType === 'CALL' ? activeLeg : null
}
