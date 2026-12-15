// [US-126] Wheel: the current snapshot is the most recently recorded one, and the next leg builds
// its basis on it. Literals: plans/us-126/data-model.md § 5.6 and § 5.7.

import type Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { deriveRunningBasis } from '../../renderer/src/lib/deriveRunningBasis'
import { listRead, makeTestDb, TEST_NOW } from '../test-utils'
import { getPosition } from './get-position'
import { listPositions } from './positions'
import { recordCallAwayPosition } from './record-call-away-position'
import { rollCcPosition } from './roll-cc-position'
import { recordAaplWheelThroughCcOpen } from './test-fixtures/wheel-chain'

/** A local wall-clock instant in 2027, so makeSnapshotAt stamps that literal time. */
const at = (month: number, day: number, hour: number, minute = 0): Date =>
  new Date(2027, month - 1, day, hour, minute)

/** The roll of § 5.6: buy back the $182 call at $1.00, sell the $185 · 2027-05-21 at $2.80,
 *  recorded on `today`. */
function rollTo185(
  db: Database.Database,
  positionId: string,
  { fillDate, today }: { fillDate: string; today: string }
): void {
  rollCcPosition(
    db,
    positionId,
    {
      positionId,
      costToClosePerContract: 1,
      newPremiumPerContract: 2.8,
      newStrike: 185,
      newExpiration: '2027-05-21',
      fillDate
    },
    { today }
  )
}

/** § 5.6: the CC open recorded 2027-03-22 18:00, the same-day roll recorded the next morning. */
function recordRollADayLate(db: Database.Database): string {
  const positionId = recordAaplWheelThroughCcOpen(db, {
    cspOpen: at(3, 1, 10),
    assign: at(3, 19, 16, 30),
    ccOpen: at(3, 22, 18)
  })
  vi.setSystemTime(at(3, 23, 9))
  rollTo185(db, positionId, { fillDate: '2027-03-22', today: '2027-03-23' })
  return positionId
}

/** § 5.7: every step on its own day, recorded in date order. */
function recordInDateOrder(db: Database.Database): string {
  const positionId = recordAaplWheelThroughCcOpen(db, {
    cspOpen: at(3, 1, 10),
    assign: at(3, 19, 16, 30),
    ccOpen: at(3, 22, 10)
  })
  vi.setSystemTime(at(3, 29, 10))
  rollTo185(db, positionId, { fillDate: '2027-03-29', today: '2027-03-29' })
  return positionId
}

const runningBasis = (db: Database.Database, positionId: string): Array<string | null> => {
  const detail = getPosition(db, positionId)!
  return deriveRunningBasis(detail.legs, detail.allSnapshots).map((leg) => leg.runningCostBasis)
}

const triggers = (db: Database.Database, positionId: string): string[] =>
  getPosition(db, positionId)!.allSnapshots.map((s) => s.triggerEvent)

const callAway = (db: Database.Database, positionId: string): string | null => {
  vi.setSystemTime(at(5, 21, 16, 30))
  recordCallAwayPosition(db, positionId, { positionId })
  return getPosition(db, positionId)!.costBasisSnapshot!.finalPnl
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
})
afterEach(() => {
  vi.useRealTimers()
})

describe('a wheel roll recorded a day late (§ 5.6)', () => {
  it('becomes the current snapshot', () => {
    const db = makeTestDb()
    const positionId = recordRollADayLate(db)

    expect(getPosition(db, positionId)!.costBasisSnapshot).toMatchObject({
      triggerEvent: 'CC_ROLL',
      basisPerShare: '172.4000',
      totalPremiumCollected: '760.0000'
    })
  })

  it('drives the list figures', () => {
    const db = makeTestDb()
    const positionId = recordRollADayLate(db)

    expect(
      listPositions(db, listRead(TEST_NOW)).find((item) => item.id === positionId)
    ).toMatchObject({
      effectiveCostBasis: '172.4000',
      premiumCollected: '760.0000'
    })
  })

  it('is the basis the call-away builds on: $1,260.00, not $1,080.00', () => {
    const db = makeTestDb()
    const positionId = recordRollADayLate(db)

    expect(callAway(db, positionId)).toBe('1260.0000')
  })

  it('stays in trade-date then recording order in the history and the running basis', () => {
    const db = makeTestDb()
    const positionId = recordRollADayLate(db)

    expect(triggers(db, positionId)).toEqual(['CSP_OPEN', 'CSP_ASSIGN', 'CC_OPEN', 'CC_ROLL'])
    expect(runningBasis(db, positionId)).toEqual([
      '176.5000',
      '176.5000',
      '174.2000',
      null,
      '172.4000'
    ])
  })
})

describe('wheel entries recorded in date order, each on its own day (§ 5.7)', () => {
  it('read exactly as before', () => {
    const db = makeTestDb()
    const positionId = recordInDateOrder(db)

    expect(getPosition(db, positionId)!.costBasisSnapshot).toMatchObject({
      triggerEvent: 'CC_ROLL',
      basisPerShare: '172.4000',
      totalPremiumCollected: '760.0000'
    })
    expect(triggers(db, positionId)).toEqual(['CSP_OPEN', 'CSP_ASSIGN', 'CC_OPEN', 'CC_ROLL'])
    expect(runningBasis(db, positionId)).toEqual([
      '176.5000',
      '176.5000',
      '174.2000',
      null,
      '172.4000'
    ])
  })
})
