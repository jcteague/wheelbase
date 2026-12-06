// [US-118] The detail page quotes each open PMCC leg as a CALL — the LEAPS, then the short — and
// joins the snapshots back to the two legs, keeping only usable ones.
import { describe, expect, it } from 'vitest'
import type { OptionSnapshot } from '../api/market-data'
import { optionSnapshot } from '../test-fixtures/wheel-cards'
import { legRecord, positionRecord } from '../test-fixtures/position-records'
import {
  pmccLegSnapshots,
  pmccSnapshotLegs,
  type PmccSnapshotDetail
} from './pmcc-detail-snapshots'

const LEAPS = legRecord({
  id: 'leg-leaps-85',
  legRole: 'ROLL_TO',
  action: 'BUY',
  instrumentType: 'CALL',
  strike: '85.0000',
  expiration: '2028-01-21'
})

const SHORT = legRecord({
  id: 'leg-short-118',
  legRole: 'SHORT_CALL_OPEN',
  action: 'SELL',
  instrumentType: 'CALL',
  strike: '118.0000',
  expiration: '2027-08-20'
})

const LEAPS_OCC = 'XYZ280121C00085000'
const SHORT_OCC = 'XYZ270820C00118000'

const XYZ_PMCC = positionRecord({ ticker: 'XYZ', strategyType: 'PMCC', phase: 'PMCC_OPEN' })

const BACKGROUND: PmccSnapshotDetail = {
  position: XYZ_PMCC,
  pmccOpenLegs: { long: LEAPS, short: SHORT }
}

const LEAPS_ONLY: PmccSnapshotDetail = {
  position: XYZ_PMCC,
  pmccOpenLegs: { long: LEAPS, short: null }
}

const LEAPS_SNAPSHOT = optionSnapshot('24.20', '24.80', '24.50', '0.8200')
const SHORT_SNAPSHOT = optionSnapshot('0.15', '0.25', '0.20')

describe('pmccSnapshotLegs', () => {
  it('gives the Background its LEAPS then its short, both as CALLs', () => {
    expect(pmccSnapshotLegs(BACKGROUND)).toEqual([
      { ticker: 'XYZ', expiration: '2028-01-21', strike: '85.0000', instrumentType: 'CALL' },
      { ticker: 'XYZ', expiration: '2027-08-20', strike: '118.0000', instrumentType: 'CALL' }
    ])
  })

  it('gives a LEAPS-only PMCC its LEAPS alone', () => {
    expect(pmccSnapshotLegs(LEAPS_ONLY)).toEqual([
      { ticker: 'XYZ', expiration: '2028-01-21', strike: '85.0000', instrumentType: 'CALL' }
    ])
  })

  it('gives a wheel no PMCC legs', () => {
    const wheel: PmccSnapshotDetail = {
      position: positionRecord({ ticker: 'AAPL', strategyType: 'WHEEL', phase: 'CC_OPEN' }),
      pmccOpenLegs: null
    }
    expect(pmccSnapshotLegs(wheel)).toEqual([])
  })

  it('quotes nothing for a closed PMCC, whose sold LEAPS is still its last LEAPS leg', () => {
    const closed: PmccSnapshotDetail = {
      position: positionRecord({ ticker: 'XYZ', strategyType: 'PMCC', phase: 'PMCC_CLOSED' }),
      pmccOpenLegs: { long: LEAPS, short: null }
    }
    expect(pmccSnapshotLegs(closed)).toEqual([])
  })
})

describe('pmccLegSnapshots', () => {
  it('joins each leg to the snapshot under its OCC call symbol', () => {
    const bySymbol = { [LEAPS_OCC]: LEAPS_SNAPSHOT, [SHORT_OCC]: SHORT_SNAPSHOT }
    expect(pmccLegSnapshots(BACKGROUND, bySymbol)).toEqual({
      leaps: LEAPS_SNAPSHOT,
      short: SHORT_SNAPSHOT
    })
  })

  it('reads a LEAPS missing from the map as null and keeps the short', () => {
    expect(pmccLegSnapshots(BACKGROUND, { [SHORT_OCC]: SHORT_SNAPSHOT })).toEqual({
      leaps: null,
      short: SHORT_SNAPSHOT
    })
  })

  it('reads a LEAPS-only PMCC as no short snapshot', () => {
    expect(pmccLegSnapshots(LEAPS_ONLY, { [LEAPS_OCC]: LEAPS_SNAPSHOT })).toEqual({
      leaps: LEAPS_SNAPSHOT,
      short: null
    })
  })

  it('drops a snapshot no card helper can parse', () => {
    const unusable: OptionSnapshot = { ...SHORT_SNAPSHOT, mid: 'n/a' }
    expect(
      pmccLegSnapshots(BACKGROUND, { [LEAPS_OCC]: LEAPS_SNAPSHOT, [SHORT_OCC]: unusable })
    ).toEqual({ leaps: LEAPS_SNAPSHOT, short: null })
  })

  it('reads a leg whose symbol fails to build as null, without throwing', () => {
    const zeroStrike = legRecord({ ...SHORT, strike: '0.0000' })
    const detail: PmccSnapshotDetail = {
      position: XYZ_PMCC,
      pmccOpenLegs: { long: LEAPS, short: zeroStrike }
    }
    expect(pmccLegSnapshots(detail, { [LEAPS_OCC]: LEAPS_SNAPSHOT })).toEqual({
      leaps: LEAPS_SNAPSHOT,
      short: null
    })
  })

  it('reads every leg as null before the snapshots load', () => {
    expect(pmccLegSnapshots(BACKGROUND, undefined)).toEqual({ leaps: null, short: null })
  })
})
