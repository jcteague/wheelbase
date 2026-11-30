// [US-119] positions:expire-pmcc-short and positions:close-pmcc-short — the real services and
// handleIpcCall behind the registered handlers: the envelopes the renderer sees, and the Eastern
// day of the injected clock that the handler hands each service as `today`.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type Database from 'better-sqlite3'
import { ipcMain } from 'electron'
import { makeTestDb } from '../test-utils'
import {
  seedXyzPmcc,
  xyzAtCycle5Open,
  xyzAtCycle8Open,
  xyzBackgroundWithoutCycle9
} from '../services/test-fixtures/pmcc-legs'
import { registerPositionsHandlers } from './positions'

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }))

const EXPIRE = 'positions:expire-pmcc-short'
const CLOSE = 'positions:close-pmcc-short'

/** Mid-session on 2027-04-02 in New York (12:00 EDT), the AC's buyback day. */
const BUYBACK_DAY = '2027-04-02T16:00:00.000Z'
/** 23:30 EDT on 2027-04-02: already 2027-04-03 in UTC, still 2027-04-02 in New York. */
const BUYBACK_DAY_LATE_EVENING_ET = '2027-04-03T03:30:00.000Z'
/** Cycle 8's $112 call expired 2027-07-16; the 19th is the next Monday. */
const AFTER_CYCLE_8_EXPIRATION = '2027-07-19T16:00:00.000Z'
const ON_CYCLE_8_EXPIRATION = '2027-07-16T16:00:00.000Z'

// ── Background ──────────────────────────────────────────────────────────────────
// US-109's XYZ (data-model.md § 9): `atCycle5Open` holds the $114 · 2027-04-16 call sold
// 2027-03-15 at $2.20 (basis $16.35 / share); `atCycle8Open` holds the $112 · 2027-07-16 call;
// the Background without cycle 9 holds only the $85 · 2028-01-21 LEAPS.

const seedAtCycle5Open = (db: Database.Database): string =>
  seedXyzPmcc(db, xyzAtCycle5Open('seed'), new Date('2027-03-15T20:00:00.000Z'))

const seedAtCycle8Open = (db: Database.Database): string =>
  seedXyzPmcc(db, xyzAtCycle8Open('seed'), new Date('2027-07-09T20:00:00.000Z'))

const seedLeapsOnly = (db: Database.Database): string =>
  seedXyzPmcc(db, xyzBackgroundWithoutCycle9('seed'), new Date('2027-07-22T20:00:00.000Z'))

/** Registers the real handlers with the given clock and returns the channel's handler. */
function channelAt(
  db: Database.Database,
  channel: string,
  currentInstant: string
): (payload: unknown) => Promise<unknown> {
  registerPositionsHandlers(db, { getCurrentDate: () => new Date(currentInstant) })
  const registration = vi.mocked(ipcMain.handle).mock.calls.find(([name]) => name === channel)
  if (registration === undefined) throw new Error(`${channel} is not registered`)
  const [, listener] = registration
  return async (payload) => listener(null as never, payload)
}

const NO_OPEN_SHORT = {
  ok: false,
  errors: [
    {
      field: '__root__',
      code: 'no_open_short_call',
      message: 'This PMCC has no open short call to retire.'
    }
  ]
}

let db: Database.Database

beforeEach(() => {
  // The system clock sits on 2027-08-01, after both shorts' expirations, so only the injected
  // clock can make a 2027-04-02 default fill date or a too_early expiration.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2027-08-01T16:00:00.000Z'))
  db = makeTestDb()
})

afterEach(() => {
  db.close()
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('positions:close-pmcc-short (US-119)', () => {
  it('records the $0.55 buyback on the injected Eastern day and returns the $16.90 basis', async () => {
    const positionId = seedAtCycle5Open(db)
    const close = channelAt(db, CLOSE, BUYBACK_DAY)

    await expect(close({ positionId, costToClosePerContract: 0.55 })).resolves.toEqual(
      expect.objectContaining({
        ok: true,
        position: { id: positionId, phase: 'PMCC_OPEN' },
        leg: expect.objectContaining({ legRole: 'SHORT_CALL_CLOSE', fillDate: '2027-04-02' }),
        ledger: expect.objectContaining({ basisPerShare: '16.9000' })
      })
    )
  })

  it('defaults the fill date to 2027-04-02 when the injected clock is 2027-04-03T03:30:00Z (still the 2nd in New York)', async () => {
    const positionId = seedAtCycle5Open(db)
    const close = channelAt(db, CLOSE, BUYBACK_DAY_LATE_EVENING_ET)

    await expect(close({ positionId, costToClosePerContract: 0.55 })).resolves.toEqual(
      expect.objectContaining({
        ok: true,
        leg: expect.objectContaining({ fillDate: '2027-04-02' })
      })
    )
  })

  it('returns the must_be_positive envelope for a zero cost to close', async () => {
    const positionId = seedAtCycle5Open(db)
    const close = channelAt(db, CLOSE, BUYBACK_DAY)

    await expect(close({ positionId, costToClosePerContract: 0 })).resolves.toEqual({
      ok: false,
      errors: [
        {
          field: 'costToClosePerContract',
          code: 'must_be_positive',
          message: 'Cost to close must be greater than zero'
        }
      ]
    })
  })

  it('returns no_open_short_call for a PMCC holding only its LEAPS', async () => {
    const positionId = seedLeapsOnly(db)
    const close = channelAt(db, CLOSE, '2027-07-23T16:00:00.000Z')

    await expect(close({ positionId, costToClosePerContract: 0.55 })).resolves.toEqual(
      NO_OPEN_SHORT
    )
  })
})

describe('positions:expire-pmcc-short (US-119)', () => {
  it('records cycle 8 expiring when the injected clock is past its 2027-07-16 expiration', async () => {
    const positionId = seedAtCycle8Open(db)
    const expire = channelAt(db, EXPIRE, AFTER_CYCLE_8_EXPIRATION)

    await expect(expire({ positionId })).resolves.toEqual(
      expect.objectContaining({
        ok: true,
        position: { id: positionId, phase: 'PMCC_OPEN' },
        leg: expect.objectContaining({ legRole: 'SHORT_CALL_EXPIRED', fillDate: '2027-07-16' })
      })
    )
  })

  it('returns the too_early envelope when the injected clock is on the expiration day', async () => {
    const positionId = seedAtCycle8Open(db)
    const expire = channelAt(db, EXPIRE, ON_CYCLE_8_EXPIRATION)

    await expect(expire({ positionId })).resolves.toEqual({
      ok: false,
      errors: [
        {
          field: 'expiration',
          code: 'too_early',
          message: 'Cannot record expiration until after the expiration date (2027-07-16)'
        }
      ]
    })
  })

  it('returns no_open_short_call for a PMCC holding only its LEAPS', async () => {
    const positionId = seedLeapsOnly(db)
    const expire = channelAt(db, EXPIRE, '2027-07-23T16:00:00.000Z')

    await expect(expire({ positionId })).resolves.toEqual(NO_OPEN_SHORT)
  })
})
