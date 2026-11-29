// [US-119] The shared PMCC cycle fold (plans/us-119/data-model.md § 3): a short-call cycle's
// net, its days held and the share of its credit it kept. The timeline, the retire services and
// the retire sheets all fold a cycle through here, so none can disagree about what it netted.
// Pure: no I/O.
import Decimal from 'decimal.js'
import { fixed4, money4 } from '../../shared/decimal-text'
import { contributionDollars, type PmccContribution } from './costbasis'
import { daysBetween } from './dte'
import type { PmccShortCallTerms } from './lifecycle'
import type {
  PmccCycle,
  PmccCycleCommon,
  PmccShortOutcome,
  PmccTimeline
} from './pmcc-timeline-types'

/** A cycle's signed net: received minus paid, fees included; 4-dp strings. */
export type PmccCycleNet = Pick<PmccCycleCommon, 'netPerShare' | 'netTotal'>

/** The two ways US-119 retires a short call. */
export type PmccRetireOutcome = Extract<PmccShortOutcome, 'EXPIRED' | 'CLOSED'>

/** What a retired cycle netted, in the timeline's own field names. */
export type PmccRetiredCycle<O extends PmccRetireOutcome = PmccRetireOutcome> = Pick<
  PmccCycleCommon,
  'number' | 'netPerShare' | 'netTotal' | 'rollCount'
> &
  Pick<Extract<PmccCycle, { status: 'ENDED' }>, 'endedOn' | 'daysHeld'> & {
    outcome: O
    /** net ÷ max as a 4-dp percent string (e.g. '75.0000'); null when max ≤ 0 or net < 0. */
    percentOfMax: string | null
  }

/** The net of `total` received − paid dollars over the LEAPS `shares`. */
const netOf = (total: Decimal, shares: number): PmccCycleNet => ({
  netPerShare: money4(total.dividedBy(shares)),
  netTotal: money4(total)
})

/**
 * The signed net of a cycle's contributions — a credit is positive, fees included — in dollars
 * and per LEAPS share (`shares` is 100 × the LEAPS contracts, whatever the shorts' own count).
 */
export function cycleNet(contributions: readonly PmccContribution[], shares: number): PmccCycleNet {
  const paid = contributions.reduce(
    (sum, contribution) => sum.plus(contributionDollars(contribution)),
    new Decimal(0)
  )
  return netOf(paid.negated(), shares)
}

/**
 * `net` with one more contribution folded in: `cycleNet([...cs, c])` from `cycleNet(cs)` alone.
 * Extends the exact dollar total and divides again, so per-share rounding never accumulates.
 */
export function extendCycleNet(
  net: PmccCycleNet,
  contribution: PmccContribution,
  shares: number
): PmccCycleNet {
  return netOf(new Decimal(net.netTotal).minus(contributionDollars(contribution)), shares)
}

/** Calendar days a short call was held, from its sale to its end. */
export const cycleDaysHeld = (openedOn: string, endedOn: string): number =>
  daysBetween(openedOn, endedOn)

/**
 * `net` as a 4-dp percent of `max`, the credit the cycle held before it was retired; null when
 * there is no credit to measure against (`max ≤ 0`) or the cycle lost money (`net < 0`).
 */
export function percentOfMaxCaptured(net: string, max: string): string | null {
  const credit = new Decimal(max)
  const kept = new Decimal(net)
  if (credit.lte(0) || kept.isNegative()) return null
  return fixed4(kept.times(100).dividedBy(credit))
}

/** A cycle no terminal event has ended: still open, or past its expiration unrecorded. */
export type PmccUnendedCycle = Extract<PmccCycle, { status: 'OPEN' | 'UNRECORDED' }>

const isUnended = (cycle: PmccCycle): cycle is PmccUnendedCycle => cycle.status !== 'ENDED'

/**
 * The cycle still holding `openShort`: not ended, its current contract the short's strike (as
 * money) and expiration — the latest such cycle, as the timeline attributes an end. Null when
 * every cycle that held it has ended, so a cycle can never be retired twice.
 */
export function findOpenCycle(
  timeline: PmccTimeline,
  openShort: Pick<PmccShortCallTerms, 'strike' | 'expiration'>
): PmccUnendedCycle | null {
  const strike = money4(openShort.strike)
  const holds = (cycle: PmccCycle): boolean =>
    cycle.current.expiration === openShort.expiration && money4(cycle.current.strike) === strike
  return timeline.cycles.filter(isUnended).findLast(holds) ?? null
}

export interface RetireCycleInput<O extends PmccRetireOutcome> {
  /** The cycle as the timeline holds it before the retirement. */
  cycle: Pick<PmccCycleCommon, 'number' | 'openedOn' | 'netPerShare' | 'netTotal' | 'rollCount'>
  /** Shares the LEAPS covers: the per-share divisor. */
  shares: number
  outcome: O
  endedOn: string
  /** The terminal leg's contribution: zero cash for EXPIRED, the buyback debit + fees for CLOSED. */
  contribution: PmccContribution
}

/**
 * What `cycle` nets once `contribution` retires it on `endedOn`, and the share of its
 * pre-retirement net (the max it could keep) that it kept.
 */
export function retireCycle<O extends PmccRetireOutcome>({
  cycle,
  shares,
  outcome,
  endedOn,
  contribution
}: RetireCycleInput<O>): PmccRetiredCycle<O> {
  const retired = extendCycleNet(cycle, contribution, shares)
  return {
    number: cycle.number,
    outcome,
    ...retired,
    percentOfMax: percentOfMaxCaptured(retired.netTotal, cycle.netTotal),
    rollCount: cycle.rollCount,
    daysHeld: cycleDaysHeld(cycle.openedOn, endedOn),
    endedOn
  }
}
