// [US-119] closePmccShortEarlyPosition — records buying a PMCC's open short call back early: one
// SHORT_CALL_CLOSE buy leg at the cost to close and US-103's PMCC_SHORT_CLOSED snapshot, in one
// transaction. The position row is untouched: it stays PMCC_OPEN with only its LEAPS open.

import Database from 'better-sqlite3'
import { closePmccShortEarly } from '../core/lifecycle'
import { logger } from '../logger'
import type { ClosePmccShortPayload, ClosePmccShortResult } from '../schemas'
import { money4 } from '../../shared/decimal-text'
import { loadPmccRollContext, logPmccRollRejection } from './pmcc-roll-record'
import {
  recordPmccShortRetirement,
  retiredCycleFor,
  retiredCycleLogFields,
  retireLeg,
  type RetirePmccShortOptions
} from './pmcc-short-retire-record'

function recordClose(
  db: Database.Database,
  positionId: string,
  payload: ClosePmccShortPayload,
  { today, now = new Date().toISOString() }: RetirePmccShortOptions
): ClosePmccShortResult {
  const { detail, openLegs } = loadPmccRollContext(db, positionId)
  // The buyback's decided terms: what the engine checks is exactly what the leg row stores.
  const costToClose = money4(payload.costToClosePerContract)
  const fees = money4(payload.fees ?? 0)
  const fillDate = payload.fillDate ?? today

  const { openShort } = closePmccShortEarly({
    currentPhase: detail.position.phase,
    openShort: openLegs.short,
    costToClosePerContract: costToClose,
    fees,
    fillDate,
    referenceDate: today
  })
  const leg = retireLeg(
    openShort,
    {
      legRole: 'SHORT_CALL_CLOSE',
      action: 'BUY',
      premiumPerContract: costToClose,
      fillPrice: costToClose,
      fillDate,
      fees
    },
    now
  )
  const cycle = retiredCycleFor(db, { openLegs, leg, outcome: 'CLOSED', today })
  logger.debug({ positionId, cycle }, 'pmcc_short_close_computed_net')
  const recorded = recordPmccShortRetirement(db, { leg, triggerEvent: 'PMCC_SHORT_CLOSED' })

  logger.info(
    {
      positionId,
      ticker: detail.position.ticker,
      costToClosePerShare: costToClose,
      ...retiredCycleLogFields(cycle),
      percentOfMax: cycle?.percentOfMax ?? null
    },
    'pmcc_short_closed_early'
  )

  return { position: { id: detail.position.id, phase: 'PMCC_OPEN' }, ...recorded, cycle }
}

export function closePmccShortEarlyPosition(
  db: Database.Database,
  positionId: string,
  payload: ClosePmccShortPayload,
  options: RetirePmccShortOptions
): ClosePmccShortResult {
  logger.debug({ positionId, payload, today: options.today }, 'pmcc_short_close_payload')
  return logPmccRollRejection(positionId, 'pmcc_short_close_rejected', () =>
    recordClose(db, positionId, payload, options)
  )
}
