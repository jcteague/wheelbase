// [US-111] assignPmccShortPosition — records how the trader settled the assignment of a PMCC's
// open short call, in one transaction: the SHORT_CALL_ASSIGNED leg, the settlement's legs, and
// either the position closed with a terminal snapshot (exercise, sell and cover) or kept open with
// no short and a basis raised by the cover (cover and keep).

import { afterEach, describe, expect, it, vi } from 'vitest'
import type Database from 'better-sqlite3'
import Decimal from 'decimal.js'
import fc from 'fast-check'
import { assignPmccShort, ValidationError } from '../core/lifecycle'
import { nonNegativeMoney, positiveMoney } from '../core/test-fixtures/arbitraries'
import { logger } from '../logger'
import type { AssignPmccShortPayload, LegRecord } from '../schemas'
import { makeTestDb } from '../test-utils'
import { assignPmccShortPosition } from './assign-pmcc-short-position'
import { getPosition } from './get-position'
import { currentShortCallLeg, isPmccBasisLeg, legContribution, pmccOpenLegs } from './pmcc-ledger'
import { readLegs } from './leg-rows'
import { loadPmccRollContext } from './pmcc-roll-record'
import {
  pmccRowCounts,
  seedWheelCcOpen,
  seedXyzPmcc,
  xyzBackground,
  xyzBackgroundWithoutCycle9
} from './test-fixtures/pmcc-legs'

vi.mock('../core/lifecycle', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../core/lifecycle')>()
  return { ...actual, assignPmccShort: vi.fn(actual.assignPmccShort) }
})

vi.mock('./pmcc-roll-record', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./pmcc-roll-record')>()
  return { ...actual, loadPmccRollContext: vi.fn(actual.loadPmccRollContext) }
})

// ── Background ──────────────────────────────────────────────────────────────────
// plans/us-111/data-model.md § 7: the XYZ Background, 1 contract each side. The $85 · 2028-01-21
// LEAPS is open with cycle 9's $118 · 2027-08-20 call sold 2027-07-23 at $1.95 against it.
// Basis $6.55 / share ($655.00), short credits $1,595.00. Today 2027-08-24: the short expired
// on 2027-08-20 and its outcome is unrecorded.

const TODAY = '2027-08-24'
const SEEDED_AT = new Date('2027-07-23T20:00:00.000Z')
const NOW = '2027-08-24T15:30:00.000Z'

const seedXyz = (db: Database.Database, legs: LegRecord[] = xyzBackground('seed')): string =>
  seedXyzPmcc(db, legs, SEEDED_AT)

/** The Background with cycle 9 sold at 2 contracts against the 1 LEAPS contract. */
const xyzTwoShortContracts = (): LegRecord[] =>
  xyzBackground('seed').map((leg, index, legs) =>
    index === legs.length - 1 ? { ...leg, contracts: 2 } : leg
  )

type PayloadFor<S extends AssignPmccShortPayload['settlement']> = Extract<
  AssignPmccShortPayload,
  { settlement: S }
>

const exercise = (positionId: string): PayloadFor<'EXERCISE'> => ({
  positionId,
  settlement: 'EXERCISE',
  assignmentDate: '2027-08-20'
})

/** AC: LEAPS sold at $37.20 and shares bought at $121.40 on 2027-08-23. */
const sellAndCover = (positionId: string): PayloadFor<'SELL_AND_COVER'> => ({
  positionId,
  settlement: 'SELL_AND_COVER',
  assignmentDate: '2027-08-20',
  settlementDate: '2027-08-23',
  salePricePerShare: 37.2,
  sharePricePerShare: 121.4
})

/** AC: shares bought at $121.40 on 2027-08-23, LEAPS kept. */
const coverAndKeep = (positionId: string): PayloadFor<'COVER_AND_KEEP'> => ({
  positionId,
  settlement: 'COVER_AND_KEEP',
  assignmentDate: '2027-08-20',
  settlementDate: '2027-08-23',
  sharePricePerShare: 121.4
})

const EVERY_SETTLEMENT = [
  { name: 'EXERCISE', payload: exercise },
  { name: 'SELL_AND_COVER', payload: sellAndCover },
  { name: 'COVER_AND_KEEP', payload: coverAndKeep }
] as const

function assign(
  db: Database.Database,
  payload: AssignPmccShortPayload,
  today = TODAY
): ReturnType<typeof assignPmccShortPosition> {
  return assignPmccShortPosition(db, payload.positionId, payload, { today, now: NOW })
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

/** The legs written after the seed (stamped NOW), in insertion order. */
const readNewLegRows = (db: Database.Database, positionId: string): unknown[] =>
  db
    .prepare(
      `SELECT leg_role, action, instrument_type, strike, expiration, contracts,
              premium_per_contract, fill_price, fill_date, fees, roll_chain_id
       FROM legs WHERE position_id = ? AND created_at = ? ORDER BY rowid`
    )
    .all(positionId, NOW)

const readSnapshotRows = (db: Database.Database, positionId: string): unknown[] =>
  db
    .prepare(
      `SELECT trigger_event, date(snapshot_at) AS event_date, basis_per_share,
              total_premium_collected, final_pnl, created_at
       FROM cost_basis_snapshots WHERE position_id = ? ORDER BY rowid`
    )
    .all(positionId)

const ASSIGNED_ROW = {
  leg_role: 'SHORT_CALL_ASSIGNED',
  action: 'ASSIGN',
  instrument_type: 'CALL',
  strike: '118.0000',
  expiration: '2027-08-20',
  contracts: 1,
  premium_per_contract: '0.0000',
  fill_price: '118.0000',
  fill_date: '2027-08-20',
  fees: '0.0000',
  roll_chain_id: null
}

const COVER_ROW = {
  leg_role: 'ASSIGNMENT_COVER',
  action: 'BUY',
  instrument_type: 'STOCK',
  strike: '118.0000',
  expiration: '2027-08-20',
  contracts: 1,
  premium_per_contract: '0.0000',
  fill_price: '121.4000',
  fill_date: '2027-08-23',
  fees: '0.0000',
  roll_chain_id: null
}

afterEach(() => {
  vi.restoreAllMocks()
})

// ── Exercise ────────────────────────────────────────────────────────────────────

describe('assignPmccShortPosition — exercise the LEAPS to deliver (US-111)', () => {
  it('writes the assigned short and the exercised LEAPS, both on 2027-08-20', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)

    assign(db, exercise(positionId))

    expect(readNewLegRows(db, positionId)).toEqual([
      ASSIGNED_ROW,
      {
        leg_role: 'LEAPS_EXERCISED',
        action: 'EXERCISE',
        instrument_type: 'CALL',
        strike: '85.0000',
        expiration: '2028-01-21',
        contracts: 1,
        premium_per_contract: '0.0000',
        fill_price: '85.0000',
        fill_date: '2027-08-20',
        fees: '0.0000',
        roll_chain_id: null
      }
    ])
  })

  it('closes the position in PMCC_CLOSED on the assignment date', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)

    const { position } = assign(db, exercise(positionId))

    expect(readPositionRow(db, positionId)).toEqual({
      phase: 'PMCC_CLOSED',
      status: 'CLOSED',
      closed_date: '2027-08-20',
      updated_at: NOW
    })
    expect(position).toEqual({
      id: positionId,
      ticker: 'XYZ',
      phase: 'PMCC_CLOSED',
      status: 'CLOSED',
      closedDate: '2027-08-20'
    })
  })

  it('appends one PMCC_ASSIGNMENT_CLOSED snapshot at the unchanged $6.55 basis with a $2,645.00 final P&L', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)

    const { costBasisSnapshot } = assign(db, exercise(positionId))

    expect(readSnapshotRows(db, positionId)).toEqual([
      {
        trigger_event: 'PMCC_ASSIGNMENT_CLOSED',
        event_date: '2027-08-20',
        basis_per_share: '6.5500',
        total_premium_collected: '1595.0000',
        final_pnl: '2645.0000',
        created_at: NOW
      }
    ])
    expect(costBasisSnapshot).toMatchObject({
      triggerEvent: 'PMCC_ASSIGNMENT_CLOSED',
      basisPerShare: '6.5500',
      finalPnl: '2645.0000'
    })
  })

  it('returns the exercise figures against the $655.00 basis, with no extrinsic (no quote)', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)

    const result = assign(db, exercise(positionId))

    expect(result.settlement).toBe('EXERCISE')
    expect(result.figures).toEqual({
      settlement: 'EXERCISE',
      exerciseCost: '8500.0000',
      deliveryCash: '11800.0000',
      fees: '0.0000',
      settlementCash: '3300.0000',
      realizedPnl: '2645.0000',
      extrinsicForfeited: null
    })
    expect(result.ledger).toMatchObject({ basisPerShare: '6.5500', basisTotal: '655.0000' })
  })

  it('returns the legs it stored: the assigned short and one settlement leg', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)

    const { assignedLeg, settlementLegs } = assign(db, exercise(positionId))

    expect(assignedLeg).toEqual({
      id: expect.any(String),
      positionId,
      legRole: 'SHORT_CALL_ASSIGNED',
      action: 'ASSIGN',
      instrumentType: 'CALL',
      strike: '118.0000',
      expiration: '2027-08-20',
      contracts: 1,
      premiumPerContract: '0.0000',
      fillPrice: '118.0000',
      fillDate: '2027-08-20',
      rollChainId: null,
      fees: '0.0000',
      createdAt: NOW,
      updatedAt: NOW
    })
    expect(settlementLegs.map((leg) => [leg.legRole, leg.action])).toEqual([
      ['LEAPS_EXERCISED', 'EXERCISE']
    ])
    const storedIds = readLegs(db, positionId).map((leg) => leg.id)
    expect(storedIds).toEqual(
      expect.arrayContaining([assignedLeg.id, ...settlementLegs.map((leg) => leg.id)])
    )
  })

  it('adds exactly two legs and one snapshot', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)
    const before = pmccRowCounts(db, positionId)

    assign(db, exercise(positionId))

    expect(pmccRowCounts(db, positionId)).toEqual({
      legs: before.legs + 2,
      snapshots: before.snapshots + 1
    })
  })

  it('records the LEAPS fees on the exercised leg and counts them in the final P&L', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)

    const { settlementLegs, figures, costBasisSnapshot } = assign(db, {
      ...exercise(positionId),
      leapsFees: 0.65
    })

    expect(settlementLegs[0].fees).toBe('0.6500')
    expect(figures).toMatchObject({ settlementCash: '3299.3500', realizedPnl: '2644.3500' })
    expect(costBasisSnapshot.finalPnl).toBe('2644.3500')
  })
})

// ── Sell and cover ──────────────────────────────────────────────────────────────

describe('assignPmccShortPosition — sell the LEAPS and buy shares to deliver (US-111)', () => {
  it('writes the assigned short, the LEAPS sale and the share purchase', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)

    assign(db, sellAndCover(positionId))

    expect(readNewLegRows(db, positionId)).toEqual([
      ASSIGNED_ROW,
      {
        leg_role: 'LEAPS_CLOSE',
        action: 'SELL',
        instrument_type: 'CALL',
        strike: '85.0000',
        expiration: '2028-01-21',
        contracts: 1,
        premium_per_contract: '37.2000',
        fill_price: '37.2000',
        fill_date: '2027-08-23',
        fees: '0.0000',
        roll_chain_id: null
      },
      COVER_ROW
    ])
  })

  it('closes the position on the settlement date', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)

    const { position } = assign(db, sellAndCover(positionId))

    expect(readPositionRow(db, positionId)).toEqual({
      phase: 'PMCC_CLOSED',
      status: 'CLOSED',
      closed_date: '2027-08-23',
      updated_at: NOW
    })
    expect(position).toMatchObject({ phase: 'PMCC_CLOSED', closedDate: '2027-08-23' })
  })

  it('settles at a $2,725.00 final P&L — the sale, not the exercise', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)

    const { figures, costBasisSnapshot } = assign(db, sellAndCover(positionId))

    expect(readSnapshotRows(db, positionId)).toEqual([
      {
        trigger_event: 'PMCC_ASSIGNMENT_CLOSED',
        event_date: '2027-08-23',
        basis_per_share: '6.5500',
        total_premium_collected: '1595.0000',
        final_pnl: '2725.0000',
        created_at: NOW
      }
    ])
    expect(costBasisSnapshot.finalPnl).toBe('2725.0000')
    expect(costBasisSnapshot.finalPnl).not.toBe('2645.0000')
    expect(figures).toEqual({
      settlement: 'SELL_AND_COVER',
      saleProceeds: '3720.0000',
      shareCost: '12140.0000',
      deliveryCash: '11800.0000',
      fees: '0.0000',
      settlementCash: '3380.0000',
      realizedPnl: '2725.0000',
      extrinsicCaptured: '80.0000'
    })
  })

  it('records the LEAPS fee and the share fee on their own legs — $2,723.35', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)

    const { settlementLegs, costBasisSnapshot } = assign(db, {
      ...sellAndCover(positionId),
      leapsFees: 0.65,
      shareFees: 1
    })

    expect(settlementLegs.map((leg) => [leg.legRole, leg.fees])).toEqual([
      ['LEAPS_CLOSE', '0.6500'],
      ['ASSIGNMENT_COVER', '1.0000']
    ])
    expect(costBasisSnapshot.finalPnl).toBe('2723.3500')
  })
})

// ── Cover and keep ──────────────────────────────────────────────────────────────

describe('assignPmccShortPosition — buy shares to deliver and keep the LEAPS (US-111)', () => {
  it('writes the assigned short carrying the $3.40 cover debit, then the share purchase', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)

    assign(db, coverAndKeep(positionId))

    expect(readNewLegRows(db, positionId)).toEqual([
      { ...ASSIGNED_ROW, action: 'BUY', premium_per_contract: '3.4000' },
      COVER_ROW
    ])
  })

  it('leaves the positions row untouched: PMCC_OPEN, ACTIVE, no closed date', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)
    const before = readPositionRow(db, positionId)

    const { position } = assign(db, coverAndKeep(positionId))

    expect(readPositionRow(db, positionId)).toEqual(before)
    expect(readPositionRow(db, positionId)).toMatchObject({
      phase: 'PMCC_OPEN',
      status: 'ACTIVE',
      closed_date: null
    })
    expect(position).toEqual({
      id: positionId,
      ticker: 'XYZ',
      phase: 'PMCC_OPEN',
      status: 'ACTIVE',
      closedDate: null
    })
  })

  it('appends one PMCC_SHORT_ASSIGNED snapshot at the $9.95 basis after the cover, with no final P&L', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)

    const { costBasisSnapshot } = assign(db, coverAndKeep(positionId))

    expect(readSnapshotRows(db, positionId)).toEqual([
      {
        trigger_event: 'PMCC_SHORT_ASSIGNED',
        event_date: '2027-08-23',
        basis_per_share: '9.9500',
        total_premium_collected: '1255.0000',
        final_pnl: null,
        created_at: NOW
      }
    ])
    expect(costBasisSnapshot).toMatchObject({
      triggerEvent: 'PMCC_SHORT_ASSIGNED',
      basisPerShare: '9.9500',
      finalPnl: null
    })
  })

  it('clears the short: only the LEAPS is open afterwards', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)

    assign(db, coverAndKeep(positionId))

    const legs = readLegs(db, positionId)
    expect(pmccOpenLegs(legs)?.short).toBeNull()
    expect(pmccOpenLegs(legs)?.long).toMatchObject({ strike: '85.0000' })
  })

  it('returns the cover figures and the ledger before ($6.55) and after ($9.95)', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)

    const result = assign(db, coverAndKeep(positionId))

    expect(result.settlement).toBe('COVER_AND_KEEP')
    expect(result.figures).toMatchObject({
      settlement: 'COVER_AND_KEEP',
      shareCost: '12140.0000',
      deliveryCash: '11800.0000',
      coverCost: '340.0000',
      coverPerShare: '3.4000'
    })
    if (result.settlement !== 'COVER_AND_KEEP') throw new Error('expected cover and keep')
    expect(result.ledgerBefore).toMatchObject({ basisPerShare: '6.5500' })
    expect(result.ledger).toMatchObject({
      basisPerShare: '9.9500',
      basisTotal: '995.0000',
      effectiveShareCost: '94.9500'
    })
    expect(result.assignedLeg).toMatchObject({ action: 'BUY', premiumPerContract: '3.4000' })
    expect(result.settlementLegs.map((leg) => leg.legRole)).toEqual(['ASSIGNMENT_COVER'])
  })

  it('puts the $1.00 share fee on the assigned leg, not the STOCK leg — basis $9.96', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)

    const { assignedLeg, settlementLegs, costBasisSnapshot } = assign(db, {
      ...coverAndKeep(positionId),
      shareFees: 1
    })

    expect(assignedLeg.fees).toBe('1.0000')
    expect(settlementLegs[0].fees).toBe('0.0000')
    expect(costBasisSnapshot.basisPerShare).toBe('9.9600')
  })

  it('records a cover below the strike as a SELL credit of $0.50 — basis $6.05', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)

    const { assignedLeg, costBasisSnapshot } = assign(db, {
      ...coverAndKeep(positionId),
      sharePricePerShare: 117.5
    })

    expect(assignedLeg).toMatchObject({ action: 'SELL', premiumPerContract: '0.5000' })
    expect(costBasisSnapshot.basisPerShare).toBe('6.0500')
  })

  it('records a cover at the strike as an ASSIGN at 0 — basis unchanged', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)

    const { assignedLeg, costBasisSnapshot } = assign(db, {
      ...coverAndKeep(positionId),
      sharePricePerShare: 118
    })

    expect(assignedLeg).toMatchObject({ action: 'ASSIGN', premiumPerContract: '0.0000' })
    expect(costBasisSnapshot.basisPerShare).toBe('6.5500')
  })

  it('stores the assigned leg so the ledger reads exactly the cover the engine settled', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)

    const result = assign(db, coverAndKeep(positionId))
    if (result.settlement !== 'COVER_AND_KEEP') throw new Error('expected cover and keep')

    const { assignedLeg } = result
    if (!isPmccBasisLeg(assignedLeg)) throw new Error('expected a basis leg')
    expect(legContribution(assignedLeg)).toEqual(result.figures.contribution)
  })

  it('agrees with the engine and the ledger for any share price and fee (property)', () => {
    const db = makeTestDb()
    fc.assert(
      fc.property(positiveMoney(200), nonNegativeMoney(5), (sharePrice, shareFees) => {
        const positionId = seedXyz(db)
        const result = assign(db, {
          ...coverAndKeep(positionId),
          sharePricePerShare: Number(sharePrice),
          shareFees: Number(shareFees)
        })
        if (result.settlement !== 'COVER_AND_KEEP') return false
        const { assignedLeg } = result
        if (!isPmccBasisLeg(assignedLeg)) return false
        expect(legContribution(assignedLeg)).toEqual(result.figures.contribution)
        // Independent formula: $655.00 + (share price − $118) × 100 + the share fee, per 100 shares.
        const basisTotal = new Decimal(655)
          .plus(new Decimal(sharePrice).minus(118).times(100))
          .plus(shareFees)
        expect(result.costBasisSnapshot.basisPerShare).toBe(
          basisTotal.dividedBy(100).toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toFixed(4)
        )
        return true
      }),
      { numRuns: 30 }
    )
  })
})

// ── Defaults and dates ──────────────────────────────────────────────────────────

describe('assignPmccShortPosition — defaults and dates (US-111)', () => {
  it('defaults the assignment to the short expiration once it has passed, and settlement to the assignment', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)

    const { assignedLeg, settlementLegs, position } = assign(db, {
      positionId,
      settlement: 'SELL_AND_COVER',
      salePricePerShare: 37.2,
      sharePricePerShare: 121.4
    })

    expect(assignedLeg.fillDate).toBe('2027-08-20')
    expect(settlementLegs.map((leg) => leg.fillDate)).toEqual(['2027-08-20', '2027-08-20'])
    expect(position.closedDate).toBe('2027-08-20')
  })

  it('defaults the assignment to today while the short has not yet expired', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)

    const { assignedLeg, position } = assign(
      db,
      { positionId, settlement: 'EXERCISE' },
      '2027-08-15'
    )

    expect(assignedLeg.fillDate).toBe('2027-08-15')
    expect(position.closedDate).toBe('2027-08-15')
  })

  it('defaults every fee to 0.0000', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)

    const { assignedLeg, settlementLegs } = assign(db, sellAndCover(positionId))

    expect([assignedLeg, ...settlementLegs].map((leg) => leg.fees)).toEqual([
      '0.0000',
      '0.0000',
      '0.0000'
    ])
  })

  it('stores a 121.40005 share price as 121.4001 (ROUND_HALF_UP)', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)

    const { settlementLegs } = assign(db, {
      ...coverAndKeep(positionId),
      sharePricePerShare: 121.40005
    })

    expect(settlementLegs[0].fillPrice).toBe('121.4001')
  })

  it('accepts an early assignment on 2027-08-11 and closes on that day', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)

    const { assignedLeg, position } = assign(db, {
      ...exercise(positionId),
      assignmentDate: '2027-08-11'
    })

    expect(assignedLeg.fillDate).toBe('2027-08-11')
    expect(readPositionRow(db, positionId)).toMatchObject({
      phase: 'PMCC_CLOSED',
      closed_date: '2027-08-11'
    })
    expect(position.closedDate).toBe('2027-08-11')
  })

  it('accepts a short that expired on 2027-08-20 with no outcome recorded', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)
    expect(currentShortCallLeg(readLegs(db, positionId))).not.toBeNull()

    const { position } = assign(db, exercise(positionId), '2027-08-24')

    expect(position.phase).toBe('PMCC_CLOSED')
    expect(currentShortCallLeg(readLegs(db, positionId))).toBeNull()
  })
})

// ── Rejections ──────────────────────────────────────────────────────────────────

describe('assignPmccShortPosition — rejections write nothing (US-111)', () => {
  function expectUnchanged(db: Database.Database, positionId: string, fn: () => unknown): void {
    const counts = pmccRowCounts(db, positionId)
    const row = readPositionRow(db, positionId)
    fn()
    expect(pmccRowCounts(db, positionId)).toEqual(counts)
    expect(readPositionRow(db, positionId)).toEqual(row)
  }

  it('rejects a PMCC holding only its LEAPS as no_open_short_call', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db, xyzBackgroundWithoutCycle9('seed'))

    expectUnchanged(db, positionId, () => {
      const err = captureValidationError(() => assign(db, exercise(positionId)))
      expect(err).toMatchObject({
        field: '__root__',
        code: 'no_open_short_call',
        message: 'This PMCC has no open short call to assign.'
      })
    })
  })

  it('rejects assigning a closed PMCC as invalid_phase', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)
    assign(db, exercise(positionId))

    expectUnchanged(db, positionId, () => {
      const err = captureValidationError(() => assign(db, exercise(positionId)))
      expect(err).toMatchObject({
        field: '__phase__',
        code: 'invalid_phase',
        message: 'Position is not in PMCC_OPEN phase'
      })
    })
  })

  it('rejects a wheel position as invalid_phase', () => {
    const db = makeTestDb()
    const positionId = seedWheelCcOpen(db, NOW)

    expectUnchanged(db, positionId, () => {
      const err = captureValidationError(() => assign(db, exercise(positionId)))
      expect(err).toMatchObject({ field: '__phase__', code: 'invalid_phase' })
    })
  })

  it('rejects an unknown position id as not_found', () => {
    const db = makeTestDb()
    const missing = '00000000-0000-4000-8000-000000000000'

    const err = captureValidationError(() => assign(db, exercise(missing)))

    expect(err).toMatchObject({
      field: '__root__',
      code: 'not_found',
      message: 'Position not found'
    })
  })

  it('rejects exercising 1 LEAPS contract against a 2-contract short as leaps_cannot_cover', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db, xyzTwoShortContracts())

    expectUnchanged(db, positionId, () => {
      const err = captureValidationError(() => assign(db, exercise(positionId)))
      expect(err).toMatchObject({
        field: 'settlement',
        code: 'leaps_cannot_cover',
        message:
          '1 LEAPS contract cannot deliver 200 shares — sell and cover, or cover from the market'
      })
    })
  })

  it('rejects a zero LEAPS sale price with the engine message', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)

    expectUnchanged(db, positionId, () => {
      const err = captureValidationError(() =>
        assign(db, { ...sellAndCover(positionId), salePricePerShare: 0 })
      )
      expect(err).toMatchObject({
        field: 'salePricePerShare',
        code: 'must_be_positive',
        message: 'LEAPS sale price must be greater than zero'
      })
    })
  })

  it('rejects an assignment date in the future before the expiration rule', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)

    expectUnchanged(db, positionId, () => {
      const err = captureValidationError(() =>
        assign(db, { ...exercise(positionId), assignmentDate: '2027-08-25' })
      )
      expect(err).toMatchObject({ field: 'assignmentDate', code: 'cannot_be_future' })
    })
  })

  it('logs pmcc_assignment_rejected at INFO with the field and code', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db, xyzBackgroundWithoutCycle9('seed'))
    const infoSpy = vi.spyOn(logger, 'info')

    expect(() => assign(db, exercise(positionId))).toThrow(ValidationError)

    expect(infoSpy).toHaveBeenCalledWith(
      { positionId, field: '__root__', code: 'no_open_short_call' },
      'pmcc_assignment_rejected'
    )
  })
})

// ── Atomicity ───────────────────────────────────────────────────────────────────

describe('assignPmccShortPosition — a failed save leaves the position untouched (US-111)', () => {
  it.each(EVERY_SETTLEMENT)(
    'rolls back every leg and the close when the snapshot insert aborts ($name)',
    ({ payload }) => {
      const db = makeTestDb()
      const positionId = seedXyz(db)
      const before = pmccRowCounts(db, positionId)
      db.exec(`CREATE TRIGGER fail_snapshot BEFORE INSERT ON cost_basis_snapshots
               BEGIN SELECT RAISE(ABORT, 'simulated snapshot failure'); END`)

      expect(() => assign(db, payload(positionId))).toThrow('simulated snapshot failure')

      expect(readNewLegRows(db, positionId)).toEqual([])
      expect(pmccRowCounts(db, positionId)).toEqual(before)
      expect(readPositionRow(db, positionId)).toMatchObject({
        phase: 'PMCC_OPEN',
        status: 'ACTIVE',
        closed_date: null
      })
      expect(currentShortCallLeg(readLegs(db, positionId))).not.toBeNull()
      expect(getPosition(db, positionId)?.pmccLedger?.basisPerShare).toBe('6.5500')
    }
  )
})

describe('assignPmccShortPosition — defensive guards (US-111)', () => {
  // get-position derives pmccOpenLegs and pmccLedger from the same held LEAPS, and the engine
  // rejects a PMCC with no open short, so neither guard is reachable without a stub.
  it('throws before writing anything when the loaded detail has open legs but no ledger', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)
    const before = pmccRowCounts(db, positionId)
    const context = loadPmccRollContext(db, positionId)
    vi.mocked(loadPmccRollContext).mockReturnValueOnce({
      ...context,
      detail: { ...context.detail, pmccLedger: null }
    })

    expect(() => assign(db, exercise(positionId))).toThrow(
      `PMCC position ${positionId} has no LEAPS leg`
    )
    expect(pmccRowCounts(db, positionId)).toEqual(before)
  })

  it('throws before writing anything when the engine accepts a PMCC with no open short', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db, xyzBackgroundWithoutCycle9('seed'))
    const before = pmccRowCounts(db, positionId)
    vi.mocked(assignPmccShort).mockReturnValueOnce({
      settlement: 'EXERCISE',
      phase: 'PMCC_CLOSED',
      closes: true,
      closingDate: '2027-08-20'
    })

    expect(() => assign(db, exercise(positionId))).toThrow(
      `PMCC position ${positionId} has no open short call`
    )
    expect(pmccRowCounts(db, positionId)).toEqual(before)
  })
})

// ── Logging ─────────────────────────────────────────────────────────────────────

describe('assignPmccShortPosition — logging (US-111)', () => {
  it('logs pmcc_assignment_recorded at INFO with the realized P&L of a sell and cover', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)
    const infoSpy = vi.spyOn(logger, 'info')

    assign(db, sellAndCover(positionId))

    expect(infoSpy).toHaveBeenCalledWith(
      {
        positionId,
        ticker: 'XYZ',
        settlement: 'SELL_AND_COVER',
        assignmentDate: '2027-08-20',
        closingDate: '2027-08-23',
        realizedPnl: '2725.0000'
      },
      'pmcc_assignment_recorded'
    )
  })

  it('logs pmcc_assignment_recorded at INFO with the cover per share of a cover and keep', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)
    const infoSpy = vi.spyOn(logger, 'info')

    assign(db, coverAndKeep(positionId))

    expect(infoSpy).toHaveBeenCalledWith(
      {
        positionId,
        ticker: 'XYZ',
        settlement: 'COVER_AND_KEEP',
        assignmentDate: '2027-08-20',
        closingDate: '2027-08-23',
        coverPerShare: '3.4000'
      },
      'pmcc_assignment_recorded'
    )
  })

  it('logs the payload, the settlement figures and each transaction step at DEBUG', () => {
    const db = makeTestDb()
    const positionId = seedXyz(db)
    const debugSpy = vi.spyOn(logger, 'debug')
    const payload = exercise(positionId)

    const { assignedLeg, costBasisSnapshot } = assign(db, payload)

    expect(debugSpy).toHaveBeenCalledWith(
      { positionId, payload, today: TODAY },
      'pmcc_assignment_payload'
    )
    expect(debugSpy).toHaveBeenCalledWith(
      expect.objectContaining({ positionId, basisTotal: '655.0000' }),
      'pmcc_assignment_settled'
    )
    expect(debugSpy).toHaveBeenCalledWith(
      expect.objectContaining({ positionId, legIds: expect.arrayContaining([assignedLeg.id]) }),
      'pmcc_assignment_legs_inserted'
    )
    expect(debugSpy).toHaveBeenCalledWith(
      { positionId, phase: 'PMCC_CLOSED', closedDate: '2027-08-20' },
      'pmcc_assignment_position_closed'
    )
    expect(debugSpy).toHaveBeenCalledWith(
      expect.objectContaining({ positionId, snapshotId: costBasisSnapshot.id }),
      'pmcc_assignment_snapshot_appended'
    )
  })
})
