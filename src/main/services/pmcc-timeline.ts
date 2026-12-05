// [US-109] PMCC timeline service — turns a position's legs into timeline events and folds them
// with the pure engine (plans/us-109/data-model.md § 1).
import { money4 } from '../../shared/decimal-text'
import {
  buildPmccTimeline,
  timelineEventDate,
  type ContractRef,
  type Fill,
  type PmccShortEnd,
  type PmccTimeline,
  type PmccTimelineEvent
} from '../core/pmcc-timeline'
import { logger } from '../logger'
import type { LegRecord } from '../schemas'
import type { PmccBasisLegRole } from '../core/types'
import {
  chainContribution,
  isPmccBasisLeg,
  isShortCallRoll,
  legContribution,
  orderedLedgerEvents,
  type LedgerEvent
} from './pmcc-ledger'
import {
  groupRollChains,
  hasLegRole,
  isRollRole,
  type LegWithRole,
  type RollChain
} from './roll-chains'

export type PmccTimelineOptions = { valuationDate: string; closedDate: string | null }

/** Strikes and prices in the one 4-dp form, so the engine can pair contracts by string. */
const contractOf = (leg: LegRecord): ContractRef => ({
  strike: money4(leg.strike),
  expiration: leg.expiration
})

const fillOf = (leg: LegRecord): Fill => ({
  ...contractOf(leg),
  pricePerShare: money4(leg.premiumPerContract)
})

type LegBase = { date: string; seq: number; contracts: number }

/** What every single-leg event carries: its fill date, its ledger index and its contracts. */
const legBase = (leg: LegRecord, seq: number): LegBase => ({
  date: leg.fillDate,
  seq,
  contracts: leg.contracts
})

/** A leg the ledger does not know: shown as a neutral row with its raw role. */
const unknownEvent = (leg: LegRecord, seq: number): PmccTimelineEvent => ({
  ...legBase(leg, seq),
  kind: 'UNKNOWN',
  role: leg.legRole
})

/** A short roll stays in its cycle; a LEAPS roll records when each half filled, which dates it. */
function chainEvent(chain: RollChain, seq: number): PmccTimelineEvent {
  const base = {
    seq,
    contracts: chain.contracts,
    contribution: chainContribution(chain),
    from: fillOf(chain.rollFrom),
    to: fillOf(chain.rollTo)
  }
  return isShortCallRoll(chain)
    ? { ...base, kind: 'SHORT_ROLL', date: chain.fillDate }
    : {
        ...base,
        kind: 'LEAPS_ROLL',
        closedOn: chain.rollFrom.fillDate,
        openedOn: chain.rollTo.fillDate
      }
}

/** A leg the ledger counts, carrying the contribution it assigns. */
function basisLegEvent(leg: LegWithRole<PmccBasisLegRole>, seq: number): PmccTimelineEvent {
  const base = { ...legBase(leg, seq), contribution: legContribution(leg) }
  const shortEnd = (end: PmccShortEnd): PmccTimelineEvent => ({
    ...base,
    kind: 'SHORT_END',
    contract: contractOf(leg),
    ...end
  })
  switch (leg.legRole) {
    case 'LEAPS_OPEN':
      return { ...base, kind: 'LEAPS_OPEN', contract: fillOf(leg) }
    case 'SHORT_CALL_OPEN':
      return { ...base, kind: 'SHORT_OPEN', contract: fillOf(leg) }
    case 'SHORT_CALL_EXPIRED':
      return shortEnd({ outcome: 'EXPIRED', pricePerShare: null })
    case 'SHORT_CALL_CLOSE':
      return shortEnd({ outcome: 'CLOSED', pricePerShare: money4(leg.premiumPerContract) })
    case 'SHORT_CALL_ASSIGNED':
      return shortEnd({ outcome: 'ASSIGNED', pricePerShare: null })
  }
}

/**
 * [US-111] The LEAPS leaving the position: a sale fills at its premium, an exercise at its strike
 * (the leg's fill price). It settles the position, so it carries only its fees.
 */
function leapsCloseEvent(
  leg: LegWithRole<'LEAPS_CLOSE' | 'LEAPS_EXERCISED'>,
  seq: number
): PmccTimelineEvent {
  const exercised = leg.legRole === 'LEAPS_EXERCISED'
  return {
    ...legBase(leg, seq),
    kind: 'LEAPS_CLOSE',
    contract: exercised
      ? { ...contractOf(leg), pricePerShare: money4(leg.fillPrice ?? leg.strike) }
      : fillOf(leg),
    fees: money4(leg.fees),
    disposal: exercised ? 'EXERCISED' : 'SOLD'
  }
}

const isLeapsDisposal = (leg: LegRecord): leg is LegWithRole<'LEAPS_CLOSE' | 'LEAPS_EXERCISED'> =>
  hasLegRole(leg, 'LEAPS_CLOSE') || hasLegRole(leg, 'LEAPS_EXERCISED')

/** A basis leg carries its contribution; a LEAPS sale or exercise only its fees. */
function legEvent(leg: LegRecord, seq: number): PmccTimelineEvent {
  if (isPmccBasisLeg(leg)) return basisLegEvent(leg, seq)
  return isLeapsDisposal(leg) ? leapsCloseEvent(leg, seq) : unknownEvent(leg, seq)
}

/**
 * [US-111] A settlement detail the timeline shows no row for: the shares bought to deliver an
 * assignment. Its cash is the assigned row's cover (cover-and-keep) or the closed position's
 * final P&L (closing settlements), so a row of its own would show it twice.
 */
const isTimelineSilentLeg = (leg: LegRecord): boolean => hasLegRole(leg, 'ASSIGNMENT_COVER')

const ledgerTimelineEvent = ({ leg, chain }: LedgerEvent, seq: number): PmccTimelineEvent =>
  chain ? chainEvent(chain, seq) : legEvent(leg, seq)

/** `null` when there is no LEAPS leg. */
export function pmccTimelineFromLegs(
  legs: LegRecord[],
  opts: PmccTimelineOptions
): PmccTimeline | null {
  const shown = legs.filter((leg) => !isTimelineSilentLeg(leg))
  const chains = groupRollChains(shown)
  const ledgerEvents = orderedLedgerEvents(shown, chains).map(ledgerTimelineEvent)
  const paired = new Set(chains.flatMap((chain) => [chain.rollFrom.id, chain.rollTo.id]))
  const unpaired = shown
    .filter((leg) => isRollRole(leg) && !paired.has(leg.id))
    .map((leg, index) => unknownEvent(leg, ledgerEvents.length + index))
  const events = [...ledgerEvents, ...unpaired]

  logger.debug(
    {
      positionId: legs.at(0)?.positionId,
      events: events.map((event) => ({ kind: event.kind, date: timelineEventDate(event) }))
    },
    'pmcc_timeline_events'
  )
  return buildPmccTimeline({ events, ...opts })
}
