// Pure engine — no database or broker imports allowed here.
//
// The positions list's display order: soonest expiration first, undated rows (shares held)
// last. A PMCC carries no position-level DTE, so it is ordered by its next decision: its
// nearest short call — the leg that needs managing first. While no short call is open on an
// active PMCC it sorts as DTE 0: an idle LEAPS needs its next decision now [US-123]. The key
// knows nothing of alerts. A closed PMCC keeps its LEAPS DTE. `listPositions` sorts its
// result with it, and the renderer's create hooks use the same comparator to slot a freshly
// recorded position into the cached list without refetching the whole query.

import type { WheelStatus } from './types'

export interface PmccOrderLeg {
  side: 'LONG' | 'SHORT'
  dte: number
}

/** A PMCC always holds its LEAPS, so its legs are never empty. */
export type PmccOrderLegs = readonly [PmccOrderLeg, ...PmccOrderLeg[]]

/** The order key of an active PMCC with no short call open [US-123]. */
export const NO_SHORT_ORDER_DTE = 0

export interface PositionOrderInput {
  dte: number | null
  status: WheelStatus
  pmcc?: { legs: PmccOrderLegs } | null
}

/** The DTE of a PMCC's next decision: its nearest short call, else its LEAPS. */
export function pmccNextDecisionDte(legs: PmccOrderLegs): number {
  const shorts = legs.filter((leg) => leg.side === 'SHORT')
  return Math.min(...(shorts.length > 0 ? shorts : legs).map((leg) => leg.dte))
}

const hasNoShort = (legs: PmccOrderLegs): boolean => legs.every((leg) => leg.side !== 'SHORT')

function orderDte(item: PositionOrderInput): number | null {
  if (!item.pmcc) return item.dte
  if (item.status === 'ACTIVE' && hasNoShort(item.pmcc.legs)) return NO_SHORT_ORDER_DTE
  return pmccNextDecisionDte(item.pmcc.legs)
}

function compareByDte(a: PositionOrderInput, b: PositionOrderInput): number {
  const [left, right] = [orderDte(a), orderDte(b)]
  if ((left === null) !== (right === null)) return left === null ? 1 : -1
  return (left ?? 0) - (right ?? 0)
}

/** A new array in list order; the input is never mutated. Stable for equal DTEs. */
export function sortPositionsByDte<T extends PositionOrderInput>(items: readonly T[]): T[] {
  return [...items].sort(compareByDte)
}
