import { describe, expect, it, vi } from 'vitest'
import { ValidationError } from '../core/lifecycle'
import type { CreatePositionPayload } from '../schemas'
import { makeTestDb, isoDate, TEST_TODAY } from '../test-utils'
import { createPosition } from './positions'

const TOMORROW = isoDate(1)
const NEXT_MONTH = isoDate(37)

const VALID_PAYLOAD: CreatePositionPayload = {
  ticker: 'AAPL',
  strike: 150,
  expiration: NEXT_MONTH,
  contracts: 1,
  premiumPerContract: 3.5
}

// ---------------------------------------------------------------------------
// Happy path — result structure
// ---------------------------------------------------------------------------

describe('createPosition', () => {
  it('returns position, leg, and costBasisSnapshot', () => {
    const db = makeTestDb()
    const result = createPosition(db, VALID_PAYLOAD, { today: TEST_TODAY })
    expect(result).toHaveProperty('position')
    expect(result).toHaveProperty('leg')
    expect(result).toHaveProperty('costBasisSnapshot')
  })

  it('position has correct fields', () => {
    const db = makeTestDb()
    const { position } = createPosition(db, VALID_PAYLOAD, { today: TEST_TODAY })
    expect(position.id).toBeTypeOf('string')
    expect(position.ticker).toBe('AAPL')
    expect(position.phase).toBe('CSP_OPEN')
    expect(position.status).toBe('ACTIVE')
  })

  it('leg has correct fields', () => {
    const db = makeTestDb()
    const { leg } = createPosition(db, VALID_PAYLOAD, { today: TEST_TODAY })
    expect(leg.instrumentType).toBe('PUT')
    expect(leg.strike).toBe('150.0000')
    expect(leg.premiumPerContract).toBe('3.5000')
    expect(leg.contracts).toBe(1)
    expect(leg.expiration).toBe(NEXT_MONTH)
  })

  it('costBasisSnapshot has correct fields', () => {
    const db = makeTestDb()
    const { costBasisSnapshot } = createPosition(db, VALID_PAYLOAD, { today: TEST_TODAY })
    expect(costBasisSnapshot.basisPerShare).toBe('146.5000')
    expect(costBasisSnapshot.totalPremiumCollected).toBe('350.0000')
    expect(costBasisSnapshot.triggerEvent).toBe('CSP_OPEN')
  })

  it('persists all three rows to the database', () => {
    const db = makeTestDb()
    const { position, leg, costBasisSnapshot } = createPosition(db, VALID_PAYLOAD, {
      today: TEST_TODAY
    })

    const posRow = db.prepare('SELECT id FROM positions WHERE id = ?').get(position.id)
    const legRow = db.prepare('SELECT id FROM legs WHERE id = ?').get(leg.id)
    const snapRow = db
      .prepare('SELECT id FROM cost_basis_snapshots WHERE id = ?')
      .get(costBasisSnapshot.id)

    expect(posRow).toBeDefined()
    expect(legRow).toBeDefined()
    expect(snapRow).toBeDefined()
  })

  it('fillDate defaults to today when omitted', () => {
    const db = makeTestDb()
    const today = isoDate(0)
    const { leg } = createPosition(db, VALID_PAYLOAD, { today: TEST_TODAY })
    expect(leg.fillDate).toBe(today)
  })

  it('uses provided fillDate when supplied', () => {
    const db = makeTestDb()
    const yesterday = isoDate(-1)
    const { leg } = createPosition(
      db,
      { ...VALID_PAYLOAD, fillDate: yesterday },
      { today: TEST_TODAY }
    )
    expect(leg.fillDate).toBe(yesterday)
  })

  // ---------------------------------------------------------------------------
  // Validation errors propagate from lifecycle engine
  // ---------------------------------------------------------------------------

  it('throws ValidationError for invalid ticker', () => {
    const db = makeTestDb()
    expect(() =>
      createPosition(db, { ...VALID_PAYLOAD, ticker: '123' }, { today: TEST_TODAY })
    ).toThrow(ValidationError)
    try {
      createPosition(db, { ...VALID_PAYLOAD, ticker: '123' }, { today: TEST_TODAY })
    } catch (e) {
      expect((e as ValidationError).field).toBe('ticker')
      expect((e as ValidationError).code).toBe('invalid_format')
    }
  })

  it('throws ValidationError for zero strike', () => {
    const db = makeTestDb()
    try {
      createPosition(db, { ...VALID_PAYLOAD, strike: 0 }, { today: TEST_TODAY })
    } catch (e) {
      expect(e).toBeInstanceOf(ValidationError)
      expect((e as ValidationError).field).toBe('strike')
      expect((e as ValidationError).code).toBe('must_be_positive')
    }
  })

  it('throws ValidationError for future fill date', () => {
    const db = makeTestDb()
    try {
      createPosition(db, { ...VALID_PAYLOAD, fillDate: TOMORROW }, { today: TEST_TODAY })
    } catch (e) {
      expect(e).toBeInstanceOf(ValidationError)
      expect((e as ValidationError).field).toBe('fillDate')
      expect((e as ValidationError).code).toBe('cannot_be_future')
    }
  })

  it('does not write to DB when validation fails', () => {
    const db = makeTestDb()
    try {
      createPosition(db, { ...VALID_PAYLOAD, ticker: 'bad ticker!' }, { today: TEST_TODAY })
    } catch {
      // expected
    }
    const count = (db.prepare('SELECT COUNT(*) as n FROM positions').get() as { n: number }).n
    expect(count).toBe(0)
  })
})

describe('createPosition — on-demand IVR trigger', () => {
  it('collects the ticker once after the position is committed', () => {
    const db = makeTestDb()
    const seen: Array<{ ticker: string; rowCount: number }> = []
    const ivrOnDemand = {
      collect: async (ticker: string): Promise<void> => {
        const row = db.prepare('SELECT COUNT(*) AS c FROM positions').get() as { c: number }
        seen.push({ ticker, rowCount: row.c })
      }
    }

    createPosition(db, { ...VALID_PAYLOAD, ticker: 'TSLA' }, { today: TEST_TODAY }, ivrOnDemand)

    expect(seen).toEqual([{ ticker: 'TSLA', rowCount: 1 }])
  })

  it('never collects when the lifecycle engine rejects the position', () => {
    const db = makeTestDb()
    const collect = vi.fn(async () => {})

    expect(() =>
      createPosition(
        db,
        { ...VALID_PAYLOAD, expiration: '2020-01-17' },
        { today: TEST_TODAY },
        { collect }
      )
    ).toThrow()
    expect(collect).not.toHaveBeenCalled()
  })
})
