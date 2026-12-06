// [US-111] assignPmccShortPosition — records how the trader settled the assignment of a PMCC's
// open short call, in one transaction: the SHORT_CALL_ASSIGNED leg, then the settlement's legs,
// then either the position closed in PMCC_CLOSED with a terminal PMCC_ASSIGNMENT_CLOSED snapshot
// carrying the final P&L (exercise, sell and cover), or the position kept PMCC_OPEN with no short
// and a PMCC_SHORT_ASSIGNED snapshot at the basis raised by the cover (cover and keep). The closing
// settlements realize against the ledger recomputed from the legs, not the latest snapshot
// (plans/us-111/research.md). Journal only: no order is placed.

import Database from 'better-sqlite3'
import { assignPmccShort } from '../core/lifecycle'
import { latestFillDate } from '../core/pmcc-rules'
import type { PmccClosedPhase } from '../core/types'
import { logger } from '../logger'
import {
  PMCC_ASSIGNMENT_SETTLEMENT,
  type AssignPmccShortPayload,
  type AssignPmccShortPositionResult,
  type LegRecord,
  type PmccTriggerEvent
} from '../schemas'
import { insertLegRow } from './leg-rows'
import {
  assignedShortLeg,
  assignmentTerms,
  settleAssignment,
  settlementLegs,
  type AssignmentTerms
} from './pmcc-assignment-legs'
import {
  appendPmccSnapshot,
  type AppendPmccSnapshotOptions,
  type AppendPmccSnapshotResult
} from './pmcc-ledger'
import { loadPmccRollContext, logPmccRollRejection } from './pmcc-roll-record'

export interface AssignPmccShortPositionOptions {
  /** The Eastern calendar day of the request: the default assignment date and the future bound. */
  today: string
  /** ISO timestamp stamped on the new rows; defaults to the system clock. */
  now?: string
}

const CLOSE_POSITION_SQL = `UPDATE positions
   SET phase = ?, status = 'CLOSED', closed_date = ?, updated_at = ?
 WHERE id = ?`

interface AssignmentWrite<T extends PmccTriggerEvent> {
  positionId: string
  legs: LegRecord[]
  /** The close a closing settlement makes; null for cover and keep. */
  close: { phase: PmccClosedPhase; closedDate: string } | null
  snapshot: AppendPmccSnapshotOptions<T>
}

/**
 * Inserts the legs, closes the position when the settlement closes it, and appends the snapshot,
 * last, in one transaction: a throw from any step rolls every one back.
 */
function writeAssignment<T extends PmccTriggerEvent>(
  db: Database.Database,
  { positionId, legs, close, snapshot }: AssignmentWrite<T>
): AppendPmccSnapshotResult<T> {
  return db.transaction(() => {
    legs.forEach((leg) => insertLegRow(db, leg))
    logger.debug({ positionId, legIds: legs.map((leg) => leg.id) }, 'pmcc_assignment_legs_inserted')
    if (close !== null) {
      db.prepare(CLOSE_POSITION_SQL).run(close.phase, close.closedDate, snapshot.now, positionId)
      logger.debug({ positionId, ...close }, 'pmcc_assignment_position_closed')
    }
    const appended = appendPmccSnapshot(db, positionId, snapshot)
    logger.debug(
      {
        positionId,
        snapshotId: appended.snapshot.id,
        triggerEvent: snapshot.triggerEvent,
        basisPerShare: appended.ledger.basisPerShare,
        finalPnl: appended.snapshot.finalPnl
      },
      'pmcc_assignment_snapshot_appended'
    )
    return appended
  })()
}

function recordAssignment(
  db: Database.Database,
  positionId: string,
  payload: AssignPmccShortPayload,
  { today, now = new Date().toISOString() }: AssignPmccShortPositionOptions
): AssignPmccShortPositionResult {
  const { detail, openLegs } = loadPmccRollContext(db, positionId)
  const { short, long } = openLegs
  // The decided terms: what the engine checks is exactly what the leg rows store.
  const terms: AssignmentTerms = assignmentTerms(payload, {
    today,
    shortExpiration: short?.expiration ?? null
  })

  const accepted = assignPmccShort({
    ...terms,
    currentPhase: detail.position.phase,
    openShort: short,
    leapsContracts: long.contracts,
    lastTradeDate: latestFillDate(detail.legs),
    today
  })
  // Non-null past the engine: it rejects a PMCC with no open short.
  if (short === null) throw new Error(`PMCC position ${positionId} has no open short call`)

  // Non-null whenever `openLegs` is: both are read from the same held LEAPS.
  const ledgerBefore = detail.pmccLedger
  if (ledgerBefore === null) throw new Error(`PMCC position ${positionId} has no LEAPS leg`)
  const figures = settleAssignment(terms, { short, long, basisTotal: ledgerBefore.basisTotal })
  logger.debug(
    { positionId, basisTotal: ledgerBefore.basisTotal, figures },
    'pmcc_assignment_settled'
  )

  const { ticker } = detail.position
  const { closingDate } = accepted
  const assignedLeg = assignedShortLeg(short, terms.assignmentDate, figures, now)
  const writtenLegs = settlementLegs(terms, { short, long }, now)
  const legs = [assignedLeg, ...writtenLegs]
  const logged = {
    positionId,
    ticker,
    settlement: terms.settlement,
    assignmentDate: terms.assignmentDate,
    closingDate
  }

  if (figures.settlement === 'COVER_AND_KEEP') {
    const { triggerEvent } = PMCC_ASSIGNMENT_SETTLEMENT.COVER_AND_KEEP
    const { snapshot, ledger } = writeAssignment(db, {
      positionId,
      legs,
      close: null,
      snapshot: { triggerEvent, eventDate: closingDate, now }
    })
    logger.info({ ...logged, coverPerShare: figures.coverPerShare }, 'pmcc_assignment_recorded')
    return {
      settlement: figures.settlement,
      position: { id: positionId, ticker, phase: 'PMCC_OPEN', status: 'ACTIVE', closedDate: null },
      assignedLeg,
      settlementLegs: writtenLegs,
      costBasisSnapshot: snapshot,
      figures,
      ledgerBefore,
      ledger
    }
  }

  const { phase, triggerEvent } = PMCC_ASSIGNMENT_SETTLEMENT[figures.settlement]
  const { snapshot } = writeAssignment(db, {
    positionId,
    legs,
    close: { phase, closedDate: closingDate },
    snapshot: { triggerEvent, eventDate: closingDate, now, finalPnl: figures.realizedPnl }
  })
  logger.info({ ...logged, realizedPnl: figures.realizedPnl }, 'pmcc_assignment_recorded')
  const closed = {
    position: { id: positionId, ticker, phase, status: 'CLOSED', closedDate: closingDate },
    assignedLeg,
    settlementLegs: writtenLegs,
    costBasisSnapshot: snapshot,
    ledger: ledgerBefore
  } as const
  // Each branch pairs the settlement with its own figures, so the result narrows on either.
  return figures.settlement === 'EXERCISE'
    ? { ...closed, settlement: figures.settlement, figures }
    : { ...closed, settlement: figures.settlement, figures }
}

export function assignPmccShortPosition(
  db: Database.Database,
  positionId: string,
  payload: AssignPmccShortPayload,
  options: AssignPmccShortPositionOptions
): AssignPmccShortPositionResult {
  logger.debug({ positionId, payload, today: options.today }, 'pmcc_assignment_payload')
  return logPmccRollRejection(positionId, 'pmcc_assignment_rejected', () =>
    recordAssignment(db, positionId, payload, options)
  )
}
