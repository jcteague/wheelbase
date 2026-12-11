// [US-123] Alert lifecycle INFO events: a rule opening or resolving for a position is a
// business event. Kept apart from alerts.test.ts because it mocks the logger.
import Database from 'better-sqlite3'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AlertMatch } from '../core/alerts'
import { logger } from '../logger'
import { isoDate, makeTestDb, TEST_TODAY } from '../test-utils'
import {
  alertKey,
  clearStaleDismissals,
  dismissAlert,
  resolveAlertsNotIn,
  upsertOpenAlert
} from './alerts'
import { createPosition } from './positions'

vi.mock('../logger', () => ({
  logger: { info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))

const NOW = '2026-06-25T12:00:00.000Z'
const LATER = '2026-06-26T12:00:00.000Z'

const EXPIRATION_MATCH: AlertMatch = {
  ruleCode: 'EXPIRATION_IMMINENT',
  urgency: 'high',
  summary: 'Expires in 5 days at $180.00 strike',
  quickAction: 'Review position'
}

function seedPositionId(db: Database.Database): string {
  return createPosition(
    db,
    {
      ticker: 'AAPL',
      strike: 180,
      expiration: isoDate(37),
      contracts: 1,
      premiumPerContract: 2.5
    },
    { today: TEST_TODAY }
  ).position.id
}

const openAlertId = (db: Database.Database): string =>
  (db.prepare(`SELECT id FROM alerts WHERE status = 'open'`).get() as { id: string }).id

const infoCalls = (event: string): unknown[] =>
  vi
    .mocked(logger.info)
    .mock.calls.filter((call) => call[1] === event)
    .map((call) => call[0])

describe('alert lifecycle INFO events', () => {
  beforeEach(() => {
    vi.mocked(logger.info).mockClear()
  })

  it('logs alert_opened with the position, rule, urgency and new alert id on insert', () => {
    const db = makeTestDb()
    const positionId = seedPositionId(db)

    upsertOpenAlert(db, EXPIRATION_MATCH, positionId, NOW)

    expect(infoCalls('alert_opened')).toEqual([
      {
        positionId,
        ruleCode: 'EXPIRATION_IMMINENT',
        urgency: 'high',
        alertId: openAlertId(db)
      }
    ])
  })

  it('logs no alert_opened when the open alert is refreshed in place', () => {
    const db = makeTestDb()
    const positionId = seedPositionId(db)
    upsertOpenAlert(db, EXPIRATION_MATCH, positionId, NOW)
    vi.mocked(logger.info).mockClear()

    expect(upsertOpenAlert(db, EXPIRATION_MATCH, positionId, LATER)).toBe('updated')

    expect(infoCalls('alert_opened')).toEqual([])
  })

  it('logs no alert_opened when a dismissal suppresses the reopen', () => {
    const db = makeTestDb()
    const positionId = seedPositionId(db)
    upsertOpenAlert(db, EXPIRATION_MATCH, positionId, NOW)
    dismissAlert(db, openAlertId(db), NOW)
    vi.mocked(logger.info).mockClear()

    expect(upsertOpenAlert(db, EXPIRATION_MATCH, positionId, LATER)).toBe('suppressed')

    expect(infoCalls('alert_opened')).toEqual([])
  })

  it('logs alert_resolved from open for each open alert the run no longer covers', () => {
    const db = makeTestDb()
    const positionId = seedPositionId(db)
    upsertOpenAlert(db, EXPIRATION_MATCH, positionId, NOW)
    const alertId = openAlertId(db)

    resolveAlertsNotIn(db, { keys: new Set() }, LATER)

    expect(infoCalls('alert_resolved')).toEqual([
      { alertId, positionId, ruleCode: 'EXPIRATION_IMMINENT', from: 'open' }
    ])
  })

  it('logs no alert_resolved for an open alert the run still covers', () => {
    const db = makeTestDb()
    const positionId = seedPositionId(db)
    upsertOpenAlert(db, EXPIRATION_MATCH, positionId, NOW)

    resolveAlertsNotIn(db, { keys: new Set([alertKey(positionId, 'EXPIRATION_IMMINENT')]) }, LATER)

    expect(infoCalls('alert_resolved')).toEqual([])
  })

  it('logs alert_resolved from dismissed when a stale dismissal clears', () => {
    const db = makeTestDb()
    const positionId = seedPositionId(db)
    upsertOpenAlert(db, EXPIRATION_MATCH, positionId, NOW)
    const alertId = openAlertId(db)
    dismissAlert(db, alertId, NOW)

    clearStaleDismissals(db, { keys: new Set() }, LATER)

    expect(infoCalls('alert_resolved')).toEqual([
      { alertId, positionId, ruleCode: 'EXPIRATION_IMMINENT', from: 'dismissed' }
    ])
  })
})
