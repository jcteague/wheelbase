// [US-119] The shared write path of the two PMCC short-call retirements: one outcome decides the
// terminal leg's role and action and the snapshot it appends; the retired cycle they report is the
// timeline cycle holding the open short, or null when no unended cycle holds it.

import type Database from 'better-sqlite3'
import { describe, expect, expectTypeOf, it } from 'vitest'
import type { PmccRetireOutcome } from '../core/pmcc-cycle'
import type { LegRecord, PmccShortRetireLeg } from '../schemas'
import { makeTestDb } from '../test-utils'
import { loadPmccRollContext } from './pmcc-roll-record'
import type { PmccOpenLegs, PmccShortLeg } from './pmcc-ledger'
import {
  recordPmccShortRetirement,
  retiredCycleFor,
  retiredCycleLogFields,
  retireByBuyback,
  retireByExpiry,
  type PmccShortRetirement
} from './pmcc-short-retire-record'
import { seedWheelCcOpen, seedXyzPmcc, xyzAtCycle8Open } from './test-fixtures/pmcc-legs'

// `atCycle8Open` (data-model.md § 9): the $112 · 2027-07-16 call, sold 2027-06-22 at $2.40, is
// open against the $85 · 2028-01-21 LEAPS; valued 2027-07-19, the Monday after the expiration.
const TODAY = '2027-07-19'
const SEEDED_AT = new Date('2027-07-09T20:00:00.000Z')
const NOW = '2027-07-19T15:30:00.000Z'

const expiryOf = (short: PmccShortLeg): PmccShortRetirement<'EXPIRED'> => retireByExpiry(short, NOW)

/** Seeds `atCycle8Open` and returns its open legs, with cycle 8's open $112 call. */
function seedCycle8(db: Database.Database): { openLegs: PmccOpenLegs; short: PmccShortLeg } {
  const positionId = seedXyzPmcc(db, xyzAtCycle8Open('seed'), SEEDED_AT)
  const { openLegs } = loadPmccRollContext(db, positionId)
  if (openLegs.short === null) throw new Error('atCycle8Open seeds an open short call')
  return { openLegs, short: openLegs.short }
}

const buybackOf = (short: PmccShortLeg): PmccShortRetirement<'CLOSED'> =>
  retireByBuyback(short, { costToClose: '0.5500', fillDate: '2027-07-02', fees: '0.6500' }, NOW)

describe('retireByExpiry and retireByBuyback', () => {
  it('writes an expiry as a SHORT_CALL_EXPIRED leg on the expiration, at no premium and no fees', () => {
    const db = makeTestDb()
    const { short } = seedCycle8(db)

    expect(expiryOf(short)).toMatchObject({
      outcome: 'EXPIRED',
      leg: {
        positionId: short.positionId,
        legRole: 'SHORT_CALL_EXPIRED',
        action: 'EXPIRE',
        instrumentType: 'CALL',
        strike: '112.0000',
        expiration: '2027-07-16',
        contracts: 1,
        premiumPerContract: '0.0000',
        fillPrice: null,
        fillDate: '2027-07-16',
        fees: '0.0000',
        createdAt: NOW
      }
    })
  })

  it('writes a buyback as a SHORT_CALL_CLOSE leg at its cost, fill date and fees', () => {
    const db = makeTestDb()
    const { short } = seedCycle8(db)

    expect(buybackOf(short)).toMatchObject({
      outcome: 'CLOSED',
      leg: {
        legRole: 'SHORT_CALL_CLOSE',
        action: 'BUY',
        strike: '112.0000',
        expiration: '2027-07-16',
        premiumPerContract: '0.5500',
        fillPrice: '0.5500',
        fillDate: '2027-07-02',
        fees: '0.6500'
      }
    })
  })

  it('pairs every leg with its own outcome, also across the union of outcomes', () => {
    type ExpiryWithBuybackLeg = { outcome: 'EXPIRED'; leg: PmccShortRetireLeg<'CLOSED'> }
    type CloseRoleExpireAction = LegRecord & { legRole: 'SHORT_CALL_CLOSE'; action: 'EXPIRE' }

    expectTypeOf<ExpiryWithBuybackLeg>().not.toExtend<PmccShortRetirement<PmccRetireOutcome>>()
    expectTypeOf<CloseRoleExpireAction>().not.toExtend<PmccShortRetireLeg<PmccRetireOutcome>>()
    expectTypeOf<PmccShortRetirement<'CLOSED'>>().toExtend<PmccShortRetirement<PmccRetireOutcome>>()
  })

  it('types each leg by its outcome', () => {
    expectTypeOf<
      PmccShortRetirement<'EXPIRED'>['leg']['legRole']
    >().toEqualTypeOf<'SHORT_CALL_EXPIRED'>()
    expectTypeOf<PmccShortRetirement<'EXPIRED'>['leg']['action']>().toEqualTypeOf<'EXPIRE'>()
    expectTypeOf<
      PmccShortRetirement<'CLOSED'>['leg']['legRole']
    >().toEqualTypeOf<'SHORT_CALL_CLOSE'>()
    expectTypeOf<PmccShortRetirement<'CLOSED'>['leg']['action']>().toEqualTypeOf<'BUY'>()
  })
})

describe('recordPmccShortRetirement', () => {
  it('appends a PMCC_SHORT_EXPIRED snapshot dated the expiry', () => {
    const db = makeTestDb()
    const { short } = seedCycle8(db)

    const { snapshot } = recordPmccShortRetirement(db, expiryOf(short))

    expect(snapshot.triggerEvent).toBe('PMCC_SHORT_EXPIRED')
    expect(snapshot.snapshotAt.slice(0, 10)).toBe('2027-07-16')
    expectTypeOf(snapshot.triggerEvent).toEqualTypeOf<'PMCC_SHORT_EXPIRED'>()
  })

  it('appends a PMCC_SHORT_CLOSED snapshot for a buyback', () => {
    const db = makeTestDb()
    const { short } = seedCycle8(db)

    const { snapshot } = recordPmccShortRetirement(db, buybackOf(short))

    expect(snapshot.triggerEvent).toBe('PMCC_SHORT_CLOSED')
    expectTypeOf(snapshot.triggerEvent).toEqualTypeOf<'PMCC_SHORT_CLOSED'>()
  })
})

describe('retiredCycleFor', () => {
  it('is cycle 8, ended by the expiry: $2.40 / share, all of its max, 24 days held', () => {
    const db = makeTestDb()
    const { openLegs, short } = seedCycle8(db)

    expect(retiredCycleFor(db, { openLegs, retirement: expiryOf(short), today: TODAY })).toEqual({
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
    const { openLegs, short } = seedCycle8(db)
    const retirement = expiryOf({ ...short, strike: '115.0000' })

    expect(retiredCycleFor(db, { openLegs, retirement, today: TODAY })).toBeNull()
  })

  it('is null when the leg’s position has no PMCC timeline', () => {
    const db = makeTestDb()
    const { openLegs, short } = seedCycle8(db)
    const wheelId = seedWheelCcOpen(db, NOW)
    const retirement = expiryOf({ ...short, positionId: wheelId })

    expect(retiredCycleFor(db, { openLegs, retirement, today: TODAY })).toBeNull()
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
