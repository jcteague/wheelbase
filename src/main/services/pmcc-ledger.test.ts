// [US-103] PMCC cost basis — ledger service: contributions, current LEAPS strike, the one
// snapshot writer and its transaction contract.

import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest'
import type Database from 'better-sqlite3'
import { logger } from '../logger'
import type { LegRecord, PmccAssignmentSettlement } from '../schemas'
import { makeTestDb } from '../test-utils'
import { readLegs } from './leg-rows'
import {
  appendPmccSnapshot,
  type AppendPmccSnapshotOptions,
  type AppendPmccSnapshotResult,
  buildPmccContributions,
  currentLeapsLeg,
  currentLongStrike,
  currentShortCallLeg,
  isShortCallRoll,
  lastShortRetiredOn,
  leapsContracts,
  nextPmccCycleNumber,
  pmccLedgerFromLegs,
  pmccOpenLegs
} from './pmcc-ledger'
import { pmccTimelineFromLegs } from './pmcc-timeline'
import { insertPosition } from './position-rows'
import { groupRollChains } from './roll-chains'
import {
  FIXED_DAY,
  insertLegs,
  makePmccLeg,
  pmccFixtures,
  xyzAssignmentCover,
  xyzAssignmentLegs,
  xyzBackground,
  xyzBackgroundWithoutCycle9,
  xyzCycle9Assigned,
  xyzLeapsExercised
} from './test-fixtures/pmcc-legs'

const POSITION_ID = 'pmcc-1'
const NOW = '2026-09-14T15:00:00.000Z'
const F = pmccFixtures(POSITION_ID)
const THROUGH_LEAPS_ROLL = [
  ...F.OPEN,
  ...F.EXPIRE_1,
  ...F.SHORT_2,
  ...F.SHORT_ROLL,
  ...F.LEAPS_ROLL
]
const BACKGROUND = xyzBackgroundWithoutCycle9(POSITION_ID)

function seedPmcc(db: Database.Database): void {
  insertPosition(db, {
    id: POSITION_ID,
    ticker: 'XYZ',
    strategyType: 'PMCC',
    phase: 'PMCC_OPEN',
    openedDate: FIXED_DAY(0),
    accountId: null,
    notes: null,
    thesis: null,
    now: NOW
  })
}

function countRows(db: Database.Database, table: string): number {
  return (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n
}

interface SnapshotRow {
  id: string
  position_id: string
  basis_per_share: string
  total_premium_collected: string
  final_pnl: string | null
  trigger_event: string
  snapshot_at: string
  created_at: string
}

function snapshotRows(db: Database.Database): SnapshotRow[] {
  return db
    .prepare(
      `SELECT id, position_id, basis_per_share, total_premium_collected, final_pnl, trigger_event,
              snapshot_at, created_at
       FROM cost_basis_snapshots WHERE position_id = ? ORDER BY snapshot_at ASC, created_at ASC`
    )
    .all(POSITION_ID) as SnapshotRow[]
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('buildPmccContributions', () => {
  it('turns the opening legs into a LONG debit and a SHORT credit', () => {
    expect(buildPmccContributions(F.OPEN)).toEqual([
      { side: 'LONG', cashPerShare: '25.0000', contracts: 1, fees: '0.0000' },
      { side: 'SHORT', cashPerShare: '-2.0000', contracts: 1, fees: '0.0000' }
    ])
  })

  it("carries each leg's own fees", () => {
    expect(buildPmccContributions(F.FEES)).toEqual([
      { side: 'LONG', cashPerShare: '25.0000', contracts: 1, fees: '1.0000' },
      { side: 'SHORT', cashPerShare: '-2.0000', contracts: 1, fees: '1.0000' }
    ])
  })

  it("carries each leg's contracts", () => {
    expect(buildPmccContributions(F.THREE).map((c) => c.contracts)).toEqual([3, 3])
  })

  it('records a short-call expiration as a zero SHORT contribution', () => {
    expect(buildPmccContributions(F.EXPIRE_1)).toEqual([
      { side: 'SHORT', cashPerShare: '0.0000', contracts: 1, fees: '0.0000' }
    ])
  })

  it('records a short-call buyback as a positive SHORT contribution', () => {
    const close = makePmccLeg(POSITION_ID, {
      legRole: 'SHORT_CALL_CLOSE',
      action: 'BUY',
      strike: '110.0000',
      expiration: FIXED_DAY(32),
      fillDate: FIXED_DAY(20),
      premiumPerContract: '0.5500'
    })
    expect(buildPmccContributions([close])).toEqual([
      { side: 'SHORT', cashPerShare: '0.5500', contracts: 1, fees: '0.0000' }
    ])
  })

  it('a LEAPS sale contributes nothing to the ledger', () => {
    const close = makePmccLeg(POSITION_ID, {
      legRole: 'LEAPS_CLOSE',
      action: 'SELL',
      strike: '80.0000',
      expiration: FIXED_DAY(368),
      fillDate: FIXED_DAY(200),
      premiumPerContract: '24.1000'
    })
    expect(buildPmccContributions([...F.OPEN, close])).toEqual(buildPmccContributions(F.OPEN))
    expect(buildPmccContributions([close])).toEqual([])
  })

  it('records a short roll as one net SHORT debit, summing both halves’ fees', () => {
    const withFees = F.SHORT_ROLL.map((l) => ({ ...l, fees: '0.6500' }))
    expect(buildPmccContributions(withFees)).toEqual([
      { side: 'SHORT', cashPerShare: '0.6000', contracts: 1, fees: '1.3000' }
    ])
  })

  it('records a LEAPS roll as one net LONG credit (side from ROLL_FROM SELL)', () => {
    expect(buildPmccContributions(F.LEAPS_ROLL)).toEqual([
      { side: 'LONG', cashPerShare: '-2.5000', contracts: 1, fees: '0.0000' }
    ])
  })

  it("uses the roll's ROLL_TO contracts for the chain", () => {
    const legs = F.LEAPS_ROLL.map((l) => (l.legRole === 'ROLL_TO' ? { ...l, contracts: 2 } : l))
    expect(buildPmccContributions(legs)[0].contracts).toBe(2)
  })

  it('orders contributions by fill date then created_at, whatever the input order', () => {
    const shuffled = [...F.LEAPS_ROLL, ...F.SHORT_2, ...[...F.OPEN].reverse(), ...F.SHORT_ROLL]
    expect(buildPmccContributions(shuffled)).toEqual([
      { side: 'LONG', cashPerShare: '25.0000', contracts: 1, fees: '0.0000' },
      { side: 'SHORT', cashPerShare: '-2.0000', contracts: 1, fees: '0.0000' },
      { side: 'SHORT', cashPerShare: '-1.8000', contracts: 1, fees: '0.0000' },
      { side: 'SHORT', cashPerShare: '0.6000', contracts: 1, fees: '0.0000' },
      { side: 'LONG', cashPerShare: '-2.5000', contracts: 1, fees: '0.0000' }
    ])
  })

  it('places a roll chain at its earliest leg', () => {
    // Chain opened on day 63 but closed out on day 70; a short sold on day 65 sits after it.
    const chain = F.SHORT_ROLL.map((l) =>
      l.legRole === 'ROLL_TO' ? { ...l, fillDate: FIXED_DAY(70) } : l
    )
    const between = makePmccLeg(POSITION_ID, {
      legRole: 'SHORT_CALL_OPEN',
      action: 'SELL',
      strike: '115.0000',
      expiration: FIXED_DAY(90),
      fillDate: FIXED_DAY(65),
      premiumPerContract: '1.0000'
    })
    expect(buildPmccContributions([between, ...chain]).map((c) => c.cashPerShare)).toEqual([
      '0.6000',
      '-1.0000'
    ])
  })

  it('excludes a leg with a non-PMCC role and warns pmcc_ledger_unknown_leg_role', () => {
    const warnSpy = vi.spyOn(logger, 'warn')
    const csp = makePmccLeg(POSITION_ID, {
      legRole: 'CSP_OPEN',
      action: 'SELL',
      strike: '75.0000',
      expiration: FIXED_DAY(30),
      fillDate: FIXED_DAY(1),
      premiumPerContract: '1.0000'
    })

    expect(buildPmccContributions([...F.OPEN, csp])).toEqual(buildPmccContributions(F.OPEN))
    expect(warnSpy).toHaveBeenCalledWith(
      expect.objectContaining({ legRole: 'CSP_OPEN' }),
      'pmcc_ledger_unknown_leg_role'
    )
  })

  it('does not warn for roll legs or any PMCC role', () => {
    const warnSpy = vi.spyOn(logger, 'warn')
    buildPmccContributions(THROUGH_LEAPS_ROLL)
    expect(warnSpy).not.toHaveBeenCalledWith(expect.anything(), 'pmcc_ledger_unknown_leg_role')
  })

  it('returns no contributions for no legs', () => {
    expect(buildPmccContributions([])).toEqual([])
  })
})

describe('currentLongStrike', () => {
  it('is the LEAPS strike after the opening legs', () => {
    expect(currentLongStrike(F.OPEN)).toBe('80.0000')
  })

  it('is the new LEAPS strike after a LEAPS roll (the ROLL_TO BUY)', () => {
    expect(currentLongStrike(THROUGH_LEAPS_ROLL)).toBe('85.0000')
  })

  it("ignores a short roll's BUY half", () => {
    expect(currentLongStrike([...F.OPEN, ...F.SHORT_ROLL])).toBe('80.0000')
  })

  it('is null when there is no long BUY leg', () => {
    expect(currentLongStrike([...F.SHORT_2, ...F.SHORT_ROLL])).toBeNull()
    expect(currentLongStrike([])).toBeNull()
  })
})

describe('leapsContracts', () => {
  it("is the LEAPS leg's contracts", () => {
    expect(leapsContracts(F.OPEN)).toBe(1)
    expect(leapsContracts(F.THREE)).toBe(3)
  })

  it('is the newest long BUY leg’s contracts after a LEAPS roll', () => {
    const roll = F.LEAPS_ROLL.map((l) => (l.legRole === 'ROLL_TO' ? { ...l, contracts: 2 } : l))
    expect(leapsContracts([...F.OPEN, ...roll])).toBe(2)
  })
})

describe('pmccLedgerFromLegs', () => {
  it('opens at $23.00 / $2,300.00 with effective share cost $103.00', () => {
    expect(pmccLedgerFromLegs(F.OPEN)).toEqual({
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

  it('reaches $19.30 with effective share cost $104.30 after the LEAPS roll', () => {
    expect(pmccLedgerFromLegs(THROUGH_LEAPS_ROLL)).toMatchObject({
      basisPerShare: '19.3000',
      basisTotal: '1930.0000',
      leapsCostPerShare: '22.5000',
      effectiveShareCost: '104.3000'
    })
  })

  it('goes negative without clamping after enough short credits', () => {
    expect(pmccLedgerFromLegs([...THROUGH_LEAPS_ROLL, ...F.CYCLES])).toMatchObject({
      basisPerShare: '-0.4000',
      basisTotal: '-40.0000',
      effectiveShareCost: '84.6000',
      premiumRecoveredPercent: '101.7778'
    })
  })

  it('counts fees once on their own leg', () => {
    expect(pmccLedgerFromLegs(F.FEES)).toMatchObject({
      basisPerShare: '23.0200',
      basisTotal: '2302.0000',
      shortCreditsTotal: '199.0000'
    })
  })

  it('reports per share of the LEAPS contracts', () => {
    expect(pmccLedgerFromLegs(F.THREE)).toMatchObject({
      basisPerShare: '23.0000',
      basisTotal: '6900.0000'
    })
  })

  // [US-120] The sale settles the position; the basis it reports stays the basis at close.
  describe('after the LEAPS is sold to close', () => {
    const sale = (fees: string): LegRecord =>
      makePmccLeg(POSITION_ID, {
        legRole: 'LEAPS_CLOSE',
        action: 'SELL',
        strike: '85.0000',
        expiration: '2028-01-21',
        fillDate: '2027-07-19',
        premiumPerContract: '24.1000',
        fees
      })
    const XYZ_AT_CLOSE = {
      basisPerShare: '8.5000',
      basisTotal: '850.0000',
      leapsCostPerShare: '22.5000',
      shortCreditsPerShare: '14.0000',
      effectiveShareCost: '93.5000',
      premiumRecoveredPercent: '62.2222'
    }

    it.each([
      ['no fee', '0.0000'],
      ['a $0.65 fee', '0.6500']
    ])('is unchanged by a LEAPS_CLOSE SELL 24.10 with %s', (_label, fees) => {
      expect(pmccLedgerFromLegs([...BACKGROUND, sale(fees)])).toMatchObject(XYZ_AT_CLOSE)
    })
  })

  it('is null for no legs', () => {
    expect(pmccLedgerFromLegs([])).toBeNull()
  })

  it('is null when there is no long BUY leg', () => {
    expect(pmccLedgerFromLegs(F.SHORT_2)).toBeNull()
  })
})

describe('appendPmccSnapshot', () => {
  const SHORT_2_DATE = F.SHORT_2[0].fillDate

  function seedOpenAndExpired(): Database.Database {
    const db = makeTestDb()
    seedPmcc(db)
    insertLegs(db, [...F.OPEN, ...F.EXPIRE_1])
    return db
  }

  it('inserts one snapshot row for the leg event', () => {
    const db = seedOpenAndExpired()
    insertLegs(db, F.SHORT_2)

    appendPmccSnapshot(db, POSITION_ID, {
      triggerEvent: 'PMCC_SHORT_OPEN',
      eventDate: SHORT_2_DATE,
      now: NOW
    })

    const rows = snapshotRows(db)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      position_id: POSITION_ID,
      basis_per_share: '21.2000',
      total_premium_collected: '380.0000',
      final_pnl: null,
      trigger_event: 'PMCC_SHORT_OPEN',
      created_at: NOW
    })
    expect(rows[0].snapshot_at.startsWith(SHORT_2_DATE)).toBe(true)
  })

  it('throws and writes no snapshot when the position has no LEAPS leg', () => {
    const db = makeTestDb()
    seedPmcc(db)
    insertLegs(db, F.SHORT_2)

    expect(() =>
      appendPmccSnapshot(db, POSITION_ID, {
        triggerEvent: 'PMCC_SHORT_OPEN',
        eventDate: SHORT_2_DATE,
        now: NOW
      })
    ).toThrow(`PMCC position ${POSITION_ID} has no LEAPS leg`)
    expect(countRows(db, 'cost_basis_snapshots')).toBe(0)
  })

  it('returns the ledger and the snapshot record it wrote', () => {
    const db = seedOpenAndExpired()
    insertLegs(db, F.SHORT_2)

    const { ledger, snapshot } = appendPmccSnapshot(db, POSITION_ID, {
      triggerEvent: 'PMCC_SHORT_OPEN',
      eventDate: SHORT_2_DATE,
      now: NOW
    })

    expect(ledger).toMatchObject({ basisPerShare: '21.2000', shortCreditsTotal: '380.0000' })
    expect(snapshot).toEqual({
      id: snapshotRows(db)[0].id,
      positionId: POSITION_ID,
      basisPerShare: ledger.basisPerShare,
      totalPremiumCollected: ledger.shortCreditsTotal,
      finalPnl: null,
      triggerEvent: 'PMCC_SHORT_OPEN',
      snapshotAt: snapshotRows(db)[0].snapshot_at,
      createdAt: NOW
    })
  })

  it('sees a leg inserted earlier in the same db.transaction', () => {
    const db = seedOpenAndExpired()

    const { ledger } = db.transaction(() => {
      insertLegs(db, F.SHORT_2)
      return appendPmccSnapshot(db, POSITION_ID, {
        triggerEvent: 'PMCC_SHORT_OPEN',
        eventDate: SHORT_2_DATE,
        now: NOW
      })
    })()

    expect(ledger.basisPerShare).toBe('21.2000')
    expect(snapshotRows(db).map((r) => r.basis_per_share)).toEqual(['21.2000'])
  })

  it('records one net snapshot for a two-leg roll', () => {
    const db = seedOpenAndExpired()
    insertLegs(db, F.SHORT_2)

    db.transaction(() => {
      insertLegs(db, F.SHORT_ROLL)
      appendPmccSnapshot(db, POSITION_ID, {
        triggerEvent: 'PMCC_SHORT_ROLL',
        eventDate: F.SHORT_ROLL[0].fillDate,
        now: NOW
      })
    })()

    expect(snapshotRows(db)).toEqual([
      expect.objectContaining({
        basis_per_share: '21.8000',
        total_premium_collected: '320.0000',
        trigger_event: 'PMCC_SHORT_ROLL'
      })
    ])
  })

  it('rolls back the leg and the snapshot when the caller’s transaction throws', () => {
    const db = seedOpenAndExpired()
    const legsBefore = countRows(db, 'legs')
    const snapshotsBefore = countRows(db, 'cost_basis_snapshots')

    expect(() =>
      db.transaction(() => {
        insertLegs(db, F.SHORT_2)
        appendPmccSnapshot(db, POSITION_ID, {
          triggerEvent: 'PMCC_SHORT_OPEN',
          eventDate: SHORT_2_DATE,
          now: NOW
        })
        throw new Error('boom')
      })()
    ).toThrow('boom')

    expect(countRows(db, 'legs')).toBe(legsBefore)
    expect(countRows(db, 'cost_basis_snapshots')).toBe(snapshotsBefore)
  })

  it('rolls back the leg when the snapshot insert itself fails', () => {
    const db = seedOpenAndExpired()
    const legsBefore = countRows(db, 'legs')

    expect(() =>
      db.transaction(() => {
        insertLegs(db, F.SHORT_2)
        db.exec('DROP TABLE cost_basis_snapshots')
        appendPmccSnapshot(db, POSITION_ID, {
          triggerEvent: 'PMCC_SHORT_OPEN',
          eventDate: SHORT_2_DATE,
          now: NOW
        })
      })()
    ).toThrow()

    expect(countRows(db, 'legs')).toBe(legsBefore)
  })

  it('logs pmcc_basis_recalculated at INFO and its inputs at DEBUG', () => {
    const db = seedOpenAndExpired()
    insertLegs(db, [...F.SHORT_2, ...F.SHORT_ROLL])
    const infoSpy = vi.spyOn(logger, 'info')
    const debugSpy = vi.spyOn(logger, 'debug')

    appendPmccSnapshot(db, POSITION_ID, {
      triggerEvent: 'PMCC_SHORT_ROLL',
      eventDate: F.SHORT_ROLL[0].fillDate,
      now: NOW
    })

    expect(infoSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        positionId: POSITION_ID,
        triggerEvent: 'PMCC_SHORT_ROLL',
        basisPerShare: '21.8000',
        basisTotal: '2180.0000'
      }),
      'pmcc_basis_recalculated'
    )
    expect(debugSpy).toHaveBeenCalledWith(expect.anything(), 'pmcc_ledger_contributions')
    expect(debugSpy).toHaveBeenCalledWith(expect.anything(), 'pmcc_roll_chains')
  })

  it('agrees with pmccLedgerFromLegs(readLegs(...)) after every leg event', () => {
    const db = makeTestDb()
    seedPmcc(db)
    const events = [
      { legs: F.OPEN, triggerEvent: 'PMCC_OPEN' },
      { legs: F.EXPIRE_1, triggerEvent: 'PMCC_SHORT_EXPIRED' },
      { legs: F.SHORT_2, triggerEvent: 'PMCC_SHORT_OPEN' },
      { legs: F.SHORT_ROLL, triggerEvent: 'PMCC_SHORT_ROLL' },
      { legs: F.LEAPS_ROLL, triggerEvent: 'PMCC_LEAPS_ROLL' },
      { legs: F.CYCLES, triggerEvent: 'PMCC_SHORT_OPEN' }
    ] as const

    const newestBases = events.map(({ legs, triggerEvent }) => {
      db.transaction(() => {
        insertLegs(db, legs)
        appendPmccSnapshot(db, POSITION_ID, { triggerEvent, eventDate: legs[0].fillDate, now: NOW })
      })()
      const newest = snapshotRows(db).at(-1)
      expect(newest).toBeDefined()
      if (!newest) throw new Error(`no snapshot after ${triggerEvent}`)
      const ledger = pmccLedgerFromLegs(readLegs(db, POSITION_ID))
      expect(ledger).not.toBeNull()
      if (!ledger) throw new Error(`no PMCC ledger after ${triggerEvent}`)
      expect(newest.basis_per_share).toBe(ledger.basisPerShare)
      return newest.basis_per_share
    })

    expect(newestBases).toEqual(['23.0000', '23.0000', '21.2000', '21.8000', '19.3000', '-0.4000'])
  })
})

// [US-120] The terminal snapshot: selling the LEAPS closes the PMCC and records its final P&L.
describe('appendPmccSnapshot — the terminal snapshot', () => {
  const CLOSED_ON = '2027-07-19'
  const SALE = makePmccLeg(POSITION_ID, {
    legRole: 'LEAPS_CLOSE',
    action: 'SELL',
    strike: '85.0000',
    expiration: '2028-01-21',
    fillDate: CLOSED_ON,
    premiumPerContract: '24.1000'
  })

  function seedBackground(): Database.Database {
    const db = makeTestDb()
    seedPmcc(db)
    insertLegs(db, BACKGROUND)
    return db
  }

  /** Records the sale and its terminal snapshot, as closePmccPosition will. */
  function appendClose(db: Database.Database): AppendPmccSnapshotResult<'PMCC_LEAPS_CLOSED'> {
    insertLegs(db, [SALE])
    return appendPmccSnapshot(db, POSITION_ID, {
      triggerEvent: 'PMCC_LEAPS_CLOSED',
      eventDate: CLOSED_ON,
      now: NOW,
      finalPnl: '1560.0000'
    })
  }

  it('writes final_pnl with the basis at close, the short credits and the sale date', () => {
    const db = seedBackground()
    appendClose(db)

    const [row] = snapshotRows(db)
    expect(row).toMatchObject({
      final_pnl: '1560.0000',
      basis_per_share: '8.5000',
      total_premium_collected: '1400.0000',
      trigger_event: 'PMCC_LEAPS_CLOSED'
    })
    expect(row.snapshot_at.startsWith(`${CLOSED_ON}T`)).toBe(true)
  })

  it('returns the final P&L on the snapshot, typed as a string', () => {
    const { snapshot } = appendClose(seedBackground())

    expect(snapshot.finalPnl).toBe('1560.0000')
    expectTypeOf(snapshot.finalPnl).toEqualTypeOf<string>()
  })

  it('still writes NULL, typed null, for a non-terminal trigger', () => {
    const db = seedBackground()
    const { snapshot } = appendPmccSnapshot(db, POSITION_ID, {
      triggerEvent: 'PMCC_SHORT_EXPIRED',
      eventDate: '2027-07-16',
      now: NOW
    })

    expect(snapshotRows(db)[0].final_pnl).toBeNull()
    expect(snapshot.finalPnl).toBeNull()
    expectTypeOf(snapshot.finalPnl).toEqualTypeOf<null>()
  })

  it('appends: the prior snapshot row is unchanged and the count rises by one', () => {
    const db = seedBackground()
    appendPmccSnapshot(db, POSITION_ID, {
      triggerEvent: 'PMCC_SHORT_EXPIRED',
      eventDate: '2027-07-16',
      now: NOW
    })
    const [prior] = snapshotRows(db)

    appendClose(db)

    const rows = snapshotRows(db)
    expect(rows).toHaveLength(2)
    expect(rows[0]).toEqual(prior)
  })

  it('takes finalPnl exactly when the trigger is terminal', () => {
    const at = { eventDate: CLOSED_ON, now: NOW }
    // @ts-expect-error a terminal snapshot must carry its final P&L
    const terminalWithout: AppendPmccSnapshotOptions<'PMCC_LEAPS_CLOSED'> = {
      ...at,
      triggerEvent: 'PMCC_LEAPS_CLOSED'
    }
    const openWith: AppendPmccSnapshotOptions<'PMCC_SHORT_ROLL'> = {
      ...at,
      triggerEvent: 'PMCC_SHORT_ROLL',
      // @ts-expect-error a snapshot of an open position has no final P&L
      finalPnl: '1560.0000'
    }
    expectTypeOf(terminalWithout).toHaveProperty('finalPnl').toEqualTypeOf<string>()
    expectTypeOf(openWith).toHaveProperty('finalPnl').toEqualTypeOf<undefined>()
  })
})

// [US-104] Open-leg selectors — which LEAPS and which short call are open now.
describe('currentShortCallLeg', () => {
  const role = (legs: LegRecord[], legRole: string): LegRecord => {
    const found = legs.find((l) => l.legRole === legRole)
    if (!found) throw new Error(`fixture has no ${legRole}`)
    return found
  }

  it('is the SHORT_CALL_OPEN after the opening legs', () => {
    expect(currentShortCallLeg(F.OPEN)).toEqual(role(F.OPEN, 'SHORT_CALL_OPEN'))
  })

  it('is null after the short call expires', () => {
    expect(currentShortCallLeg([...F.OPEN, ...F.EXPIRE_1])).toBeNull()
  })

  it('is the $108 SHORT_CALL_OPEN after a new short opens', () => {
    const short = currentShortCallLeg([...F.OPEN, ...F.EXPIRE_1, ...F.SHORT_2])
    expect(short).toEqual(F.SHORT_2[0])
    expect(short?.strike).toBe('108.0000')
  })

  it("is the short roll's $112 ROLL_TO after a short roll", () => {
    const short = currentShortCallLeg([...F.OPEN, ...F.EXPIRE_1, ...F.SHORT_2, ...F.SHORT_ROLL])
    expect(short).toEqual(role(F.SHORT_ROLL, 'ROLL_TO'))
    expect(short?.strike).toBe('112.0000')
  })

  it('is unchanged by a LEAPS roll (a long-side chain)', () => {
    expect(currentShortCallLeg(THROUGH_LEAPS_ROLL)).toEqual(role(F.SHORT_ROLL, 'ROLL_TO'))
  })

  it('does not depend on input order', () => {
    expect(currentShortCallLeg([...THROUGH_LEAPS_ROLL].reverse())).toEqual(
      role(F.SHORT_ROLL, 'ROLL_TO')
    )
  })

  it.each([
    ['SHORT_CALL_CLOSE', 'BUY', '0.5000'],
    ['SHORT_CALL_ASSIGNED', 'ASSIGN', '0.0000']
  ] as const)('is null after a %s row closes it', (legRole, action, premium) => {
    const close = makePmccLeg(POSITION_ID, {
      legRole,
      action,
      strike: '110.0000',
      expiration: FIXED_DAY(32),
      fillDate: FIXED_DAY(20),
      premiumPerContract: premium
    })
    expect(currentShortCallLeg([...F.OPEN, close])).toBeNull()
  })

  it('is null for no legs', () => {
    expect(currentShortCallLeg([])).toBeNull()
  })
})

describe('isShortCallRoll', () => {
  it('is true for a short roll, whose ROLL_FROM buys back the short call', () => {
    const [chain] = groupRollChains(F.SHORT_ROLL)
    expect(isShortCallRoll(chain)).toBe(true)
  })

  it('is false for a LEAPS roll, whose ROLL_FROM sells the old LEAPS', () => {
    const [chain] = groupRollChains(F.LEAPS_ROLL)
    expect(isShortCallRoll(chain)).toBe(false)
  })
})

describe('currentLeapsLeg', () => {
  it('is the LEAPS_OPEN after the opening legs', () => {
    expect(currentLeapsLeg(F.OPEN)?.legRole).toBe('LEAPS_OPEN')
  })

  it("is the LEAPS roll's $85 ROLL_TO after a LEAPS roll", () => {
    const long = currentLeapsLeg(THROUGH_LEAPS_ROLL)
    expect(long).toEqual(F.LEAPS_ROLL.find((l) => l.legRole === 'ROLL_TO'))
    expect(long?.strike).toBe('85.0000')
  })

  it('is null when there is no long leg', () => {
    expect(currentLeapsLeg([])).toBeNull()
  })
})

describe('pmccOpenLegs', () => {
  it('is null for no legs', () => {
    expect(pmccOpenLegs([])).toBeNull()
  })

  it('is null when there is no long leg', () => {
    expect(pmccOpenLegs([...F.SHORT_2])).toBeNull()
  })

  it('is the LEAPS and the open short after the opening legs', () => {
    expect(pmccOpenLegs(F.OPEN)).toEqual({ long: F.OPEN[0], short: F.OPEN[1] })
  })

  it('has a null short after the short call expires', () => {
    expect(pmccOpenLegs([...F.OPEN, ...F.EXPIRE_1])).toEqual({ long: F.OPEN[0], short: null })
  })
})

// [US-115] Ledger helpers for selling the next short call: the fill-date floor and the cycle number.
describe('lastShortRetiredOn', () => {
  const shortLeg = (
    legRole: 'SHORT_CALL_CLOSE' | 'SHORT_CALL_ASSIGNED',
    action: 'BUY' | 'ASSIGN',
    fillDate: string
  ): LegRecord =>
    makePmccLeg(POSITION_ID, {
      legRole,
      action,
      strike: '112.0000',
      expiration: '2027-07-16',
      fillDate,
      premiumPerContract: action === 'BUY' ? '0.5000' : '0.0000'
    })

  it('is null when no leg retired a short call', () => {
    expect(lastShortRetiredOn(F.OPEN)).toBeNull()
    expect(lastShortRetiredOn([])).toBeNull()
  })

  it("is cycle 8's 2027-07-16 expiration on the Background without cycle 9", () => {
    expect(lastShortRetiredOn(BACKGROUND)).toBe('2027-07-16')
  })

  it('does not depend on input order', () => {
    expect(lastShortRetiredOn([...BACKGROUND].reverse())).toBe('2027-07-16')
  })

  it('is a SHORT_CALL_CLOSE filled 2027-07-18, after it, wherever the leg sits in the list', () => {
    const close = shortLeg('SHORT_CALL_CLOSE', 'BUY', '2027-07-18')
    expect(lastShortRetiredOn([...BACKGROUND, close])).toBe('2027-07-18')
    expect(lastShortRetiredOn([close, ...BACKGROUND])).toBe('2027-07-18')
  })

  it('counts a SHORT_CALL_ASSIGNED', () => {
    const assigned = shortLeg('SHORT_CALL_ASSIGNED', 'ASSIGN', '2027-07-20')
    expect(lastShortRetiredOn([...BACKGROUND, assigned])).toBe('2027-07-20')
    expect(lastShortRetiredOn([...F.OPEN, ...F.ASSIGNED_1])).toBe('2026-10-16')
  })

  it.each([
    ['a LEAPS_CLOSE', F.LEAPS_CLOSE_1],
    ["a short roll's ROLL_FROM", F.SHORT_ROLL]
  ])('does not count %s', (_label, legs) => {
    expect(lastShortRetiredOn([...F.OPEN, ...legs])).toBeNull()
    expect(lastShortRetiredOn([...F.OPEN, ...F.EXPIRE_1, ...legs])).toBe('2026-10-16')
  })
})

describe('nextPmccCycleNumber', () => {
  const timelineCycleCount = (legs: LegRecord[]): number => {
    const timeline = pmccTimelineFromLegs(legs, { valuationDate: '2027-07-23', closedDate: null })
    if (timeline === null) throw new Error('fixture has no LEAPS leg')
    return timeline.cycles.length
  }

  it('is 1 before any short call is sold', () => {
    expect(nextPmccCycleNumber([F.OPEN[0]])).toBe(1)
  })

  it('is 2 after the opening legs (one SHORT_CALL_OPEN)', () => {
    expect(nextPmccCycleNumber(F.OPEN)).toBe(2)
  })

  it("is not moved by a short roll's ROLL_TO", () => {
    expect(nextPmccCycleNumber([...F.OPEN, ...F.SHORT_ROLL])).toBe(2)
  })

  it('is 9 on the Background without cycle 9 (eight opens, one short roll)', () => {
    expect(nextPmccCycleNumber(BACKGROUND)).toBe(9)
  })

  it.each([
    ['the opening legs', F.OPEN],
    [
      'three cycles through a short roll and a LEAPS roll',
      [...THROUGH_LEAPS_ROLL, ...F.EXPIRE_2, ...F.CYCLES]
    ],
    ['the Background without cycle 9', BACKGROUND]
  ])('equals the US-109 timeline cycle count + 1 on %s', (_label, legs) => {
    expect(nextPmccCycleNumber(legs)).toBe(timelineCycleCount(legs) + 1)
  })
})

// [US-111] Short call assignment: the settlement legs settle the position and move nothing, the
// cover rides on the SHORT_CALL_ASSIGNED leg, and the assignment triggers write the snapshot.
describe('short call assignment (US-111)', () => {
  const XYZ = xyzBackground(POSITION_ID)
  const ASSIGNMENT = xyzAssignmentLegs(POSITION_ID) satisfies Record<
    PmccAssignmentSettlement,
    LegRecord[]
  >
  const SETTLEMENTS = Object.keys(ASSIGNMENT) as PmccAssignmentSettlement[]

  it('reads the XYZ Background at $6.55 / share, $1,595.00 credits, $91.55 effective', () => {
    expect(pmccLedgerFromLegs(XYZ)).toMatchObject({
      basisPerShare: '6.5500',
      basisTotal: '655.0000',
      shortCreditsPerShare: '15.9500',
      shortCreditsTotal: '1595.0000',
      effectiveShareCost: '91.5500'
    })
  })

  describe('a settlement leg contributes nothing', () => {
    it.each([
      ['LEAPS_EXERCISED', xyzLeapsExercised(POSITION_ID)],
      ['ASSIGNMENT_COVER', xyzAssignmentCover(POSITION_ID)]
    ])('a %s leg leaves the basis at $6.55 and logs no unknown-role warning', (_role, leg) => {
      const warnSpy = vi.spyOn(logger, 'warn')

      expect(pmccLedgerFromLegs([...XYZ, leg])).toMatchObject({
        basisPerShare: '6.5500',
        basisTotal: '655.0000',
        shortCreditsTotal: '1595.0000'
      })
      expect(buildPmccContributions([leg])).toEqual([])
      expect(warnSpy).not.toHaveBeenCalledWith(expect.anything(), 'pmcc_ledger_unknown_leg_role')
    })
  })

  describe('the cover rides on the SHORT_CALL_ASSIGNED leg', () => {
    it.each([
      [
        'ASSIGN at 0',
        {},
        { basisPerShare: '6.5500', shortCreditsPerShare: '15.9500', effectiveShareCost: '91.5500' }
      ],
      [
        'BUY 3.40 (a cover debit)',
        { action: 'BUY', premiumPerContract: '3.4000' },
        {
          basisPerShare: '9.9500',
          basisTotal: '995.0000',
          shortCreditsPerShare: '12.5500',
          shortCreditsTotal: '1255.0000',
          effectiveShareCost: '94.9500'
        }
      ],
      [
        'BUY 3.40 with the $1.00 share fee',
        { action: 'BUY', premiumPerContract: '3.4000', fees: '1.0000' },
        { basisPerShare: '9.9600', basisTotal: '996.0000' }
      ],
      [
        'SELL 0.50 (a cover credit)',
        { action: 'SELL', premiumPerContract: '0.5000' },
        { basisPerShare: '6.0500', basisTotal: '605.0000' }
      ]
    ] as const)('%s', (_label, cover, expected) => {
      expect(pmccLedgerFromLegs([...XYZ, xyzCycle9Assigned(POSITION_ID, cover)])).toMatchObject(
        expected
      )
    })

    it.each([
      ['EXERCISE', '6.5500', '1595.0000'],
      ['SELL_AND_COVER', '6.5500', '1595.0000'],
      ['COVER_AND_KEEP', '9.9500', '1255.0000']
    ] as const)("%s's legs read basis %s, short credits %s", (settlement, basis, credits) => {
      expect(pmccLedgerFromLegs([...XYZ, ...ASSIGNMENT[settlement]])).toMatchObject({
        basisPerShare: basis,
        shortCreditsTotal: credits
      })
    })
  })

  describe('after the assignment', () => {
    it('has cycle 9 open before it', () => {
      expect(currentShortCallLeg(XYZ)?.strike).toBe('118.0000')
    })

    it.each(SETTLEMENTS)('%s: no short is open and the short retired on 2027-08-20', (s) => {
      const legs = [...XYZ, ...ASSIGNMENT[s]]
      expect(currentShortCallLeg(legs)).toBeNull()
      expect(pmccOpenLegs(legs)?.short).toBeNull()
      expect(lastShortRetiredOn(legs)).toBe('2027-08-20')
    })

    it('an early assignment on 2027-08-11 retires the short on its own date', () => {
      const legs = [...XYZ, xyzCycle9Assigned(POSITION_ID, { fillDate: '2027-08-11' })]
      expect(currentShortCallLeg(legs)).toBeNull()
      expect(lastShortRetiredOn(legs)).toBe('2027-08-11')
    })

    it.each(SETTLEMENTS)('%s: the open LEAPS leg is the $85 · 2028-01-21 as before', (s) => {
      const before = currentLeapsLeg(XYZ)
      expect(before).toMatchObject({ strike: '85.0000', expiration: '2028-01-21' })
      expect(currentLeapsLeg([...XYZ, ...ASSIGNMENT[s]])).toEqual(before)
      expect(pmccOpenLegs([...XYZ, ...ASSIGNMENT[s]])?.long).toEqual(before)
    })
  })

  describe('appendPmccSnapshot with an assignment trigger', () => {
    function seedAssigned(settlement: PmccAssignmentSettlement): Database.Database {
      const db = makeTestDb()
      seedPmcc(db)
      insertLegs(db, [...XYZ, ...ASSIGNMENT[settlement]])
      return db
    }

    it.each([
      ['EXERCISE', '2027-08-20', '2645.0000'],
      ['SELL_AND_COVER', '2027-08-23', '2725.0000']
    ] as const)(
      '%s: PMCC_ASSIGNMENT_CLOSED writes final_pnl with the basis at assignment',
      (settlement, closedOn, finalPnl) => {
        const db = seedAssigned(settlement)

        const { snapshot } = appendPmccSnapshot(db, POSITION_ID, {
          triggerEvent: 'PMCC_ASSIGNMENT_CLOSED',
          eventDate: closedOn,
          now: NOW,
          finalPnl
        })

        const [row] = snapshotRows(db)
        expect(row).toMatchObject({
          final_pnl: finalPnl,
          basis_per_share: '6.5500',
          total_premium_collected: '1595.0000',
          trigger_event: 'PMCC_ASSIGNMENT_CLOSED'
        })
        expect(row.snapshot_at.startsWith(`${closedOn}T`)).toBe(true)
        expect(snapshot.finalPnl).toBe(finalPnl)
        expectTypeOf(snapshot.finalPnl).toEqualTypeOf<string>()
      }
    )

    it('COVER_AND_KEEP: PMCC_SHORT_ASSIGNED writes NULL with the basis after the cover', () => {
      const db = seedAssigned('COVER_AND_KEEP')

      const { snapshot } = appendPmccSnapshot(db, POSITION_ID, {
        triggerEvent: 'PMCC_SHORT_ASSIGNED',
        eventDate: '2027-08-23',
        now: NOW
      })

      const [row] = snapshotRows(db)
      expect(row).toMatchObject({
        final_pnl: null,
        basis_per_share: '9.9500',
        total_premium_collected: '1255.0000',
        trigger_event: 'PMCC_SHORT_ASSIGNED'
      })
      expect(row.snapshot_at.startsWith('2027-08-23T')).toBe(true)
      expect(snapshot.finalPnl).toBeNull()
      expectTypeOf(snapshot.finalPnl).toEqualTypeOf<null>()
    })

    it('takes finalPnl for PMCC_ASSIGNMENT_CLOSED and rejects it for PMCC_SHORT_ASSIGNED', () => {
      const at = { eventDate: '2027-08-23', now: NOW }
      // @ts-expect-error a closing assignment must carry its final P&L
      const closedWithout: AppendPmccSnapshotOptions<'PMCC_ASSIGNMENT_CLOSED'> = {
        ...at,
        triggerEvent: 'PMCC_ASSIGNMENT_CLOSED'
      }
      const keptWith: AppendPmccSnapshotOptions<'PMCC_SHORT_ASSIGNED'> = {
        ...at,
        triggerEvent: 'PMCC_SHORT_ASSIGNED',
        // @ts-expect-error cover-and-keep leaves the PMCC open, so it has no final P&L
        finalPnl: '2725.0000'
      }
      expectTypeOf(closedWithout).toHaveProperty('finalPnl').toEqualTypeOf<string>()
      expectTypeOf(keptWith).toHaveProperty('finalPnl').toEqualTypeOf<undefined>()
    })
  })
})
