import Database from 'better-sqlite3'
import { money4 } from '../../shared/decimal-text'
import { randomUUID } from 'node:crypto'
import { calculateRollBasis } from '../core/costbasis'
import { ValidationError, rollCc } from '../core/lifecycle'
import { makeSnapshotAt, type ServiceToday } from '../dates'
import { logger } from '../logger'
import type { RollCcPayload, RollCcResult } from '../schemas'
import { openCoveredCallLeg } from '../../shared/covered-call-leg'
import { getPosition } from './get-position'
import { logPmccRollRejection } from './pmcc-roll-record'

export function rollCcPosition(
  db: Database.Database,
  positionId: string,
  payload: RollCcPayload,
  { today }: ServiceToday
): RollCcResult {
  const fillDate = payload.fillDate ?? today
  const now = new Date().toISOString()

  const positionDetail = getPosition(db, positionId)
  if (!positionDetail) {
    throw new ValidationError('__root__', 'not_found', 'Position not found')
  }

  const activeLeg = positionDetail.activeLeg
  if (!activeLeg) {
    throw new ValidationError('__root__', 'no_active_leg', 'Position has no active leg')
  }

  const openCall = openCoveredCallLeg(activeLeg)
  logger.debug(
    { positionId, fillDate, today, openCallFillDate: openCall?.fillDate ?? null },
    'roll_cc_position_inputs'
  )

  const costToCloseFormatted = money4(payload.costToClosePerContract)
  const newPremiumFormatted = money4(payload.newPremiumPerContract)
  const newStrikeFormatted = money4(payload.newStrike ?? activeLeg.strike)

  // Lifecycle validation
  logPmccRollRejection(positionId, 'cc_roll_rejected', () =>
    rollCc({
      currentPhase: positionDetail.position.phase,
      openCall,
      fillDate,
      referenceDate: today,
      newStrike: newStrikeFormatted,
      newExpiration: payload.newExpiration,
      costToClosePerContract: costToCloseFormatted,
      newPremiumPerContract: newPremiumFormatted
    })
  )

  // Cost basis calculation
  const prevSnapshot = positionDetail.costBasisSnapshot
  if (!prevSnapshot) {
    throw new ValidationError('__root__', 'no_snapshot', 'Position has no cost basis snapshot')
  }

  const assignLeg = positionDetail.legs.find((l) => l.legRole === 'ASSIGN')
  if (!assignLeg) {
    throw new ValidationError('__root__', 'no_assign_leg', 'Position has no assignment leg')
  }

  const basisResult = calculateRollBasis({
    prevBasisPerShare: prevSnapshot.basisPerShare,
    prevTotalPremiumCollected: prevSnapshot.totalPremiumCollected,
    costToClosePerContract: costToCloseFormatted,
    newPremiumPerContract: newPremiumFormatted,
    contracts: activeLeg.contracts,
    legType: 'CC',
    positionContracts: assignLeg.contracts
  })

  const rollChainId = randomUUID()
  const rollFromLegId = randomUUID()
  const rollToLegId = randomUUID()
  const snapshotId = randomUUID()
  const snapshotAt = makeSnapshotAt(fillDate)

  db.transaction(() => {
    // ROLL_FROM leg: BUY to close the current CC
    db.prepare(
      `INSERT INTO legs
        (id, position_id, leg_role, action, instrument_type, strike, expiration, contracts,
         premium_per_contract, fill_price, fill_date, roll_chain_id, created_at, updated_at)
       VALUES (?, ?, 'ROLL_FROM', 'BUY', 'CALL', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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

    // ROLL_TO leg: SELL to open new CC
    db.prepare(
      `INSERT INTO legs
        (id, position_id, leg_role, action, instrument_type, strike, expiration, contracts,
         premium_per_contract, fill_price, fill_date, roll_chain_id, created_at, updated_at)
       VALUES (?, ?, 'ROLL_TO', 'SELL', 'CALL', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
       VALUES (?, ?, ?, ?, NULL, 'CC_ROLL', ?, ?)`
    ).run(
      snapshotId,
      positionId,
      basisResult.basisPerShare,
      basisResult.totalPremiumCollected,
      snapshotAt,
      now
    )

    // Position row NOT updated — phase stays CC_OPEN
  })()

  logger.info({ positionId, rollChainId, basisPerShare: basisResult.basisPerShare }, 'cc_rolled')

  return {
    position: {
      id: positionDetail.position.id,
      ticker: positionDetail.position.ticker,
      phase: 'CC_OPEN',
      status: 'ACTIVE'
    },
    rollFromLeg: {
      id: rollFromLegId,
      positionId,
      legRole: 'ROLL_FROM',
      action: 'BUY',
      instrumentType: 'CALL',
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
      instrumentType: 'CALL',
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
      triggerEvent: 'CC_ROLL',
      snapshotAt,
      createdAt: now
    }
  }
}
