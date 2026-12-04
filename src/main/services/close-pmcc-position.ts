// [US-120] closePmccPosition — records selling a LEAPS-only PMCC's LEAPS to close: one LEAPS_CLOSE
// SELL leg, the position closed in PMCC_CLOSED, and a terminal PMCC_LEAPS_CLOSED snapshot carrying
// the final P&L, in one transaction. The sale settles against the US-103 ledger's basis, which it
// leaves unchanged (research.md ADR "`LEAPS_CLOSE` is a settlement leg"). Journal only: no order.

import Database from 'better-sqlite3'
import { randomUUID } from 'node:crypto'
import { settlePmccClose } from '../core/costbasis'
import { closePmccLeaps } from '../core/lifecycle'
import { pmccFillDateFloor } from '../core/pmcc-rules'
import { logger } from '../logger'
import type { ClosePmccPayload, ClosePmccPositionResult } from '../schemas'
import { money4 } from '../../shared/decimal-text'
import { insertLegRow } from './leg-rows'
import { appendPmccSnapshot, type PmccLongLeg } from './pmcc-ledger'
import { loadPmccRollContext, logPmccRollRejection } from './pmcc-roll-record'

export interface ClosePmccPositionOptions {
  /** The Eastern calendar day of the request: the default fill date and the future-date bound. */
  today: string
  /** ISO timestamp stamped on the new rows; defaults to the system clock. */
  now?: string
}

const CLOSE_POSITION_SQL = `UPDATE positions
   SET phase = ?, status = 'CLOSED', closed_date = ?, updated_at = ?
 WHERE id = ?`

/** The sale's decided terms, as 4-dp money strings and the fill date. */
interface LeapsSale {
  salePricePerShare: string
  fees: string
  fillDate: string
}

/** The LEAPS_CLOSE leg selling all of `long`'s contracts on `sale`, stamped `now`. Not yet written. */
function leapsCloseLeg(
  long: PmccLongLeg,
  { salePricePerShare, fees, fillDate }: LeapsSale,
  now: string
): ClosePmccPositionResult['leg'] {
  return {
    id: randomUUID(),
    positionId: long.positionId,
    legRole: 'LEAPS_CLOSE',
    action: 'SELL',
    instrumentType: 'CALL',
    strike: long.strike,
    expiration: long.expiration,
    contracts: long.contracts,
    premiumPerContract: salePricePerShare,
    fillPrice: salePricePerShare,
    fillDate,
    rollChainId: null,
    fees,
    createdAt: now,
    updatedAt: now
  }
}

interface ClosingWrite {
  leg: ClosePmccPositionResult['leg']
  phase: ClosePmccPositionResult['position']['phase']
  finalPnl: string
}

/**
 * Inserts the leg, closes the position on its fill date and appends the terminal snapshot, last,
 * in one transaction: a throw from any step rolls all three back.
 */
function writeClose(
  db: Database.Database,
  { leg, phase, finalPnl }: ClosingWrite
): ClosePmccPositionResult['costBasisSnapshot'] {
  const { positionId, fillDate, createdAt: now } = leg
  return db.transaction(() => {
    insertLegRow(db, leg)
    logger.debug({ positionId, legId: leg.id }, 'pmcc_close_leg_inserted')
    db.prepare(CLOSE_POSITION_SQL).run(phase, fillDate, now, positionId)
    logger.debug({ positionId, phase, closedDate: fillDate }, 'pmcc_close_position_closed')
    const { snapshot } = appendPmccSnapshot(db, positionId, {
      triggerEvent: 'PMCC_LEAPS_CLOSED',
      eventDate: fillDate,
      now,
      finalPnl
    })
    logger.debug(
      { positionId, snapshotId: snapshot.id, finalPnl: snapshot.finalPnl },
      'pmcc_close_snapshot_appended'
    )
    return snapshot
  })()
}

function recordClose(
  db: Database.Database,
  positionId: string,
  payload: ClosePmccPayload,
  { today, now = new Date().toISOString() }: ClosePmccPositionOptions
): ClosePmccPositionResult {
  const { detail, openLegs } = loadPmccRollContext(db, positionId)
  // The sale's decided terms: what the engine checks is exactly what the leg row stores.
  const sale: LeapsSale = {
    salePricePerShare: money4(payload.salePricePerShare),
    fees: money4(payload.fees ?? 0),
    fillDate: payload.fillDate ?? today
  }

  const { phase } = closePmccLeaps({
    currentPhase: detail.position.phase,
    openShort: openLegs.short,
    ...sale,
    floor: pmccFillDateFloor({
      previousShortRetiredOn: detail.pmccShortRetiredOn,
      leapsFillDate: openLegs.long.fillDate
    }),
    today
  })

  // Non-null whenever `openLegs` is: both are read from the same held LEAPS.
  const ledger = detail.pmccLedger
  if (ledger === null) throw new Error(`PMCC position ${positionId} has no LEAPS leg`)
  const settlement = settlePmccClose({
    salePricePerShare: sale.salePricePerShare,
    contracts: openLegs.long.contracts,
    fees: sale.fees,
    basisTotal: ledger.basisTotal
  })
  logger.debug({ positionId, basisTotal: ledger.basisTotal, settlement }, 'pmcc_close_settled')

  const leg = leapsCloseLeg(openLegs.long, sale, now)
  const costBasisSnapshot = writeClose(db, { leg, phase, finalPnl: settlement.finalPnl })

  const { ticker } = detail.position
  const { fillDate } = sale
  logger.info(
    { positionId, ticker, fillDate, finalPnl: settlement.finalPnl },
    'pmcc_position_closed'
  )

  return {
    position: { id: positionId, ticker, phase, status: 'CLOSED', closedDate: fillDate },
    leg,
    costBasisSnapshot,
    settlement,
    ledger
  }
}

export function closePmccPosition(
  db: Database.Database,
  positionId: string,
  payload: ClosePmccPayload,
  options: ClosePmccPositionOptions
): ClosePmccPositionResult {
  logger.debug({ positionId, payload, today: options.today }, 'pmcc_close_payload')
  return logPmccRollRejection(positionId, 'pmcc_close_rejected', () =>
    recordClose(db, positionId, payload, options)
  )
}
