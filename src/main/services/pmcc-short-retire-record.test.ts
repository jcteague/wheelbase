// [US-119] The retired cycle the two PMCC short-call retirements report: the timeline cycle holding
// the open short, ended by the terminal leg, or null when no unended cycle holds it.

import type Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { makeTestDb } from '../test-utils'
import { loadPmccRollContext } from './pmcc-roll-record'
import type { PmccShortLeg } from './pmcc-ledger'
import { retiredCycleFor, retiredCycleLogFields, retireLeg } from './pmcc-short-retire-record'
import { seedWheelCcOpen, seedXyzPmcc, xyzAtCycle8Open } from './test-fixtures/pmcc-legs'

// `atCycle8Open` (data-model.md § 9): the $112 · 2027-07-16 call, sold 2027-06-22 at $2.40, is
// open against the $85 · 2028-01-21 LEAPS; valued 2027-07-19, the Monday after the expiration.
const TODAY = '2027-07-19'
const SEEDED_AT = new Date('2027-07-09T20:00:00.000Z')
const NOW = '2027-07-19T15:30:00.000Z'

const expiryOf = (short: PmccShortLeg): ReturnType<typeof retireLeg> =>
  retireLeg(
    short,
    {
      legRole: 'SHORT_CALL_EXPIRED',
      action: 'EXPIRE',
      premiumPerContract: '0.0000',
      fillPrice: null,
      fillDate: '2027-07-16',
      fees: '0.0000'
    },
    NOW
  )

function seedCycle8(db: Database.Database): ReturnType<typeof loadPmccRollContext>['openLegs'] {
  const positionId = seedXyzPmcc(db, xyzAtCycle8Open('seed'), SEEDED_AT)
  return loadPmccRollContext(db, positionId).openLegs
}

describe('retiredCycleFor', () => {
  it('is cycle 8, ended by the expiry: $2.40 / share, all of its max, 24 days held', () => {
    const db = makeTestDb()
    const openLegs = seedCycle8(db)

    expect(
      retiredCycleFor(db, {
        openLegs,
        leg: expiryOf(openLegs.short),
        outcome: 'EXPIRED',
        today: TODAY
      })
    ).toEqual({
      number: 8,
      outcome: 'EXPIRED',
      netPerShare: '2.4000',
      netTotal: '240.0000',
      percentOfMax: '100.0000',
      rollCount: 0,
      daysHeld: 24,
      endedOn: '2027-07-16'
    })
  })

  it('is null when no unended cycle holds a call at the leg’s strike', () => {
    const db = makeTestDb()
    const openLegs = seedCycle8(db)
    const leg = expiryOf({ ...openLegs.short, strike: '115.0000' })

    expect(retiredCycleFor(db, { openLegs, leg, outcome: 'EXPIRED', today: TODAY })).toBeNull()
  })

  it('is null when the leg’s position has no PMCC timeline', () => {
    const db = makeTestDb()
    const openLegs = seedCycle8(db)
    const wheelId = seedWheelCcOpen(db, NOW)
    const leg = expiryOf({ ...openLegs.short, positionId: wheelId })

    expect(retiredCycleFor(db, { openLegs, leg, outcome: 'EXPIRED', today: TODAY })).toBeNull()
  })
})

describe('retiredCycleLogFields', () => {
  it('logs the cycle number and what it netted', () => {
    expect(
      retiredCycleLogFields({
        number: 8,
        outcome: 'EXPIRED',
        netPerShare: '2.4000',
        netTotal: '240.0000',
        percentOfMax: '100.0000',
        rollCount: 0,
        daysHeld: 24,
        endedOn: '2027-07-16'
      })
    ).toEqual({ cycleNumber: 8, netPerShare: '2.4000', netTotal: '240.0000' })
  })

  it('logs nulls when no cycle held the short', () => {
    expect(retiredCycleLogFields(null)).toEqual({
      cycleNumber: null,
      netPerShare: null,
      netTotal: null
    })
  })
})
