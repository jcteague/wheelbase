import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  isoDate,
  TEST_TODAY,
  makeTestDb,
  makeTradingCalendar,
  seedRankedIv30Series,
  seedTradingCalendar
} from '../test-utils'
import type { CreatePmccPositionPayload, LegRecord, PositionDetailResult } from '../schemas'
import { createIvRunState, type IvRunState } from './iv-run-state'
import { createPmccPosition, createPosition } from './positions'
import { assignCspPosition } from './assign-csp-position'
import { openCoveredCallPosition } from './open-covered-call-position'
import { getPosition, getPositionDetail, type PositionDetailOptions } from './get-position'
import { loadPmccRollContext } from './pmcc-roll-record'
import { logger } from '../logger'
import { rollCspPosition } from './roll-csp-position'
import {
  FIXED_DAY,
  insertLegs,
  pmccFixtures,
  recordPmccLegEvent,
  type PmccFixtures
} from './test-fixtures/pmcc-legs'
import { insertPosition } from './position-rows'
import { insertBareWheel, insertSnapshotRows } from './test-fixtures/snapshot-rows'
import type Database from 'better-sqlite3'

describe('getPosition', () => {
  it('returns position with activeLeg and costBasisSnapshot for a CSP_OPEN position', () => {
    const db = makeTestDb()
    const result = createPosition(
      db,
      {
        ticker: 'AAPL',
        strike: 180,
        expiration: isoDate(30),
        contracts: 1,
        premiumPerContract: 2.5,
        fillDate: isoDate(0)
      },
      { today: TEST_TODAY }
    )
    const positionId = result.position.id

    const detail = getPosition(db, positionId)

    expect(detail).not.toBeNull()
    expect(detail!.position.id).toBe(positionId)
    expect(detail!.position.ticker).toBe('AAPL')
    expect(detail!.position.phase).toBe('CSP_OPEN')
    expect(detail!.position.status).toBe('ACTIVE')
    expect(detail!.position.openedDate).toBe(isoDate(0))
    expect(detail!.position.closedDate).toBeNull()

    expect(detail!.activeLeg).not.toBeNull()
    expect(detail!.activeLeg!.legRole).toBe('CSP_OPEN')
    expect(detail!.activeLeg!.premiumPerContract).toBe('2.5000')
    expect(detail!.activeLeg!.strike).toBe('180.0000')
    expect(detail!.activeLeg!.expiration).toBe(isoDate(30))
    expect(detail!.activeLeg!.contracts).toBe(1)

    expect(detail!.costBasisSnapshot).not.toBeNull()
    expect(detail!.costBasisSnapshot!.finalPnl).toBeNull()
    expect(detail!.costBasisSnapshot!.totalPremiumCollected).toBe('250.0000')
  })

  it('returns null for an unknown positionId', () => {
    const db = makeTestDb()
    const result = getPosition(db, randomUUID())
    expect(result).toBeNull()
  })

  it('returns legs array with all legs in chronological order', () => {
    const db = makeTestDb()
    const created = createPosition(
      db,
      {
        ticker: 'AAPL',
        strike: 180,
        expiration: isoDate(30),
        contracts: 1,
        premiumPerContract: 2.5,
        fillDate: isoDate(0)
      },
      { today: TEST_TODAY }
    )
    const positionId = created.position.id
    const openLegId = created.leg.id

    // Insert a close leg manually (later date)
    const closeLegId = randomUUID()
    const now = new Date().toISOString()
    db.prepare(
      `
      INSERT INTO legs (id, position_id, leg_role, action, instrument_type, strike, expiration, contracts, premium_per_contract, fill_price, fill_date, created_at, updated_at)
      VALUES (?, ?, 'CSP_CLOSE', 'BUY', 'PUT', '180.0000', ?, 1, '1.0000', '1.0000', ?, ?, ?)
    `
    ).run(closeLegId, positionId, isoDate(30), isoDate(10), now, now)

    const detail = getPosition(db, positionId)

    expect(detail).not.toBeNull()
    expect(detail!.legs).toHaveLength(2)
    expect(detail!.legs[0].id).toBe(openLegId)
    expect(detail!.legs[0].legRole).toBe('CSP_OPEN')
    expect(detail!.legs[1].id).toBe(closeLegId)
    expect(detail!.legs[1].legRole).toBe('CSP_CLOSE')
  })

  it("returns fees = '0.0000' on legs and activeLeg for a wheel position from createPosition", () => {
    const db = makeTestDb()
    const created = createPosition(
      db,
      {
        ticker: 'AAPL',
        strike: 180,
        expiration: isoDate(30),
        contracts: 1,
        premiumPerContract: 2.5,
        fillDate: isoDate(0)
      },
      { today: TEST_TODAY }
    )

    const detail = getPosition(db, created.position.id)

    expect(detail!.legs[0].fees).toBe('0.0000')
    expect(detail!.activeLeg!.fees).toBe('0.0000')
  })

  it('returns the stored fees on a seeded leg', () => {
    const db = makeTestDb()
    const positionId = randomUUID()
    const now = new Date().toISOString()
    db.prepare(
      `INSERT INTO positions
        (id, ticker, strategy_type, status, phase, opened_date, tags, created_at, updated_at)
       VALUES (?, 'AAPL', 'WHEEL', 'ACTIVE', 'CSP_OPEN', ?, '[]', ?, ?)`
    ).run(positionId, isoDate(0), now, now)
    db.prepare(
      `INSERT INTO legs (id, position_id, leg_role, action, instrument_type, strike, expiration, contracts, premium_per_contract, fill_price, fill_date, fees, created_at, updated_at)
       VALUES (?, ?, 'CSP_OPEN', 'SELL', 'PUT', '180.0000', ?, 1, '2.5000', '2.5000', ?, '1.0000', ?, ?)`
    ).run(randomUUID(), positionId, isoDate(30), isoDate(0), now, now)

    const detail = getPosition(db, positionId)

    expect(detail!.legs[0].fees).toBe('1.0000')
    expect(detail!.activeLeg!.fees).toBe('1.0000')
  })

  it('returns empty legs array when position has no legs', () => {
    const db = makeTestDb()
    const positionId = randomUUID()
    const now = new Date().toISOString()
    db.prepare(
      `INSERT INTO positions
        (id, ticker, strategy_type, status, phase, opened_date, account_id, notes, thesis, tags, created_at, updated_at)
       VALUES (?, 'TSLA', 'WHEEL', 'ACTIVE', 'CSP_OPEN', ?, NULL, NULL, NULL, '[]', ?, ?)`
    ).run(positionId, isoDate(0), now, now)

    const detail = getPosition(db, positionId)

    expect(detail).not.toBeNull()
    expect(detail!.legs).toEqual([])
  })

  it('returns ROLL_TO leg as activeLeg after a CSP roll', () => {
    const db = makeTestDb()
    const created = createPosition(
      db,
      {
        ticker: 'AAPL',
        strike: 180,
        expiration: isoDate(30),
        contracts: 1,
        premiumPerContract: 2.5,
        fillDate: isoDate(0)
      },
      { today: TEST_TODAY }
    )

    rollCspPosition(
      db,
      created.position.id,
      {
        positionId: created.position.id,
        costToClosePerContract: 1.2,
        newPremiumPerContract: 2.8,
        newExpiration: isoDate(60),
        newStrike: 175
      },
      { today: TEST_TODAY }
    )

    const detail = getPosition(db, created.position.id)

    expect(detail).not.toBeNull()
    expect(detail!.activeLeg).not.toBeNull()
    expect(detail!.activeLeg!.legRole).toBe('ROLL_TO')
    expect(detail!.activeLeg!.strike).toBe('175.0000')
    expect(detail!.activeLeg!.expiration).toBe(isoDate(60))
  })

  it('returns activeLeg as null when no open leg exists', () => {
    const db = makeTestDb()
    const positionId = randomUUID()
    const now = new Date().toISOString()
    db.prepare(
      `INSERT INTO positions
        (id, ticker, strategy_type, status, phase, opened_date, account_id, notes, thesis, tags, created_at, updated_at)
       VALUES (?, 'TSLA', 'WHEEL', 'ACTIVE', 'CSP_OPEN', ?, NULL, NULL, NULL, '[]', ?, ?)`
    ).run(positionId, isoDate(0), now, now)

    const detail = getPosition(db, positionId)

    expect(detail).not.toBeNull()
    expect(detail!.activeLeg).toBeNull()
    expect(detail!.costBasisSnapshot).toBeNull()
  })

  it('getPosition returns allSnapshots as empty array when position has no snapshots', () => {
    const db = makeTestDb()
    const positionId = randomUUID()
    const now = new Date().toISOString()
    db.prepare(
      `INSERT INTO positions
        (id, ticker, strategy_type, status, phase, opened_date, account_id, notes, thesis, tags, created_at, updated_at)
       VALUES (?, 'TSLA', 'WHEEL', 'ACTIVE', 'CSP_OPEN', ?, NULL, NULL, NULL, '[]', ?, ?)`
    ).run(positionId, isoDate(0), now, now)

    const detail = getPosition(db, positionId)

    expect(detail).not.toBeNull()
    expect(detail!.allSnapshots).toEqual([])
  })

  it('getPosition returns allSnapshots ordered snapshot_at ASC for a CSP_OPEN position', () => {
    const db = makeTestDb()
    const result = createPosition(
      db,
      {
        ticker: 'AAPL',
        strike: 180,
        expiration: isoDate(30),
        contracts: 1,
        premiumPerContract: 2.5,
        fillDate: isoDate(0)
      },
      { today: TEST_TODAY }
    )
    const positionId = result.position.id

    const detail = getPosition(db, positionId)

    expect(detail).not.toBeNull()
    expect(detail!.allSnapshots).toHaveLength(1)
    expect(detail!.allSnapshots[0].basisPerShare).toBe('177.5000')
  })

  it('getPosition returns allSnapshots with multiple snapshots after assign and CC open', () => {
    const db = makeTestDb()
    const created = createPosition(
      db,
      {
        ticker: 'AAPL',
        strike: 180,
        expiration: isoDate(30),
        contracts: 1,
        premiumPerContract: 2.5,
        fillDate: isoDate(0)
      },
      { today: TEST_TODAY }
    )
    const positionId = created.position.id

    assignCspPosition(db, positionId, { positionId, assignmentDate: isoDate(30) })
    openCoveredCallPosition(
      db,
      positionId,
      {
        positionId,
        strike: 185,
        expiration: isoDate(60),
        contracts: 1,
        premiumPerContract: 3.0,
        fillDate: isoDate(31)
      },
      { today: isoDate(31) }
    )

    const detail = getPosition(db, positionId)

    expect(detail).not.toBeNull()
    expect(detail!.allSnapshots).toHaveLength(3)

    // Snapshots should be in snapshot_at ASC order (first created first)
    const snapshots = detail!.allSnapshots
    expect(new Date(snapshots[0].snapshotAt).getTime()).toBeLessThanOrEqual(
      new Date(snapshots[1].snapshotAt).getTime()
    )
    expect(new Date(snapshots[1].snapshotAt).getTime()).toBeLessThanOrEqual(
      new Date(snapshots[2].snapshotAt).getTime()
    )

    // basisPerShare should decrease after CC_OPEN (CC premium reduces the basis)
    const firstBasis = parseFloat(snapshots[0].basisPerShare)
    const lastBasis = parseFloat(snapshots[2].basisPerShare)
    expect(lastBasis).toBeLessThan(firstBasis)
  })

  it('getPosition returns rollChainId on ROLL_FROM and ROLL_TO legs after a CSP roll', () => {
    const db = makeTestDb()
    const created = createPosition(
      db,
      {
        ticker: 'AAPL',
        strike: 180,
        expiration: isoDate(30),
        contracts: 1,
        premiumPerContract: 2.5,
        fillDate: isoDate(0)
      },
      { today: TEST_TODAY }
    )

    rollCspPosition(
      db,
      created.position.id,
      {
        positionId: created.position.id,
        costToClosePerContract: 1.2,
        newPremiumPerContract: 2.8,
        newExpiration: isoDate(60)
      },
      { today: TEST_TODAY }
    )

    const detail = getPosition(db, created.position.id)

    expect(detail).not.toBeNull()
    const rollFromLeg = detail!.legs.find((l) => l.legRole === 'ROLL_FROM')
    const rollToLeg = detail!.legs.find((l) => l.legRole === 'ROLL_TO')

    expect(rollFromLeg).toBeDefined()
    expect(rollToLeg).toBeDefined()
    expect(rollFromLeg!.rollChainId).toBeDefined()
    expect(rollFromLeg!.rollChainId).not.toBeNull()
    expect(rollToLeg!.rollChainId).toBeDefined()
    expect(rollToLeg!.rollChainId).not.toBeNull()
    expect(rollFromLeg!.rollChainId).toBe(rollToLeg!.rollChainId)
  })

  it('getPosition returns rollChainId as null for a non-roll leg (CSP_OPEN)', () => {
    const db = makeTestDb()
    const created = createPosition(
      db,
      {
        ticker: 'AAPL',
        strike: 180,
        expiration: isoDate(30),
        contracts: 1,
        premiumPerContract: 2.5,
        fillDate: isoDate(0)
      },
      { today: TEST_TODAY }
    )

    const detail = getPosition(db, created.position.id)

    expect(detail).not.toBeNull()
    const cspOpenLeg = detail!.legs.find((l) => l.legRole === 'CSP_OPEN')
    expect(cspOpenLeg).toBeDefined()
    expect(cspOpenLeg!.rollChainId).toBeNull()
  })

  it('returns profitTargetPercent and managementWindowDteOverride when both columns are set', () => {
    const db = makeTestDb()
    const positionId = randomUUID()
    const now = new Date().toISOString()
    db.prepare(
      `INSERT INTO positions
        (id, ticker, strategy_type, status, phase, opened_date, account_id, notes, thesis, tags, profit_target_percent, management_window_dte_override, created_at, updated_at)
       VALUES (?, 'TSLA', 'WHEEL', 'ACTIVE', 'CSP_OPEN', ?, NULL, NULL, NULL, '[]', 25, 10, ?, ?)`
    ).run(positionId, isoDate(0), now, now)

    const detail = getPosition(db, positionId)

    expect(detail).not.toBeNull()
    expect(detail!.position.profitTargetPercent).toBe(25)
    expect(detail!.position.managementWindowDteOverride).toBe(10)
  })

  it('returns profitTargetPercent and managementWindowDteOverride as null when both columns are NULL', () => {
    const db = makeTestDb()
    const positionId = randomUUID()
    const now = new Date().toISOString()
    db.prepare(
      `INSERT INTO positions
        (id, ticker, strategy_type, status, phase, opened_date, account_id, notes, thesis, tags, created_at, updated_at)
       VALUES (?, 'TSLA', 'WHEEL', 'ACTIVE', 'CSP_OPEN', ?, NULL, NULL, NULL, '[]', ?, ?)`
    ).run(positionId, isoDate(0), now, now)

    const detail = getPosition(db, positionId)

    expect(detail).not.toBeNull()
    expect(detail!.position.profitTargetPercent).toBeNull()
    expect(detail!.position.managementWindowDteOverride).toBeNull()
  })
})

function makePmccPayload(contracts = 1, fees = 0): CreatePmccPositionPayload {
  const leg = {
    underlying: 'XYZ',
    instrumentType: 'CALL' as const,
    deliverableShares: 100,
    contracts,
    fillDate: isoDate(0),
    fees
  }
  return {
    strategy: 'PMCC',
    ticker: 'XYZ',
    long: { ...leg, strike: 80, expiration: isoDate(368), fillPrice: 25.0 },
    short: { ...leg, strike: 110, expiration: isoDate(32), fillPrice: 2.0 }
  }
}

describe('getPosition — PMCC initial net debit (US-101)', () => {
  it('returns the initial net debit recomputed from both opening legs', () => {
    const db = makeTestDb()
    const { position } = createPmccPosition(db, makePmccPayload(), { today: TEST_TODAY })
    expect(getPosition(db, position.id)!.initialNetDebit).toBe('2300.0000')
  })

  it('computes the debit from the leg fills, not the rounded basis (3 contracts, $0.01 fees → 6900.0200)', () => {
    const db = makeTestDb()
    const { position } = createPmccPosition(db, makePmccPayload(3, 0.01), { today: TEST_TODAY })
    expect(getPosition(db, position.id)!.initialNetDebit).toBe('6900.0200')
  })

  it('returns null when a PMCC opening leg is missing', () => {
    const db = makeTestDb()
    const { position, shortLeg } = createPmccPosition(db, makePmccPayload(), { today: TEST_TODAY })
    db.prepare('DELETE FROM legs WHERE id = ?').run(shortLeg.id)
    expect(getPosition(db, position.id)!.initialNetDebit).toBeNull()
  })

  it('returns null for a wheel position', () => {
    const db = makeTestDb()
    const { position } = createPosition(
      db,
      {
        ticker: 'AAPL',
        strike: 180,
        expiration: isoDate(30),
        contracts: 1,
        premiumPerContract: 2.5,
        fillDate: isoDate(0)
      },
      { today: TEST_TODAY }
    )
    expect(getPosition(db, position.id)!.initialNetDebit).toBeNull()
  })
})

// [US-103] The detail read path returns the running PMCC ledger recomputed from the legs.
function getDetail(
  db: Database.Database,
  positionId: string
): NonNullable<ReturnType<typeof getPosition>> {
  const detail = getPosition(db, positionId)
  if (!detail) throw new Error(`getPosition returned null for ${positionId}`)
  return detail
}

describe('getPosition — PMCC ledger (US-103)', () => {
  it('returns the entry ledger right after createPmccPosition', () => {
    const db = makeTestDb()
    const { position } = createPmccPosition(db, makePmccPayload(), { today: TEST_TODAY })

    expect(getDetail(db, position.id).pmccLedger).toEqual({
      basisPerShare: '23.0000',
      basisTotal: '2300.0000',
      leapsCostPerShare: '25.0000',
      leapsCostTotal: '2500.0000',
      shortCreditsPerShare: '2.0000',
      shortCreditsTotal: '200.0000',
      effectiveShareCost: '103.0000',
      premiumRecoveredPercent: '8.0000'
    })
  })

  it('returns the running ledger after an expiration, a new short, a short roll and a LEAPS roll', () => {
    const db = makeTestDb()
    const { position } = createPmccPosition(db, makePmccPayload(), { today: TEST_TODAY })
    const F = pmccFixtures(position.id, isoDate)
    recordPmccLegEvent(db, position.id, F.EXPIRE_1, 'PMCC_SHORT_EXPIRED')
    recordPmccLegEvent(db, position.id, F.SHORT_2, 'PMCC_SHORT_OPEN')
    recordPmccLegEvent(db, position.id, F.SHORT_ROLL, 'PMCC_SHORT_ROLL')
    recordPmccLegEvent(db, position.id, F.LEAPS_ROLL, 'PMCC_LEAPS_ROLL')

    const ledger = getDetail(db, position.id).pmccLedger

    expect(ledger).not.toBeNull()
    if (!ledger) throw new Error('expected a PMCC ledger')
    expect(ledger.basisPerShare).toBe('19.3000')
    expect(ledger.effectiveShareCost).toBe('104.3000')
    expect(ledger.leapsCostPerShare).toBe('22.5000')
  })

  it('keeps initialNetDebit at the entry debit after a later short opens', () => {
    const db = makeTestDb()
    const { position } = createPmccPosition(db, makePmccPayload(), { today: TEST_TODAY })
    const F = pmccFixtures(position.id, isoDate)
    recordPmccLegEvent(db, position.id, F.EXPIRE_1, 'PMCC_SHORT_EXPIRED')
    recordPmccLegEvent(db, position.id, F.SHORT_2, 'PMCC_SHORT_OPEN')

    const detail = getDetail(db, position.id)

    expect(detail.initialNetDebit).toBe('2300.0000')
    expect(detail.pmccLedger?.basisPerShare).toBe('21.2000')
  })

  it('returns pmccLedger null for a wheel position', () => {
    const db = makeTestDb()
    const { position } = createPosition(
      db,
      {
        ticker: 'AAPL',
        strike: 180,
        expiration: isoDate(30),
        contracts: 1,
        premiumPerContract: 2.5,
        fillDate: isoDate(0)
      },
      { today: TEST_TODAY }
    )

    expect(getDetail(db, position.id).pmccLedger).toBeNull()
  })

  it('returns pmccLedger null for a PMCC whose legs were deleted', () => {
    const db = makeTestDb()
    const { position } = createPmccPosition(db, makePmccPayload(), { today: TEST_TODAY })
    db.prepare('DELETE FROM legs WHERE position_id = ?').run(position.id)

    expect(getDetail(db, position.id).pmccLedger).toBeNull()
  })

  it('returns the SHORT_CALL_EXPIRED leg with action EXPIRE in legs (no role filtering)', () => {
    const db = makeTestDb()
    const { position } = createPmccPosition(db, makePmccPayload(), { today: TEST_TODAY })
    const F = pmccFixtures(position.id, isoDate)
    recordPmccLegEvent(db, position.id, F.EXPIRE_1, 'PMCC_SHORT_EXPIRED')

    const detail = getDetail(db, position.id)

    expect(detail.legs.map((l) => l.legRole)).toEqual([
      'LEAPS_OPEN',
      'SHORT_CALL_OPEN',
      'SHORT_CALL_EXPIRED'
    ])
    expect(detail.legs.find((l) => l.legRole === 'SHORT_CALL_EXPIRED')?.action).toBe('EXPIRE')
    // The detail result carries the ledger alongside the expired leg.
    expect(detail.pmccLedger?.basisPerShare).toBe('23.0000')
  })
})

// [US-104] The detail read path returns the PMCC's open LEAPS and open short call.
describe('getPosition — PMCC open legs (US-104)', () => {
  it('returns the LEAPS_OPEN and SHORT_CALL_OPEN right after createPmccPosition', () => {
    const db = makeTestDb()
    const { position } = createPmccPosition(db, makePmccPayload(), { today: TEST_TODAY })

    const openLegs = getDetail(db, position.id).pmccOpenLegs

    expect(openLegs?.long.legRole).toBe('LEAPS_OPEN')
    expect(openLegs?.short?.legRole).toBe('SHORT_CALL_OPEN')
  })

  it("returns the short roll's ROLL_TO as the open short after a short roll", () => {
    const db = makeTestDb()
    const { position } = createPmccPosition(db, makePmccPayload(), { today: TEST_TODAY })
    const F = pmccFixtures(position.id, isoDate)
    recordPmccLegEvent(db, position.id, F.SHORT_ROLL, 'PMCC_SHORT_ROLL')

    const openLegs = getDetail(db, position.id).pmccOpenLegs

    expect(openLegs?.short?.legRole).toBe('ROLL_TO')
    expect(openLegs?.short?.strike).toBe('112.0000')
    expect(openLegs?.long.legRole).toBe('LEAPS_OPEN')
  })

  it('returns pmccOpenLegs null for a wheel position', () => {
    const db = makeTestDb()
    const { position } = createPosition(
      db,
      {
        ticker: 'AAPL',
        strike: 180,
        expiration: isoDate(30),
        contracts: 1,
        premiumPerContract: 2.5,
        fillDate: isoDate(0)
      },
      { today: TEST_TODAY }
    )

    expect(getDetail(db, position.id).pmccOpenLegs).toBeNull()
  })
})

// [US-109] Only the positions:get read path (getPositionDetail) folds the PMCC leg timeline, as of
// the valuation date passed in; getPosition, which the write paths share, never does.
// Legs sit on the fixed fixture calendar (opened 2026-09-14), inserted directly so no opening
// validation compares them with the real clock.
function seedPmcc(db: Database.Database, pick: (F: PmccFixtures) => LegRecord[][]): string {
  const positionId = randomUUID()
  insertPosition(db, {
    id: positionId,
    ticker: 'XYZ',
    strategyType: 'PMCC',
    phase: 'PMCC_OPEN',
    openedDate: FIXED_DAY(0),
    accountId: null,
    notes: null,
    thesis: null,
    now: '2026-09-14T15:00:00.000Z'
  })
  insertLegs(db, pick(pmccFixtures(positionId)).flat())
  return positionId
}

/** Detail options valued at 16:00 ET on `valuationDate`, with an empty run state. */
function detailOptions(valuationDate: string): PositionDetailOptions {
  return {
    valuationDate,
    now: new Date(`${valuationDate}T21:00:00Z`),
    runState: createIvRunState()
  }
}

// [US-115] The day the last short call was retired: the sell-short form's fill-date floor and the
// engine's, from one derivation.
describe('getPosition — PMCC short retired on (US-115)', () => {
  it('is null before any short call is retired', () => {
    const db = makeTestDb()
    const positionId = seedPmcc(db, (F) => [F.OPEN])

    expect(getDetail(db, positionId).pmccShortRetiredOn).toBeNull()
  })

  it("is the first short's 2026-10-16 expiration", () => {
    const db = makeTestDb()
    const positionId = seedPmcc(db, (F) => [F.OPEN, F.EXPIRE_1])

    expect(getDetail(db, positionId).pmccShortRetiredOn).toBe('2026-10-16')
  })

  it('is the latest retirement, 2026-12-18, after a second short and its roll expire', () => {
    const db = makeTestDb()
    const positionId = seedPmcc(db, (F) => [
      F.OPEN,
      F.EXPIRE_1,
      F.SHORT_2,
      F.SHORT_ROLL,
      F.EXPIRE_2
    ])

    expect(getDetail(db, positionId).pmccShortRetiredOn).toBe('2026-12-18')
  })

  it('is null for a wheel position', () => {
    const db = makeTestDb()
    const { position } = createPosition(
      db,
      {
        ticker: 'AAPL',
        strike: 180,
        expiration: isoDate(30),
        contracts: 1,
        premiumPerContract: 2.5,
        fillDate: isoDate(0)
      },
      { today: TEST_TODAY }
    )

    expect(getDetail(db, position.id).pmccShortRetiredOn).toBeNull()
  })
})

describe('getPositionDetail — PMCC timeline (US-109)', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('returns the timeline at the valuation date passed in, its basis reconciling to the ledger', () => {
    const db = makeTestDb()
    const positionId = seedPmcc(db, (F) => [
      F.OPEN,
      F.EXPIRE_1,
      F.SHORT_2,
      F.SHORT_ROLL,
      F.LEAPS_ROLL
    ])

    const detail = getPositionDetail(db, positionId, detailOptions('2026-12-15'))

    expect(detail.pmccTimeline?.valuationDate).toBe('2026-12-15')
    expect(detail.pmccTimeline?.summary.basisPerShare).toBe('19.3000')
    expect(detail.pmccTimeline?.summary.basisPerShare).toBe(detail.pmccLedger?.basisPerShare)
  })

  it("carries a CLOSED PMCC's closed date into the timeline", () => {
    const db = makeTestDb()
    const positionId = seedPmcc(db, (F) => [F.OPEN])
    db.prepare("UPDATE positions SET status = 'CLOSED', closed_date = ? WHERE id = ?").run(
      '2026-10-20',
      positionId
    )

    const detail = getPositionDetail(db, positionId, detailOptions('2026-11-02'))

    expect(detail.pmccTimeline?.closedDate).toBe('2026-10-20')
  })

  it('returns pmccTimeline null for a wheel position', () => {
    const db = makeTestDb()
    const { position } = createPosition(
      db,
      {
        ticker: 'AAPL',
        strike: 180,
        expiration: '2026-10-16',
        contracts: 1,
        premiumPerContract: 2.5,
        fillDate: '2026-09-14'
      },
      { today: TEST_TODAY }
    )

    const detail = getPositionDetail(db, position.id, detailOptions('2026-09-21'))

    expect(detail.position.strategyType).toBe('WHEEL')
    expect(detail.pmccTimeline).toBeNull()
  })

  it('rejects an unknown id as not found, the error positions:get has always returned', () => {
    const db = makeTestDb()

    expect(() => getPositionDetail(db, randomUUID(), detailOptions('2026-09-21'))).toThrow(
      expect.objectContaining({
        field: '__root__',
        code: 'not_found',
        message: 'Position not found'
      })
    )
  })

  it('folds no timeline for the internal read a roll loads its position with', () => {
    const db = makeTestDb()
    const positionId = seedPmcc(db, (F) => [F.OPEN])
    const debugSpy = vi.spyOn(logger, 'debug')
    const timelineLogs = (): number =>
      debugSpy.mock.calls.filter(([, message]) => message === 'pmcc_timeline_events').length

    const { detail, openLegs } = loadPmccRollContext(db, positionId)

    expect(openLegs.long).toMatchObject({ legRole: 'LEAPS_OPEN', strike: '80.0000' })
    expect(detail).not.toHaveProperty('pmccTimeline')
    expect(timelineLogs()).toBe(0)
    // Positive control: the read path does fold it, and logs that it did.
    getPositionDetail(db, positionId, detailOptions('2026-10-01'))
    expect(timelineLogs()).toBe(1)
  })
})

describe('[US-126] getPosition — current snapshot is the most recently recorded row', () => {
  it('is the later-inserted row when it carries an earlier trade date', () => {
    const db = makeTestDb()
    const positionId = insertBareWheel(db, '2027-03-01')
    insertSnapshotRows(db, positionId, [
      {
        snapshotAt: '2027-07-09T16:00:00.000Z',
        basisPerShare: '8.5000',
        totalPremiumCollected: '1400.0000'
      },
      {
        snapshotAt: '2027-07-02T12:00:00.000Z',
        basisPerShare: '9.0500',
        totalPremiumCollected: '1345.0000'
      }
    ])

    expect(getPosition(db, positionId)!.costBasisSnapshot!.basisPerShare).toBe('9.0500')
  })

  it('is the later-inserted row on the same trade date when its clock time is earlier', () => {
    const db = makeTestDb()
    const positionId = insertBareWheel(db, '2027-03-01')
    insertSnapshotRows(db, positionId, [
      {
        snapshotAt: '2027-03-22T18:00:00.000Z',
        basisPerShare: '174.2000',
        totalPremiumCollected: '580.0000'
      },
      {
        snapshotAt: '2027-03-22T09:00:00.000Z',
        basisPerShare: '172.4000',
        totalPremiumCollected: '760.0000'
      }
    ])

    expect(getPosition(db, positionId)!.costBasisSnapshot!.basisPerShare).toBe('172.4000')
  })

  it('is the second-inserted row when two rows share snapshot_at and created_at', () => {
    const db = makeTestDb()
    const positionId = insertBareWheel(db, '2027-03-01')
    const stamp = '2027-03-22T18:00:00.000Z'
    const [, secondId] = insertSnapshotRows(db, positionId, [
      { snapshotAt: stamp, basisPerShare: '174.2000', totalPremiumCollected: '580.0000' },
      { snapshotAt: stamp, basisPerShare: '172.4000', totalPremiumCollected: '760.0000' }
    ])

    expect(getPosition(db, positionId)!.costBasisSnapshot!.id).toBe(secondId)
  })
})

describe('[US-126] getPosition — allSnapshots is trade date, then recording order', () => {
  it('orders days by trade date and keeps same-day rows in insertion order', () => {
    const db = makeTestDb()
    const positionId = insertBareWheel(db, '2027-07-02')
    insertSnapshotRows(db, positionId, [
      {
        snapshotAt: '2027-07-09T16:00:00.000Z',
        basisPerShare: '8.5000',
        totalPremiumCollected: '1400.0000'
      },
      {
        snapshotAt: '2027-07-02T12:00:00.000Z',
        basisPerShare: '9.0500',
        totalPremiumCollected: '1345.0000'
      },
      {
        snapshotAt: '2027-07-16T15:00:00.000Z',
        basisPerShare: '8.5000',
        totalPremiumCollected: '1400.0000'
      },
      {
        snapshotAt: '2027-07-16T09:00:00.000Z',
        basisPerShare: '8.5000',
        totalPremiumCollected: '1400.0000'
      }
    ])

    expect(getPosition(db, positionId)!.allSnapshots.map((s) => s.snapshotAt)).toEqual([
      '2027-07-02T12:00:00.000Z',
      '2027-07-09T16:00:00.000Z',
      '2027-07-16T15:00:00.000Z',
      '2027-07-16T09:00:00.000Z'
    ])
  })
})

// [US-114] positions:get carries the underlying's IV rank pair and its stored next earnings
// date, both read from the store only, as display-only context for the roll sheet.
describe('getPositionDetail — IV context (US-114)', () => {
  // 16:00 ET on Friday 2026-11-06; the previous session closed Thursday 2026-11-05.
  const NOW = new Date('2026-11-06T21:00:00Z')
  const PREVIOUS_SESSION = '2026-11-05'
  const RANK = 62

  function detailAt(
    db: Database.Database,
    positionId: string,
    runState: IvRunState = createIvRunState()
  ): PositionDetailResult {
    return getPositionDetail(db, positionId, { valuationDate: '2026-11-06', now: NOW, runState })
  }

  function seedCalendarAndRank(db: Database.Database): void {
    seedTradingCalendar(db, '2025-05-01', '2027-12-31')
    seedRankedIv30Series(
      db,
      'XYZ',
      makeTradingCalendar('2025-05-01', '2027-12-31'),
      PREVIOUS_SESSION,
      RANK
    )
  }

  function seedEarningsRow(db: Database.Database, next: string | null, last: string | null): void {
    db.prepare(
      `INSERT INTO earnings_date (ticker, next_earnings, last_earnings, checked_through, checked_at, source)
       VALUES ('XYZ', ?, ?, '2027-01-31', '2026-11-06T12:00:00.000Z', 'finnhub')`
    ).run(next, last)
  }

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("joins the previous session's 62 reading as fresh, 1 trading day old", () => {
    const db = makeTestDb()
    const positionId = seedPmcc(db, (F) => [F.OPEN])
    seedCalendarAndRank(db)

    expect(detailAt(db, positionId).ivr).toEqual({
      ivRank: expect.objectContaining({ value: '62', state: 'fresh', ageTradingDays: 1 }),
      ivRankAbsence: null
    })
  })

  it('says not_collected when no IV30 rows exist and no run is in flight', () => {
    const db = makeTestDb()
    const positionId = seedPmcc(db, (F) => [F.OPEN])
    seedTradingCalendar(db, '2025-05-01', '2027-12-31')

    expect(detailAt(db, positionId).ivr).toEqual({
      ivRank: null,
      ivRankAbsence: { reason: 'not_collected' }
    })
  })

  it('reads the absence from the run state it is given', () => {
    const db = makeTestDb()
    const positionId = seedPmcc(db, (F) => [F.OPEN])
    seedTradingCalendar(db, '2025-05-01', '2027-12-31')
    const runState = createIvRunState()
    runState.markPending('XYZ')

    expect(detailAt(db, positionId, runState).ivr.ivRankAbsence).toEqual({ reason: 'pending' })
  })

  it('marks the reading predates_earnings when the stored last print follows its session', () => {
    const db = makeTestDb()
    const positionId = seedPmcc(db, (F) => [F.OPEN])
    seedCalendarAndRank(db)
    seedEarningsRow(db, null, '2026-11-06')

    expect(detailAt(db, positionId).ivr.ivRank?.state).toBe('predates_earnings')
  })

  it('carries the stored next earnings date', () => {
    const db = makeTestDb()
    const positionId = seedPmcc(db, (F) => [F.OPEN])
    seedEarningsRow(db, '2026-12-02', null)

    expect(detailAt(db, positionId).nextEarnings).toBe('2026-12-02')
  })

  it('carries a null next earnings date when the store has never seen the ticker', () => {
    const db = makeTestDb()
    const positionId = seedPmcc(db, (F) => [F.OPEN])

    expect(detailAt(db, positionId).nextEarnings).toBeNull()
  })

  it('carries a null next earnings date when the stored print is already past', () => {
    const db = makeTestDb()
    const positionId = seedPmcc(db, (F) => [F.OPEN])
    seedEarningsRow(db, '2026-11-05', null)

    expect(detailAt(db, positionId).nextEarnings).toBeNull()
  })

  it('degrades to no reading and one calendar WARN when the calendar was never fetched', () => {
    const db = makeTestDb()
    const positionId = seedPmcc(db, (F) => [F.OPEN])
    seedRankedIv30Series(
      db,
      'XYZ',
      makeTradingCalendar('2025-05-01', '2027-12-31'),
      PREVIOUS_SESSION,
      RANK
    )
    const warnSpy = vi.spyOn(logger, 'warn')

    const { ivr, nextEarnings, ...rest } = detailAt(db, positionId)

    expect(ivr.ivRank).toBeNull()
    expect(nextEarnings).toBeNull()
    expect(rest).toEqual({
      ...getDetail(db, positionId),
      pmccTimeline: expect.objectContaining({ valuationDate: '2026-11-06' })
    })
    expect(warnSpy).toHaveBeenCalledWith(
      expect.anything(),
      'Trading calendar has never been fetched; IVR freshness is unavailable'
    )
  })

  it('carries the IV context on a wheel position too', () => {
    const db = makeTestDb()
    const { position } = createPosition(
      db,
      {
        ticker: 'XYZ',
        strike: 100,
        expiration: '2026-11-20',
        contracts: 1,
        premiumPerContract: 2.5,
        fillDate: '2026-11-02'
      },
      { today: '2026-11-06' }
    )
    seedCalendarAndRank(db)
    seedEarningsRow(db, '2026-12-02', null)

    const detail = detailAt(db, position.id)

    expect(detail.ivr.ivRank).toMatchObject({ value: '62', state: 'fresh' })
    expect(detail.nextEarnings).toBe('2026-12-02')
  })
})
