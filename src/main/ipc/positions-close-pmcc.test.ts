// [US-120] positions:close-pmcc — the real service and handleIpcCall behind the registered
// handler: the envelopes the renderer sees, and the Eastern day of the injected clock that the
// handler hands the service as `today`.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type Database from 'better-sqlite3'
import { ipcMain } from 'electron'
import { makeTestDb } from '../test-utils'
import {
  seedXyzPmcc,
  xyzAtCycle8Open,
  xyzBackgroundWithoutCycle9
} from '../services/test-fixtures/pmcc-legs'
import { registerPositionsHandlers } from './positions'

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }))

const CLOSE = 'positions:close-pmcc'

/** Mid-session on 2027-07-19 in New York (12:00 EDT), the AC's sale day. */
const SALE_DAY = '2027-07-19T16:00:00.000Z'
/** 23:00 EDT on 2027-07-19: already 2027-07-20 in UTC, still 2027-07-19 in New York. */
const SALE_DAY_LATE_EVENING_ET = '2027-07-20T03:00:00.000Z'

// ── Background ──────────────────────────────────────────────────────────────────
// US-109's XYZ without cycle 9: only the $85 · 2028-01-21 LEAPS is open, basis $8.50 / share.
// `atCycle8Open` still holds cycle 8's $112 · 2027-07-16 call against it.

const seedLeapsOnly = (db: Database.Database): string =>
  seedXyzPmcc(db, xyzBackgroundWithoutCycle9('seed'), new Date('2027-07-16T20:00:00.000Z'))

const seedAtCycle8Open = (db: Database.Database): string =>
  seedXyzPmcc(db, xyzAtCycle8Open('seed'), new Date('2027-07-09T20:00:00.000Z'))

/** Registers the real handlers with the given clock and returns the channel's handler. */
function channelAt(
  db: Database.Database,
  currentInstant: string
): (payload: unknown) => Promise<unknown> {
  registerPositionsHandlers(db, { getCurrentDate: () => new Date(currentInstant) })
  const registration = vi.mocked(ipcMain.handle).mock.calls.find(([name]) => name === CLOSE)
  if (registration === undefined) throw new Error(`${CLOSE} is not registered`)
  const [, listener] = registration
  return async (payload) => listener(null as never, payload)
}

let db: Database.Database

beforeEach(() => {
  // The system clock sits on 2027-08-01, so only the injected clock can make a 2027-07-19
  // default fill date or reject a 2027-07-20 fill as in the future.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2027-08-01T16:00:00.000Z'))
  db = makeTestDb()
})

afterEach(() => {
  db.close()
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('positions:close-pmcc (US-120)', () => {
  it('registers the positions:close-pmcc channel', () => {
    registerPositionsHandlers(db)

    expect(ipcMain.handle).toHaveBeenCalledWith(CLOSE, expect.any(Function))
  })

  it('closes the PMCC on the injected Eastern day when no fill date is sent', async () => {
    const positionId = seedLeapsOnly(db)
    const close = channelAt(db, SALE_DAY)

    await expect(close({ positionId, salePricePerShare: 24.1 })).resolves.toEqual(
      expect.objectContaining({
        ok: true,
        position: {
          id: positionId,
          ticker: 'XYZ',
          phase: 'PMCC_CLOSED',
          status: 'CLOSED',
          closedDate: '2027-07-19'
        },
        costBasisSnapshot: expect.objectContaining({
          triggerEvent: 'PMCC_LEAPS_CLOSED',
          finalPnl: '1560.0000'
        })
      })
    )
  })

  it('defaults the fill date to 2027-07-19 when the injected clock is 2027-07-20T03:00:00Z (still the 19th in New York)', async () => {
    const positionId = seedLeapsOnly(db)
    const close = channelAt(db, SALE_DAY_LATE_EVENING_ET)

    await expect(close({ positionId, salePricePerShare: 24.1 })).resolves.toEqual(
      expect.objectContaining({
        ok: true,
        leg: expect.objectContaining({ legRole: 'LEAPS_CLOSE', fillDate: '2027-07-19' })
      })
    )
  })

  it('rejects a 2027-07-20 fill as cannot_be_future when it is still the 19th in New York', async () => {
    const positionId = seedLeapsOnly(db)
    const close = channelAt(db, SALE_DAY_LATE_EVENING_ET)

    await expect(
      close({ positionId, salePricePerShare: 24.1, fillDate: '2027-07-20' })
    ).resolves.toEqual({
      ok: false,
      errors: [
        {
          field: 'fillDate',
          code: 'cannot_be_future',
          message: 'Fill date cannot be in the future'
        }
      ]
    })
  })

  it('returns the positionId field error for a position id that is not a UUID', async () => {
    const close = channelAt(db, SALE_DAY)

    await expect(close({ positionId: 'not-a-uuid', salePricePerShare: 24.1 })).resolves.toEqual({
      ok: false,
      errors: [{ field: 'positionId', code: 'invalid_format', message: 'Invalid UUID' }]
    })
  })

  it('returns the must_be_positive envelope for a zero sale price', async () => {
    const positionId = seedLeapsOnly(db)
    const close = channelAt(db, SALE_DAY)

    await expect(close({ positionId, salePricePerShare: 0 })).resolves.toEqual({
      ok: false,
      errors: [
        {
          field: 'salePricePerShare',
          code: 'must_be_positive',
          message: 'Sale price must be greater than zero'
        }
      ]
    })
  })

  it('refuses a direct request to sell the LEAPS under an open short call', async () => {
    const positionId = seedAtCycle8Open(db)
    const close = channelAt(db, '2027-07-12T16:00:00.000Z')

    await expect(close({ positionId, salePricePerShare: 24.1 })).resolves.toEqual({
      ok: false,
      errors: [
        {
          field: '__root__',
          code: 'short_call_open',
          message:
            'This PMCC has an open short call — selling the LEAPS would leave it naked. Retire or roll the short call first.'
        }
      ]
    })
  })
})
