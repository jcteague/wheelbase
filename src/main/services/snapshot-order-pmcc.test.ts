// [US-126] PMCC: a position's current snapshot is the most recently recorded one, even when the
// leg behind it is dated before a leg already recorded. Literals: plans/us-126/data-model.md § 5.

import type Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeTestDb, TEST_TODAY } from '../test-utils'
import { closePmccPosition } from './close-pmcc-position'
import { closePmccShortEarlyPosition } from './close-pmcc-short-early-position'
import { expirePmccShortPosition } from './expire-pmcc-short-position'
import { getPosition } from './get-position'
import { readLegs } from './leg-rows'
import { readPmccListItem } from './list-positions'
import { pmccLedgerFromLegs } from './pmcc-ledger'
import { rollPmccShortCallPosition } from './roll-pmcc-short-call-position'
import {
  recordXyzLeapsRoll,
  seedXyzPmcc,
  xyzAtCycle8OpenBeforeLeapsRoll
} from './test-fixtures/pmcc-legs'

const SEEDED_AT = new Date('2027-06-22T20:00:00.000Z')

/** Pins the clock to a local wall-clock time, so makeSnapshotAt stamps that literal time. */
const recordAt = (month: number, day: number, hour: number, minute = 0): void => {
  vi.setSystemTime(new Date(2027, month - 1, day, hour, minute))
}

/** § 5.1: the XYZ Background with cycle 8's short open, then the LEAPS roll filled `fillDate`. */
function seedBackground(db: Database.Database, leapsRollFillDate = '2027-07-09'): string {
  const positionId = seedXyzPmcc(db, xyzAtCycle8OpenBeforeLeapsRoll('seed'), SEEDED_AT)
  recordXyzLeapsRoll(db, positionId, leapsRollFillDate)
  return positionId
}

const ledgerFigures = (
  db: Database.Database,
  positionId: string
): { basisPerShare: string; totalPremiumCollected: string } => {
  const ledger = pmccLedgerFromLegs(readLegs(db, positionId))!
  return { basisPerShare: ledger.basisPerShare, totalPremiumCollected: ledger.shortCreditsTotal }
}

const triggers = (db: Database.Database, positionId: string): string[] =>
  getPosition(db, positionId)!.allSnapshots.map((s) => s.triggerEvent)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
})
afterEach(() => {
  vi.useRealTimers()
})

describe('a buyback dated before a recorded LEAPS roll (§ 5.2)', () => {
  function recordBuyback(db: Database.Database): string {
    recordAt(7, 9, 16)
    const positionId = seedBackground(db)
    recordAt(7, 19, 12)
    closePmccShortEarlyPosition(
      db,
      positionId,
      { positionId, costToClosePerContract: 0.55, fillDate: '2027-07-02' },
      { today: '2027-07-19' }
    )
    return positionId
  }

  it('becomes the current snapshot, matching the ledger from the legs', () => {
    const db = makeTestDb()
    const positionId = recordBuyback(db)

    expect(getPosition(db, positionId)!.costBasisSnapshot).toMatchObject({
      triggerEvent: 'PMCC_SHORT_CLOSED',
      basisPerShare: '9.0500',
      totalPremiumCollected: '1345.0000'
    })
    expect(ledgerFigures(db, positionId)).toEqual({
      basisPerShare: '9.0500',
      totalPremiumCollected: '1345.0000'
    })
  })

  it('drives the list figures', () => {
    const db = makeTestDb()
    const positionId = recordBuyback(db)

    expect(readPmccListItem(db, positionId, { today: TEST_TODAY })).toMatchObject({
      effectiveCostBasis: '9.0500',
      premiumCollected: '1345.0000'
    })
  })

  it('stays in trade-date order in the history, before the LEAPS roll', () => {
    const db = makeTestDb()
    const positionId = recordBuyback(db)

    const history = getPosition(db, positionId)!.allSnapshots
    expect(history.map((s) => s.triggerEvent)).toEqual(['PMCC_SHORT_CLOSED', 'PMCC_LEAPS_ROLL'])
    expect(history[0].snapshotAt).toMatch(/^2027-07-02T/)
  })
})

describe('a short-call roll dated before a recorded LEAPS roll (§ 5.3)', () => {
  it('becomes the current snapshot, matching the ledger from the legs', () => {
    const db = makeTestDb()
    recordAt(7, 9, 16)
    const positionId = seedBackground(db)
    recordAt(7, 19, 12)
    rollPmccShortCallPosition(
      db,
      positionId,
      {
        positionId,
        costToClosePerContract: 0.9,
        newPremiumPerContract: 1.6,
        newStrike: 114,
        newExpiration: '2027-08-20',
        fillDate: '2027-07-02'
      },
      { today: TEST_TODAY }
    )

    expect(getPosition(db, positionId)!.costBasisSnapshot).toMatchObject({
      triggerEvent: 'PMCC_SHORT_ROLL',
      basisPerShare: '7.8000',
      totalPremiumCollected: '1470.0000'
    })
    expect(ledgerFigures(db, positionId)).toEqual({
      basisPerShare: '7.8000',
      totalPremiumCollected: '1470.0000'
    })
    expect(readPmccListItem(db, positionId, { today: TEST_TODAY })).toMatchObject({
      effectiveCostBasis: '7.8000',
      premiumCollected: '1470.0000'
    })
  })
})

describe('an expiration recorded after a later-dated LEAPS roll (§ 5.4)', () => {
  it('is the current snapshot', () => {
    const db = makeTestDb()
    recordAt(7, 19, 10)
    const positionId = seedBackground(db, '2027-07-19')
    recordAt(7, 19, 11)
    expirePmccShortPosition(db, positionId, { positionId }, { today: '2027-07-19' })

    expect(getPosition(db, positionId)!.costBasisSnapshot!.triggerEvent).toBe('PMCC_SHORT_EXPIRED')
  })
})

describe('a PMCC closed the next morning on its last short expiration date (§ 5.5)', () => {
  function recordCloseNextMorning(db: Database.Database): string {
    recordAt(7, 9, 16)
    const positionId = seedBackground(db)
    recordAt(7, 17, 15)
    expirePmccShortPosition(db, positionId, { positionId }, { today: '2027-07-17' })
    recordAt(7, 18, 9)
    closePmccPosition(
      db,
      positionId,
      { positionId, salePricePerShare: 24.1, fillDate: '2027-07-16' },
      { today: '2027-07-18' }
    )
    return positionId
  }

  it('reads the close, with its final P&L, as the current snapshot', () => {
    const db = makeTestDb()
    const positionId = recordCloseNextMorning(db)

    expect(getPosition(db, positionId)!.costBasisSnapshot).toMatchObject({
      triggerEvent: 'PMCC_LEAPS_CLOSED',
      finalPnl: '1560.0000'
    })
  })

  it('lists the close after the expiration it was recorded after', () => {
    const db = makeTestDb()
    const positionId = recordCloseNextMorning(db)

    expect(triggers(db, positionId)).toEqual([
      'PMCC_LEAPS_ROLL',
      'PMCC_SHORT_EXPIRED',
      'PMCC_LEAPS_CLOSED'
    ])
  })
})

describe('PMCC entries recorded in date order, each on its own day (§ 5.7)', () => {
  it('read exactly as before', () => {
    const db = makeTestDb()
    recordAt(7, 9, 16)
    const positionId = seedBackground(db)

    recordAt(7, 17, 10)
    expirePmccShortPosition(db, positionId, { positionId }, { today: '2027-07-17' })
    expect(readPmccListItem(db, positionId, { today: TEST_TODAY })).toMatchObject({
      effectiveCostBasis: '8.5000',
      premiumCollected: '1400.0000'
    })

    recordAt(7, 19, 10)
    closePmccPosition(
      db,
      positionId,
      { positionId, salePricePerShare: 24.1, fillDate: '2027-07-19' },
      { today: '2027-07-19' }
    )

    expect(getPosition(db, positionId)!.costBasisSnapshot).toMatchObject({
      triggerEvent: 'PMCC_LEAPS_CLOSED',
      finalPnl: '1560.0000'
    })
    expect(triggers(db, positionId)).toEqual([
      'PMCC_LEAPS_ROLL',
      'PMCC_SHORT_EXPIRED',
      'PMCC_LEAPS_CLOSED'
    ])
  })
})
