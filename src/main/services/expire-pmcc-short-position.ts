// [US-119] expirePmccShortPosition — records a PMCC's open short call expiring worthless: one
// SHORT_CALL_EXPIRED leg dated the contract's expiration and US-103's PMCC_SHORT_EXPIRED snapshot,
// in one transaction. The position row is untouched: it stays PMCC_OPEN with only its LEAPS open.

import Database from 'better-sqlite3'
import { expirePmccShort } from '../core/lifecycle'
import { logger } from '../logger'
import type { ExpirePmccShortPayload, ExpirePmccShortResult } from '../schemas'
import { loadPmccRollContext, logPmccRollRejection } from './pmcc-roll-record'
import {
  recordPmccShortRetirement,
  retiredCycleFor,
  retiredCycleLogFields,
  retireLeg,
  type RetirePmccShortOptions
} from './pmcc-short-retire-record'

function recordExpiry(
  db: Database.Database,
  positionId: string,
  { today, now = new Date().toISOString() }: RetirePmccShortOptions
): ExpirePmccShortResult {
  const { detail, openLegs } = loadPmccRollContext(db, positionId)
  const { openShort, fillDate } = expirePmccShort({
    currentPhase: detail.position.phase,
    openShort: openLegs.short,
    referenceDate: today
  })
  const leg = retireLeg(
    openShort,
    {
      legRole: 'SHORT_CALL_EXPIRED',
      action: 'EXPIRE',
      premiumPerContract: '0.0000',
      fillPrice: null,
      fillDate,
      fees: '0.0000'
    },
    now
  )
  const cycle = retiredCycleFor(db, { openLegs, leg, outcome: 'EXPIRED', today })
  const recorded = recordPmccShortRetirement(db, { leg, triggerEvent: 'PMCC_SHORT_EXPIRED' })

  logger.info(
    { positionId, ticker: detail.position.ticker, ...retiredCycleLogFields(cycle) },
    'pmcc_short_expired'
  )

  return { position: { id: detail.position.id, phase: 'PMCC_OPEN' }, ...recorded, cycle }
}

export function expirePmccShortPosition(
  db: Database.Database,
  positionId: string,
  payload: ExpirePmccShortPayload,
  options: RetirePmccShortOptions
): ExpirePmccShortResult {
  logger.debug({ positionId, payload, today: options.today }, 'pmcc_short_expire_payload')
  return logPmccRollRejection(positionId, 'pmcc_short_expire_rejected', () =>
    recordExpiry(db, positionId, options)
  )
}
