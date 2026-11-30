// [US-119] Renderer fixtures for the retire sheets (plans/us-119/data-model.md § 9): US-109's XYZ
// Background cut the day before an outcome is recorded, its unended cycles as the timeline
// builds them, and the retired cycles the engine reports. The builders call the engine, so call
// them inside `beforeAll` / `it`, never at collection time.
import type { PmccRetiredCycle, PmccUnendedCycle } from '../../../main/core/pmcc-cycle'
import { buildPmccTimeline, type PmccTimelineInput } from '../../../main/core/pmcc-timeline'
import { xyzBackground } from '../../../main/core/test-fixtures/pmcc-timeline-events'
import type { ClosePmccShortEarlyResponse, ExpirePmccShortResponse } from '../api/positions'
import { legRecord, snapshotRecord } from './position-records'

/** The Background's events up to `lastSeq`, valued on `valuationDate`. */
const backgroundCut = (lastSeq: number, valuationDate: string): PmccTimelineInput => {
  const background = xyzBackground({ valuationDate })
  return { ...background, events: background.events.filter((event) => event.seq <= lastSeq) }
}

function unendedCycle(input: PmccTimelineInput, number: number): PmccUnendedCycle {
  const cycle = buildPmccTimeline(input)?.cycles.find((c) => c.number === number)
  if (cycle === undefined || cycle.status === 'ENDED') throw new Error(`no unended cycle ${number}`)
  return cycle
}

/** `atCycle8Open`: the $112 · 2027-07-16 sold 2027-06-22 at 2.40, unrecorded on 2027-07-19. */
export const xyzCycle8Unrecorded = (): PmccUnendedCycle =>
  unendedCycle(backgroundCut(17, '2027-07-19'), 8)

/** `atCycle5Open`: the $114 · 2027-04-16 sold 2027-03-15 at 2.20, open on 2027-04-02. */
export const xyzCycle5Open = (): PmccUnendedCycle =>
  unendedCycle(backgroundCut(10, '2027-04-02'), 5)

/** Cycle 2, rolled once to the $112 · 2026-12-18 at 2.40 (net +1.20), open on 2026-11-30. */
export const xyzCycle2Open = (): PmccUnendedCycle => unendedCycle(backgroundCut(4, '2026-11-30'), 2)

/** Cycle 2, rolled once, past its 2026-12-18 expiration with no outcome on 2026-12-21. */
export const xyzCycle2Unrecorded = (): PmccUnendedCycle =>
  unendedCycle(backgroundCut(4, '2026-12-21'), 2)

/** Cycle 8 expired worthless: kept its whole credit. */
export const CYCLE_8_EXPIRED: PmccRetiredCycle<'EXPIRED'> = {
  number: 8,
  outcome: 'EXPIRED',
  netPerShare: '2.4000',
  netTotal: '240.0000',
  percentOfMax: '100.0000',
  rollCount: 0,
  daysHeld: 24,
  endedOn: '2027-07-16'
}

/** Rolled cycle 2 expired worthless on 2026-12-18. */
export const CYCLE_2_EXPIRED: PmccRetiredCycle<'EXPIRED'> = {
  number: 2,
  outcome: 'EXPIRED',
  netPerShare: '1.2000',
  netTotal: '120.0000',
  percentOfMax: '100.0000',
  rollCount: 1,
  daysHeld: 56,
  endedOn: '2026-12-18'
}

/** Cycle 5 bought back at 0.55 on 2027-04-02. */
export const CYCLE_5_CLOSED: PmccRetiredCycle<'CLOSED'> = {
  number: 5,
  outcome: 'CLOSED',
  netPerShare: '1.6500',
  netTotal: '165.0000',
  percentOfMax: '75.0000',
  rollCount: 0,
  daysHeld: 18,
  endedOn: '2027-04-02'
}

/** Cycle 5 bought back at 3.10 on 2027-04-02: a loss, so no percentage. */
export const CYCLE_5_LOSING: PmccRetiredCycle<'CLOSED'> = {
  ...CYCLE_5_CLOSED,
  netPerShare: '-0.9000',
  netTotal: '-90.0000',
  percentOfMax: null
}

/** Rolled cycle 2 bought back at 0.30 on 2026-11-30. */
export const CYCLE_2_CLOSED: PmccRetiredCycle<'CLOSED'> = {
  number: 2,
  outcome: 'CLOSED',
  netPerShare: '0.9000',
  netTotal: '90.0000',
  percentOfMax: '75.0000',
  rollCount: 1,
  daysHeld: 38,
  endedOn: '2026-11-30'
}

export const RETIRE_PMCC_ID = 'pmcc-xyz'

/** `positions:expire-pmcc-short` for `atCycle8Open` on 2027-07-19: basis unchanged at $8.50. */
export const CYCLE_8_EXPIRE_RESPONSE: ExpirePmccShortResponse = {
  position: { id: RETIRE_PMCC_ID, phase: 'PMCC_OPEN' },
  leg: legRecord({
    id: 'leg-short-8-expired',
    positionId: RETIRE_PMCC_ID,
    legRole: 'SHORT_CALL_EXPIRED',
    action: 'EXPIRE',
    instrumentType: 'CALL',
    strike: '112.0000',
    expiration: '2027-07-16',
    contracts: 1,
    premiumPerContract: '0.0000',
    fillPrice: null,
    fillDate: '2027-07-16'
  }),
  ledger: {
    basisPerShare: '8.5000',
    basisTotal: '850.0000',
    leapsCostPerShare: '22.5000',
    leapsCostTotal: '2250.0000',
    shortCreditsPerShare: '14.0000',
    shortCreditsTotal: '1400.0000',
    effectiveShareCost: '93.5000',
    premiumRecoveredPercent: '62.2222'
  },
  snapshot: snapshotRecord({
    id: 'snap-short-8-expired',
    positionId: RETIRE_PMCC_ID,
    basisPerShare: '8.5000',
    totalPremiumCollected: '1400.0000',
    finalPnl: null,
    triggerEvent: 'PMCC_SHORT_EXPIRED',
    snapshotAt: '2027-07-16T12:00:00.000Z'
  }),
  cycle: CYCLE_8_EXPIRED
}

/** `positions:close-pmcc-short` for `atCycle5Open`, bought back at $0.55 on 2027-04-02. */
export const CYCLE_5_CLOSE_RESPONSE: ClosePmccShortEarlyResponse = {
  position: { id: RETIRE_PMCC_ID, phase: 'PMCC_OPEN' },
  leg: legRecord({
    id: 'leg-short-5-closed',
    positionId: RETIRE_PMCC_ID,
    legRole: 'SHORT_CALL_CLOSE',
    action: 'BUY',
    instrumentType: 'CALL',
    strike: '114.0000',
    expiration: '2027-04-16',
    contracts: 1,
    premiumPerContract: '0.5500',
    fillPrice: '0.5500',
    fillDate: '2027-04-02'
  }),
  ledger: {
    basisPerShare: '16.9000',
    basisTotal: '1690.0000',
    leapsCostPerShare: '25.0000',
    leapsCostTotal: '2500.0000',
    shortCreditsPerShare: '8.1000',
    shortCreditsTotal: '810.0000',
    effectiveShareCost: '96.9000',
    premiumRecoveredPercent: '32.4000'
  },
  snapshot: snapshotRecord({
    id: 'snap-short-5-closed',
    positionId: RETIRE_PMCC_ID,
    basisPerShare: '16.9000',
    totalPremiumCollected: '810.0000',
    finalPnl: null,
    triggerEvent: 'PMCC_SHORT_CLOSED',
    snapshotAt: '2027-04-02T12:00:00.000Z'
  }),
  cycle: CYCLE_5_CLOSED
}
