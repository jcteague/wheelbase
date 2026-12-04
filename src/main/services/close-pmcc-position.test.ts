// [US-120] closePmccPosition — records selling a LEAPS-only PMCC's LEAPS to close: one LEAPS_CLOSE
// SELL leg, the position closed in PMCC_CLOSED, and a terminal PMCC_LEAPS_CLOSED snapshot carrying
// the final P&L, all in one transaction.

import { afterEach, describe, expect, it, vi } from 'vitest'
import type Database from 'better-sqlite3'
import { ValidationError } from '../core/lifecycle'
import { logger } from '../logger'
import type { ClosePmccPayload, LegRecord } from '../schemas'
import { makeTestDb } from '../test-utils'
import { closePmccPosition } from './close-pmcc-position'
import { getPosition } from './get-position'
import { loadPmccRollContext } from './pmcc-roll-record'
import { seedPmccPosition } from './test-pmcc-seed'
import {
  makePmccLeg,
  pmccRowCounts,
  seedWheelCcOpen,
  seedXyzPmcc,
  xyzAtCycle8Open,
  xyzBackgroundWithoutCycle9
} from './test-fixtures/pmcc-legs'

vi.mock('./pmcc-roll-record', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./pmcc-roll-record')>()
  return { ...actual, loadPmccRollContext: vi.fn(actual.loadPmccRollContext) }
})

// ── Background ──────────────────────────────────────────────────────────────────
// US-109's XYZ without cycle 9 (plans/us-115/data-model.md § 5): only the $85 · 2028-01-21
// LEAPS (bought 2027-07-09 at $23.50 in the LEAPS roll) is open; cycle 8 expired 2027-07-16.
// 1 contract, basis $8.50 / share ($850.00), short credits $1,400.00. Valued 2027-07-19, the
// AC's sale day.

const TODAY = '2027-07-19'
const SEEDED_AT = new Date('2027-07-16T20:00:00.000Z')
const NOW = '2027-07-19T15:30:00.000Z'

const seedXyz = (
  db: Database.Database,
  legs: LegRecord[] = xyzBackgroundWithoutCycle9('seed')
): string => seedXyzPmcc(db, legs, SEEDED_AT)

/** The Background with every leg at 3 contracts: basis $2,550.00. */
const xyzThreeContracts = (): LegRecord[] =>
  xyzBackgroundWithoutCycle9('seed').map((leg) => ({ ...leg, contracts: 3 }))

/** e2e's `LEAPS_ONLY`: a $95 · 2028-06-16 LEAPS bought 2027-06-01 at $19.80, no short ever sold. */
function seedLeapsOnly(db: Database.Database): string {
  const leaps = makePmccLeg('seed', {
    legRole: 'LEAPS_OPEN',
    action: 'BUY',
    strike: '95.0000',
    expiration: '2028-06-16',
    fillDate: '2027-06-01',
    premiumPerContract: '19.8000'
  })
  return seedPmccPosition(
    db,
    { ticker: 'LNLY', closedDate: null, legs: [leaps] },
    new Date('2027-06-01T20:00:00.000Z')
  ).positionId
}

/** AC: sold to close at $24.10 on 2027-07-19, no fees. */
function sellAt2410(positionId: string): ClosePmccPayload {
  return { positionId, salePricePerShare: 24.1, fillDate: TODAY }
}

function close(
  db: Database.Database,
  positionId: string,
  payload: ClosePmccPayload = sellAt2410(positionId),
  today = TODAY
): ReturnType<typeof closePmccPosition> {
  return closePmccPosition(db, positionId, payload, { today, now: NOW })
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

const readPositionRow = (db: Database.Database, positionId: string): unknown =>
  db
    .prepare('SELECT phase, status, closed_date, updated_at FROM positions WHERE id = ?')
    .get(positionId)

const readCloseLegRows = (db: Database.Database, positionId: string): unknown[] =>
  db
    .prepare(
      `SELECT leg_role, action, instrument_type, strike, expiration, contracts,
              premium_per_contract, fill_price, fill_date, fees, roll_chain_id, created_at
       FROM legs WHERE position_id = ? AND leg_role = 'LEAPS_CLOSE'`
    )
    .all(positionId)

const readTerminalSnapshot = (db: Database.Database, positionId: string): unknown =>
  db
    .prepare(
      `SELECT trigger_event, date(snapshot_at) AS event_date, basis_per_share,
              total_premium_collected, final_pnl, created_at
       FROM cost_basis_snapshots WHERE position_id = ? AND trigger_event = 'PMCC_LEAPS_CLOSED'`
    )
    .get(positionId)

const finalPnlOf = (db: Database.Database, positionId: string): unknown =>
  (
    db
      .prepare(
        `SELECT final_pnl FROM cost_basis_snapshots
         WHERE position_id = ? AND trigger_event = 'PMCC_LEAPS_CLOSED'`
      )
      .get(positionId) as { final_pnl: string } | undefined
  )?.final_pnl

afterEach(() => {
  vi.restoreAllMocks()
})

// ── Happy path ──────────────────────────────────────────────────────────────────

describe('closePmccPosition — sell the LEAPS to close (US-120)', () => {
  it('stores one LEAPS_CLOSE sell leg on the held LEAPS at the sale price', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)

    close(db, positionId)

    expect(readCloseLegRows(db, positionId)).toEqual([
      {
        leg_role: 'LEAPS_CLOSE',
        action: 'SELL',
        instrument_type: 'CALL',
        strike: '85.0000',
        expiration: '2028-01-21',
        contracts: 1,
        premium_per_contract: '24.1000',
        fill_price: '24.1000',
        fill_date: '2027-07-19',
        fees: '0.0000',
        roll_chain_id: null,
        created_at: NOW
      }
    ])
  })

  it('returns the leg it stored', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)

    const { leg } = close(db, positionId)

    expect(leg).toEqual({
      id: expect.any(String),
      positionId,
      legRole: 'LEAPS_CLOSE',
      action: 'SELL',
      instrumentType: 'CALL',
      strike: '85.0000',
      expiration: '2028-01-21',
      contracts: 1,
      premiumPerContract: '24.1000',
      fillPrice: '24.1000',
      fillDate: '2027-07-19',
      rollChainId: null,
      fees: '0.0000',
      createdAt: NOW,
      updatedAt: NOW
    })
    expect(getPosition(db, positionId)?.legs.at(-1)?.id).toBe(leg.id)
  })

  it('closes the position in PMCC_CLOSED on the fill date', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)

    close(db, positionId)

    expect(readPositionRow(db, positionId)).toEqual({
      phase: 'PMCC_CLOSED',
      status: 'CLOSED',
      closed_date: '2027-07-19',
      updated_at: NOW
    })
  })

  it('reports the closed position', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)

    const { position } = close(db, positionId)

    expect(position).toEqual({
      id: positionId,
      ticker: 'XYZ',
      phase: 'PMCC_CLOSED',
      status: 'CLOSED',
      closedDate: '2027-07-19'
    })
  })

  it('appends a PMCC_LEAPS_CLOSED snapshot at the unchanged $8.50 basis with a $1,560.00 final P&L', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)

    const { costBasisSnapshot } = close(db, positionId)

    expect(readTerminalSnapshot(db, positionId)).toEqual({
      trigger_event: 'PMCC_LEAPS_CLOSED',
      event_date: '2027-07-19',
      basis_per_share: '8.5000',
      total_premium_collected: '1400.0000',
      final_pnl: '1560.0000',
      created_at: NOW
    })
    expect(costBasisSnapshot).toMatchObject({
      triggerEvent: 'PMCC_LEAPS_CLOSED',
      basisPerShare: '8.5000',
      finalPnl: '1560.0000'
    })
  })

  it('returns the settlement against the $850.00 basis: proceeds $2,410.00, +183.5294% of basis', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)

    const { settlement } = close(db, positionId)

    expect(settlement).toEqual({
      proceeds: '2410.0000',
      settlementCash: '2410.0000',
      finalPnl: '1560.0000',
      percentOfBasis: '183.5294'
    })
  })

  it('returns the ledger the sale settled against — basis $8.50 / share, $850.00', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)

    const { ledger } = close(db, positionId)

    expect(ledger).toMatchObject({
      basisPerShare: '8.5000',
      basisTotal: '850.0000',
      leapsCostPerShare: '22.5000'
    })
  })

  it('adds exactly one leg and one snapshot', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)
    const before = pmccRowCounts(db, positionId)

    close(db, positionId)

    expect(pmccRowCounts(db, positionId)).toEqual({
      legs: before.legs + 1,
      snapshots: before.snapshots + 1
    })
  })

  it('reads back as closed at the $8.50 basis with the terminal snapshot latest', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)

    close(db, positionId)

    expect(getPosition(db, positionId)).toMatchObject({
      pmccLedger: { basisPerShare: '8.5000' },
      costBasisSnapshot: { triggerEvent: 'PMCC_LEAPS_CLOSED', finalPnl: '1560.0000' }
    })
  })
})

// ── Defaults and rounding ───────────────────────────────────────────────────────

describe('closePmccPosition — defaults and money rounding (US-120)', () => {
  it('defaults the fill date to today and the fees to 0.0000 when both are omitted', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)

    const { leg } = close(db, positionId, { positionId, salePricePerShare: 24.1 }, '2027-07-21')

    expect(leg).toMatchObject({ fillDate: '2027-07-21', fees: '0.0000' })
    expect(readPositionRow(db, positionId)).toMatchObject({ closed_date: '2027-07-21' })
  })

  it('stores a 24.12345 sale as 24.1235 (ROUND_HALF_UP)', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)

    const { leg } = close(db, positionId, {
      ...sellAt2410(positionId),
      salePricePerShare: 24.12345
    })

    expect(leg).toMatchObject({ premiumPerContract: '24.1235', fillPrice: '24.1235' })
  })

  it('stores $0.65 fees as 0.6500 and counts them once in the final P&L — $1,559.35', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)

    const { leg, settlement } = close(db, positionId, { ...sellAt2410(positionId), fees: 0.65 })

    expect(leg.fees).toBe('0.6500')
    expect(settlement).toMatchObject({ settlementCash: '2409.3500', finalPnl: '1559.3500' })
    expect(finalPnlOf(db, positionId)).toBe('1559.3500')
  })
})

// ── Contract scaling and the no-cycle LEAPS ─────────────────────────────────────

describe('closePmccPosition — contracts and a LEAPS with no short call (US-120)', () => {
  it('sells all 3 held contracts: proceeds $7,230.00, final P&L $4,680.00', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db, xyzThreeContracts())

    const { leg, settlement } = close(db, positionId)

    expect(leg.contracts).toBe(3)
    expect(settlement).toMatchObject({ proceeds: '7230.0000', finalPnl: '4680.0000' })
    expect(finalPnlOf(db, positionId)).toBe('4680.0000')
  })

  it('settles a LEAPS that never had a short call against its own $1,980.00 cost — $120.00', () => {
    const db = makeTestDb()
    const positionId = seedLeapsOnly(db)

    const { settlement } = close(
      db,
      positionId,
      { positionId, salePricePerShare: 21, fillDate: '2027-08-13' },
      '2027-08-13'
    )

    expect(settlement).toMatchObject({ proceeds: '2100.0000', finalPnl: '120.0000' })
    expect(finalPnlOf(db, positionId)).toBe('120.0000')
  })

  it('rejects a sale before that LEAPS was bought as before_leaps_open', () => {
    const db = makeTestDb()
    const positionId = seedLeapsOnly(db)
    const before = pmccRowCounts(db, positionId)

    const err = captureValidationError(() =>
      close(
        db,
        positionId,
        { positionId, salePricePerShare: 21, fillDate: '2027-05-31' },
        '2027-08-13'
      )
    )

    expect(err).toMatchObject({
      field: 'fillDate',
      code: 'before_leaps_open',
      message: 'Fill date cannot be before the LEAPS was bought (2027-06-01)'
    })
    expect(pmccRowCounts(db, positionId)).toEqual(before)
  })
})

// ── Rejections ──────────────────────────────────────────────────────────────────

describe('closePmccPosition — rejections write nothing (US-120)', () => {
  it.each<{
    name: string
    change: Partial<ClosePmccPayload>
    field: string
    code: string
    message: string
  }>([
    {
      name: 'a zero sale price',
      change: { salePricePerShare: 0 },
      field: 'salePricePerShare',
      code: 'must_be_positive',
      message: 'Sale price must be greater than zero'
    },
    {
      name: 'negative fees',
      change: { fees: -1 },
      field: 'fees',
      code: 'must_be_non_negative',
      message: 'Fees cannot be negative.'
    },
    {
      name: 'a fill the day before cycle 8 expired',
      change: { fillDate: '2027-07-15' },
      field: 'fillDate',
      code: 'before_short_retired',
      message: 'Fill date cannot be before the last short call was retired (2027-07-16)'
    },
    {
      name: 'a fill after today',
      change: { fillDate: '2027-07-20' },
      field: 'fillDate',
      code: 'cannot_be_future',
      message: 'Fill date cannot be in the future'
    }
  ])('rejects $name with $code', ({ change, field, code, message }) => {
    const db = makeTestDb()
    const positionId = seedXyz(db)
    const before = pmccRowCounts(db, positionId)
    const positionBefore = readPositionRow(db, positionId)

    const err = captureValidationError(() =>
      close(db, positionId, { ...sellAt2410(positionId), ...change })
    )

    expect(err).toMatchObject({ field, code, message })
    expect(pmccRowCounts(db, positionId)).toEqual(before)
    expect(readPositionRow(db, positionId)).toEqual(positionBefore)
  })

  it('refuses to sell the LEAPS under an open short call as short_call_open', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db, xyzAtCycle8Open('seed'))
    const before = pmccRowCounts(db, positionId)
    const positionBefore = readPositionRow(db, positionId)

    const err = captureValidationError(() =>
      close(
        db,
        positionId,
        { positionId, salePricePerShare: 24.1, fillDate: '2027-07-12' },
        '2027-07-12'
      )
    )

    expect(err).toMatchObject({
      field: '__root__',
      code: 'short_call_open',
      message:
        'This PMCC has an open short call — selling the LEAPS would leave it naked. Retire or roll the short call first.'
    })
    expect(pmccRowCounts(db, positionId)).toEqual(before)
    expect(readPositionRow(db, positionId)).toEqual(positionBefore)
  })

  it('rejects closing the same PMCC a second time as invalid_phase', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)
    close(db, positionId)
    const afterFirst = pmccRowCounts(db, positionId)

    const err = captureValidationError(() => close(db, positionId))

    expect(err).toMatchObject({
      field: '__phase__',
      code: 'invalid_phase',
      message: 'Position is not in PMCC_OPEN phase'
    })
    expect(pmccRowCounts(db, positionId)).toEqual(afterFirst)
  })

  it('rejects a wheel CC_OPEN position as invalid_phase', () => {
    const db = makeTestDb()
    const positionId = seedWheelCcOpen(db, NOW)
    const before = pmccRowCounts(db, positionId)

    const err = captureValidationError(() => close(db, positionId))

    expect(err).toMatchObject({
      field: '__phase__',
      code: 'invalid_phase',
      message: 'Position is not in PMCC_OPEN phase'
    })
    expect(pmccRowCounts(db, positionId)).toEqual(before)
  })

  it('rejects an unknown position id as not_found', () => {
    const db = makeTestDb()
    const missing = '00000000-0000-4000-8000-000000000000'

    const err = captureValidationError(() => close(db, missing))

    expect(err).toMatchObject({
      field: '__root__',
      code: 'not_found',
      message: 'Position not found'
    })
  })
})

// ── Atomicity ───────────────────────────────────────────────────────────────────

describe('closePmccPosition — a failed save leaves the position open (US-120)', () => {
  it('rolls back the leg, the phase, the status and the closed date when the snapshot insert aborts', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)
    const before = pmccRowCounts(db, positionId)
    db.exec(`CREATE TRIGGER fail_snapshot BEFORE INSERT ON cost_basis_snapshots
             BEGIN SELECT RAISE(ABORT, 'simulated snapshot failure'); END`)

    expect(() => close(db, positionId)).toThrow('simulated snapshot failure')

    expect(readCloseLegRows(db, positionId)).toEqual([])
    expect(pmccRowCounts(db, positionId)).toEqual(before)
    expect(readPositionRow(db, positionId)).toMatchObject({
      phase: 'PMCC_OPEN',
      status: 'ACTIVE',
      closed_date: null
    })
    expect(getPosition(db, positionId)?.pmccLedger?.basisPerShare).toBe('8.5000')
  })
})

describe('closePmccPosition — a held LEAPS with no ledger (US-120)', () => {
  // get-position derives pmccOpenLegs and pmccLedger from the same current LEAPS, so no real
  // position has one without the other; the guard is defensive and is reached by a stubbed load.
  it('throws before writing anything when the loaded detail has open legs but no ledger', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)
    const before = pmccRowCounts(db, positionId)
    const positionBefore = readPositionRow(db, positionId)
    const context = loadPmccRollContext(db, positionId)
    vi.mocked(loadPmccRollContext).mockReturnValueOnce({
      ...context,
      detail: { ...context.detail, pmccLedger: null }
    })

    expect(() => close(db, positionId)).toThrow(`PMCC position ${positionId} has no LEAPS leg`)

    expect(pmccRowCounts(db, positionId)).toEqual(before)
    expect(readPositionRow(db, positionId)).toEqual(positionBefore)
  })
})

// ── Logging ─────────────────────────────────────────────────────────────────────

describe('closePmccPosition — logging (US-120)', () => {
  it('logs pmcc_position_closed at INFO with the fill date and the final P&L', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)
    const infoSpy = vi.spyOn(logger, 'info')

    close(db, positionId)

    expect(infoSpy).toHaveBeenCalledWith(
      { positionId, ticker: 'XYZ', fillDate: '2027-07-19', finalPnl: '1560.0000' },
      'pmcc_position_closed'
    )
  })

  it('logs pmcc_close_rejected at INFO with the field and code', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db, xyzAtCycle8Open('seed'))
    const infoSpy = vi.spyOn(logger, 'info')

    expect(() =>
      close(
        db,
        positionId,
        { positionId, salePricePerShare: 24.1, fillDate: '2027-07-12' },
        '2027-07-12'
      )
    ).toThrow(ValidationError)

    expect(infoSpy).toHaveBeenCalledWith(
      { positionId, field: '__root__', code: 'short_call_open' },
      'pmcc_close_rejected'
    )
  })

  it('logs the payload, the settlement and each transaction step at DEBUG', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)
    const debugSpy = vi.spyOn(logger, 'debug')
    const payload = sellAt2410(positionId)

    const { leg, costBasisSnapshot } = close(db, positionId, payload)

    expect(debugSpy).toHaveBeenCalledWith(
      { positionId, payload, today: TODAY },
      'pmcc_close_payload'
    )
    expect(debugSpy).toHaveBeenCalledWith(
      {
        positionId,
        basisTotal: '850.0000',
        settlement: {
          proceeds: '2410.0000',
          settlementCash: '2410.0000',
          finalPnl: '1560.0000',
          percentOfBasis: '183.5294'
        }
      },
      'pmcc_close_settled'
    )
    expect(debugSpy).toHaveBeenCalledWith({ positionId, legId: leg.id }, 'pmcc_close_leg_inserted')
    expect(debugSpy).toHaveBeenCalledWith(
      { positionId, phase: 'PMCC_CLOSED', closedDate: '2027-07-19' },
      'pmcc_close_position_closed'
    )
    expect(debugSpy).toHaveBeenCalledWith(
      { positionId, snapshotId: costBasisSnapshot.id, finalPnl: '1560.0000' },
      'pmcc_close_snapshot_appended'
    )
  })
})
