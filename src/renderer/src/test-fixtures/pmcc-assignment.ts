// [US-111] Renderer fixtures for the Record Assignment sheet (plans/us-111/data-model.md § 7):
// US-109's XYZ Background with cycle 9's $118 · 2027-08-20 call open, valued 2027-08-23 — the
// $85.00 · 2028-01-21 LEAPS, the ledger at $6.55 / share — its quotes, and the loss case's own
// $80 / $99 diagonal, and the sell-and-cover and cover-and-keep responses. Plain literals: safe at
// collection time.
import type { OptionSnapshot } from '../api/market-data'
import type { AssignPmccShortClosedResponse, AssignPmccShortKeptResponse } from '../api/positions'
import type { LegRecord } from '../../../main/schemas'
import type { PmccAssignmentContext } from '../lib/pmcc-assignment-view'
import { legRecord, snapshotRecord } from './position-records'

/** The quote day: the LEAPS reads the AC's `151 DTE` (research Open Question 6). */
export const ASSIGNMENT_TODAY = '2027-08-23'

/** XYZ last on 2027-08-23. */
export const XYZ_ASSIGNMENT_PRICE = '121.4000'

/** The LEAPS quote on 2027-08-23: $37.00 × $37.40, mid $37.20 — intrinsic $36.40, extrinsic $0.80. */
export const XYZ_ASSIGNMENT_LEAPS_SNAPSHOT: OptionSnapshot = {
  bid: '37.0000',
  ask: '37.4000',
  mid: '37.2000',
  lastTrade: '37.1500',
  openInterest: 388,
  volume: 12,
  greeks: { delta: '0.9100', gamma: '0.0040', theta: '-0.0120', vega: '0.1800' },
  impliedVolatility: '0.2900',
  timestamp: '2027-08-23T15:59:00.000Z'
}

/** Cycle 9's $118 call sold 2027-07-23 at $1.95, assigned against the $85 LEAPS; basis $6.55. */
export const XYZ_ASSIGNMENT_CONTEXT: PmccAssignmentContext = {
  positionId: 'pmcc-xyz',
  ticker: 'XYZ',
  openShort: {
    strike: '118.0000',
    expiration: '2027-08-20',
    fillDate: '2027-07-23',
    contracts: 1,
    pricePerShare: '1.9500'
  },
  leaps: { strike: '85.0000', expiration: '2028-01-21', contracts: 1 },
  ledger: {
    basisPerShare: '6.5500',
    basisTotal: '655.0000',
    leapsCostPerShare: '22.5000',
    leapsCostTotal: '2250.0000',
    shortCreditsPerShare: '15.9500',
    shortCreditsTotal: '1595.0000',
    effectiveShareCost: '91.5500',
    premiumRecoveredPercent: '70.8889'
  },
  openCycle: { number: 9, openedOn: '2027-07-23', netPerShare: '1.9500', netTotal: '195.0000' },
  lastTradeDate: '2027-07-23',
  today: ASSIGNMENT_TODAY
}

/** The same assignment with 1 LEAPS against a 2-contract short: the LEAPS cannot deliver. */
export const XYZ_ASSIGNMENT_CONTEXT_1_OF_2: PmccAssignmentContext = {
  ...XYZ_ASSIGNMENT_CONTEXT,
  openShort: { ...XYZ_ASSIGNMENT_CONTEXT.openShort, contracts: 2 }
}

/** The loss case: an $80 · 2028-01-21 LEAPS bought at $21.20 and a $99 · 2027-08-20 short sold
 *  at $1.55 — basis $19.65, effective share cost $99.65, above the short strike. */
export const LOSS_ASSIGNMENT_CONTEXT: PmccAssignmentContext = {
  positionId: 'pmcc-loss',
  ticker: 'XYZ',
  openShort: {
    strike: '99.0000',
    expiration: '2027-08-20',
    fillDate: '2027-07-23',
    contracts: 1,
    pricePerShare: '1.5500'
  },
  leaps: { strike: '80.0000', expiration: '2028-01-21', contracts: 1 },
  ledger: {
    basisPerShare: '19.6500',
    basisTotal: '1965.0000',
    leapsCostPerShare: '21.2000',
    leapsCostTotal: '2120.0000',
    shortCreditsPerShare: '1.5500',
    shortCreditsTotal: '155.0000',
    effectiveShareCost: '99.6500',
    premiumRecoveredPercent: '7.3113'
  },
  openCycle: { number: 1, openedOn: '2027-07-23', netPerShare: '1.5500', netTotal: '155.0000' },
  lastTradeDate: '2027-07-23',
  today: ASSIGNMENT_TODAY
}

/** XYZ's open legs and ledger after cover-and-keep: basis $9.95, credits $12.55 (data-model § 7). */
const XYZ_LEDGER_AFTER_COVER = {
  basisPerShare: '9.9500',
  basisTotal: '995.0000',
  leapsCostPerShare: '22.5000',
  leapsCostTotal: '2250.0000',
  shortCreditsPerShare: '12.5500',
  shortCreditsTotal: '1255.0000',
  effectiveShareCost: '94.9500',
  premiumRecoveredPercent: '55.7778'
}

/** Cycle 9's $118 call, assigned 2027-08-20; `action` and `premiumPerContract` per settlement. */
const assignedLeg = <const A extends 'ASSIGN' | 'BUY'>(
  action: A,
  premiumPerContract: string
): LegRecord & { legRole: 'SHORT_CALL_ASSIGNED'; action: A } =>
  legRecord({
    id: 'leg-assigned',
    positionId: XYZ_ASSIGNMENT_CONTEXT.positionId,
    legRole: 'SHORT_CALL_ASSIGNED',
    action,
    instrumentType: 'CALL',
    strike: '118.0000',
    expiration: '2027-08-20',
    contracts: 1,
    premiumPerContract,
    fillPrice: '118.0000',
    fillDate: '2027-08-20'
  })

/** 100 XYZ shares bought at $121.40 on 2027-08-23 to deliver against the assignment. */
const coverLeg = legRecord({
  id: 'leg-cover',
  positionId: XYZ_ASSIGNMENT_CONTEXT.positionId,
  legRole: 'ASSIGNMENT_COVER',
  action: 'BUY',
  instrumentType: 'STOCK',
  strike: '118.0000',
  expiration: '2027-08-20',
  contracts: 1,
  premiumPerContract: '0.0000',
  fillPrice: '121.4000',
  fillDate: '2027-08-23'
})

/** `positions:assign-pmcc-short` for sell and cover: LEAPS sold at $37.20, shares bought at
 *  $121.40, settled 2027-08-23 — final P&L $2,725.00. */
export const XYZ_SELL_AND_COVER_RESPONSE: AssignPmccShortClosedResponse = {
  settlement: 'SELL_AND_COVER',
  position: {
    id: XYZ_ASSIGNMENT_CONTEXT.positionId,
    ticker: 'XYZ',
    phase: 'PMCC_CLOSED',
    status: 'CLOSED',
    closedDate: '2027-08-23'
  },
  assignedLeg: assignedLeg('ASSIGN', '0.0000'),
  settlementLegs: [
    legRecord({
      id: 'leg-leaps-close',
      positionId: XYZ_ASSIGNMENT_CONTEXT.positionId,
      legRole: 'LEAPS_CLOSE',
      action: 'SELL',
      instrumentType: 'CALL',
      strike: '85.0000',
      expiration: '2028-01-21',
      contracts: 1,
      premiumPerContract: '37.2000',
      fillPrice: '37.2000',
      fillDate: '2027-08-23'
    }),
    coverLeg
  ],
  costBasisSnapshot: snapshotRecord({
    id: 'snap-assignment-closed',
    positionId: XYZ_ASSIGNMENT_CONTEXT.positionId,
    basisPerShare: '6.5500',
    totalPremiumCollected: '1595.0000',
    finalPnl: '2725.0000',
    triggerEvent: 'PMCC_ASSIGNMENT_CLOSED',
    snapshotAt: '2027-08-23'
  }),
  figures: {
    settlement: 'SELL_AND_COVER',
    saleProceeds: '3720.0000',
    shareCost: '12140.0000',
    deliveryCash: '11800.0000',
    fees: '0.0000',
    settlementCash: '3380.0000',
    realizedPnl: '2725.0000',
    extrinsicCaptured: '80.0000'
  },
  ledger: XYZ_ASSIGNMENT_CONTEXT.ledger
}

/** `positions:assign-pmcc-short` for cover and keep: shares bought at $121.40 on 2027-08-23, a
 *  $3.40 cover debit — basis $6.55 → $9.95, the position still open with no short. */
export const XYZ_COVER_AND_KEEP_RESPONSE: AssignPmccShortKeptResponse = {
  settlement: 'COVER_AND_KEEP',
  position: {
    id: XYZ_ASSIGNMENT_CONTEXT.positionId,
    ticker: 'XYZ',
    phase: 'PMCC_OPEN',
    status: 'ACTIVE',
    closedDate: null
  },
  assignedLeg: assignedLeg('BUY', '3.4000'),
  settlementLegs: [coverLeg],
  costBasisSnapshot: snapshotRecord({
    id: 'snap-short-assigned',
    positionId: XYZ_ASSIGNMENT_CONTEXT.positionId,
    basisPerShare: '9.9500',
    totalPremiumCollected: '1255.0000',
    finalPnl: null,
    triggerEvent: 'PMCC_SHORT_ASSIGNED',
    snapshotAt: '2027-08-23'
  }),
  figures: {
    settlement: 'COVER_AND_KEEP',
    shareCost: '12140.0000',
    deliveryCash: '11800.0000',
    coverCost: '340.0000',
    coverPerShare: '3.4000',
    coverDirection: 'debit',
    contribution: { side: 'SHORT', cashPerShare: '3.4000', contracts: 1, fees: '0.0000' }
  },
  ledgerBefore: XYZ_ASSIGNMENT_CONTEXT.ledger,
  ledger: XYZ_LEDGER_AFTER_COVER
}
