import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ValidationError } from '../core/lifecycle'
import type { ServiceToday } from '../dates'
import { logger } from '../logger'
import { isoDate, makeTestDb, TEST_TODAY } from '../test-utils'
import { closeCoveredCallPosition } from './close-covered-call-position'
import { getPosition } from './get-position'
import { recordAaplWheelThroughCcOpen } from './test-fixtures/wheel-chain'
import { assignCspPosition } from './assign-csp-position'
import { openCoveredCallPosition } from './open-covered-call-position'
import { createPosition } from './positions'
import { rollCcPosition } from './roll-cc-position'
import type { RollCcPayload } from '../schemas'

// ── Helpers ──────────────────────────────────────────────────────────────────

/** The day the pre-US-127 cases record on: they open their call on the wall clock's today. */
const asOfToday = (): ServiceToday => ({ today: isoDate(0) })

function makeOpenCcPosition(db: ReturnType<typeof makeTestDb>): {
  positionId: string
  ccStrike: string
  ccExpiration: string
} {
  const { position } = createPosition(
    db,
    {
      ticker: 'AAPL',
      strike: 180,
      expiration: isoDate(30),
      contracts: 1,
      premiumPerContract: 2.5,
      fillDate: '2026-01-03'
    },
    { today: TEST_TODAY }
  )

  assignCspPosition(db, position.id, {
    positionId: position.id,
    assignmentDate: '2026-01-17'
  })

  const ccExpiration = isoDate(30)
  openCoveredCallPosition(
    db,
    position.id,
    {
      positionId: position.id,
      strike: 185,
      expiration: ccExpiration,
      contracts: 1,
      premiumPerContract: 1.0,
      fillDate: isoDate(0)
    },
    { today: TEST_TODAY }
  )

  return { positionId: position.id, ccStrike: '185.0000', ccExpiration }
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('rollCcPosition', () => {
  it('happy path (net credit) — creates ROLL_FROM BUY CALL and ROLL_TO SELL CALL with lower basisPerShare', () => {
    const db = makeTestDb()
    const { positionId, ccExpiration } = makeOpenCcPosition(db)

    const result = rollCcPosition(
      db,
      positionId,
      {
        positionId,
        costToClosePerContract: 1.5,
        newPremiumPerContract: 2.2,
        newExpiration: isoDate(60),
        newStrike: 188
      },
      asOfToday()
    )

    expect(result.position.phase).toBe('CC_OPEN')
    expect(result.position.status).toBe('ACTIVE')

    expect(result.rollFromLeg.legRole).toBe('ROLL_FROM')
    expect(result.rollFromLeg.action).toBe('BUY')
    expect(result.rollFromLeg.instrumentType).toBe('CALL')
    expect(result.rollFromLeg.strike).toBe('185.0000')
    expect(result.rollFromLeg.expiration).toBe(ccExpiration)
    expect(result.rollFromLeg.premiumPerContract).toBe('1.5000')

    expect(result.rollToLeg.legRole).toBe('ROLL_TO')
    expect(result.rollToLeg.action).toBe('SELL')
    expect(result.rollToLeg.instrumentType).toBe('CALL')
    expect(result.rollToLeg.expiration).toBe(isoDate(60))
    expect(result.rollToLeg.premiumPerContract).toBe('2.2000')

    // Net credit reduces basis
    const prevBasis = 176.5 // 180 - 2.50 (CSP) - 1.00 (CC open)
    expect(parseFloat(result.costBasisSnapshot.basisPerShare)).toBeLessThan(prevBasis)
  })

  it('snapshot has triggerEvent CC_ROLL', () => {
    const db = makeTestDb()
    const { positionId } = makeOpenCcPosition(db)

    const result = rollCcPosition(
      db,
      positionId,
      {
        positionId,
        costToClosePerContract: 1.5,
        newPremiumPerContract: 2.2,
        newExpiration: isoDate(60),
        newStrike: 188
      },
      asOfToday()
    )

    expect(result.costBasisSnapshot.triggerEvent).toBe('CC_ROLL')
  })

  it('happy path (net debit) — snapshot has higher basisPerShare', () => {
    const db = makeTestDb()
    const { positionId } = makeOpenCcPosition(db)

    const result = rollCcPosition(
      db,
      positionId,
      {
        positionId,
        costToClosePerContract: 3.0,
        newPremiumPerContract: 2.0,
        newExpiration: isoDate(60)
      },
      asOfToday()
    )

    // Net debit increases basis
    const prevBasis = 176.5
    expect(parseFloat(result.costBasisSnapshot.basisPerShare)).toBeGreaterThan(prevBasis)
  })

  it('roll preserves contracts count', () => {
    const db = makeTestDb()
    const { positionId } = makeOpenCcPosition(db)

    const result = rollCcPosition(
      db,
      positionId,
      {
        positionId,
        costToClosePerContract: 1.5,
        newPremiumPerContract: 2.2,
        newExpiration: isoDate(60),
        newStrike: 188
      },
      asOfToday()
    )

    expect(result.rollFromLeg.contracts).toBe(1)
    expect(result.rollToLeg.contracts).toBe(1)
  })

  it('throws not_found when positionId does not exist', () => {
    const db = makeTestDb()
    const fakeId = '00000000-0000-0000-0000-000000000000'

    try {
      rollCcPosition(
        db,
        fakeId,
        {
          positionId: fakeId,
          costToClosePerContract: 1.5,
          newPremiumPerContract: 2.2,
          newExpiration: isoDate(60)
        },
        asOfToday()
      )
      expect.fail('Expected ValidationError')
    } catch (err) {
      expect(err).toBeInstanceOf(ValidationError)
      expect((err as ValidationError).field).toBe('__root__')
      expect((err as ValidationError).code).toBe('not_found')
    }
  })

  it('throws ValidationError(no_snapshot) when position has no cost basis snapshot', () => {
    const db = makeTestDb()
    const { positionId } = makeOpenCcPosition(db)

    // Delete snapshots so costBasisSnapshot is null
    db.prepare('DELETE FROM cost_basis_snapshots WHERE position_id = ?').run(positionId)

    try {
      rollCcPosition(
        db,
        positionId,
        {
          positionId,
          costToClosePerContract: 1.5,
          newPremiumPerContract: 2.2,
          newExpiration: isoDate(60)
        },
        asOfToday()
      )
      expect.fail('Expected ValidationError')
    } catch (err) {
      expect(err).toBeInstanceOf(ValidationError)
      expect((err as ValidationError).field).toBe('__root__')
      expect((err as ValidationError).code).toBe('no_snapshot')
    }
  })

  it('throws invalid_phase when position is not CC_OPEN', () => {
    const db = makeTestDb()
    const { position } = createPosition(
      db,
      {
        ticker: 'AAPL',
        strike: 180,
        expiration: isoDate(30),
        contracts: 1,
        premiumPerContract: 3.5
      },
      { today: TEST_TODAY }
    )

    try {
      rollCcPosition(
        db,
        position.id,
        {
          positionId: position.id,
          costToClosePerContract: 1.5,
          newPremiumPerContract: 2.2,
          newExpiration: isoDate(60)
        },
        asOfToday()
      )
      expect.fail('Expected ValidationError')
    } catch (err) {
      expect(err).toBeInstanceOf(ValidationError)
      expect((err as ValidationError).field).toBe('__phase__')
      expect((err as ValidationError).code).toBe('invalid_phase')
    }
  })

  it('throws no_change when both strike and expiration unchanged', () => {
    const db = makeTestDb()
    const { positionId, ccStrike, ccExpiration } = makeOpenCcPosition(db)
    const strikeNum = parseFloat(ccStrike)

    try {
      rollCcPosition(
        db,
        positionId,
        {
          positionId,
          costToClosePerContract: 1.5,
          newPremiumPerContract: 2.2,
          newExpiration: ccExpiration,
          newStrike: strikeNum
        },
        asOfToday()
      )
      expect.fail('Expected ValidationError')
    } catch (err) {
      expect(err).toBeInstanceOf(ValidationError)
      expect((err as ValidationError).field).toBe('__roll__')
      expect((err as ValidationError).code).toBe('no_change')
    }
  })

  it('newStrike defaults to current CC strike when omitted', () => {
    const db = makeTestDb()
    const { positionId, ccStrike } = makeOpenCcPosition(db)

    const result = rollCcPosition(
      db,
      positionId,
      {
        positionId,
        costToClosePerContract: 1.5,
        newPremiumPerContract: 2.2,
        newExpiration: isoDate(60)
      },
      asOfToday()
    )

    expect(result.rollToLeg.strike).toBe(ccStrike)
  })

  it('uses today as fillDate when not provided', () => {
    const db = makeTestDb()
    const { positionId } = makeOpenCcPosition(db)

    const result = rollCcPosition(
      db,
      positionId,
      {
        positionId,
        costToClosePerContract: 1.5,
        newPremiumPerContract: 2.2,
        newExpiration: isoDate(60)
      },
      asOfToday()
    )

    const today = isoDate(0)
    expect(result.rollFromLeg.fillDate).toBe(today)
    expect(result.rollToLeg.fillDate).toBe(today)
  })

  it('both legs have the same roll_chain_id in the DB', () => {
    const db = makeTestDb()
    const { positionId } = makeOpenCcPosition(db)

    const result = rollCcPosition(
      db,
      positionId,
      {
        positionId,
        costToClosePerContract: 1.5,
        newPremiumPerContract: 2.2,
        newExpiration: isoDate(60)
      },
      asOfToday()
    )

    const rollFromRow = db
      .prepare(`SELECT roll_chain_id FROM legs WHERE position_id = ? AND leg_role = 'ROLL_FROM'`)
      .get(positionId) as Record<string, unknown> | undefined
    const rollToRow = db
      .prepare(`SELECT roll_chain_id FROM legs WHERE position_id = ? AND leg_role = 'ROLL_TO'`)
      .get(positionId) as Record<string, unknown> | undefined

    expect(rollFromRow?.roll_chain_id).toBe(result.rollChainId)
    expect(rollToRow?.roll_chain_id).toBe(result.rollChainId)
  })

  describe('phase rejection', () => {
    const rollPayload = (positionId: string): RollCcPayload => ({
      positionId,
      costToClosePerContract: 1.5,
      newPremiumPerContract: 2.2,
      newExpiration: isoDate(60),
      newStrike: 188
    })

    // CSP_OPEN: the active-leg subquery finds the original CSP_OPEN leg,
    // so the lifecycle engine rejects with invalid_phase.
    it('rejects roll when phase is CSP_OPEN (lifecycle rejection)', () => {
      const db = makeTestDb()
      const { positionId } = makeOpenCcPosition(db)

      db.prepare(`UPDATE positions SET phase = 'CSP_OPEN' WHERE id = ?`).run(positionId)

      try {
        rollCcPosition(db, positionId, rollPayload(positionId), asOfToday())
        expect.fail('Expected ValidationError')
      } catch (err) {
        expect(err).toBeInstanceOf(ValidationError)
        expect((err as ValidationError).field).toBe('__phase__')
        expect((err as ValidationError).code).toBe('invalid_phase')
      }

      const detail = db.prepare(`SELECT phase FROM positions WHERE id = ?`).get(positionId) as {
        phase: string
      }
      expect(detail.phase).toBe('CSP_OPEN')
    })

    // Non-CC_OPEN phases (other than CSP_OPEN) where the active-leg subquery
    // returns null — rejected with no_active_leg before reaching the lifecycle engine.
    it.each([
      'HOLDING_SHARES',
      'WHEEL_COMPLETE',
      'CSP_EXPIRED',
      'CSP_CLOSED_PROFIT',
      'CSP_CLOSED_LOSS',
      'CC_EXPIRED',
      'CC_CLOSED_PROFIT',
      'CC_CLOSED_LOSS'
    ] as const)('rejects roll when phase is %s (no active leg)', (phase) => {
      const db = makeTestDb()
      const { positionId } = makeOpenCcPosition(db)

      db.prepare(`UPDATE positions SET phase = ? WHERE id = ?`).run(phase, positionId)

      try {
        rollCcPosition(db, positionId, rollPayload(positionId), asOfToday())
        expect.fail('Expected ValidationError')
      } catch (err) {
        expect(err).toBeInstanceOf(ValidationError)
        expect((err as ValidationError).field).toBe('__root__')
        expect((err as ValidationError).code).toBe('no_active_leg')
      }

      // Phase unchanged after rejection
      const detail = db.prepare(`SELECT phase FROM positions WHERE id = ?`).get(positionId) as {
        phase: string
      }
      expect(detail.phase).toBe(phase)
    })
  })

  it('CC roll up to higher strike — basis decreases only by net credit, strike delta ignored', () => {
    // makeOpenCcPosition: CSP 180/-2.50 → assign → CC 185/-1.00
    // Assignment basis: 180 - 2.50 = 177.50
    // After CC open: 177.50 - 1.00 = 176.50
    // Roll CC from 185 → 190: net credit = 2.80 - 2.00 = 0.80
    // Expected: 176.50 - 0.80 = 175.70 (NOT 175.70 + 5 from strike delta)
    const db = makeTestDb()
    const { positionId } = makeOpenCcPosition(db)

    const result = rollCcPosition(
      db,
      positionId,
      {
        positionId,
        costToClosePerContract: 2.0,
        newPremiumPerContract: 2.8,
        newExpiration: isoDate(60),
        newStrike: 190
      },
      asOfToday()
    )

    expect(result.costBasisSnapshot.basisPerShare).toBe('175.7000')
    expect(result.rollToLeg.strike).toBe('190.0000')
  })

  it('CC roll down to lower strike — strike change still does not affect basis', () => {
    // makeOpenCcPosition: basis after CC open = 176.50
    // Roll CC from 185 → 180: net credit = 2.00 - 1.50 = 0.50
    // Expected: 176.50 - 0.50 = 176.00 (NOT affected by -5 strike delta)
    const db = makeTestDb()
    const { positionId } = makeOpenCcPosition(db)

    const result = rollCcPosition(
      db,
      positionId,
      {
        positionId,
        costToClosePerContract: 1.5,
        newPremiumPerContract: 2.0,
        newExpiration: isoDate(60),
        newStrike: 180
      },
      asOfToday()
    )

    expect(result.costBasisSnapshot.basisPerShare).toBe('176.0000')
    expect(result.rollToLeg.strike).toBe('180.0000')
  })

  it('cost basis snapshot is correct — $176.50 → $175.80 with net credit $0.70', () => {
    // CSP: strike 180, premium 2.50 → assignment basis = 180 - 2.50 = 177.50
    // Open CC: premium 1.00 → basis = 177.50 - 1.00 = 176.50
    // Roll CC: costToClose 1.50, newPremium 2.20 → net credit 0.70 → basis = 176.50 - 0.70 = 175.80
    const db = makeTestDb()
    const { positionId } = makeOpenCcPosition(db)

    const result = rollCcPosition(
      db,
      positionId,
      {
        positionId,
        costToClosePerContract: 1.5,
        newPremiumPerContract: 2.2,
        newExpiration: isoDate(60),
        newStrike: 188
      },
      asOfToday()
    )

    expect(result.costBasisSnapshot.basisPerShare).toBe('175.8000')
  })
})

// ── [US-127] Fill-date window ─────────────────────────────────────────────────

describe('[US-127] fill-date window', () => {
  // The AAPL wheel: $182.00 · 2027-04-16 call sold 2027-03-22, basis $174.20.
  const TODAY = '2027-04-19'
  const at = (month: number, day: number, hour: number, minute = 0): Date =>
    new Date(2027, month - 1, day, hour, minute)

  /** The roll to the $185.00 · 2027-05-21 call, buying back at $1.00 and selling at $2.80. */
  const ROLL_TO_185: Omit<RollCcPayload, 'positionId'> = {
    costToClosePerContract: 1,
    newPremiumPerContract: 2.8,
    newStrike: 185,
    newExpiration: '2027-05-21'
  }
  const ROLL_TO_187_50: Omit<RollCcPayload, 'positionId'> = {
    costToClosePerContract: 2.9,
    newPremiumPerContract: 3.4,
    newStrike: 187.5,
    newExpiration: '2027-06-18'
  }

  let db: ReturnType<typeof makeTestDb>
  let positionId: string

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    db = makeTestDb()
    positionId = recordAaplWheelThroughCcOpen(db, {
      cspOpen: at(3, 1, 10),
      assign: at(3, 19, 16, 30),
      ccOpen: at(3, 22, 10)
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  /** Records the roll at `recordedAt`: same-day legs tie-break on when they were recorded. */
  function roll(
    payload: Omit<RollCcPayload, 'positionId'>,
    recordedAt: Date,
    today: string = TODAY
  ): ReturnType<typeof rollCcPosition> {
    vi.setSystemTime(recordedAt)
    return rollCcPosition(db, positionId, { positionId, ...payload }, { today })
  }

  function rejectionOf(run: () => unknown): Pick<ValidationError, 'field' | 'code' | 'message'> {
    try {
      run()
    } catch (err) {
      if (err instanceof ValidationError) {
        return { field: err.field, code: err.code, message: err.message }
      }
      throw err
    }
    return expect.fail('Expected ValidationError')
  }

  const openCallStrike = (): string | undefined => getPosition(db, positionId)?.activeLeg?.strike

  const rowCounts = (): { legs: unknown; snapshots: unknown } => ({
    legs: db.prepare('SELECT COUNT(*) AS n FROM legs WHERE position_id = ?').get(positionId),
    snapshots: db
      .prepare('SELECT COUNT(*) AS n FROM cost_basis_snapshots WHERE position_id = ?')
      .get(positionId)
  })

  it('refuses a roll dated before the call it replaces, writing nothing', () => {
    const before = rowCounts()

    expect(
      rejectionOf(() => roll({ ...ROLL_TO_185, fillDate: '2027-03-19' }, at(4, 19, 12)))
    ).toEqual({
      field: 'fillDate',
      code: 'close_date_before_open',
      message: 'Fill date cannot be before the call being rolled was sold (2027-03-22)'
    })
    expect(rowCounts()).toEqual(before)
    expect(openCallStrike()).toBe('182.0000')
  })

  it('records a roll on the day the call was sold', () => {
    const result = roll({ ...ROLL_TO_185, fillDate: '2027-03-22' }, at(3, 22, 11))

    expect(result.costBasisSnapshot.basisPerShare).toBe('172.4000')
    expect(getPosition(db, positionId)?.activeLeg).toMatchObject({
      legRole: 'ROLL_TO',
      strike: '185.0000'
    })
  })

  it('judges a second roll against the call the first roll opened', () => {
    roll({ ...ROLL_TO_185, fillDate: '2027-03-25' }, at(3, 25, 11))

    expect(
      rejectionOf(() => roll({ ...ROLL_TO_187_50, fillDate: '2027-03-24' }, at(3, 25, 12)))
    ).toEqual({
      field: 'fillDate',
      code: 'close_date_before_open',
      message: 'Fill date cannot be before the call being rolled was sold (2027-03-25)'
    })
  })

  it('records two rolls on the same day', () => {
    roll({ ...ROLL_TO_185, fillDate: '2027-03-22' }, at(3, 22, 11))
    roll({ ...ROLL_TO_187_50, fillDate: '2027-03-22' }, at(3, 22, 12))

    expect(openCallStrike()).toBe('187.5000')
  })

  it('refuses a roll dated after the call it replaces expired', () => {
    expect(
      rejectionOf(() => roll({ ...ROLL_TO_185, fillDate: '2027-04-19' }, at(4, 19, 12)))
    ).toEqual({
      field: 'fillDate',
      code: 'close_date_after_expiration',
      message: 'Fill date cannot be after the call being rolled expired (2027-04-16)'
    })
    expect(openCallStrike()).toBe('182.0000')
  })

  it('records a roll on the expiration day', () => {
    const result = roll(
      { ...ROLL_TO_185, costToClosePerContract: 0.4, fillDate: '2027-04-16' },
      at(4, 16, 15)
    )

    expect(result.costBasisSnapshot.basisPerShare).toBe('171.8000')
    expect(openCallStrike()).toBe('185.0000')
  })

  it('refuses a roll dated after today', () => {
    expect(
      rejectionOf(() =>
        roll({ ...ROLL_TO_185, fillDate: '2027-04-02' }, at(4, 1, 12), '2027-04-01')
      )
    ).toEqual({
      field: 'fillDate',
      code: 'cannot_be_future',
      message: 'Fill date cannot be in the future'
    })
  })

  it('judges a blank fill date as today: refused once the call has expired', () => {
    expect(rejectionOf(() => roll(ROLL_TO_185, at(4, 19, 12)))).toMatchObject({
      field: 'fillDate',
      code: 'close_date_after_expiration'
    })
  })

  it('records a blank fill date as today', () => {
    const result = roll(ROLL_TO_185, at(4, 10, 12), '2027-04-10')

    expect([result.rollFromLeg.fillDate, result.rollToLeg.fillDate]).toEqual([
      '2027-04-10',
      '2027-04-10'
    ])
  })

  it('closes the call a same-day roll opened when the trader closes early', () => {
    roll({ ...ROLL_TO_185, fillDate: '2027-03-22' }, at(3, 22, 11))
    vi.setSystemTime(at(4, 1, 12))

    const { leg } = closeCoveredCallPosition(
      db,
      positionId,
      { positionId, closePricePerContract: 1.5 },
      { today: '2027-04-01' }
    )

    expect(leg).toMatchObject({ legRole: 'CC_CLOSE', strike: '185.0000', expiration: '2027-05-21' })
  })

  it('refuses a position with no assignment leg to build the basis on', () => {
    db.prepare(`DELETE FROM legs WHERE position_id = ? AND leg_role = 'ASSIGN'`).run(positionId)

    expect(
      rejectionOf(() => roll({ ...ROLL_TO_185, fillDate: '2027-03-22' }, at(3, 22, 11)))
    ).toEqual({
      field: '__root__',
      code: 'no_assign_leg',
      message: 'Position has no assignment leg'
    })
  })

  it('logs a refused roll at INFO with its field and code', () => {
    const infoSpy = vi.spyOn(logger, 'info')

    rejectionOf(() => roll({ ...ROLL_TO_185, fillDate: '2027-03-19' }, at(4, 19, 12)))

    expect(infoSpy).toHaveBeenCalledWith(
      { positionId, field: 'fillDate', code: 'close_date_before_open' },
      'cc_roll_rejected'
    )
  })
})
