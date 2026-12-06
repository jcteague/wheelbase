// Pure PMCC header action map [US-118]: which header actions a PMCC offers in each state, in one
// global order. Sibling stories plug in by supplying a handler in the renderer; none edits the
// state logic here. No DB, broker, or logger imports.

import { daysBetween } from './dte'

/** Every PMCC header action, in the order the header shows them. */
export const PMCC_ACTION_ORDER = [
  'sellShort', // US-115
  'recordExpiration', // US-119
  'rollShort', // US-104
  'closeShortEarly', // US-119
  'recordAssignment', // US-111
  'rollLeaps', // US-105
  'closePosition' // US-120
] as const

export type PmccActionId = (typeof PMCC_ACTION_ORDER)[number]

/** The open short call: none, open (through its expiration day), or past its expiration. */
export type PmccShortState = 'NONE' | 'OPEN' | 'EXPIRED'

const ACTIONS_BY_SHORT: Record<PmccShortState, ReadonlySet<PmccActionId>> = {
  NONE: new Set(['sellShort', 'rollLeaps', 'closePosition']),
  OPEN: new Set(['rollShort', 'closeShortEarly', 'recordAssignment', 'rollLeaps']),
  EXPIRED: new Set(['recordExpiration', 'recordAssignment', 'rollLeaps'])
}

/** `NONE` with no open short; `EXPIRED` once `valuationDate` is after its expiration. */
export function pmccShortState(
  short: { expiration: string } | null,
  valuationDate: string
): PmccShortState {
  if (short === null) return 'NONE'
  return daysBetween(valuationDate, short.expiration) < 0 ? 'EXPIRED' : 'OPEN'
}

/** The actions a PMCC offers, in `PMCC_ACTION_ORDER`; none outside `PMCC_OPEN`. */
export function pmccActionsFor(input: {
  phase: string
  short: PmccShortState
}): readonly PmccActionId[] {
  if (input.phase !== 'PMCC_OPEN') return []
  const offered = ACTIONS_BY_SHORT[input.short]
  return PMCC_ACTION_ORDER.filter((id) => offered.has(id))
}
