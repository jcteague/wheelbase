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
import type { LegAction } from '../core/types'
import { logger } from '../logger'
import type { LegRecord, PmccTriggerEvent } from '../schemas'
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

type PmccShortRetireRole = 'SHORT_CALL_EXPIRED' | 'SHORT_CALL_CLOSE'

/** A terminal short-call leg; its role and action are fixed by the caller. */
export type PmccShortRetireLeg<
  R extends PmccShortRetireRole = PmccShortRetireRole,
  A extends LegAction = LegAction
> = LegRecord & { legRole: R; action: A }

/** The terminal leg's own terms; its contract and contract count are the open short's. */
export type PmccShortRetireTerms<R extends PmccShortRetireRole, A extends LegAction> = Pick<
  PmccShortRetireLeg<R, A>,
  'legRole' | 'action' | 'premiumPerContract' | 'fillPrice' | 'fillDate' | 'fees'
>

/** The leg that retires `openShort` with `terms`, stamped `now`; not yet written. */
export function retireLeg<R extends PmccShortRetireRole, A extends LegAction>(
  openShort: PmccShortLeg,
  terms: PmccShortRetireTerms<R, A>,
  now: string
): PmccShortRetireLeg<R, A> {
  return {
    id: randomUUID(),
    positionId: openShort.positionId,
    instrumentType: 'CALL',
    strike: openShort.strike,
    expiration: openShort.expiration,
    contracts: openShort.contracts,
    rollChainId: null,
    createdAt: now,
    updatedAt: now,
    ...terms
  }
}

export interface RetiredCycleInput<O extends PmccRetireOutcome> {
  openLegs: PmccOpenLegs
  /** The terminal leg about to be written: its contract finds the cycle, its fill ends it. */
  leg: PmccShortRetireLeg
  outcome: O
  today: string
}

/**
 * What the timeline cycle holding the open short nets once `leg` retires it. Reads the timeline
 * as of `today` before the leg is written; null when no unended cycle holds the short.
 */
export function retiredCycleFor<O extends PmccRetireOutcome>(
  db: Database.Database,
  { openLegs, leg, outcome, today }: RetiredCycleInput<O>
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
 * Inserts the terminal leg and appends the snapshot dated its fill, in one transaction: a throw
 * from either rolls both back.
 */
export function recordPmccShortRetirement<L extends PmccShortRetireLeg, T extends PmccTriggerEvent>(
  db: Database.Database,
  { leg, triggerEvent }: { leg: L; triggerEvent: T }
): { leg: L } & AppendPmccSnapshotResult<T> {
  const { positionId } = leg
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
