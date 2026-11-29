// [US-119] closePmccShortEarlyPosition — records buying the open short call back early: one
// SHORT_CALL_CLOSE buy leg and one PMCC_SHORT_CLOSED snapshot in one transaction, phase unchanged.

import { afterEach, describe, expect, it, vi } from 'vitest'
import type Database from 'better-sqlite3'
import { ValidationError } from '../core/lifecycle'
import { logger } from '../logger'
import type { ClosePmccShortPayload, LegRecord } from '../schemas'
import { makeTestDb } from '../test-utils'
import { closePmccShortEarlyPosition } from './close-pmcc-short-early-position'
import { getPosition, getPositionDetail } from './get-position'
import { appendPmccSnapshot } from './pmcc-ledger'
import {
  pmccRowCounts,
  seedWheelCcOpen,
  seedXyzPmcc,
  xyzAtCycle5Open,
  xyzBackgroundWithoutCycle9
} from './test-fixtures/pmcc-legs'

vi.mock('./pmcc-ledger', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./pmcc-ledger')>()
  return { ...actual, appendPmccSnapshot: vi.fn(actual.appendPmccSnapshot) }
})

// ── Background ──────────────────────────────────────────────────────────────────
// `atCycle5Open` (data-model.md § 9): US-109's XYZ cut after cycle 5's sale. The $114 ·
// 2027-04-16 call, sold 2027-03-15 at $2.20, is open against the $80 · 2027-09-17 LEAPS; 1
// contract, basis $16.35 / share. Valued 2027-04-02, the AC's buyback day.

const TODAY = '2027-04-02'
const SEEDED_AT = new Date('2027-03-15T20:00:00.000Z')
const NOW = '2027-04-02T15:30:00.000Z'

const seedXyz = (db: Database.Database, legs: LegRecord[]): string =>
  seedXyzPmcc(db, legs, SEEDED_AT)

/** AC: bought back at $0.55 on 2027-04-02, no fees. */
function buyBack(positionId: string): ClosePmccShortPayload {
  return { positionId, costToClosePerContract: 0.55, fillDate: TODAY }
}

function close(
  db: Database.Database,
  positionId: string,
  payload: ClosePmccShortPayload = buyBack(positionId),
  today = TODAY
): ReturnType<typeof closePmccShortEarlyPosition> {
  return closePmccShortEarlyPosition(db, positionId, payload, { today, now: NOW })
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

describe('closePmccShortEarlyPosition — buy the short call back early (US-119)', () => {
  it('stores one SHORT_CALL_CLOSE buy leg at the cost to close on the fill date', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db, xyzAtCycle5Open('seed'))

    close(db, positionId)

    const rows = db
      .prepare(
        `SELECT leg_role, action, instrument_type, strike, expiration, contracts,
                premium_per_contract, fill_price, fill_date, fees, roll_chain_id, created_at
         FROM legs WHERE position_id = ? AND leg_role = 'SHORT_CALL_CLOSE'`
      )
      .all(positionId)
    expect(rows).toEqual([
      {
        leg_role: 'SHORT_CALL_CLOSE',
        action: 'BUY',
        instrument_type: 'CALL',
        strike: '114.0000',
        expiration: '2027-04-16',
        contracts: 1,
        premium_per_contract: '0.5500',
        fill_price: '0.5500',
        fill_date: '2027-04-02',
        fees: '0.0000',
        roll_chain_id: null,
        created_at: NOW
      }
    ])
  })

  it('returns the leg it stored', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db, xyzAtCycle5Open('seed'))

    const { leg } = close(db, positionId)

    expect(leg).toEqual({
      id: expect.any(String),
      positionId,
      legRole: 'SHORT_CALL_CLOSE',
      action: 'BUY',
      instrumentType: 'CALL',
      strike: '114.0000',
      expiration: '2027-04-16',
      contracts: 1,
      premiumPerContract: '0.5500',
      fillPrice: '0.5500',
      fillDate: '2027-04-02',
      rollChainId: null,
      fees: '0.0000',
      createdAt: NOW,
      updatedAt: NOW
    })
    expect(getPosition(db, positionId)?.legs.at(-1)?.id).toBe(leg.id)
  })

  it('writes one PMCC_SHORT_CLOSED snapshot on the fill date with the basis raised to $16.90', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db, xyzAtCycle5Open('seed'))

    const { snapshot } = close(db, positionId)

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
        trigger_event: 'PMCC_SHORT_CLOSED',
        event_date: '2027-04-02',
        basis_per_share: '16.9000',
        total_premium_collected: '810.0000',
        final_pnl: null,
        created_at: NOW
      }
    ])
  })

  it('returns the ledger after the buyback — basis $16.90, effective share cost $96.90', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db, xyzAtCycle5Open('seed'))

    const { ledger } = close(db, positionId)

    expect(ledger).toMatchObject({ basisPerShare: '16.9000', effectiveShareCost: '96.9000' })
  })

  it('returns what cycle 5 netted: +$1.65 / share, 75% of max, 18 days held', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db, xyzAtCycle5Open('seed'))

    const { cycle } = close(db, positionId)

    expect(cycle).toEqual({
      number: 5,
      outcome: 'CLOSED',
      netPerShare: '1.6500',
      netTotal: '165.0000',
      percentOfMax: '75.0000',
      rollCount: 0,
      daysHeld: 18,
      endedOn: '2027-04-02'
    })
  })

  it('accepts a buyback above the credit as a losing cycle with no percentage', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db, xyzAtCycle5Open('seed'))

    const { cycle, ledger } = close(db, positionId, {
      ...buyBack(positionId),
      costToClosePerContract: 3.1
    })

    expect(cycle).toMatchObject({
      netPerShare: '-0.9000',
      netTotal: '-90.0000',
      percentOfMax: null
    })
    expect(ledger.basisPerShare).toBe('19.4500')
  })

  it('defaults the fill date to today when fillDate is omitted', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db, xyzAtCycle5Open('seed'))

    const { leg, cycle } = close(
      db,
      positionId,
      { positionId, costToClosePerContract: 0.55 },
      '2027-04-05'
    )

    expect(leg.fillDate).toBe('2027-04-05')
    expect(cycle?.daysHeld).toBe(21)
  })

  it('stores $1.00 fees as 1.0000 and adds a cent to the basis — $16.91', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db, xyzAtCycle5Open('seed'))

    const { leg, ledger, cycle } = close(db, positionId, { ...buyBack(positionId), fees: 1 })

    expect(leg.fees).toBe('1.0000')
    expect(ledger.basisPerShare).toBe('16.9100')
    expect(cycle).toMatchObject({ netPerShare: '1.6400', netTotal: '164.0000' })
  })

  it('reports the position as PMCC_OPEN', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db, xyzAtCycle5Open('seed'))

    const { position } = close(db, positionId)

    expect(position).toEqual({ id: positionId, phase: 'PMCC_OPEN' })
  })

  it('adds exactly one leg and one snapshot', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db, xyzAtCycle5Open('seed'))
    const before = pmccRowCounts(db, positionId)

    close(db, positionId)

    expect(pmccRowCounts(db, positionId)).toEqual({
      legs: before.legs + 1,
      snapshots: before.snapshots + 1
    })
  })

  it('leaves only the LEAPS open', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db, xyzAtCycle5Open('seed'))

    close(db, positionId)

    expect(getPosition(db, positionId)?.pmccOpenLegs).toMatchObject({
      long: { legRole: 'LEAPS_OPEN', strike: '80.0000', expiration: '2027-09-17' },
      short: null
    })
  })

  it('leaves the positions row untouched', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db, xyzAtCycle5Open('seed'))
    const readRow = (): unknown =>
      db.prepare('SELECT * FROM positions WHERE id = ?').get(positionId)
    const before = readRow()

    close(db, positionId)

    expect(readRow()).toEqual(before)
  })

  it('ends cycle 5 as CLOSED on the timeline, with no cycle left open', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db, xyzAtCycle5Open('seed'))

    close(db, positionId)

    const timeline = getPositionDetail(db, positionId, { valuationDate: TODAY }).pmccTimeline
    expect(timeline?.cycles.at(-1)).toMatchObject({
      number: 5,
      status: 'ENDED',
      outcome: 'CLOSED',
      endedOn: '2027-04-02'
    })
    expect(timeline?.summary.open).toBeNull()
  })
})

// ── Rejections ──────────────────────────────────────────────────────────────────

describe('closePmccShortEarlyPosition — rejections write nothing (US-119)', () => {
  it.each<{
    name: string
    change: Partial<ClosePmccShortPayload>
    field: string
    code: string
    message: string
  }>([
    {
      name: 'a zero cost to close',
      change: { costToClosePerContract: 0 },
      field: 'costToClosePerContract',
      code: 'must_be_positive',
      message: 'Cost to close must be greater than zero'
    },
    {
      name: 'a negative cost to close',
      change: { costToClosePerContract: -0.5 },
      field: 'costToClosePerContract',
      code: 'must_be_positive',
      message: 'Cost to close must be greater than zero'
    },
    {
      name: 'negative fees',
      change: { fees: -1 },
      field: 'fees',
      code: 'must_be_non_negative',
      message: 'Fees cannot be negative.'
    },
    {
      name: 'a fill the day before the short was sold',
      change: { fillDate: '2027-03-14' },
      field: 'fillDate',
      code: 'close_date_before_open',
      message: 'Fill date cannot be before the short call was sold (2027-03-15)'
    },
    {
      name: 'a fill the day after the expiration',
      change: { fillDate: '2027-04-17' },
      field: 'fillDate',
      code: 'close_date_after_expiration',
      message: 'Fill date cannot be after the expiration (2027-04-16)'
    },
    {
      name: 'a fill after today',
      change: { fillDate: '2027-04-03' },
      field: 'fillDate',
      code: 'cannot_be_future',
      message: 'Fill date cannot be in the future'
    }
  ])('rejects $name with $code', ({ change, field, code, message }) => {
    const db = makeTestDb()
    const positionId = seedXyz(db, xyzAtCycle5Open('seed'))
    const before = pmccRowCounts(db, positionId)

    const err = captureValidationError(() =>
      close(db, positionId, { ...buyBack(positionId), ...change })
    )

    expect(err).toMatchObject({ field, code, message })
    expect(pmccRowCounts(db, positionId)).toEqual(before)
  })

  it('rejects a PMCC holding only its LEAPS as no_open_short_call', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db, xyzBackgroundWithoutCycle9('seed'))
    const before = pmccRowCounts(db, positionId)

    const err = captureValidationError(() =>
      close(db, positionId, { positionId, costToClosePerContract: 0.55 }, '2027-07-19')
    )

    expect(err).toMatchObject({
      field: '__root__',
      code: 'no_open_short_call',
      message: 'This PMCC has no open short call to retire.'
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

    const err = captureValidationError(() => close(db, positionId, buyBack(positionId)))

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

    const err = captureValidationError(() => close(db, missing, buyBack(missing)))

    expect(err).toMatchObject({
      field: '__root__',
      code: 'not_found',
      message: 'Position not found'
    })
  })
})

// ── Atomicity ───────────────────────────────────────────────────────────────────

describe('closePmccShortEarlyPosition — atomicity (US-119)', () => {
  it('rolls back the leg when the snapshot write throws', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db, xyzAtCycle5Open('seed'))
    const before = pmccRowCounts(db, positionId)
    vi.mocked(appendPmccSnapshot).mockImplementationOnce(() => {
      throw new Error('simulated snapshot failure')
    })

    expect(() => close(db, positionId)).toThrow('simulated snapshot failure')

    expect(pmccRowCounts(db, positionId)).toEqual(before)
    expect(getPosition(db, positionId)?.pmccOpenLegs?.short).toMatchObject({
      strike: '114.0000',
      expiration: '2027-04-16'
    })
  })
})

// ── Logging ─────────────────────────────────────────────────────────────────────

describe('closePmccShortEarlyPosition — logging (US-119)', () => {
  it('logs pmcc_short_closed_early at INFO with the cost, cycle net and share of max', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db, xyzAtCycle5Open('seed'))
    const infoSpy = vi.spyOn(logger, 'info')

    close(db, positionId)

    expect(infoSpy).toHaveBeenCalledWith(
      {
        positionId,
        ticker: 'XYZ',
        cycleNumber: 5,
        costToClosePerShare: '0.5500',
        netPerShare: '1.6500',
        netTotal: '165.0000',
        percentOfMax: '75.0000'
      },
      'pmcc_short_closed_early'
    )
  })

  it('logs pmcc_short_close_rejected at INFO with the field and code', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db, xyzAtCycle5Open('seed'))
    const infoSpy = vi.spyOn(logger, 'info')

    expect(() =>
      close(db, positionId, { ...buyBack(positionId), costToClosePerContract: 0 })
    ).toThrow(ValidationError)

    expect(infoSpy).toHaveBeenCalledWith(
      { positionId, field: 'costToClosePerContract', code: 'must_be_positive' },
      'pmcc_short_close_rejected'
    )
  })

  it('logs the payload, the computed net and both transaction checkpoints at DEBUG', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db, xyzAtCycle5Open('seed'))
    const debugSpy = vi.spyOn(logger, 'debug')
    const payload = buyBack(positionId)

    const { leg, snapshot } = close(db, positionId, payload)

    expect(debugSpy).toHaveBeenCalledWith(
      { positionId, payload, today: TODAY },
      'pmcc_short_close_payload'
    )
    expect(debugSpy).toHaveBeenCalledWith(
      { positionId, cycle: expect.objectContaining({ number: 5, netPerShare: '1.6500' }) },
      'pmcc_short_close_computed_net'
    )
    expect(debugSpy).toHaveBeenCalledWith(
      { positionId, legId: leg.id, legRole: 'SHORT_CALL_CLOSE' },
      'pmcc_short_retire_leg_inserted'
    )
    expect(debugSpy).toHaveBeenCalledWith(
      {
        positionId,
        snapshotId: snapshot.id,
        triggerEvent: 'PMCC_SHORT_CLOSED',
        basisPerShare: '16.9000'
      },
      'pmcc_short_retire_snapshot_appended'
    )
  })
})
