import Database from 'better-sqlite3'
import { money4 } from '../../shared/decimal-text'
import { randomUUID } from 'node:crypto'
import { calculateRollBasis } from '../core/costbasis'
import { ValidationError, rollCsp } from '../core/lifecycle'
import { makeSnapshotAt, type ServiceToday } from '../dates'
import { logger } from '../logger'
import type { RollCspPayload, RollCspResult } from '../schemas'
import { getPosition } from './get-position'

export function rollCspPosition(
  db: Database.Database,
  positionId: string,
  payload: RollCspPayload,
  { today }: ServiceToday
): RollCspResult {
  const fillDate = payload.fillDate ?? today
  const now = new Date().toISOString()

  logger.debug({ positionId, fillDate, today }, 'roll_csp_position_inputs')

  const positionDetail = getPosition(db, positionId)
  if (!positionDetail) {
    throw new ValidationError('__root__', 'not_found', 'Position not found')
  }

  const activeLeg = positionDetail.activeLeg
  if (!activeLeg) {
    throw new ValidationError('__root__', 'no_active_leg', 'Position has no active leg')
  }

  const costToCloseFormatted = money4(payload.costToClosePerContract)
  const newPremiumFormatted = money4(payload.newPremiumPerContract)
  const newStrikeFormatted = money4(payload.newStrike ?? activeLeg.strike)

  // Lifecycle validation
  rollCsp({
    currentPhase: positionDetail.position.phase,
    currentExpiration: activeLeg.expiration,
    newExpiration: payload.newExpiration,
    costToClosePerContract: costToCloseFormatted,
    newPremiumPerContract: newPremiumFormatted
  })

  // Cost basis calculation
  const prevSnapshot = positionDetail.costBasisSnapshot
  if (!prevSnapshot) {
    throw new ValidationError('__root__', 'no_snapshot', 'Position has no cost basis snapshot')
  }
  const basisResult = calculateRollBasis({
    prevBasisPerShare: prevSnapshot.basisPerShare,
    prevTotalPremiumCollected: prevSnapshot.totalPremiumCollected,
    costToClosePerContract: costToCloseFormatted,
    newPremiumPerContract: newPremiumFormatted,
    contracts: activeLeg.contracts,
    legType: 'CSP',
    prevStrike: activeLeg.strike,
    newStrike: newStrikeFormatted
  })

  const rollChainId = randomUUID()
  const rollFromLegId = randomUUID()
  const rollToLegId = randomUUID()
  const snapshotId = randomUUID()
  const snapshotAt = makeSnapshotAt(fillDate)

  db.transaction(() => {
    // ROLL_FROM leg: BUY to close the current CSP
    db.prepare(
      `INSERT INTO legs
        (id, position_id, leg_role, action, instrument_type, strike, expiration, contracts,
         premium_per_contract, fill_price, fill_date, roll_chain_id, created_at, updated_at)
       VALUES (?, ?, 'ROLL_FROM', 'BUY', 'PUT', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      rollFromLegId,
      positionId,
      activeLeg.strike,
      activeLeg.expiration,
      activeLeg.contracts,
      costToCloseFormatted,
      costToCloseFormatted,
      fillDate,
      rollChainId,
      now,
      now
    )

    // ROLL_TO leg: SELL to open new CSP
    db.prepare(
      `INSERT INTO legs
        (id, position_id, leg_role, action, instrument_type, strike, expiration, contracts,
         premium_per_contract, fill_price, fill_date, roll_chain_id, created_at, updated_at)
       VALUES (?, ?, 'ROLL_TO', 'SELL', 'PUT', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      rollToLegId,
      positionId,
      newStrikeFormatted,
      payload.newExpiration,
      activeLeg.contracts,
      newPremiumFormatted,
      newPremiumFormatted,
      fillDate,
      rollChainId,
      now,
      now
    )

    // Cost basis snapshot (no final PnL — position is still open)
    db.prepare(
      `INSERT INTO cost_basis_snapshots
        (id, position_id, basis_per_share, total_premium_collected, final_pnl, trigger_event, snapshot_at, created_at)
       VALUES (?, ?, ?, ?, NULL, 'CSP_ROLL', ?, ?)`
    ).run(
      snapshotId,
      positionId,
      basisResult.basisPerShare,
      basisResult.totalPremiumCollected,
      snapshotAt,
      now
    )

    // Position row NOT updated — phase stays CSP_OPEN
  })()

  logger.info({ positionId, rollChainId, basisPerShare: basisResult.basisPerShare }, 'csp_rolled')

  return {
    position: {
      id: positionDetail.position.id,
      ticker: positionDetail.position.ticker,
      phase: 'CSP_OPEN',
      status: 'ACTIVE'
    },
    rollFromLeg: {
      id: rollFromLegId,
      positionId,
      legRole: 'ROLL_FROM',
      action: 'BUY',
      instrumentType: 'PUT',
      strike: activeLeg.strike,
      expiration: activeLeg.expiration,
      contracts: activeLeg.contracts,
      premiumPerContract: costToCloseFormatted,
      fillPrice: costToCloseFormatted,
      fillDate,
      rollChainId,
      fees: '0.0000',
      createdAt: now,
      updatedAt: now
    },
    rollToLeg: {
      id: rollToLegId,
      positionId,
      legRole: 'ROLL_TO',
      action: 'SELL',
      instrumentType: 'PUT',
      strike: newStrikeFormatted,
      expiration: payload.newExpiration,
      contracts: activeLeg.contracts,
      premiumPerContract: newPremiumFormatted,
      fillPrice: newPremiumFormatted,
      fillDate,
      rollChainId,
      fees: '0.0000',
      createdAt: now,
      updatedAt: now
    },
    rollChainId,
    costBasisSnapshot: {
      id: snapshotId,
      positionId,
      basisPerShare: basisResult.basisPerShare,
      totalPremiumCollected: basisResult.totalPremiumCollected,
      finalPnl: null,
      triggerEvent: 'CSP_ROLL',
      snapshotAt,
      createdAt: now
    }
  }
}
