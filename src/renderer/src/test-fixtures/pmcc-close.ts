// [US-120] Renderer fixtures for the Close Position sheet: US-109's XYZ Background with cycle 9
// removed, valued 2027-07-19 — the live $85.00 · 2028-01-21 LEAPS (XYZ_LEAPS), the ledger at
// $8.50 / share (XYZ_LEDGER), cycle 8 retired 2027-07-16 — and the response for selling the LEAPS
// at $24.10 on 2027-07-19 (plans/us-120/data-model.md § 7).
import type { OptionSnapshot } from '../api/market-data'
import type { ClosePmccResponse } from '../api/positions'
import type { ClosePmccTimeline } from '../lib/pmcc-close-view'
import { legRecord, snapshotRecord } from './position-records'
import { SELL_PMCC_ID, XYZ_LEDGER } from './pmcc-sell-short'

export const CLOSE_PMCC_ID = SELL_PMCC_ID

/** The valuation day the sale is recorded on. */
export const CLOSE_TODAY = '2027-07-19'

/** The LEAPS quote on 2027-07-19: $23.80 × $24.40, mid $24.10, Δ 0.81. */
export const XYZ_LEAPS_SNAPSHOT: OptionSnapshot = {
  bid: '23.8000',
  ask: '24.4000',
  mid: '24.1000',
  lastTrade: '24.0500',
  openInterest: 412,
  volume: 18,
  greeks: { delta: '0.8100', gamma: '0.0080', theta: '-0.0210', vega: '0.2900' },
  impliedVolatility: '0.3100',
  timestamp: '2027-07-19T15:59:00.000Z'
}

/** The OCC symbol of the $85.00 · 2028-01-21 XYZ call. */
export const XYZ_LEAPS_OCC = 'XYZ280121C00085000'

/** Opened 2026-09-14, eight short-call cycles. */
export const XYZ_CLOSE_TIMELINE: ClosePmccTimeline = {
  start: '2026-09-14',
  summary: { cycleCount: 8 }
}

/** `positions:close-pmcc` for the XYZ LEAPS sold at $24.10 on 2027-07-19, no fees. */
export const XYZ_CLOSE_RESPONSE: ClosePmccResponse = {
  position: {
    id: CLOSE_PMCC_ID,
    ticker: 'XYZ',
    phase: 'PMCC_CLOSED',
    status: 'CLOSED',
    closedDate: '2027-07-19'
  },
  leg: legRecord({
    id: 'leg-leaps-close',
    positionId: CLOSE_PMCC_ID,
    legRole: 'LEAPS_CLOSE',
    action: 'SELL',
    instrumentType: 'CALL',
    strike: '85.0000',
    expiration: '2028-01-21',
    contracts: 1,
    premiumPerContract: '24.1000',
    fillPrice: '24.1000',
    fillDate: '2027-07-19'
  }),
  costBasisSnapshot: snapshotRecord({
    id: 'snap-leaps-close',
    positionId: CLOSE_PMCC_ID,
    basisPerShare: '8.5000',
    totalPremiumCollected: '1400.0000',
    finalPnl: '1560.0000',
    triggerEvent: 'PMCC_LEAPS_CLOSED',
    snapshotAt: '2027-07-19'
  }),
  settlement: {
    proceeds: '2410.0000',
    settlementCash: '2410.0000',
    finalPnl: '1560.0000',
    percentOfBasis: '183.5294'
  },
  ledger: XYZ_LEDGER
}
