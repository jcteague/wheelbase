// [US-128] Every service that defaults or bounds a date takes `{ today }` from its handler: a
// blank date records the injected day, and future-date checks compare against it. The system
// clock is pinned to a different day throughout, so only the injected `today` can satisfy these.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type Database from 'better-sqlite3'
import { ValidationError } from '../core/lifecycle'
import type { CreatePmccPositionPayload } from '../schemas'
import { makeTestDb, pmccClock } from '../test-utils'
import { assignCspPosition } from './assign-csp-position'
import { closeCoveredCallPosition } from './close-covered-call-position'
import { closeCspPosition } from './close-csp-position'
import { createPmccPosition } from './create-pmcc-position'
import { expireCcPosition } from './expire-cc-position'
import { expireCspPosition } from './expire-csp-position'
import { openCoveredCallPosition } from './open-covered-call-position'
import { createPosition } from './positions'
import { rollCcPosition } from './roll-cc-position'
import { rollCspPosition } from './roll-csp-position'
import { rollPmccLeapsPosition } from './roll-pmcc-leaps-position'
import { rollPmccShortCallPosition } from './roll-pmcc-short-call-position'
import {
  seedXyzPmcc,
  xyzAtCycle8Open,
  xyzAtCycle8OpenBeforeLeapsRoll
} from './test-fixtures/pmcc-legs'

const TODAY = { today: '2027-07-17' }
const OPENED = { today: '2027-07-01' }

/** Asserts `act` throws the shared future-date ValidationError on `fillDate`. */
function expectFutureFillDate(act: () => unknown): void {
  expect(act).toThrow(ValidationError)
  expect(act).toThrow(
    expect.objectContaining({
      field: 'fillDate',
      code: 'cannot_be_future',
      message: 'Fill date cannot be in the future'
    })
  )
}

/** TSLA $240 put opened 2027-07-01, expiring `expiration`. */
function openCsp(db: Database.Database, expiration = '2027-07-23'): string {
  return createPosition(
    db,
    {
      ticker: 'TSLA',
      strike: 240,
      expiration,
      contracts: 1,
      premiumPerContract: 5,
      fillDate: '2027-07-01'
    },
    OPENED
  ).position.id
}

/** AAPL holding 100 shares: a $180 put opened 2027-07-01 and assigned 2027-07-09. */
function holdShares(db: Database.Database): string {
  const { position } = createPosition(
    db,
    {
      ticker: 'AAPL',
      strike: 180,
      expiration: '2027-07-09',
      contracts: 1,
      premiumPerContract: 2.5,
      fillDate: '2027-07-01'
    },
    OPENED
  )
  assignCspPosition(db, position.id, { positionId: position.id, assignmentDate: '2027-07-09' })
  return position.id
}

/** AAPL with a $190 call sold 2027-07-12, expiring `expiration`. */
function openCc(db: Database.Database, expiration = '2027-08-20'): string {
  const positionId = holdShares(db)
  openCoveredCallPosition(
    db,
    positionId,
    {
      positionId,
      strike: 190,
      expiration,
      contracts: 1,
      premiumPerContract: 2.5,
      fillDate: '2027-07-12'
    },
    { today: '2027-07-12' }
  )
  return positionId
}

function pmccPayload(fillDate: string): CreatePmccPositionPayload {
  const leg = {
    underlying: 'XYZ',
    instrumentType: 'CALL' as const,
    deliverableShares: 100,
    contracts: 1,
    fillDate,
    fees: 0
  }
  return {
    strategy: 'PMCC',
    ticker: 'XYZ',
    long: { ...leg, strike: 80, expiration: '2028-09-15', fillPrice: 25 },
    short: { ...leg, strike: 110, expiration: '2027-08-20', fillPrice: 2 }
  }
}

let db: Database.Database

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2027-07-24T16:00:00.000Z'))
  db = makeTestDb()
})

afterEach(() => {
  db.close()
  vi.useRealTimers()
})

describe('a blank date records the injected today', () => {
  it('createPosition', () => {
    const { leg } = createPosition(
      db,
      {
        ticker: 'TSLA',
        strike: 240,
        expiration: '2027-07-23',
        contracts: 1,
        premiumPerContract: 5
      },
      TODAY
    )

    expect(leg.fillDate).toBe('2027-07-17')
  })

  it('closeCspPosition', () => {
    const positionId = openCsp(db)

    const { leg } = closeCspPosition(
      db,
      positionId,
      { positionId, closePricePerContract: 1 },
      TODAY
    )

    expect(leg.fillDate).toBe('2027-07-17')
  })

  it('rollCspPosition', () => {
    const positionId = openCsp(db)

    const { rollFromLeg, rollToLeg } = rollCspPosition(
      db,
      positionId,
      {
        positionId,
        costToClosePerContract: 1,
        newPremiumPerContract: 3,
        newExpiration: '2027-08-20'
      },
      TODAY
    )

    expect([rollFromLeg.fillDate, rollToLeg.fillDate]).toEqual(['2027-07-17', '2027-07-17'])
  })

  it('openCoveredCallPosition', () => {
    const positionId = holdShares(db)

    const { leg } = openCoveredCallPosition(
      db,
      positionId,
      { positionId, strike: 190, expiration: '2027-08-20', contracts: 1, premiumPerContract: 2.5 },
      TODAY
    )

    expect(leg.fillDate).toBe('2027-07-17')
  })

  it('closeCoveredCallPosition', () => {
    const positionId = openCc(db)

    const { leg } = closeCoveredCallPosition(
      db,
      positionId,
      { positionId, closePricePerContract: 1 },
      TODAY
    )

    expect(leg.fillDate).toBe('2027-07-17')
  })

  it('rollCcPosition', () => {
    const positionId = openCc(db)

    const { rollFromLeg, rollToLeg } = rollCcPosition(
      db,
      positionId,
      {
        positionId,
        costToClosePerContract: 1,
        newPremiumPerContract: 3,
        newExpiration: '2027-09-17'
      },
      TODAY
    )

    expect([rollFromLeg.fillDate, rollToLeg.fillDate]).toEqual(['2027-07-17', '2027-07-17'])
  })

  it('rollPmccShortCallPosition', () => {
    const positionId = seedXyzPmcc(db, xyzAtCycle8Open('seed'), new Date('2027-07-09T20:00:00Z'))

    const { rollFromLeg, rollToLeg } = rollPmccShortCallPosition(
      db,
      positionId,
      {
        positionId,
        costToClosePerContract: 1,
        newPremiumPerContract: 2,
        newStrike: 115,
        newExpiration: '2027-08-20'
      },
      { today: '2027-07-14' }
    )

    expect([rollFromLeg.fillDate, rollToLeg.fillDate]).toEqual(['2027-07-14', '2027-07-14'])
  })

  it('rollPmccLeapsPosition', () => {
    const positionId = seedXyzPmcc(
      db,
      xyzAtCycle8OpenBeforeLeapsRoll('seed'),
      new Date('2027-06-22T20:00:00Z')
    )

    const { rollFromLeg, rollToLeg } = rollPmccLeapsPosition(
      db,
      positionId,
      {
        positionId,
        proceedsPerContract: 26,
        replacementDebitPerContract: 23.5,
        newStrike: 85,
        newExpiration: '2028-01-21'
      },
      { today: '2027-07-14' }
    )

    expect([rollFromLeg.fillDate, rollToLeg.fillDate]).toEqual(['2027-07-14', '2027-07-14'])
  })
})

describe('a fill date after the injected today is rejected; today itself is accepted', () => {
  it('createPosition rejects 2027-07-18 when today is 2027-07-17', () => {
    expectFutureFillDate(() =>
      createPosition(
        db,
        {
          ticker: 'TSLA',
          strike: 240,
          expiration: '2027-07-23',
          contracts: 1,
          premiumPerContract: 5,
          fillDate: '2027-07-18'
        },
        TODAY
      )
    )
  })

  it('createPosition accepts a fill dated today', () => {
    const { leg } = createPosition(
      db,
      {
        ticker: 'TSLA',
        strike: 240,
        expiration: '2027-07-23',
        contracts: 1,
        premiumPerContract: 5,
        fillDate: '2027-07-17'
      },
      TODAY
    )

    expect(leg.fillDate).toBe('2027-07-17')
  })

  it('openCoveredCallPosition rejects 2027-07-18 when today is 2027-07-17', () => {
    const positionId = holdShares(db)

    expectFutureFillDate(() =>
      openCoveredCallPosition(
        db,
        positionId,
        {
          positionId,
          strike: 190,
          expiration: '2027-08-20',
          contracts: 1,
          premiumPerContract: 2.5,
          fillDate: '2027-07-18'
        },
        TODAY
      )
    )
  })

  it('openCoveredCallPosition accepts a fill dated today', () => {
    const positionId = holdShares(db)

    const { leg } = openCoveredCallPosition(
      db,
      positionId,
      {
        positionId,
        strike: 190,
        expiration: '2027-08-20',
        contracts: 1,
        premiumPerContract: 2.5,
        fillDate: '2027-07-17'
      },
      TODAY
    )

    expect(leg.fillDate).toBe('2027-07-17')
  })

  it('createPmccPosition rejects legs filled 2027-07-18 when today is 2027-07-17', () => {
    expect(() => createPmccPosition(db, pmccPayload('2027-07-18'), pmccClock(TODAY.today))).toThrow(
      expect.objectContaining({ code: 'cannot_be_future' })
    )
  })

  it('createPmccPosition accepts legs filled today', () => {
    const { longLeg } = createPmccPosition(db, pmccPayload('2027-07-17'), pmccClock(TODAY.today))

    expect(longLeg.fillDate).toBe('2027-07-17')
  })
})

describe('expiring a contract is judged against the injected today', () => {
  it('expireCspPosition rejects the day before expiration', () => {
    const positionId = openCsp(db, '2027-07-16')

    expect(() =>
      expireCspPosition(db, positionId, { positionId }, { today: '2027-07-15' })
    ).toThrow(ValidationError)
  })

  it('expireCspPosition accepts the expiration day', () => {
    const positionId = openCsp(db, '2027-07-16')

    const { position } = expireCspPosition(db, positionId, { positionId }, { today: '2027-07-16' })

    expect(position.phase).toBe('WHEEL_COMPLETE')
  })

  it('expireCcPosition rejects the day before expiration', () => {
    const positionId = openCc(db, '2027-07-16')

    expect(() => expireCcPosition(db, positionId, { positionId }, { today: '2027-07-15' })).toThrow(
      ValidationError
    )
  })

  it('expireCcPosition accepts the expiration day', () => {
    const positionId = openCc(db, '2027-07-16')

    const { position } = expireCcPosition(db, positionId, { positionId }, { today: '2027-07-16' })

    expect(position.phase).toBe('HOLDING_SHARES')
  })
})
