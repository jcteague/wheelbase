// [US-103] PMCC ledger leg fixtures — data-model.md § 5. The AC's XYZ trade, 1 contract, $0 fees
// unless a fixture says otherwise. Dates come from a `day(offset)` function so pure tests use a
// fixed calendar and service tests that go through createPmccPosition use the run day.

import Database from 'better-sqlite3'
import { addDays, format, parseISO } from 'date-fns'
import { randomUUID } from 'node:crypto'
import type {
  CreatePmccPositionPayload,
  LegRecord,
  PmccTriggerEvent,
  RollPmccLeapsResult
} from '../../schemas'
import { insertLegRow } from '../leg-rows'
import { appendPmccSnapshot } from '../pmcc-ledger'
import { insertPosition } from '../position-rows'
import { rollPmccLeapsPosition } from '../roll-pmcc-leaps-position'
import { seedPmccPosition } from '../test-pmcc-seed'

export type DayFn = (offset: number) => string

/** Fixed calendar anchored on the worked ledger's open date (research.md § Worked ledger). */
export const FIXED_DAY: DayFn = (offset) =>
  format(addDays(parseISO('2026-09-14'), offset), 'yyyy-MM-dd')

type LegFields = Pick<LegRecord, 'legRole' | 'action' | 'strike' | 'expiration' | 'fillDate'> &
  Partial<LegRecord> & { premiumPerContract: string }

/** One PMCC leg row. `seq` orders legs that share a fill date (created_at tie-break). */
export function makePmccLeg(positionId: string, fields: LegFields, seq = 0): LegRecord {
  const createdAt = `${fields.fillDate}T00:00:00.${String(seq).padStart(3, '0')}Z`
  return {
    id: randomUUID(),
    positionId,
    instrumentType: 'CALL',
    contracts: 1,
    fillPrice: fields.premiumPerContract,
    rollChainId: null,
    fees: '0.0000',
    createdAt,
    updatedAt: createdAt,
    ...fields
  }
}

export interface PmccFixtures {
  OPEN: LegRecord[]
  EXPIRE_1: LegRecord[]
  SHORT_2: LegRecord[]
  SHORT_ROLL: LegRecord[]
  EXPIRE_2: LegRecord[]
  LEAPS_ROLL: LegRecord[]
  CYCLES: LegRecord[]
  FEES: LegRecord[]
  THREE: LegRecord[]
  /** [US-109] Cycle 1 bought back early at 0.55 on day 18. */
  CLOSE_1: LegRecord[]
  /** [US-109] Cycle 1 assigned at expiration. */
  ASSIGNED_1: LegRecord[]
  /** [US-109] `SHORT_ROLL` with $0.65 fees on each leg. */
  SHORT_ROLL_FEES: LegRecord[]
  /** [US-109] `LEAPS_ROLL` sold on day 84, its replacement bought two days later. */
  LEAPS_ROLL_SPLIT: LegRecord[]
  /** [US-109] A wheel-role leg (`CC_CLOSE`) on a PMCC, dated inside cycle 1. */
  UNKNOWN_ROLE: LegRecord[]
  /** [US-109] A `ROLL_TO` whose `ROLL_FROM` was never recorded, dated after cycle 1 expired. */
  UNPAIRED_ROLL_TO: LegRecord[]
  /** [US-109] The `OPEN` LEAPS sold to close at 27.50 on day 40, after cycle 1 expired. */
  LEAPS_CLOSE_1: LegRecord[]
}

export function pmccFixtures(positionId: string, day: DayFn = FIXED_DAY): PmccFixtures {
  const leg = (fields: LegFields, seq = 0): LegRecord => makePmccLeg(positionId, fields, seq)

  const openLegs = (overrides: Partial<LegRecord> = {}): LegRecord[] => [
    leg(
      {
        legRole: 'LEAPS_OPEN',
        action: 'BUY',
        strike: '80.0000',
        expiration: day(368),
        fillDate: day(0),
        premiumPerContract: '25.0000',
        ...overrides
      },
      0
    ),
    leg(
      {
        legRole: 'SHORT_CALL_OPEN',
        action: 'SELL',
        strike: '110.0000',
        expiration: day(32),
        fillDate: day(0),
        premiumPerContract: '2.0000',
        ...overrides
      },
      1
    )
  ]

  const shortRollLegs = (rollChainId: string, overrides: Partial<LegRecord> = {}): LegRecord[] => [
    leg(
      {
        legRole: 'ROLL_FROM',
        action: 'BUY',
        strike: '108.0000',
        expiration: day(67),
        fillDate: day(63),
        premiumPerContract: '3.0000',
        rollChainId,
        ...overrides
      },
      0
    ),
    leg(
      {
        legRole: 'ROLL_TO',
        action: 'SELL',
        strike: '112.0000',
        expiration: day(95),
        fillDate: day(63),
        premiumPerContract: '2.4000',
        rollChainId,
        ...overrides
      },
      1
    )
  ]

  const leapsRollLegs = (rollChainId: string, rollToFillDate = day(84)): LegRecord[] => [
    leg(
      {
        legRole: 'ROLL_FROM',
        action: 'SELL',
        strike: '80.0000',
        expiration: day(368),
        fillDate: day(84),
        premiumPerContract: '26.0000',
        rollChainId
      },
      0
    ),
    leg(
      {
        legRole: 'ROLL_TO',
        action: 'BUY',
        strike: '85.0000',
        expiration: day(494),
        fillDate: rollToFillDate,
        premiumPerContract: '23.5000',
        rollChainId
      },
      1
    )
  ]

  const cycle1End = (
    fields: Pick<LegRecord, 'legRole' | 'action' | 'fillDate'>,
    premium: string
  ): LegRecord =>
    leg({ strike: '110.0000', expiration: day(32), premiumPerContract: premium, ...fields })

  return {
    OPEN: openLegs(),
    EXPIRE_1: [
      leg({
        legRole: 'SHORT_CALL_EXPIRED',
        action: 'EXPIRE',
        strike: '110.0000',
        expiration: day(32),
        fillDate: day(32),
        premiumPerContract: '0.0000'
      })
    ],
    SHORT_2: [
      leg({
        legRole: 'SHORT_CALL_OPEN',
        action: 'SELL',
        strike: '108.0000',
        expiration: day(67),
        fillDate: day(35),
        premiumPerContract: '1.8000'
      })
    ],
    SHORT_ROLL: shortRollLegs('rc-1'),
    EXPIRE_2: [
      leg({
        legRole: 'SHORT_CALL_EXPIRED',
        action: 'EXPIRE',
        strike: '112.0000',
        expiration: day(95),
        fillDate: day(95),
        premiumPerContract: '0.0000'
      })
    ],
    LEAPS_ROLL: leapsRollLegs('rc-2'),
    CYCLES: [
      leg({
        legRole: 'SHORT_CALL_OPEN',
        action: 'SELL',
        strike: '118.0000',
        expiration: day(120),
        fillDate: day(100),
        premiumPerContract: '19.7000'
      })
    ],
    FEES: openLegs({ fees: '1.0000' }),
    THREE: openLegs({ contracts: 3 }),
    CLOSE_1: [
      cycle1End({ legRole: 'SHORT_CALL_CLOSE', action: 'BUY', fillDate: day(18) }, '0.5500')
    ],
    ASSIGNED_1: [
      cycle1End({ legRole: 'SHORT_CALL_ASSIGNED', action: 'ASSIGN', fillDate: day(32) }, '0.0000')
    ],
    SHORT_ROLL_FEES: shortRollLegs('rc-fees', { fees: '0.6500' }),
    LEAPS_ROLL_SPLIT: leapsRollLegs('rc-split', day(86)),
    UNKNOWN_ROLE: [
      leg({
        legRole: 'CC_CLOSE',
        action: 'BUY',
        strike: '110.0000',
        expiration: day(32),
        fillDate: day(5),
        premiumPerContract: '1.0000'
      })
    ],
    UNPAIRED_ROLL_TO: [
      leg({
        legRole: 'ROLL_TO',
        action: 'SELL',
        strike: '112.0000',
        expiration: day(70),
        fillDate: day(40),
        premiumPerContract: '1.5000',
        rollChainId: 'rc-orphan'
      })
    ],
    LEAPS_CLOSE_1: [
      leg({
        legRole: 'LEAPS_CLOSE',
        action: 'SELL',
        strike: '80.0000',
        expiration: day(368),
        fillDate: day(40),
        premiumPerContract: '27.5000'
      })
    ]
  }
}

/** One half of a paired roll, before its role, fill date and chain id are set. */
type RollHalf = Pick<LegRecord, 'action' | 'strike' | 'expiration'> & { price: string }

/**
 * [US-115] US-109's XYZ Background with cycle 9 removed (plans/us-115/data-model.md § 5), the
 * same legs as `BACKGROUND` in e2e/pmcc-timeline-helpers.ts: the $80 · 2027-09-17 LEAPS bought
 * 2026-09-14 at $25.00, eight short-call cycles (cycle 2 rolled, cycle 5 bought back) and the
 * LEAPS rolled to $85 · 2028-01-21 on 2027-07-09. Cycle 8 expired 2027-07-16; no short is open.
 */
export function xyzBackgroundWithoutCycle9(positionId: string): LegRecord[] {
  const leg = (fields: LegFields, seq = 0): LegRecord => makePmccLeg(positionId, fields, seq)
  const sell = (
    strike: string,
    expiration: string,
    price: string,
    fillDate: string,
    seq = 0
  ): LegRecord =>
    leg(
      {
        legRole: 'SHORT_CALL_OPEN',
        action: 'SELL',
        strike,
        expiration,
        fillDate,
        premiumPerContract: price
      },
      seq
    )
  const expire = (strike: string, expiration: string): LegRecord =>
    leg({
      legRole: 'SHORT_CALL_EXPIRED',
      action: 'EXPIRE',
      strike,
      expiration,
      fillDate: expiration,
      premiumPerContract: '0.0000'
    })

  /** A paired roll: the ROLL_FROM then the ROLL_TO, both filled on `fillDate`. */
  const roll = (
    rollChainId: string,
    fillDate: string,
    from: RollHalf,
    to: RollHalf
  ): LegRecord[] => {
    const half = ({ price, ...fields }: RollHalf, legRole: 'ROLL_FROM' | 'ROLL_TO'): LegFields => ({
      ...fields,
      legRole,
      fillDate,
      premiumPerContract: price,
      rollChainId
    })
    return [leg(half(from, 'ROLL_FROM'), 0), leg(half(to, 'ROLL_TO'), 1)]
  }

  return [
    leg({
      legRole: 'LEAPS_OPEN',
      action: 'BUY',
      strike: '80.0000',
      expiration: '2027-09-17',
      fillDate: '2026-09-14',
      premiumPerContract: '25.0000'
    }),
    sell('110.0000', '2026-10-16', '2.0000', '2026-09-14', 1),
    expire('110.0000', '2026-10-16'),
    sell('108.0000', '2026-11-20', '1.8000', '2026-10-23'),
    ...roll(
      'rc-c2',
      '2026-11-06',
      { action: 'BUY', strike: '108.0000', expiration: '2026-11-20', price: '3.0000' },
      { action: 'SELL', strike: '112.0000', expiration: '2026-12-18', price: '2.4000' }
    ),
    expire('112.0000', '2026-12-18'),
    sell('112.0000', '2027-02-05', '1.7000', '2027-01-04'),
    expire('112.0000', '2027-02-05'),
    sell('114.0000', '2027-03-12', '1.5500', '2027-02-08'),
    expire('114.0000', '2027-03-12'),
    sell('114.0000', '2027-04-16', '2.2000', '2027-03-15'),
    leg({
      legRole: 'SHORT_CALL_CLOSE',
      action: 'BUY',
      strike: '114.0000',
      expiration: '2027-04-16',
      fillDate: '2027-04-02',
      premiumPerContract: '0.5500'
    }),
    sell('116.0000', '2027-05-07', '1.7500', '2027-04-05'),
    expire('116.0000', '2027-05-07'),
    sell('116.0000', '2027-06-18', '1.7500', '2027-05-07', 1),
    expire('116.0000', '2027-06-18'),
    sell('112.0000', '2027-07-16', '2.4000', '2027-06-22'),
    ...roll(
      'rc-l1',
      '2027-07-09',
      { action: 'SELL', strike: '80.0000', expiration: '2027-09-17', price: '26.0000' },
      { action: 'BUY', strike: '85.0000', expiration: '2028-01-21', price: '23.5000' }
    ),
    expire('112.0000', '2027-07-16')
  ]
}

/** [US-119] The Background (cycle 9 removed) cut to the legs filled on or before `lastDay`. */
const xyzBackgroundThrough = (positionId: string, lastDay: string): LegRecord[] =>
  xyzBackgroundWithoutCycle9(positionId).filter((leg) => leg.fillDate <= lastDay)

/**
 * [US-119] `atCycle8Open` (plans/us-119/data-model.md § 9): every Background leg through the
 * 2027-07-09 LEAPS roll, so cycle 8's $112 · 2027-07-16 call (sold 2027-06-22 at $2.40) is still
 * open against the $85 · 2028-01-21 LEAPS. Basis $8.50 / share.
 */
export const xyzAtCycle8Open = (positionId: string): LegRecord[] =>
  xyzBackgroundThrough(positionId, '2027-07-09')

/**
 * [US-126] Every Background leg through cycle 8's sale on 2027-06-22, before the LEAPS roll: the
 * $112 · 2027-07-16 call (sold at $2.40) is open against the $80 · 2027-09-17 LEAPS
 * (plans/us-126/data-model.md § 6). The seed writes no snapshot; `recordXyzLeapsRoll` writes the
 * first one.
 */
export const xyzAtCycle8OpenBeforeLeapsRoll = (positionId: string): LegRecord[] =>
  xyzBackgroundThrough(positionId, '2027-06-22')

/**
 * [US-126] The Background's LEAPS roll through the real service (data-model.md § 5.1): the $80 ·
 * 2027-09-17 LEAPS sold at $26.00 and the $85 · 2028-01-21 bought at $23.50, filled `fillDate`.
 * Basis $8.50 / share, short credits $1,400.00.
 */
export function recordXyzLeapsRoll(
  db: Database.Database,
  positionId: string,
  fillDate: string
): RollPmccLeapsResult {
  return rollPmccLeapsPosition(
    db,
    positionId,
    {
      positionId,
      proceedsPerContract: 26,
      replacementDebitPerContract: 23.5,
      newStrike: 85,
      newExpiration: '2028-01-21',
      fillDate
    },
    { today: fillDate }
  )
}

/**
 * [US-119] `atCycle5Open` (plans/us-119/data-model.md § 9): every Background leg through cycle 5's
 * sale, so its $114 · 2027-04-16 call (sold 2027-03-15 at $2.20) is open against the
 * $80 · 2027-09-17 LEAPS. Basis $16.35 / share.
 */
export const xyzAtCycle5Open = (positionId: string): LegRecord[] =>
  xyzBackgroundThrough(positionId, '2027-03-15')

/** [US-119] Seeds a PMCC on XYZ with exactly `legs` (US-109's test seed). Returns its id. */
export function seedXyzPmcc(db: Database.Database, legs: LegRecord[], seededAt: Date): string {
  return seedPmccPosition(db, { ticker: 'XYZ', closedDate: null, legs }, seededAt).positionId
}

const countPositionRows = (
  db: Database.Database,
  table: 'legs' | 'cost_basis_snapshots',
  positionId: string
): number =>
  (
    db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE position_id = ?`).get(positionId) as {
      n: number
    }
  ).n

/** [US-119] A position's leg and snapshot row counts: what a rejected write must leave as is. */
export function pmccRowCounts(
  db: Database.Database,
  positionId: string
): { legs: number; snapshots: number } {
  return {
    legs: countPositionRows(db, 'legs', positionId),
    snapshots: countPositionRows(db, 'cost_basis_snapshots', positionId)
  }
}

/**
 * [US-119] A wheel position in CC_OPEN (CSP sold, assigned, covered call sold), written as rows
 * with no lifecycle or clock, for the PMCC services' phase guard. Returns the position id.
 */
export function seedWheelCcOpen(db: Database.Database, now: string): string {
  const positionId = randomUUID()
  insertPosition(db, {
    id: positionId,
    ticker: 'AAPL',
    strategyType: 'WHEEL',
    phase: 'CC_OPEN',
    openedDate: '2027-03-01',
    accountId: null,
    notes: null,
    thesis: null,
    now
  })
  const wheelLeg = (fields: LegFields, seq: number): LegRecord =>
    makePmccLeg(positionId, fields, seq)
  insertLegs(db, [
    wheelLeg(
      {
        legRole: 'CSP_OPEN',
        action: 'SELL',
        instrumentType: 'PUT',
        strike: '180.0000',
        expiration: '2027-03-19',
        fillDate: '2027-03-01',
        premiumPerContract: '3.5000'
      },
      0
    ),
    wheelLeg(
      {
        legRole: 'ASSIGN',
        action: 'ASSIGN',
        instrumentType: 'PUT',
        strike: '180.0000',
        expiration: '2027-03-19',
        fillDate: '2027-03-19',
        premiumPerContract: '0.0000',
        fillPrice: null
      },
      0
    ),
    wheelLeg(
      {
        legRole: 'CC_OPEN',
        action: 'SELL',
        strike: '182.0000',
        expiration: '2027-04-16',
        fillDate: '2027-03-22',
        premiumPerContract: '2.3000'
      },
      0
    )
  ])
  return positionId
}

/** Writes fixture legs straight into `legs`, as a consumer story's service would. */
export function insertLegs(db: Database.Database, legs: LegRecord[]): void {
  legs.forEach((leg) => insertLegRow(db, leg))
}

/** Fixture legs plus their PMCC snapshot in one transaction, as a recording service would. */
export function recordPmccLegEvent(
  db: Database.Database,
  positionId: string,
  legs: LegRecord[],
  triggerEvent: PmccTriggerEvent
): void {
  db.transaction(() => {
    insertLegs(db, legs)
    appendPmccSnapshot(db, positionId, {
      triggerEvent,
      eventDate: legs[0].fillDate,
      now: new Date().toISOString()
    })
  })()
}

/** The AC's XYZ opening as a createPmccPosition payload — the `OPEN` fixture's terms. */
export function pmccOpenPayload(day: DayFn): CreatePmccPositionPayload {
  const leg = {
    underlying: 'XYZ',
    instrumentType: 'CALL' as const,
    deliverableShares: 100,
    contracts: 1
  }
  return {
    strategy: 'PMCC',
    ticker: 'XYZ',
    long: { ...leg, strike: 80, expiration: day(368), fillPrice: 25.0, fillDate: day(0), fees: 0 },
    short: { ...leg, strike: 110, expiration: day(32), fillPrice: 2.0, fillDate: day(0), fees: 0 }
  }
}

/** [US-111] Cycle 9's short call: $118 · 2027-08-20, sold 2027-07-23 at $1.95. */
const XYZ_CYCLE_9 = { strike: '118.0000', expiration: '2027-08-20' } as const
/** [US-111] The LEAPS the Background rolled into on 2027-07-09: $85 · 2028-01-21. */
const XYZ_LEAPS = { strike: '85.0000', expiration: '2028-01-21' } as const

/**
 * [US-111] The full XYZ Background (plans/us-111/data-model.md § 7): the Background without
 * cycle 9 plus cycle 9's $118 · 2027-08-20 call, sold 2027-07-23 at $1.95 and still open against
 * the $85 · 2028-01-21 LEAPS. Basis $6.55 / share ($655.00), short credits $1,595.00.
 */
export function xyzBackground(positionId: string): LegRecord[] {
  return [
    ...xyzBackgroundWithoutCycle9(positionId),
    makePmccLeg(positionId, {
      ...XYZ_CYCLE_9,
      legRole: 'SHORT_CALL_OPEN',
      action: 'SELL',
      fillDate: '2027-07-23',
      premiumPerContract: '1.9500'
    })
  ]
}

/** What an assigned leg carries beyond the short's terms: data-model.md § 3.1. */
type AssignedCover = Partial<Pick<LegRecord, 'action' | 'fees' | 'fillDate'>> & {
  premiumPerContract?: string
}

/**
 * [US-111] Cycle 9 assigned (data-model.md § 3.1): `ASSIGN` at 0 on 2027-08-20 unless `cover`
 * says otherwise. Cover-and-keep carries its cover on this leg (`BUY` a debit, `SELL` a credit,
 * per share) and the share fee as its `fees`.
 */
export function xyzCycle9Assigned(positionId: string, cover: AssignedCover = {}): LegRecord {
  return makePmccLeg(positionId, {
    ...XYZ_CYCLE_9,
    legRole: 'SHORT_CALL_ASSIGNED',
    action: 'ASSIGN',
    fillDate: '2027-08-20',
    premiumPerContract: '0.0000',
    ...cover,
    fillPrice: XYZ_CYCLE_9.strike
  })
}

/** [US-111] The $85 LEAPS exercised to deliver (data-model.md § 3.2), after the assigned leg. */
export function xyzLeapsExercised(positionId: string, fillDate = '2027-08-20'): LegRecord {
  return makePmccLeg(
    positionId,
    {
      ...XYZ_LEAPS,
      legRole: 'LEAPS_EXERCISED',
      action: 'EXERCISE',
      fillDate,
      premiumPerContract: '0.0000',
      fillPrice: XYZ_LEAPS.strike
    },
    1
  )
}

/** [US-111] The $85 LEAPS sold to close at `price` / share (data-model.md § 3.2). */
export function xyzLeapsSold(
  positionId: string,
  fillDate = '2027-08-23',
  price = '37.2000'
): LegRecord {
  return makePmccLeg(
    positionId,
    { ...XYZ_LEAPS, legRole: 'LEAPS_CLOSE', action: 'SELL', fillDate, premiumPerContract: price },
    1
  )
}

/**
 * [US-111] The 100 shares bought to deliver at `sharePrice` (data-model.md § 3.2): a STOCK leg on
 * the short's strike and expiration, premium 0, the share price as its fill price.
 */
export function xyzAssignmentCover(
  positionId: string,
  { fillDate = '2027-08-23', sharePrice = '121.4000', fees = '0.0000' } = {}
): LegRecord {
  return makePmccLeg(
    positionId,
    {
      ...XYZ_CYCLE_9,
      legRole: 'ASSIGNMENT_COVER',
      action: 'BUY',
      instrumentType: 'STOCK',
      fillDate,
      premiumPerContract: '0.0000',
      fillPrice: sharePrice,
      fees
    },
    2
  )
}

/**
 * [US-111] The legs each settlement writes for the XYZ worked examples (data-model.md § 3 and
 * § 7): exercise on 2027-08-20; sell at 37.20 and buy shares at 121.40 on 2027-08-23; cover at
 * 121.40 on 2027-08-23 with the $3.40 debit on the assigned leg.
 */
export function xyzAssignmentLegs(positionId: string): {
  EXERCISE: LegRecord[]
  SELL_AND_COVER: LegRecord[]
  COVER_AND_KEEP: LegRecord[]
} {
  return {
    EXERCISE: [xyzCycle9Assigned(positionId), xyzLeapsExercised(positionId)],
    SELL_AND_COVER: [
      xyzCycle9Assigned(positionId),
      xyzLeapsSold(positionId),
      xyzAssignmentCover(positionId)
    ],
    COVER_AND_KEEP: [
      xyzCycle9Assigned(positionId, { action: 'BUY', premiumPerContract: '3.4000' }),
      xyzAssignmentCover(positionId)
    ]
  }
}
