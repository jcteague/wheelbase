import Database from 'better-sqlite3'
import { randomUUID } from 'node:crypto'
import { money4 } from '../../shared/decimal-text'
import { calculateCcClose } from '../core/costbasis'
import { ValidationError, closeCoveredCall } from '../core/lifecycle'
import type { ServiceToday } from '../dates'
import { logger } from '../logger'
import type { CloseCcPayload, CloseCcPositionResult } from '../schemas'
import { openCoveredCallLeg } from '../../shared/covered-call-leg'
import { getPosition } from './get-position'

export function closeCoveredCallPosition(
  db: Database.Database,
  positionId: string,
  payload: Omit<CloseCcPayload, 'positionId'> & { positionId: string },
  { today }: ServiceToday
): CloseCcPositionResult {
  const fillDate = payload.fillDate ?? today
  const now = new Date().toISOString()

  logger.debug(
    { positionId, closePricePerContract: payload.closePricePerContract, fillDate, today },
    'close_covered_call_position_inputs'
  )

  const positionDetail = getPosition(db, positionId)
  if (!positionDetail) {
    throw new ValidationError('__root__', 'not_found', 'Position not found')
  }

  if (positionDetail.position.phase !== 'CC_OPEN') {
    throw new ValidationError('__phase__', 'invalid_phase', 'No open covered call on this position')
  }

  const ccOpenLeg = openCoveredCallLeg(positionDetail.activeLeg)

  if (!ccOpenLeg) {
    throw new ValidationError('__root__', 'no_cc_open_leg', 'Position has no open covered call leg')
  }

  closeCoveredCall({
    currentPhase: positionDetail.position.phase,
    closePricePerContract: String(payload.closePricePerContract),
    openFillDate: ccOpenLeg.fillDate,
    fillDate,
    expiration: ccOpenLeg.expiration
  })

  const closePriceStr = String(payload.closePricePerContract)
  const closePriceFormatted = money4(closePriceStr)

  const { ccLegPnl } = calculateCcClose({
    openPremiumPerContract: ccOpenLeg.premiumPerContract,
    closePricePerContract: closePriceStr,
    contracts: ccOpenLeg.contracts
  })

  const legId = randomUUID()

  db.transaction(() => {
    db.prepare(
      `INSERT INTO legs
        (id, position_id, leg_role, action, instrument_type, strike, expiration, contracts,
         premium_per_contract, fill_price, fill_date, created_at, updated_at)
       VALUES (?, ?, 'CC_CLOSE', 'BUY', 'CALL', ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      legId,
      positionId,
      ccOpenLeg.strike,
      ccOpenLeg.expiration,
      ccOpenLeg.contracts,
      closePriceFormatted,
      closePriceFormatted,
      fillDate,
      now,
      now
    )

    db.prepare(`UPDATE positions SET phase = 'HOLDING_SHARES', updated_at = ? WHERE id = ?`).run(
      now,
      positionId
    )
  })()

  logger.info({ positionId, phase: 'HOLDING_SHARES' }, 'covered_call_closed_early')

  return {
    position: {
      id: positionDetail.position.id,
      ticker: positionDetail.position.ticker,
      phase: 'HOLDING_SHARES',
      status: 'ACTIVE',
      closedDate: null
    },
    leg: {
      id: legId,
      positionId,
      legRole: 'CC_CLOSE',
      action: 'BUY',
      instrumentType: 'CALL',
      strike: ccOpenLeg.strike,
      expiration: ccOpenLeg.expiration,
      contracts: ccOpenLeg.contracts,
      premiumPerContract: closePriceFormatted,
      fillPrice: closePriceFormatted,
      fillDate,
      rollChainId: null,
      fees: '0.0000',
      createdAt: now,
      updatedAt: now
    },
    ccLegPnl
  }
}
