// [US-119] expirePmccShortPosition — records the open short call expiring worthless: one
// SHORT_CALL_EXPIRED leg and one PMCC_SHORT_EXPIRED snapshot in one transaction, phase unchanged.

import { afterEach, describe, expect, it, vi } from 'vitest'
import type Database from 'better-sqlite3'
import { ValidationError } from '../core/lifecycle'
import { logger } from '../logger'
import type { LegRecord } from '../schemas'
import { makeTestDb } from '../test-utils'
import { expirePmccShortPosition } from './expire-pmcc-short-position'
import { getPosition, getPositionDetail } from './get-position'
import { appendPmccSnapshot } from './pmcc-ledger'
import {
  pmccRowCounts,
  seedWheelCcOpen,
  seedXyzPmcc,
  xyzAtCycle8Open,
  xyzBackgroundWithoutCycle9
} from './test-fixtures/pmcc-legs'

vi.mock('./pmcc-ledger', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./pmcc-ledger')>()
  return { ...actual, appendPmccSnapshot: vi.fn(actual.appendPmccSnapshot) }
})

// ── Background ──────────────────────────────────────────────────────────────────
// `atCycle8Open` (data-model.md § 9): US-109's XYZ cut before cycle 8's expiry. The $112 ·
// 2027-07-16 call, sold 2027-06-22 at $2.40, is open against the $85 · 2028-01-21 LEAPS; 1
// contract, basis $8.50 / share. Valued 2027-07-19, the Monday after the expiration.

const TODAY = '2027-07-19'
const SEEDED_AT = new Date('2027-07-09T20:00:00.000Z')
const NOW = '2027-07-19T15:30:00.000Z'

const seedXyz = (db: Database.Database, legs: LegRecord[]): string =>
  seedXyzPmcc(db, legs, SEEDED_AT)

function expire(
  db: Database.Database,
  positionId: string,
  today = TODAY
): ReturnType<typeof expirePmccShortPosition> {
  return expirePmccShortPosition(db, positionId, { positionId }, { today, now: NOW })
}

function captureValidationError(fn: () => unknown): ValidationError {
  try {
    fn()
  } catch (err) {
    if (err instanceof ValidationError) return err
    throw err
  }
  throw new Error('expected a ValidationError')
}

afterEach(() => {
  vi.restoreAllMocks()
})

// ── Happy path ──────────────────────────────────────────────────────────────────

describe('expirePmccShortPosition — record the short call expiring worthless (US-119)', () => {
  it('stores one SHORT_CALL_EXPIRED leg on the expiration at no premium and no fees', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db, xyzAtCycle8Open('seed'))

    expire(db, positionId)

    const rows = db
      .prepare(
        `SELECT leg_role, action, instrument_type, strike, expiration, contracts,
                premium_per_contract, fill_price, fill_date, fees, roll_chain_id, created_at
         FROM legs WHERE position_id = ? AND leg_role = 'SHORT_CALL_EXPIRED'
           AND expiration = '2027-07-16'`
      )
      .all(positionId)
    expect(rows).toEqual([
      {
        leg_role: 'SHORT_CALL_EXPIRED',
        action: 'EXPIRE',
        instrument_type: 'CALL',
        strike: '112.0000',
        expiration: '2027-07-16',
        contracts: 1,
        premium_per_contract: '0.0000',
        fill_price: null,
        fill_date: '2027-07-16',
        fees: '0.0000',
        roll_chain_id: null,
        created_at: NOW
      }
    ])
  })

  it('returns the leg it stored', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db, xyzAtCycle8Open('seed'))

    const { leg } = expire(db, positionId)

    expect(leg).toEqual({
      id: expect.any(String),
      positionId,
      legRole: 'SHORT_CALL_EXPIRED',
      action: 'EXPIRE',
      instrumentType: 'CALL',
      strike: '112.0000',
      expiration: '2027-07-16',
      contracts: 1,
      premiumPerContract: '0.0000',
      fillPrice: null,
      fillDate: '2027-07-16',
      rollChainId: null,
      fees: '0.0000',
      createdAt: NOW,
      updatedAt: NOW
    })
    expect(getPosition(db, positionId)?.legs.at(-1)?.id).toBe(leg.id)
  })

  it('writes one PMCC_SHORT_EXPIRED snapshot on the expiration with the basis unchanged at $8.50', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db, xyzAtCycle8Open('seed'))

    const { snapshot } = expire(db, positionId)

    const rows = db
      .prepare(
        `SELECT id, trigger_event, date(snapshot_at) AS event_date, basis_per_share,
                total_premium_collected, final_pnl, created_at
         FROM cost_basis_snapshots WHERE position_id = ?`
      )
      .all(positionId)
    expect(rows).toEqual([
      {
        id: snapshot.id,
        trigger_event: 'PMCC_SHORT_EXPIRED',
        event_date: '2027-07-16',
        basis_per_share: '8.5000',
        total_premium_collected: '1400.0000',
        final_pnl: null,
        created_at: NOW
      }
    ])
  })

  it('returns the ledger after the expiry — basis $8.50, effective share cost $93.50', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db, xyzAtCycle8Open('seed'))

    const { ledger } = expire(db, positionId)

    expect(ledger).toMatchObject({ basisPerShare: '8.5000', effectiveShareCost: '93.5000' })
  })

  it('returns what cycle 8 netted: +$2.40 / share, 100% of max, 24 days held', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db, xyzAtCycle8Open('seed'))

    const { cycle } = expire(db, positionId)

    expect(cycle).toEqual({
      number: 8,
      outcome: 'EXPIRED',
      netPerShare: '2.4000',
      netTotal: '240.0000',
      percentOfMax: '100.0000',
      rollCount: 0,
      daysHeld: 24,
      endedOn: '2027-07-16'
    })
  })

  it('reports the position as PMCC_OPEN', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db, xyzAtCycle8Open('seed'))

    const { position } = expire(db, positionId)

    expect(position).toEqual({ id: positionId, phase: 'PMCC_OPEN' })
  })

  it('adds exactly one leg and one snapshot', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db, xyzAtCycle8Open('seed'))
    const before = pmccRowCounts(db, positionId)

    expire(db, positionId)

    expect(pmccRowCounts(db, positionId)).toEqual({
      legs: before.legs + 1,
      snapshots: before.snapshots + 1
    })
  })

  it('leaves only the LEAPS open', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db, xyzAtCycle8Open('seed'))

    expire(db, positionId)

    expect(getPosition(db, positionId)?.pmccOpenLegs).toMatchObject({
      long: { legRole: 'ROLL_TO', strike: '85.0000', expiration: '2028-01-21' },
      short: null
    })
  })

  it('leaves the positions row untouched', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db, xyzAtCycle8Open('seed'))
    const readRow = (): unknown =>
      db.prepare('SELECT * FROM positions WHERE id = ?').get(positionId)
    const before = readRow()

    expire(db, positionId)

    expect(readRow()).toEqual(before)
  })

  it('ends cycle 8 as EXPIRED on the timeline, with no cycle left open', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db, xyzAtCycle8Open('seed'))

    expire(db, positionId)

    const timeline = getPositionDetail(db, positionId, { valuationDate: TODAY }).pmccTimeline
    expect(timeline?.cycles.at(-1)).toMatchObject({
      number: 8,
      status: 'ENDED',
      outcome: 'EXPIRED',
      endedOn: '2027-07-16'
    })
    expect(timeline?.summary.open).toBeNull()
  })

  it('accepts the day after the expiration, still filling on the expiration', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db, xyzAtCycle8Open('seed'))

    const { leg } = expire(db, positionId, '2027-07-17')

    expect(leg.fillDate).toBe('2027-07-16')
  })
})

// ── Rejections ──────────────────────────────────────────────────────────────────

describe('expirePmccShortPosition — rejections write nothing (US-119)', () => {
  it('rejects a PMCC holding only its LEAPS as no_open_short_call', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db, xyzBackgroundWithoutCycle9('seed'))
    const before = pmccRowCounts(db, positionId)

    const err = captureValidationError(() => expire(db, positionId))

    expect(err).toMatchObject({
      field: '__root__',
      code: 'no_open_short_call',
      message: 'This PMCC has no open short call to retire.'
    })
    expect(pmccRowCounts(db, positionId)).toEqual(before)
  })

  it('rejects recording on the expiration day itself as too_early', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db, xyzAtCycle8Open('seed'))
    const before = pmccRowCounts(db, positionId)

    const err = captureValidationError(() => expire(db, positionId, '2027-07-16'))

    expect(err).toMatchObject({
      field: 'expiration',
      code: 'too_early',
      message: 'Cannot record expiration until after the expiration date (2027-07-16)'
    })
    expect(pmccRowCounts(db, positionId)).toEqual(before)
  })

  it('rejects a wheel CC_OPEN position as invalid_phase and leaves its legs as they were', () => {
    const db = makeTestDb()
    const positionId = seedWheelCcOpen(db, NOW)
    const readLegRows = (): unknown =>
      db.prepare('SELECT * FROM legs WHERE position_id = ? ORDER BY rowid').all(positionId)
    const legsBefore = readLegRows()
    const before = pmccRowCounts(db, positionId)

    const err = captureValidationError(() => expire(db, positionId))

    expect(err).toMatchObject({
      field: '__phase__',
      code: 'invalid_phase',
      message: 'Position is not in PMCC_OPEN phase'
    })
    expect(readLegRows()).toEqual(legsBefore)
    expect(pmccRowCounts(db, positionId)).toEqual(before)
  })

  it('rejects an unknown position id as not_found', () => {
    const db = makeTestDb()
    const missing = '00000000-0000-4000-8000-000000000000'

    const err = captureValidationError(() => expire(db, missing))

    expect(err).toMatchObject({
      field: '__root__',
      code: 'not_found',
      message: 'Position not found'
    })
  })
})

// ── Atomicity ───────────────────────────────────────────────────────────────────

describe('expirePmccShortPosition — atomicity (US-119)', () => {
  it('rolls back the leg when the snapshot write throws', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db, xyzAtCycle8Open('seed'))
    const before = pmccRowCounts(db, positionId)
    vi.mocked(appendPmccSnapshot).mockImplementationOnce(() => {
      throw new Error('simulated snapshot failure')
    })

    expect(() => expire(db, positionId)).toThrow('simulated snapshot failure')

    expect(pmccRowCounts(db, positionId)).toEqual(before)
    expect(getPosition(db, positionId)?.pmccOpenLegs?.short).toMatchObject({
      strike: '112.0000',
      expiration: '2027-07-16'
    })
  })
})

// ── Logging ─────────────────────────────────────────────────────────────────────

describe('expirePmccShortPosition — logging (US-119)', () => {
  it('logs pmcc_short_expired at INFO with the cycle number and net', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db, xyzAtCycle8Open('seed'))
    const infoSpy = vi.spyOn(logger, 'info')

    expire(db, positionId)

    expect(infoSpy).toHaveBeenCalledWith(
      {
        positionId,
        ticker: 'XYZ',
        cycleNumber: 8,
        netPerShare: '2.4000',
        netTotal: '240.0000'
      },
      'pmcc_short_expired'
    )
  })

  it('logs pmcc_short_expire_rejected at INFO with the field and code', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db, xyzAtCycle8Open('seed'))
    const infoSpy = vi.spyOn(logger, 'info')

    expect(() => expire(db, positionId, '2027-07-16')).toThrow(ValidationError)

    expect(infoSpy).toHaveBeenCalledWith(
      { positionId, field: 'expiration', code: 'too_early' },
      'pmcc_short_expire_rejected'
    )
  })

  it('logs the payload and both transaction checkpoints at DEBUG', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db, xyzAtCycle8Open('seed'))
    const debugSpy = vi.spyOn(logger, 'debug')

    const { leg, snapshot } = expire(db, positionId)

    expect(debugSpy).toHaveBeenCalledWith(
      { positionId, payload: { positionId }, today: TODAY },
      'pmcc_short_expire_payload'
    )
    expect(debugSpy).toHaveBeenCalledWith(
      { positionId, legId: leg.id, legRole: 'SHORT_CALL_EXPIRED' },
      'pmcc_short_retire_leg_inserted'
    )
    expect(debugSpy).toHaveBeenCalledWith(
      {
        positionId,
        snapshotId: snapshot.id,
        triggerEvent: 'PMCC_SHORT_EXPIRED',
        basisPerShare: '8.5000'
      },
      'pmcc_short_retire_snapshot_appended'
    )
  })
})
