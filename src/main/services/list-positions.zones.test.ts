// [US-128] Runs once per host time zone: the list's DTE counts from the Eastern day of the
// injected `now`, so the dashboard card reads the same at any hour on any computer.
import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { listRead, makeTestDb, TEST_TODAY } from '../test-utils'
import { appendPmccSnapshot } from './pmcc-ledger'
import { insertPosition } from './position-rows'
import { createPosition, listPositions } from './positions'
import { insertLegs, makePmccLeg } from './test-fixtures/pmcc-legs'
import type Database from 'better-sqlite3'

// 20:30 on 2027-07-16 in New York — already the 17th in UTC, London and Tokyo.
const EVENING_ET = new Date('2027-07-17T00:30:00.000Z')
// 00:30 on 2027-07-17 in New York — still the 16th in Chicago and Los Angeles.
const AFTER_MIDNIGHT_ET = new Date('2027-07-17T04:30:00.000Z')

function seedPmcc(db: Database.Database): void {
  const positionId = randomUUID()
  insertPosition(db, {
    id: positionId,
    ticker: 'XYZ',
    strategyType: 'PMCC',
    phase: 'PMCC_OPEN',
    openedDate: '2027-07-01',
    accountId: null,
    notes: null,
    thesis: null,
    now: '2027-07-01T16:00:00.000Z'
  })
  insertLegs(db, [
    makePmccLeg(
      positionId,
      {
        legRole: 'LEAPS_OPEN',
        action: 'BUY',
        strike: '80.0000',
        expiration: '2028-01-21',
        fillDate: '2027-07-01',
        premiumPerContract: '25.0000'
      },
      0
    ),
    makePmccLeg(
      positionId,
      {
        legRole: 'SHORT_CALL_OPEN',
        action: 'SELL',
        strike: '110.0000',
        expiration: '2027-07-23',
        fillDate: '2027-07-01',
        premiumPerContract: '2.0000'
      },
      1
    )
  ])
  appendPmccSnapshot(db, positionId, {
    triggerEvent: 'PMCC_OPEN',
    eventDate: '2027-07-01',
    now: '2027-07-01T16:00:00.000Z'
  })
}

describe(`listPositions DTE under TZ=${process.env.TZ}`, () => {
  it.each([
    [EVENING_ET, 7],
    [AFTER_MIDNIGHT_ET, 6]
  ])('a put expiring 2027-07-23 reads its DTE from the Eastern day of %s', (now, dte) => {
    const db = makeTestDb()
    createPosition(
      db,
      {
        ticker: 'TSLA',
        strike: 240,
        expiration: '2027-07-23',
        contracts: 1,
        premiumPerContract: 5,
        fillDate: '2027-07-12'
      },
      { today: TEST_TODAY }
    )

    const [item] = listPositions(db, listRead(now))

    expect(item.dte).toBe(dte)
  })

  it.each([
    [EVENING_ET, 189, 7],
    [AFTER_MIDNIGHT_ET, 188, 6]
  ])('a PMCC reads LEAPS and short DTE from the Eastern day of %s', (now, leapsDte, shortDte) => {
    const db = makeTestDb()
    seedPmcc(db)

    const [item] = listPositions(db, listRead(now))

    expect(item.pmcc?.legs.map((leg) => [leg.side, leg.dte])).toEqual([
      ['LONG', leapsDte],
      ['SHORT', shortDte]
    ])
  })
})
