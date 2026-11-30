// [US-119] The shared write path of the two PMCC short-call retirement services (expire, close
// early): the terminal leg built from the open short, what the retired cycle netted, and the one
// transaction that inserts the leg and appends US-103's snapshot. The services own validation and
// the leg's own terms. The position row is never written (research.md ADR "Coverage is derived
// from open legs").

import Database from 'better-sqlite3'
import { randomUUID } from 'node:crypto'
import { sharesFromContracts } from '../core/costbasis'
import {
  findOpenCycle,
  retireCycle,
  type PmccRetiredCycle,
  type PmccRetireOutcome
} from '../core/pmcc-cycle'
import { logger } from '../logger'
import {
  PMCC_SHORT_RETIREMENT,
  type LegRecord,
  type PmccShortRetireLeg,
  type PmccShortRetirementKind
} from '../schemas'
import { getPositionDetail } from './get-position'
import { insertLegRow } from './leg-rows'
import {
  appendPmccSnapshot,
  legContribution,
  type AppendPmccSnapshotResult,
  type PmccOpenLegs,
  type PmccShortLeg
} from './pmcc-ledger'

export interface RetirePmccShortOptions {
  /** The Eastern calendar day of the request: the expiry gate, the default fill date and the
   *  future-date bound, and the timeline's valuation date. */
  today: string
  /** ISO timestamp stamped on the new rows; defaults to the system clock. */
  now?: string
}

/** The terminal leg's own terms; its contract and contract count are the open short's, its role
 *  and action the outcome's. */
type PmccShortRetireTerms = Pick<
  LegRecord,
  'premiumPerContract' | 'fillPrice' | 'fillDate' | 'fees'
>

/** One retirement of the open short: its outcome and the terminal leg it writes, built together
 *  by `retireByExpiry` or `retireByBuyback` so the leg's role, action and terms are always the
 *  outcome's. Distributes over a union of outcomes, so no outcome can carry another's leg. */
export type PmccShortRetirement<O extends PmccRetireOutcome> = {
  [K in O]: { outcome: K; leg: PmccShortRetireLeg<K> }
}[O]

function retireShort<O extends PmccRetireOutcome>(
  outcome: O,
  openShort: PmccShortLeg,
  terms: PmccShortRetireTerms,
  now: string
): PmccShortRetirement<O> {
  const { legRole, action } = PMCC_SHORT_RETIREMENT[outcome]
  return {
    outcome,
    leg: {
      id: randomUUID(),
      positionId: openShort.positionId,
      instrumentType: 'CALL',
      strike: openShort.strike,
      expiration: openShort.expiration,
      contracts: openShort.contracts,
      rollChainId: null,
      createdAt: now,
      updatedAt: now,
      legRole,
      action,
      ...terms
    }
  }
}

/** `openShort` expiring worthless, stamped `now`: no premium and no fees, on its own expiration
 *  (US-9's `CC_EXPIRED` shape). The leg is not yet written. */
export function retireByExpiry(
  openShort: PmccShortLeg,
  now: string
): PmccShortRetirement<'EXPIRED'> {
  return retireShort(
    'EXPIRED',
    openShort,
    {
      premiumPerContract: '0.0000',
      fillPrice: null,
      fillDate: openShort.expiration,
      fees: '0.0000'
    },
    now
  )
}

/** A buyback's decided terms, as 4-dp money strings. */
export interface PmccShortBuyback {
  /** Per-share price paid to close; stored as both the premium and the fill price. */
  costToClose: string
  fillDate: string
  fees: string
}

/** `openShort` bought back on `buyback`, stamped `now`. The leg is not yet written. */
export function retireByBuyback(
  openShort: PmccShortLeg,
  { costToClose, fillDate, fees }: PmccShortBuyback,
  now: string
): PmccShortRetirement<'CLOSED'> {
  return retireShort(
    'CLOSED',
    openShort,
    { premiumPerContract: costToClose, fillPrice: costToClose, fillDate, fees },
    now
  )
}

export interface RetiredCycleInput<O extends PmccRetireOutcome> {
  openLegs: PmccOpenLegs
  /** The retirement about to be written: its leg's contract finds the cycle, its fill ends it. */
  retirement: PmccShortRetirement<O>
  today: string
}

/**
 * What the timeline cycle holding the open short nets once `leg` retires it. Reads the timeline
 * as of `today` before the leg is written; null when no unended cycle holds the short.
 */
export function retiredCycleFor<O extends PmccRetireOutcome>(
  db: Database.Database,
  { openLegs, retirement: { outcome, leg }, today }: RetiredCycleInput<O>
): PmccRetiredCycle<O> | null {
  const { pmccTimeline } = getPositionDetail(db, leg.positionId, { valuationDate: today })
  const cycle = pmccTimeline === null ? null : findOpenCycle(pmccTimeline, leg)
  if (cycle === null) return null
  return retireCycle({
    cycle,
    shares: sharesFromContracts(openLegs.long.contracts),
    outcome,
    endedOn: leg.fillDate,
    contribution: legContribution(leg)
  })
}

interface RetiredCycleLogFields {
  cycleNumber: number | null
  netPerShare: string | null
  netTotal: string | null
}

/** A retired cycle's figures for an INFO line; null fields when no cycle held the short. */
export function retiredCycleLogFields(cycle: PmccRetiredCycle | null): RetiredCycleLogFields {
  return {
    cycleNumber: cycle?.number ?? null,
    netPerShare: cycle?.netPerShare ?? null,
    netTotal: cycle?.netTotal ?? null
  }
}

/**
 * Inserts the terminal leg and appends the snapshot its outcome names, dated its fill, in one
 * transaction: a throw from either rolls both back.
 */
export function recordPmccShortRetirement<O extends PmccRetireOutcome>(
  db: Database.Database,
  { outcome, leg }: PmccShortRetirement<O>
): { leg: PmccShortRetireLeg<O> } & AppendPmccSnapshotResult<
  PmccShortRetirementKind<O>['triggerEvent']
> {
  const { positionId } = leg
  const { triggerEvent } = PMCC_SHORT_RETIREMENT[outcome]
  return db.transaction(() => {
    insertLegRow(db, leg)
    logger.debug(
      { positionId, legId: leg.id, legRole: leg.legRole },
      'pmcc_short_retire_leg_inserted'
    )
    const appended = appendPmccSnapshot(db, positionId, {
      triggerEvent,
      eventDate: leg.fillDate,
      now: leg.createdAt
    })
    logger.debug(
      {
        positionId,
        snapshotId: appended.snapshot.id,
        triggerEvent,
        basisPerShare: appended.ledger.basisPerShare
      },
      'pmcc_short_retire_snapshot_appended'
    )
    return { leg, ...appended }
  })()
}
