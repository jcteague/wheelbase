import { randomUUID } from 'node:crypto'
import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import type { AlertMatch } from '../core/alerts'
import type { CreatePositionPayload } from '../schemas'
import { makeTestDb, isoDate, TEST_TODAY } from '../test-utils'
import {
  AlertError,
  alertKey,
  clearStaleDismissals,
  dismissAlert,
  listManagementQueue,
  listOpenAlerts,
  resolveAlertsNotIn,
  upsertOpenAlert
} from './alerts'
import { createPosition } from './positions'

const VALID_PAYLOAD: CreatePositionPayload = {
  ticker: 'AAPL',
  strike: 180,
  expiration: isoDate(37),
  contracts: 1,
  premiumPerContract: 2.5
}

function seedPositionId(db: Database.Database): string {
  return createPosition(db, VALID_PAYLOAD, { today: TEST_TODAY }).position.id
}

// Raw insert that bypasses the service layer — used to assert the schema/index
// behaviour directly.
function rawInsertAlert(
  db: Database.Database,
  positionId: string,
  overrides: Partial<{
    ruleCode: string
    status: string
    dismissedAt: string
    resolvedAt: string
  }> = {}
): void {
  const now = '2026-06-25T12:00:00.000Z'
  db.prepare(
    `INSERT INTO alerts (
       id, position_id, rule_code, urgency, summary, quick_action,
       status, triggered_at, last_evaluated_at, dismissed_at, resolved_at, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    randomUUID(),
    positionId,
    overrides.ruleCode ?? 'EXPIRATION_IMMINENT',
    'high',
    'Expires in 5 days at $180.00 strike',
    'Review position',
    overrides.status ?? 'open',
    now,
    now,
    overrides.dismissedAt ?? null,
    overrides.resolvedAt ?? null,
    now,
    now
  )
}

describe('alerts schema', () => {
  it('has an alerts table that accepts a minimal open row', () => {
    const db = makeTestDb()
    const positionId = seedPositionId(db)
    expect(() => rawInsertAlert(db, positionId)).not.toThrow()
    const count = db.prepare('SELECT COUNT(*) AS c FROM alerts').get() as { c: number }
    expect(count.c).toBe(1)
  })

  it('rejects a second open row for the same (position_id, rule_code) via the partial unique index', () => {
    const db = makeTestDb()
    const positionId = seedPositionId(db)
    rawInsertAlert(db, positionId, { ruleCode: 'EXPIRATION_IMMINENT' })
    expect(() => rawInsertAlert(db, positionId, { ruleCode: 'EXPIRATION_IMMINENT' })).toThrow()
  })

  it('allows an open and a resolved row for the same (position_id, rule_code)', () => {
    const db = makeTestDb()
    const positionId = seedPositionId(db)
    rawInsertAlert(db, positionId, { ruleCode: 'EXPIRATION_IMMINENT', status: 'resolved' })
    expect(() =>
      rawInsertAlert(db, positionId, { ruleCode: 'EXPIRATION_IMMINENT', status: 'open' })
    ).not.toThrow()
  })

  it('accepts a dismissed row with a dismissed_at timestamp', () => {
    const db = makeTestDb()
    const positionId = seedPositionId(db)
    const dismissedAt = '2026-06-25T12:00:00.000Z'
    rawInsertAlert(db, positionId, {
      ruleCode: 'EXPIRATION_IMMINENT',
      status: 'dismissed',
      dismissedAt
    })
    const row = db.prepare('SELECT dismissed_at FROM alerts').get() as {
      dismissed_at: string | null
    }
    expect(row.dismissed_at).toBe(dismissedAt)
  })

  it('rejects a second dismissed row for the same (position_id, rule_code) via the partial unique index', () => {
    const db = makeTestDb()
    const positionId = seedPositionId(db)
    rawInsertAlert(db, positionId, { ruleCode: 'EXPIRATION_IMMINENT', status: 'dismissed' })
    expect(() =>
      rawInsertAlert(db, positionId, { ruleCode: 'EXPIRATION_IMMINENT', status: 'dismissed' })
    ).toThrow()
  })

  it('allows an open, a resolved, and a dismissed historical row for the same (position_id, rule_code)', () => {
    const db = makeTestDb()
    const positionId = seedPositionId(db)
    rawInsertAlert(db, positionId, { ruleCode: 'EXPIRATION_IMMINENT', status: 'open' })
    rawInsertAlert(db, positionId, { ruleCode: 'EXPIRATION_IMMINENT', status: 'resolved' })
    // A historical dismissal whose lifetime already ended: cleared to `resolved`
    // (only one *currently* dismissed row per key is allowed by the new index).
    expect(() =>
      rawInsertAlert(db, positionId, {
        ruleCode: 'EXPIRATION_IMMINENT',
        status: 'resolved',
        dismissedAt: '2026-06-24T12:00:00.000Z',
        resolvedAt: '2026-06-25T12:00:00.000Z'
      })
    ).not.toThrow()
  })
})

// ---------------------------------------------------------------------------
// Service primitives (Area 3)
// ---------------------------------------------------------------------------

const EXPIRATION_MATCH: AlertMatch = {
  ruleCode: 'EXPIRATION_IMMINENT',
  urgency: 'high',
  summary: 'Expires in 5 days at $180.00 strike',
  quickAction: 'Review position'
}

interface AlertRow {
  id: string
  position_id: string
  rule_code: string
  urgency: string
  summary: string
  quick_action: string
  status: string
  triggered_at: string
  last_evaluated_at: string
  resolved_at: string | null
  dismissed_at: string | null
}

function readAlertRows(db: Database.Database): AlertRow[] {
  return db.prepare('SELECT * FROM alerts ORDER BY rowid').all() as AlertRow[]
}

const NOW = '2026-06-25T12:00:00.000Z'
const LATER = '2026-06-26T12:00:00.000Z'

describe('upsertOpenAlert', () => {
  it('inserts a new open row with equal triggered_at/last_evaluated_at and stored fields', () => {
    const db = makeTestDb()
    const positionId = seedPositionId(db)

    upsertOpenAlert(db, EXPIRATION_MATCH, positionId, NOW)

    const rows = readAlertRows(db)
    expect(rows).toHaveLength(1)
    const row = rows[0]
    expect(row.position_id).toBe(positionId)
    expect(row.rule_code).toBe('EXPIRATION_IMMINENT')
    expect(row.urgency).toBe('high')
    expect(row.summary).toBe('Expires in 5 days at $180.00 strike')
    expect(row.quick_action).toBe('Review position')
    expect(row.status).toBe('open')
    expect(row.triggered_at).toBe(NOW)
    expect(row.last_evaluated_at).toBe(NOW)
    expect(row.resolved_at).toBeNull()
  })

  it('upsertOpenAlert updates summary and last_evaluated_at without changing triggered_at for EXPIRATION_IMMINENT', () => {
    const db = makeTestDb()
    const positionId = seedPositionId(db)
    upsertOpenAlert(db, EXPIRATION_MATCH, positionId, NOW)

    upsertOpenAlert(
      db,
      { ...EXPIRATION_MATCH, summary: 'Expires in 3 days at $180.00 strike' },
      positionId,
      LATER
    )

    const rows = readAlertRows(db)
    expect(rows).toHaveLength(1)
    const row = rows[0]
    expect(row.triggered_at).toBe(NOW)
    expect(row.last_evaluated_at).toBe(LATER)
    expect(row.summary).toBe('Expires in 3 days at $180.00 strike')
  })

  it('returns "suppressed" and does not insert or update when a dismissed row exists for the same (position_id, rule_code)', () => {
    const db = makeTestDb()
    const positionId = seedPositionId(db)
    rawInsertAlert(db, positionId, {
      ruleCode: 'EXPIRATION_IMMINENT',
      status: 'dismissed',
      dismissedAt: NOW
    })

    const outcome = upsertOpenAlert(db, EXPIRATION_MATCH, positionId, LATER)

    expect(outcome).toBe('suppressed')
    const rows = readAlertRows(db)
    expect(rows).toHaveLength(1)
    expect(rows[0].status).toBe('dismissed')
    expect(rows[0].dismissed_at).toBe(NOW)
  })

  it('still inserts a new open row when only a resolved row exists for the key', () => {
    const db = makeTestDb()
    const positionId = seedPositionId(db)
    rawInsertAlert(db, positionId, { ruleCode: 'EXPIRATION_IMMINENT', status: 'resolved' })

    const outcome = upsertOpenAlert(db, EXPIRATION_MATCH, positionId, NOW)

    expect(outcome).toBe('inserted')
    const rows = readAlertRows(db)
    expect(rows).toHaveLength(2)
    const openRow = rows.find((r) => r.status === 'open')!
    expect(openRow.position_id).toBe(positionId)
  })
})

describe('AlertError', () => {
  it('falls back to the code as its message when no message is given', () => {
    const error = new AlertError('NOT_FOUND')

    expect(error).toBeInstanceOf(Error)
    expect(error.message).toBe('NOT_FOUND')
    expect(error.code).toBe('NOT_FOUND')
    expect(error.name).toBe('AlertError')
  })
})

describe('dismissAlert', () => {
  it('transitions an open alert to dismissed with a dismissed_at timestamp', () => {
    const db = makeTestDb()
    const positionId = seedPositionId(db)
    upsertOpenAlert(db, EXPIRATION_MATCH, positionId, NOW)
    const alertId = readAlertRows(db)[0].id

    const record = dismissAlert(db, alertId, LATER)

    expect(record.status).toBe('dismissed')
    expect(record.dismissedAt).toBe(LATER)
    expect(record.updatedAt).toBe(LATER)
    const row = readAlertRows(db)[0]
    expect(row.status).toBe('dismissed')
    expect(row.dismissed_at).toBe(LATER)
  })

  it('throws AlertError NOT_FOUND for an unknown alertId', () => {
    const db = makeTestDb()

    let thrown: unknown
    try {
      dismissAlert(db, 'unknown-id', NOW)
    } catch (err) {
      thrown = err
    }

    expect(thrown).toBeInstanceOf(AlertError)
    expect((thrown as AlertError).code).toBe('NOT_FOUND')
  })

  it('throws AlertError NOT_OPEN with message "Only open alerts can be dismissed" when the alert is resolved', () => {
    const db = makeTestDb()
    const positionId = seedPositionId(db)
    rawInsertAlert(db, positionId, { ruleCode: 'EXPIRATION_IMMINENT', status: 'resolved' })
    const alertId = readAlertRows(db)[0].id

    let thrown: unknown
    try {
      dismissAlert(db, alertId, NOW)
    } catch (err) {
      thrown = err
    }

    expect(thrown).toBeInstanceOf(AlertError)
    expect((thrown as AlertError).code).toBe('NOT_OPEN')
    expect((thrown as AlertError).message).toBe('Only open alerts can be dismissed')
  })

  it('throws AlertError NOT_OPEN when the alert is already dismissed', () => {
    const db = makeTestDb()
    const positionId = seedPositionId(db)
    rawInsertAlert(db, positionId, {
      ruleCode: 'EXPIRATION_IMMINENT',
      status: 'dismissed',
      dismissedAt: NOW
    })
    const alertId = readAlertRows(db)[0].id

    let thrown: unknown
    try {
      dismissAlert(db, alertId, LATER)
    } catch (err) {
      thrown = err
    }

    expect(thrown).toBeInstanceOf(AlertError)
    expect((thrown as AlertError).code).toBe('NOT_OPEN')
  })
})

describe('clearStaleDismissals', () => {
  it('transitions a dismissed row to resolved when its key is absent from keepOpenKeys', () => {
    const db = makeTestDb()
    const positionId = seedPositionId(db)
    rawInsertAlert(db, positionId, {
      ruleCode: 'EXPIRATION_IMMINENT',
      status: 'dismissed',
      dismissedAt: NOW
    })

    const count = clearStaleDismissals(db, { keys: new Set() }, LATER)

    expect(count).toBe(1)
    const row = readAlertRows(db)[0]
    expect(row.status).toBe('resolved')
    expect(row.resolved_at).toBe(LATER)
    expect(row.dismissed_at).toBe(NOW)
  })

  it('leaves a dismissed row untouched when its key is present in keepOpenKeys', () => {
    const db = makeTestDb()
    const positionId = seedPositionId(db)
    rawInsertAlert(db, positionId, {
      ruleCode: 'EXPIRATION_IMMINENT',
      status: 'dismissed',
      dismissedAt: NOW
    })
    const keepOpenKeys = new Set([alertKey(positionId, 'EXPIRATION_IMMINENT')])

    const count = clearStaleDismissals(db, { keys: keepOpenKeys }, LATER)

    expect(count).toBe(0)
    const row = readAlertRows(db)[0]
    expect(row.status).toBe('dismissed')
    expect(row.resolved_at).toBeNull()
  })

  it('ignores already-resolved and already-open rows', () => {
    const db = makeTestDb()
    const openPos = seedPositionId(db)
    const resolvedPos = seedPositionId(db)
    upsertOpenAlert(db, EXPIRATION_MATCH, openPos, NOW)
    rawInsertAlert(db, resolvedPos, { ruleCode: 'EXPIRATION_IMMINENT', status: 'resolved' })

    const count = clearStaleDismissals(db, { keys: new Set() }, LATER)

    expect(count).toBe(0)
    const rows = readAlertRows(db)
    const openRow = rows.find((r) => r.position_id === openPos)!
    const resolvedRow = rows.find((r) => r.position_id === resolvedPos)!
    expect(openRow.status).toBe('open')
    expect(resolvedRow.status).toBe('resolved')
  })
})

describe('resolveAlertsNotIn', () => {
  it('resolves open alerts absent from matchedKeys, leaves matched ones open, ignores already-resolved', () => {
    const db = makeTestDb()
    const matchedPos = seedPositionId(db)
    const stalePos = seedPositionId(db)
    upsertOpenAlert(db, EXPIRATION_MATCH, matchedPos, NOW)
    upsertOpenAlert(db, EXPIRATION_MATCH, stalePos, NOW)
    // An already-resolved row that must stay untouched.
    rawInsertAlert(db, matchedPos, { ruleCode: 'MANAGEMENT_WINDOW', status: 'resolved' })

    const matchedKeys = new Set([alertKey(matchedPos, 'EXPIRATION_IMMINENT')])
    const resolvedCount = resolveAlertsNotIn(db, { keys: matchedKeys }, LATER)

    expect(resolvedCount).toBe(1)
    const rows = readAlertRows(db)
    const matched = rows.find(
      (r) => r.position_id === matchedPos && r.rule_code === 'EXPIRATION_IMMINENT'
    )!
    const stale = rows.find((r) => r.position_id === stalePos)!
    const preResolved = rows.find((r) => r.rule_code === 'MANAGEMENT_WINDOW')!

    expect(matched.status).toBe('open')
    expect(matched.resolved_at).toBeNull()
    expect(stale.status).toBe('resolved')
    expect(stale.resolved_at).toBe(LATER)
    // already-resolved row keeps its original (null resolved_at from the raw seed)
    expect(preResolved.status).toBe('resolved')
    expect(preResolved.resolved_at).toBeNull()
  })
})

// [US-106] A held position — one whose evaluation failed this run — keeps every
// alert as-is, whatever its keys, since a failed run says nothing about its rules.
describe('held positions', () => {
  it('resolveAlertsNotIn leaves a held position’s open alerts open', () => {
    const db = makeTestDb()
    const heldPos = seedPositionId(db)
    const stalePos = seedPositionId(db)
    upsertOpenAlert(db, EXPIRATION_MATCH, heldPos, NOW)
    upsertOpenAlert(db, EXPIRATION_MATCH, stalePos, NOW)

    const count = resolveAlertsNotIn(
      db,
      { keys: new Set(), positionIds: new Set([heldPos]) },
      LATER
    )

    expect(count).toBe(1)
    const rows = readAlertRows(db)
    expect(rows.find((r) => r.position_id === heldPos)!.status).toBe('open')
    expect(rows.find((r) => r.position_id === stalePos)!.status).toBe('resolved')
  })

  it('clearStaleDismissals leaves a held position’s dismissed alerts dismissed', () => {
    const db = makeTestDb()
    const heldPos = seedPositionId(db)
    rawInsertAlert(db, heldPos, {
      ruleCode: 'EXPIRATION_IMMINENT',
      status: 'dismissed',
      dismissedAt: NOW
    })

    const count = clearStaleDismissals(
      db,
      { keys: new Set(), positionIds: new Set([heldPos]) },
      LATER
    )

    expect(count).toBe(0)
    expect(readAlertRows(db)[0].status).toBe('dismissed')
  })
})

describe('listManagementQueue', () => {
  function seedPositionWithTicker(db: Database.Database, ticker: string): string {
    return createPosition(db, { ...VALID_PAYLOAD, ticker }, { today: TEST_TODAY }).position.id
  }

  it('returns open alerts joined with ticker and phase from positions', () => {
    const db = makeTestDb()
    const aaplId = seedPositionWithTicker(db, 'AAPL')
    const tslaId = seedPositionWithTicker(db, 'TSLA')
    upsertOpenAlert(db, EXPIRATION_MATCH, aaplId, NOW)
    upsertOpenAlert(db, EXPIRATION_MATCH, tslaId, NOW)

    const queue = listManagementQueue(db)

    expect(queue).toHaveLength(2)
    const aapl = queue.find((item) => item.positionId === aaplId)!
    expect(aapl).toEqual({
      alertId: expect.any(String),
      positionId: aaplId,
      ticker: 'AAPL',
      phase: 'CSP_OPEN',
      ruleCode: 'EXPIRATION_IMMINENT',
      urgency: 'high',
      summary: 'Expires in 5 days at $180.00 strike',
      quickAction: 'Review position',
      triggeredAt: NOW
    })
    const tsla = queue.find((item) => item.positionId === tslaId)!
    expect(tsla.ticker).toBe('TSLA')
    expect(tsla.phase).toBe('CSP_OPEN')
  })

  it("carries each alert's stored rule code, keeping high urgency first", () => {
    const db = makeTestDb()
    const msftId = seedPositionWithTicker(db, 'MSFT')
    const aaplId = seedPositionWithTicker(db, 'AAPL')
    upsertOpenAlert(
      db,
      {
        ruleCode: 'MANAGEMENT_WINDOW',
        urgency: 'medium',
        summary: '10 DTE remaining — review for roll or close',
        quickAction: 'Review position'
      },
      msftId,
      NOW
    )
    upsertOpenAlert(db, EXPIRATION_MATCH, aaplId, LATER)

    const queue = listManagementQueue(db)

    expect(queue).toEqual([
      expect.objectContaining({
        positionId: aaplId,
        ruleCode: 'EXPIRATION_IMMINENT',
        summary: 'Expires in 5 days at $180.00 strike'
      }),
      expect.objectContaining({
        positionId: msftId,
        ruleCode: 'MANAGEMENT_WINDOW',
        summary: '10 DTE remaining — review for roll or close'
      })
    ])
  })

  it('orders by urgency tier high → medium → low', () => {
    const db = makeTestDb()
    const lowId = seedPositionWithTicker(db, 'LOW')
    const highId = seedPositionWithTicker(db, 'HIGH')
    const medId = seedPositionWithTicker(db, 'MED')
    upsertOpenAlert(db, { ...EXPIRATION_MATCH, urgency: 'low' }, lowId, NOW)
    upsertOpenAlert(db, { ...EXPIRATION_MATCH, urgency: 'high' }, highId, NOW)
    upsertOpenAlert(db, { ...EXPIRATION_MATCH, urgency: 'medium' }, medId, NOW)

    const queue = listManagementQueue(db)

    expect(queue.map((item) => item.urgency)).toEqual(['high', 'medium', 'low'])
  })

  it('breaks urgency ties by triggered_at ascending', () => {
    const db = makeTestDb()
    const laterId = seedPositionWithTicker(db, 'LATE')
    const earlierId = seedPositionWithTicker(db, 'EARLY')
    upsertOpenAlert(db, { ...EXPIRATION_MATCH, urgency: 'medium' }, laterId, LATER)
    upsertOpenAlert(db, { ...EXPIRATION_MATCH, urgency: 'medium' }, earlierId, NOW)

    const queue = listManagementQueue(db)

    expect(queue.map((item) => item.positionId)).toEqual([earlierId, laterId])
  })

  it("carries each alert's rule code, keeping HIGH before MED on the same position", () => {
    const db = makeTestDb()
    const positionId = seedPositionWithTicker(db, 'XYZ')
    upsertOpenAlert(
      db,
      {
        ruleCode: 'PMCC_LEAPS_ROLL_WINDOW',
        urgency: 'medium',
        summary: 'LEAPS expires in 60 days at $80.00 strike — review for roll or close',
        quickAction: 'Review position'
      },
      positionId,
      NOW
    )
    upsertOpenAlert(db, EXPIRATION_MATCH, positionId, LATER)

    const queue = listManagementQueue(db)

    expect(
      queue.map(({ ruleCode, urgency, triggeredAt }) => ({ ruleCode, urgency, triggeredAt }))
    ).toEqual([
      { ruleCode: 'EXPIRATION_IMMINENT', urgency: 'high', triggeredAt: LATER },
      { ruleCode: 'PMCC_LEAPS_ROLL_WINDOW', urgency: 'medium', triggeredAt: NOW }
    ])
  })

  it('excludes non-open alerts', () => {
    const db = makeTestDb()
    const positionId = seedPositionWithTicker(db, 'AAPL')
    upsertOpenAlert(db, EXPIRATION_MATCH, positionId, NOW)
    rawInsertAlert(db, positionId, { ruleCode: 'MANAGEMENT_WINDOW', status: 'resolved' })
    rawInsertAlert(db, positionId, { ruleCode: 'STRIKE_PROXIMITY', status: 'dismissed' })

    const queue = listManagementQueue(db)

    expect(queue).toEqual([
      expect.objectContaining({ positionId, ruleCode: 'EXPIRATION_IMMINENT' })
    ])
  })

  it('returns an empty array when there are no open alerts', () => {
    const db = makeTestDb()
    expect(listManagementQueue(db)).toEqual([])
  })

  // [US-123] A closed position needs no action: its open alert leaves the queue at once,
  // before the next evaluation resolves it.
  it('lists the open alerts of active positions only', () => {
    const db = makeTestDb()
    const activeId = seedPositionWithTicker(db, 'AAPL')
    const closedId = seedPositionWithTicker(db, 'XYZ')
    upsertOpenAlert(db, EXPIRATION_MATCH, activeId, NOW)
    upsertOpenAlert(db, EXPIRATION_MATCH, closedId, NOW)
    db.prepare(`UPDATE positions SET status = 'CLOSED' WHERE id = ?`).run(closedId)

    expect(listManagementQueue(db).map((item) => item.ticker)).toEqual(['AAPL'])
  })
})

describe('listOpenAlerts', () => {
  it('returns only open rows mapped to camelCase AlertRecord, excluding resolved/dismissed', () => {
    const db = makeTestDb()
    const positionId = seedPositionId(db)
    upsertOpenAlert(db, EXPIRATION_MATCH, positionId, NOW)
    rawInsertAlert(db, positionId, { ruleCode: 'MANAGEMENT_WINDOW', status: 'resolved' })
    rawInsertAlert(db, positionId, { ruleCode: 'STRIKE_PROXIMITY', status: 'dismissed' })

    const open = listOpenAlerts(db)

    expect(open).toHaveLength(1)
    expect(open[0]).toEqual({
      id: expect.any(String),
      positionId,
      ruleCode: 'EXPIRATION_IMMINENT',
      urgency: 'high',
      summary: 'Expires in 5 days at $180.00 strike',
      quickAction: 'Review position',
      status: 'open',
      triggeredAt: NOW,
      lastEvaluatedAt: NOW,
      resolvedAt: null,
      dismissedAt: null,
      createdAt: expect.any(String),
      updatedAt: expect.any(String)
    })
  })
})
