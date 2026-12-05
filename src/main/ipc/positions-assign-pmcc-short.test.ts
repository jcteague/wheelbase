// [US-111] positions:assign-pmcc-short — the real service and handleIpcCall behind the registered
// handler: the envelopes the renderer sees, and the Eastern day of the injected clock that the
// handler hands the service as `today`.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type Database from 'better-sqlite3'
import { ipcMain } from 'electron'
import { makeTestDb } from '../test-utils'
import { assignPmccShortPosition } from '../services/assign-pmcc-short-position'
import {
  pmccRowCounts,
  seedXyzPmcc,
  xyzBackground,
  xyzBackgroundWithoutCycle9
} from '../services/test-fixtures/pmcc-legs'
import { registerPositionsHandlers } from './positions'

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }))

vi.mock('../services/assign-pmcc-short-position', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/assign-pmcc-short-position')>()
  return { ...actual, assignPmccShortPosition: vi.fn(actual.assignPmccShortPosition) }
})

const ASSIGN = 'positions:assign-pmcc-short'

/** Mid-session on 2027-08-24 in New York (12:00 EDT): the short expired on 2027-08-20. */
const AFTER_EXPIRY = '2027-08-24T16:00:00.000Z'
/** 23:00 EDT on 2027-08-15: already 2027-08-16 in UTC, still 2027-08-15 in New York. */
const BEFORE_EXPIRY_LATE_EVENING_ET = '2027-08-16T03:00:00.000Z'

// ── Background ──────────────────────────────────────────────────────────────────
// plans/us-111/data-model.md § 7: the $85 · 2028-01-21 LEAPS with cycle 9's $118 · 2027-08-20
// call sold 2027-07-23 at $1.95 open against it. Basis $6.55 / share.

const seedXyz = (db: Database.Database): string =>
  seedXyzPmcc(db, xyzBackground('seed'), new Date('2027-07-23T20:00:00.000Z'))

const seedLeapsOnly = (db: Database.Database): string =>
  seedXyzPmcc(db, xyzBackgroundWithoutCycle9('seed'), new Date('2027-07-16T20:00:00.000Z'))

/** AC: LEAPS sold at $37.20 and shares bought at $121.40 on 2027-08-23. */
const sellAndCover = (positionId: string): Record<string, unknown> => ({
  positionId,
  settlement: 'SELL_AND_COVER',
  assignmentDate: '2027-08-20',
  settlementDate: '2027-08-23',
  salePricePerShare: 37.2,
  sharePricePerShare: 121.4
})

/** Registers the real handlers with the given clock and returns the channel's handler. */
function channelAt(
  db: Database.Database,
  currentInstant: string
): (payload: unknown) => Promise<unknown> {
  registerPositionsHandlers(db, { getCurrentDate: () => new Date(currentInstant) })
  const registration = vi.mocked(ipcMain.handle).mock.calls.find(([name]) => name === ASSIGN)
  if (registration === undefined) throw new Error(`${ASSIGN} is not registered`)
  const [, listener] = registration
  return async (payload) => listener(null as never, payload)
}

let db: Database.Database

beforeEach(() => {
  // The system clock sits on 2027-09-01, so only the injected clock can make a default
  // assignment date or judge a date as in the future.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2027-09-01T16:00:00.000Z'))
  db = makeTestDb()
})

afterEach(() => {
  db.close()
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('positions:assign-pmcc-short (US-111)', () => {
  it('registers the positions:assign-pmcc-short channel', () => {
    registerPositionsHandlers(db)

    expect(ipcMain.handle).toHaveBeenCalledWith(ASSIGN, expect.any(Function))
  })

  it('records a sell and cover and returns the closed position with its $2,725.00 final P&L', async () => {
    const positionId = seedXyz(db)
    const assign = channelAt(db, AFTER_EXPIRY)

    await expect(assign(sellAndCover(positionId))).resolves.toEqual(
      expect.objectContaining({
        ok: true,
        settlement: 'SELL_AND_COVER',
        position: {
          id: positionId,
          ticker: 'XYZ',
          phase: 'PMCC_CLOSED',
          status: 'CLOSED',
          closedDate: '2027-08-23'
        },
        costBasisSnapshot: expect.objectContaining({
          triggerEvent: 'PMCC_ASSIGNMENT_CLOSED',
          finalPnl: '2725.0000'
        }),
        figures: expect.objectContaining({ realizedPnl: '2725.0000', extrinsicCaptured: '80.0000' })
      })
    )
  })

  it('hands the service the Eastern day of the injected clock as today', async () => {
    const positionId = seedXyz(db)
    const assign = channelAt(db, AFTER_EXPIRY)
    const payload = sellAndCover(positionId)

    await assign(payload)

    expect(assignPmccShortPosition).toHaveBeenCalledWith(db, positionId, payload, {
      today: '2027-08-24'
    })
  })

  it('defaults the assignment to 2027-08-15 when the clock is 2027-08-16T03:00:00Z (still the 15th in New York)', async () => {
    const positionId = seedXyz(db)
    const assign = channelAt(db, BEFORE_EXPIRY_LATE_EVENING_ET)

    await expect(assign({ positionId, settlement: 'EXERCISE' })).resolves.toEqual(
      expect.objectContaining({
        ok: true,
        assignedLeg: expect.objectContaining({
          legRole: 'SHORT_CALL_ASSIGNED',
          fillDate: '2027-08-15'
        }),
        position: expect.objectContaining({ closedDate: '2027-08-15' })
      })
    )
  })

  it('rejects an unknown settlement on the settlement field without calling the service', async () => {
    const positionId = seedXyz(db)
    const assign = channelAt(db, AFTER_EXPIRY)
    const before = pmccRowCounts(db, positionId)

    const result = await assign({ ...sellAndCover(positionId), settlement: 'ROLL_IT' })

    expect(result).toEqual({
      ok: false,
      errors: [{ field: 'settlement', code: 'invalid_union', message: expect.any(String) }]
    })
    expect(assignPmccShortPosition).not.toHaveBeenCalled()
    expect(pmccRowCounts(db, positionId)).toEqual(before)
  })

  it('rejects a sell and cover without a sale price on that field', async () => {
    const positionId = seedXyz(db)
    const assign = channelAt(db, AFTER_EXPIRY)
    const payload = sellAndCover(positionId)
    delete payload.salePricePerShare

    await expect(assign(payload)).resolves.toEqual({
      ok: false,
      errors: [{ field: 'salePricePerShare', code: 'invalid_type', message: expect.any(String) }]
    })
    expect(assignPmccShortPosition).not.toHaveBeenCalled()
  })

  it('returns the engine message for a zero LEAPS sale price', async () => {
    const positionId = seedXyz(db)
    const assign = channelAt(db, AFTER_EXPIRY)

    await expect(assign({ ...sellAndCover(positionId), salePricePerShare: 0 })).resolves.toEqual({
      ok: false,
      errors: [
        {
          field: 'salePricePerShare',
          code: 'must_be_positive',
          message: 'LEAPS sale price must be greater than zero'
        }
      ]
    })
  })

  it('refuses a direct request on a PMCC with no open short call', async () => {
    const positionId = seedLeapsOnly(db)
    const assign = channelAt(db, AFTER_EXPIRY)

    await expect(assign({ positionId, settlement: 'EXERCISE' })).resolves.toEqual({
      ok: false,
      errors: [
        {
          field: '__root__',
          code: 'no_open_short_call',
          message: 'This PMCC has no open short call to assign.'
        }
      ]
    })
  })

  it('returns __root__ internal_error when the service throws anything but a validation error', async () => {
    const positionId = seedXyz(db)
    const assign = channelAt(db, AFTER_EXPIRY)
    vi.mocked(assignPmccShortPosition).mockImplementationOnce(() => {
      throw new Error('disk I/O error')
    })

    await expect(assign(sellAndCover(positionId))).resolves.toEqual({
      ok: false,
      errors: [
        { field: '__root__', code: 'internal_error', message: 'An unexpected error occurred' }
      ]
    })
  })
})
