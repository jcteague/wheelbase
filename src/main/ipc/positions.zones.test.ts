// [US-128] Runs once per host time zone: a wheel action and a PMCC action left undated are both
// dated the Eastern day of the injected clock, whatever the computer's zone.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type Database from 'better-sqlite3'
import { ipcMain } from 'electron'
import { TEST_TODAY, makeTestDb } from '../test-utils'
import { assignCspPosition } from '../services/assign-csp-position'
import { createPosition } from '../services/positions'
import { seedPmccPosition } from '../services/test-pmcc-seed'
import { xyzBackgroundWithoutCycle9 } from '../services/test-fixtures/pmcc-legs'
import { registerPositionsHandlers } from './positions'

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }))

/** 23:30 on 2027-07-16 in Chicago: 00:30 on 2027-07-17 in New York. */
const LATE_NIGHT_ET = '2027-07-17T04:30:00.000Z'

type Channel = (payload: unknown) => Promise<unknown>

function channel(db: Database.Database, name: string): Channel {
  registerPositionsHandlers(db, { getCurrentDate: () => new Date(LATE_NIGHT_ET) })
  const registration = vi.mocked(ipcMain.handle).mock.calls.find(([n]) => n === name)
  if (registration === undefined) throw new Error(`${name} is not registered`)
  const [, listener] = registration
  return async (payload) => listener(null as never, payload)
}

/** AAPL holding 100 shares: a put opened 2027-07-01, assigned at its 2027-07-09 expiration. */
function seedAaplHoldingShares(db: Database.Database): string {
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
    { today: TEST_TODAY }
  )
  assignCspPosition(db, position.id, { positionId: position.id, assignmentDate: '2027-07-09' })
  return position.id
}

let db: Database.Database

beforeEach(() => {
  // The system clock sits on a different day, so only the injected clock can date the actions.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2027-07-24T16:00:00.000Z'))
  db = makeTestDb()
})

afterEach(() => {
  db.close()
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe(`undated actions under TZ=${process.env.TZ}`, () => {
  it('dates a covered call opened with no fill date 2027-07-17', async () => {
    const positionId = seedAaplHoldingShares(db)

    const result = await channel(
      db,
      'positions:open-cc'
    )({
      positionId,
      strike: 190,
      expiration: '2027-08-20',
      contracts: 1,
      premiumPerContract: 2.5
    })

    expect(result).toMatchObject({ ok: true, leg: { legRole: 'CC_OPEN', fillDate: '2027-07-17' } })
  })

  it('dates a PMCC short call sold with no fill date 2027-07-17', async () => {
    const { positionId } = seedPmccPosition(
      db,
      { ticker: 'XYZ', closedDate: null, legs: xyzBackgroundWithoutCycle9('seed') },
      new Date('2027-07-16T20:00:00.000Z')
    )

    const result = await channel(
      db,
      'positions:sell-pmcc-short'
    )({
      positionId,
      strike: 118,
      expiration: '2027-08-20',
      contracts: 1,
      fillPrice: 1.95,
      fees: 0
    })

    expect(result).toMatchObject({ ok: true, shortLeg: { fillDate: '2027-07-17' } })
  })
})
