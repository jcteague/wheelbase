// usePositionDetailSheets — which action sheet is open on the position detail page, and the
// context each one is opened with. Each opener reads the position; with nothing to act on it
// leaves its sheet closed.
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { LegDetail, PositionDetail, RollPmccLeapsResponse } from '../api/positions'
import { XYZ_TIMELINE } from '../components/position-cockpit/PmccLegTimeline.fixture'
import { OPEN_LEAPS, UP_OUT_RESPONSE } from '../test-fixtures/pmcc-roll'
import { SOLD_RESPONSE, XYZ_LEAPS, XYZ_LEDGER } from '../test-fixtures/pmcc-sell-short'
import { legRecord, snapshotRecord } from '../test-fixtures/position-records'
import { usePositionDetailSheets } from './usePositionDetailSheets'
import { NO_IV_CONTEXT } from '../test-fixtures/ivr-pairs'

const leg = (overrides: Partial<LegDetail>): LegDetail => ({
  id: 'leg-1',
  positionId: 'pos-1',
  legRole: 'CSP_OPEN',
  action: 'SELL',
  instrumentType: 'PUT',
  strike: '180.0000',
  expiration: '2026-04-17',
  contracts: 1,
  premiumPerContract: '2.5000',
  fillPrice: null,
  fillDate: '2026-03-01',
  rollChainId: null,
  fees: '0.0000',
  createdAt: '2026-03-01T00:00:00.000Z',
  updatedAt: '2026-03-01T00:00:00.000Z',
  ...overrides
})

const CSP_LEG = leg({})
const ROLL_TO_LEG = leg({ id: 'leg-2', legRole: 'ROLL_TO', premiumPerContract: '1.8000' })
const ASSIGN_LEG = leg({
  id: 'leg-3',
  legRole: 'ASSIGN',
  action: 'ASSIGN',
  instrumentType: 'STOCK',
  contracts: 2,
  premiumPerContract: '0.0000',
  fillDate: '2026-04-17'
})
const CC_LEG = leg({
  id: 'leg-4',
  legRole: 'CC_OPEN',
  instrumentType: 'CALL',
  strike: '182.0000',
  expiration: '2026-05-15',
  contracts: 2,
  premiumPerContract: '2.3000',
  fillDate: '2026-04-20'
})

const SNAPSHOT: NonNullable<PositionDetail['costBasisSnapshot']> = {
  id: 'cbs-1',
  positionId: 'pos-1',
  basisPerShare: '177.5000',
  totalPremiumCollected: '250.0000',
  finalPnl: null,
  triggerEvent: 'CSP_OPEN',
  snapshotAt: '2026-03-01T00:00:00.000Z',
  createdAt: '2026-03-01T00:00:00.000Z'
}

const CSP_DETAIL: PositionDetail = {
  ...NO_IV_CONTEXT,
  position: {
    id: 'pos-1',
    ticker: 'AAPL',
    phase: 'CSP_OPEN',
    status: 'ACTIVE',
    strategyType: 'WHEEL',
    openedDate: '2026-03-01',
    closedDate: null,
    accountId: null,
    notes: null,
    thesis: null,
    tags: [],
    profitTargetPercent: null,
    managementWindowDteOverride: null,
    createdAt: '2026-03-01T00:00:00.000Z',
    updatedAt: '2026-03-01T00:00:00.000Z'
  },
  activeLeg: CSP_LEG,
  costBasisSnapshot: SNAPSHOT,
  legs: [CSP_LEG],
  allSnapshots: [SNAPSHOT],
  initialNetDebit: null,
  pmccLedger: null,
  pmccOpenLegs: null,
  pmccShortRetiredOn: null,
  pmccTimeline: null
}

const HOLDING_DETAIL: PositionDetail = {
  ...CSP_DETAIL,
  position: { ...CSP_DETAIL.position, phase: 'HOLDING_SHARES' },
  activeLeg: null,
  legs: [CSP_LEG, ASSIGN_LEG]
}

const CC_DETAIL: PositionDetail = {
  ...HOLDING_DETAIL,
  position: { ...CSP_DETAIL.position, phase: 'CC_OPEN' },
  activeLeg: CC_LEG,
  legs: [CSP_LEG, ASSIGN_LEG, CC_LEG]
}

const render = (data: PositionDetail | undefined): ReturnType<typeof usePositionDetailSheets> =>
  renderHook(() => usePositionDetailSheets(data)).result.current

function hookFor(data: PositionDetail | undefined): {
  current: ReturnType<typeof usePositionDetailSheets>
} {
  return renderHook(() => usePositionDetailSheets(data)).result
}

describe('usePositionDetailSheets — assignment waterfall', () => {
  it('is empty with no active leg', () => {
    expect(render(HOLDING_DETAIL).assignmentWaterfall).toEqual([])
  })

  it('lists the CSP premium, then each roll credit', () => {
    expect(render({ ...CSP_DETAIL, legs: [CSP_LEG, ROLL_TO_LEG] }).assignmentWaterfall).toEqual([
      { label: 'CSP premium', amount: '2.5000' },
      { label: 'Roll credit', amount: '1.8000' }
    ])
  })

  it("falls back to the active leg's premium when no premium legs are recorded", () => {
    expect(render({ ...CSP_DETAIL, legs: [] }).assignmentWaterfall).toEqual([
      { label: 'CSP premium', amount: '2.5000' }
    ])
  })
})

describe('usePositionDetailSheets — active-leg sheets', () => {
  it.each([
    ['handleRecordAssignment', 'assignmentCtx', 'handleCloseAssignment'],
    ['handleRecordExpiration', 'expirationCtx', 'handleCloseExpiration'],
    ['handleRecordCcExpiration', 'ccExpirationCtx', 'handleCloseCcExpiration']
  ] as const)(
    '%s opens %s with the active leg and snapshot, and its close handler clears it',
    (open, ctx, close) => {
      const result = hookFor(CSP_DETAIL)

      act(() => result.current[open]())
      expect(result.current[ctx]).toEqual({ activeLeg: CSP_LEG, snapshot: SNAPSHOT })
      expect(result.current.overlayOpen).toBe(true)

      act(() => result.current[close]())
      expect(result.current[ctx]).toBeNull()
      expect(result.current.overlayOpen).toBe(false)
    }
  )

  it.each([
    ['handleRecordAssignment', 'assignmentCtx'],
    ['handleRecordExpiration', 'expirationCtx'],
    ['handleRecordCcExpiration', 'ccExpirationCtx']
  ] as const)('%s leaves %s closed when there is no active leg', (open, ctx) => {
    const result = hookFor(HOLDING_DETAIL)

    act(() => result.current[open]())

    expect(result.current[ctx]).toBeNull()
    expect(result.current.overlayOpen).toBe(false)
  })
})

describe('usePositionDetailSheets — open covered call', () => {
  it('opens with the snapshot basis and the assignment leg', () => {
    const result = hookFor(HOLDING_DETAIL)

    act(() => result.current.handleOpenCc())
    expect(result.current.openCcCtx).toEqual({
      basisPerShare: '177.5000',
      totalPremiumCollected: '250.0000',
      contracts: 2,
      assignmentDate: '2026-04-17'
    })

    act(() => result.current.handleCloseOpenCc())
    expect(result.current.openCcCtx).toBeNull()
  })

  it('stays closed without an assignment leg', () => {
    const result = hookFor(CSP_DETAIL)
    act(() => result.current.handleOpenCc())
    expect(result.current.openCcCtx).toBeNull()
  })

  it('stays closed without a cost-basis snapshot', () => {
    const result = hookFor({ ...HOLDING_DETAIL, costBasisSnapshot: null })
    act(() => result.current.handleOpenCc())
    expect(result.current.openCcCtx).toBeNull()
  })

  it('hands off from the assignment sheet to the covered-call sheet', () => {
    const result = hookFor(CSP_DETAIL)
    const next = {
      basisPerShare: '177.5000',
      totalPremiumCollected: '250.0000',
      contracts: 1,
      assignmentDate: '2026-04-17'
    }

    act(() => result.current.handleRecordAssignment())
    act(() => result.current.handleOpenCoveredCallFromAssignment(next))

    expect(result.current.assignmentCtx).toBeNull()
    expect(result.current.openCcCtx).toEqual(next)
  })
})

describe('usePositionDetailSheets — covered-call sheets', () => {
  it('close-early and call-away read the open CC leg, and their close handlers clear them', () => {
    const result = hookFor(CC_DETAIL)

    act(() => result.current.handleCloseCcEarly())
    expect(result.current.closeCcCtx).toEqual({
      contracts: 2,
      openPremium: '2.3000',
      ccOpenFillDate: '2026-04-20',
      ccExpiration: '2026-05-15',
      strike: '182.0000',
      basisPerShare: '177.5000'
    })
    act(() => result.current.handleCloseCloseCcEarly())
    expect(result.current.closeCcCtx).toBeNull()

    act(() => result.current.handleRecordCallAway())
    expect(result.current.callAwayCtx).toEqual({
      ccStrike: '182.0000',
      ccExpiration: '2026-05-15',
      contracts: 2,
      basisPerShare: '177.5000',
      positionOpenedDate: '2026-03-01'
    })
    act(() => result.current.handleCloseCallAway())
    expect(result.current.callAwayCtx).toBeNull()
  })

  it('reads the active CC_OPEN leg even when the leg list lacks it', () => {
    const result = hookFor({ ...CC_DETAIL, legs: [CSP_LEG, ASSIGN_LEG] })
    act(() => result.current.handleCloseCcEarly())
    expect(result.current.closeCcCtx).toMatchObject({ strike: '182.0000', contracts: 2 })
  })

  it('leaves both closed when the position holds no covered call', () => {
    const result = hookFor(HOLDING_DETAIL)

    act(() => result.current.handleCloseCcEarly())
    act(() => result.current.handleRecordCallAway())

    expect(result.current.closeCcCtx).toBeNull()
    expect(result.current.callAwayCtx).toBeNull()
  })

  it('leaves both closed while the position is still loading', () => {
    const result = hookFor(undefined)

    act(() => result.current.handleCloseCcEarly())
    act(() => result.current.handleRecordCallAway())

    expect(result.current.closeCcCtx).toBeNull()
    expect(result.current.callAwayCtx).toBeNull()
  })
})

/** Sell the $80 LEAPS at $26.00, buy the $85 · 2028-01-21 at $23.50 — a $2.50 credit. */
const LEAPS_ROLL_RESPONSE: RollPmccLeapsResponse = {
  position: UP_OUT_RESPONSE.position,
  ledger: {
    ...UP_OUT_RESPONSE.ledger,
    basisPerShare: '19.3000',
    leapsCostPerShare: '22.5000',
    effectiveShareCost: '104.3000'
  },
  rollFromLeg: legRecord({
    ...OPEN_LEAPS,
    id: 'leg-leaps-roll-from',
    legRole: 'ROLL_FROM',
    action: 'SELL',
    premiumPerContract: '26.0000',
    fillPrice: '26.0000',
    fillDate: '2026-11-06',
    rollChainId: 'chain-leaps'
  }),
  rollToLeg: legRecord({
    ...OPEN_LEAPS,
    id: 'leg-leaps-roll-to',
    legRole: 'ROLL_TO',
    action: 'BUY',
    strike: '85.0000',
    expiration: '2028-01-21',
    premiumPerContract: '23.5000',
    fillPrice: '23.5000',
    fillDate: '2026-11-06',
    rollChainId: 'chain-leaps'
  }),
  rollChainId: 'chain-leaps',
  costBasisSnapshot: snapshotRecord({
    positionId: UP_OUT_RESPONSE.position.id,
    basisPerShare: '19.3000',
    totalPremiumCollected: '320.0000',
    finalPnl: null,
    triggerEvent: 'PMCC_LEAPS_ROLL'
  }),
  leapsRollNumber: 1
}

describe('[US-126] usePositionDetailSheets — covered-call sheets read the call that is open now', () => {
  const ROLL_FROM_CC = leg({
    id: 'leg-5',
    legRole: 'ROLL_FROM',
    action: 'BUY',
    instrumentType: 'CALL',
    strike: '182.0000',
    expiration: '2026-05-15',
    contracts: 2,
    premiumPerContract: '1.0000',
    fillDate: '2026-05-01'
  })
  const ROLL_TO_CC = leg({
    id: 'leg-6',
    legRole: 'ROLL_TO',
    instrumentType: 'CALL',
    strike: '185.0000',
    expiration: '2026-06-19',
    contracts: 2,
    premiumPerContract: '2.7500',
    fillDate: '2026-05-01'
  })
  const ROLLED_CC_DETAIL: PositionDetail = {
    ...CC_DETAIL,
    activeLeg: ROLL_TO_CC,
    legs: [CSP_LEG, ASSIGN_LEG, CC_LEG, ROLL_FROM_CC, ROLL_TO_CC]
  }

  it('close-early opens on the rolled call, not the call it replaced', () => {
    const result = hookFor(ROLLED_CC_DETAIL)

    act(() => result.current.handleCloseCcEarly())

    expect(result.current.closeCcCtx).toEqual({
      contracts: 2,
      openPremium: '2.7500',
      ccOpenFillDate: '2026-05-01',
      ccExpiration: '2026-06-19',
      strike: '185.0000',
      basisPerShare: '177.5000'
    })
  })

  it('call-away opens on the rolled strike and expiration', () => {
    const result = hookFor(ROLLED_CC_DETAIL)

    act(() => result.current.handleRecordCallAway())

    expect(result.current.callAwayCtx).toMatchObject({
      ccStrike: '185.0000',
      ccExpiration: '2026-06-19'
    })
  })

  it('reads the second covered call after the first was closed early', () => {
    const closedFirstCall = leg({
      id: 'leg-7',
      legRole: 'CC_CLOSE',
      action: 'BUY',
      instrumentType: 'CALL',
      strike: '182.0000',
      expiration: '2026-05-15',
      contracts: 2,
      premiumPerContract: '0.5000',
      fillDate: '2026-05-01'
    })
    const secondCall = leg({ ...CC_LEG, id: 'leg-8', strike: '190.0000', fillDate: '2026-05-04' })
    const result = hookFor({
      ...CC_DETAIL,
      activeLeg: secondCall,
      legs: [CSP_LEG, ASSIGN_LEG, CC_LEG, closedFirstCall, secondCall]
    })

    act(() => result.current.handleRecordCallAway())

    expect(result.current.callAwayCtx).toMatchObject({ ccStrike: '190.0000' })
  })

  it('stays closed once the only covered call was closed early', () => {
    const result = hookFor({ ...HOLDING_DETAIL, legs: [CSP_LEG, ASSIGN_LEG, CC_LEG] })

    act(() => result.current.handleCloseCcEarly())
    act(() => result.current.handleRecordCallAway())

    expect(result.current.closeCcCtx).toBeNull()
    expect(result.current.callAwayCtx).toBeNull()
  })

  it('stays closed while the active leg is a rolled CSP', () => {
    const result = hookFor({ ...CSP_DETAIL, activeLeg: ROLL_TO_LEG, legs: [CSP_LEG, ROLL_TO_LEG] })

    act(() => result.current.handleCloseCcEarly())

    expect(result.current.closeCcCtx).toBeNull()
  })
})

describe('usePositionDetailSheets — roll sheets', () => {
  it.each([
    ['handleRollCsp', 'rollCspOpen', 'handleCloseRollCsp'],
    ['handleRollCc', 'rollCcOpen', 'handleCloseRollCc'],
    ['handleRollPmccShort', 'rollPmccShortOpen', 'handleCloseRollPmccShort'],
    ['handleRollPmccLeaps', 'rollPmccLeapsOpen', 'handleCloseRollPmccLeaps'],
    ['handleSellPmccShort', 'pmccSellShortOpen', 'handleCloseSellPmccShort']
  ] as const)('%s opens %s over the content; %s closes it', (open, flag, close) => {
    const result = hookFor(CSP_DETAIL)

    act(() => result.current[open]())
    expect(result.current[flag]).toBe(true)
    expect(result.current.overlayOpen).toBe(true)

    act(() => result.current[close]())
    expect(result.current[flag]).toBe(false)
    expect(result.current.overlayOpen).toBe(false)
  })

  it('a recorded short-call roll closes its sheet and keeps the response as the short banner', () => {
    const result = hookFor(CSP_DETAIL)

    act(() => result.current.handleRollPmccShort())
    act(() => result.current.handlePmccShortRollRecorded(UP_OUT_RESPONSE))

    expect(result.current.rollPmccShortOpen).toBe(false)
    expect(result.current.pmccRollRecorded).toEqual({ kind: 'short', result: UP_OUT_RESPONSE })
  })

  // [US-105] The LEAPS roll shares the one banner slot with the short-call roll.
  it('a recorded LEAPS roll closes its sheet and keeps the response as the leaps banner', () => {
    const result = hookFor(CSP_DETAIL)

    act(() => result.current.handleRollPmccLeaps())
    act(() => result.current.handlePmccLeapsRollRecorded(LEAPS_ROLL_RESPONSE))

    expect(result.current.rollPmccLeapsOpen).toBe(false)
    expect(result.current.overlayOpen).toBe(false)
    expect(result.current.pmccRollRecorded).toEqual({ kind: 'leaps', result: LEAPS_ROLL_RESPONSE })
  })

  it.each(['handleRollPmccShort', 'handleRollPmccLeaps', 'handleSellPmccShort'] as const)(
    '%s clears a recorded banner of either kind',
    (open) => {
      const result = hookFor(CSP_DETAIL)

      act(() => result.current.handlePmccShortRollRecorded(UP_OUT_RESPONSE))
      act(() => result.current[open]())
      expect(result.current.pmccRollRecorded).toBeNull()

      act(() => result.current.handlePmccLeapsRollRecorded(LEAPS_ROLL_RESPONSE))
      act(() => result.current[open]())
      expect(result.current.pmccRollRecorded).toBeNull()
    }
  )

  it('recording one roll kind after the other keeps only the latter banner', () => {
    const result = hookFor(CSP_DETAIL)

    act(() => result.current.handlePmccShortRollRecorded(UP_OUT_RESPONSE))
    act(() => result.current.handlePmccLeapsRollRecorded(LEAPS_ROLL_RESPONSE))
    expect(result.current.pmccRollRecorded).toEqual({ kind: 'leaps', result: LEAPS_ROLL_RESPONSE })

    act(() => result.current.handlePmccShortRollRecorded(UP_OUT_RESPONSE))
    expect(result.current.pmccRollRecorded).toEqual({ kind: 'short', result: UP_OUT_RESPONSE })
  })
})

// [US-115] The Sell Short Call sheet shares the roll sheets' slot, and stays open on its success
// view once the sale is recorded, until it is closed.
describe('usePositionDetailSheets — sell short call sheet', () => {
  it('opening the sell sheet closes an open roll sheet', () => {
    const result = hookFor(CSP_DETAIL)

    act(() => result.current.handleRollPmccLeaps())
    act(() => result.current.handleSellPmccShort())

    expect(result.current.pmccSellShortOpen).toBe(true)
    expect(result.current.rollPmccLeapsOpen).toBe(false)
  })

  it('opening a roll sheet closes the sell sheet', () => {
    const result = hookFor(CSP_DETAIL)

    act(() => result.current.handleSellPmccShort())
    act(() => result.current.handleRollPmccLeaps())

    expect(result.current.pmccSellShortOpen).toBe(false)
    expect(result.current.rollPmccLeapsOpen).toBe(true)
  })

  it('a recorded sale keeps the sheet open on its success view until it is closed', () => {
    const result = hookFor(CSP_DETAIL)

    act(() => result.current.handleSellPmccShort())
    expect(result.current.pmccSellShortRecorded).toBe(false)
    act(() => result.current.handlePmccShortSold())

    expect(result.current.pmccSellShortOpen).toBe(true)
    expect(result.current.pmccSellShortRecorded).toBe(true)

    act(() => result.current.handleCloseSellPmccShort())
    expect(result.current.pmccSellShortOpen).toBe(false)
    expect(result.current.pmccSellShortRecorded).toBe(false)
  })

  it('opening the sell sheet starts a new, unrecorded sale, even before the last one is closed', () => {
    const result = hookFor(CSP_DETAIL)

    act(() => result.current.handleSellPmccShort())
    act(() => result.current.handlePmccShortSold())
    act(() => result.current.handleSellPmccShort())

    expect(result.current.pmccSellShortOpen).toBe(true)
    expect(result.current.pmccSellShortRecorded).toBe(false)
  })
})

/** US-109's XYZ on 2027-08-13: the $85 LEAPS and cycle 9's $118 · 2027-08-20 short open. */
const PMCC_SHORT_OPEN: PositionDetail = {
  ...CSP_DETAIL,
  position: { ...CSP_DETAIL.position, ticker: 'XYZ', phase: 'PMCC_OPEN', strategyType: 'PMCC' },
  activeLeg: null,
  costBasisSnapshot: null,
  legs: [XYZ_LEAPS, SOLD_RESPONSE.shortLeg],
  pmccLedger: XYZ_LEDGER,
  pmccOpenLegs: { long: XYZ_LEAPS, short: SOLD_RESPONSE.shortLeg },
  pmccTimeline: XYZ_TIMELINE
}

/** The same PMCC once cycle 9's short is retired: only the LEAPS left open. */
const PMCC_LEAPS_ONLY: PositionDetail = {
  ...PMCC_SHORT_OPEN,
  legs: [XYZ_LEAPS],
  pmccOpenLegs: { long: XYZ_LEAPS, short: null }
}

/** What both retire sheets open on: the live legs, the ledger, cycle 9 and the valuation day. */
const CYCLE_9_RETIRE_CONTEXT = {
  openShort: SOLD_RESPONSE.shortLeg,
  leaps: XYZ_LEAPS,
  ledger: XYZ_LEDGER,
  cycle: XYZ_TIMELINE.cycles[8],
  today: '2027-08-13'
}

// [US-119] The Record Expiration and Close Short Early sheets share the roll sheets' slot. Each
// keeps the context it opened with, so its success view outlives the short it retired.
describe('usePositionDetailSheets — PMCC retire sheets', () => {
  it.each([
    ['handleRecordPmccExpiration', 'expire'],
    ['handleClosePmccShortEarly', 'close']
  ] as const)('%s opens the %s sheet on the open cycle over the content', (open, sheet) => {
    const result = hookFor(PMCC_SHORT_OPEN)

    act(() => result.current[open]())

    expect(result.current.pmccRetireSheet).toBe(sheet)
    expect(result.current.pmccRetireContext).toEqual(CYCLE_9_RETIRE_CONTEXT)
    expect(result.current.overlayOpen).toBe(true)

    act(() => result.current.handleClosePmccRetire())
    expect(result.current.pmccRetireSheet).toBeNull()
    expect(result.current.pmccRetireContext).toBeNull()
    expect(result.current.overlayOpen).toBe(false)
  })

  it('opens with no cycle when the timeline holds none for the open short', () => {
    const result = hookFor({
      ...PMCC_SHORT_OPEN,
      pmccTimeline: { ...XYZ_TIMELINE, cycles: XYZ_TIMELINE.cycles.slice(0, 8) }
    })

    act(() => result.current.handleClosePmccShortEarly())

    expect(result.current.pmccRetireSheet).toBe('close')
    expect(result.current.pmccRetireContext).toEqual({ ...CYCLE_9_RETIRE_CONTEXT, cycle: null })
  })

  // A closed PMCC keeps its legs set [US-120].
  it.each([
    ['no short call is open', PMCC_LEAPS_ONLY],
    ['the PMCC has no timeline', { ...PMCC_SHORT_OPEN, pmccTimeline: null }],
    [
      'the ledger has no effective share cost',
      {
        ...PMCC_SHORT_OPEN,
        pmccLedger: { ...XYZ_LEDGER, effectiveShareCost: null }
      }
    ],
    [
      'the PMCC is closed',
      {
        ...PMCC_SHORT_OPEN,
        position: { ...PMCC_SHORT_OPEN.position, phase: 'PMCC_CLOSED' as const }
      }
    ],
    ['the position is still loading', undefined]
  ])('stays closed when %s', (_case, data) => {
    const result = hookFor(data)

    act(() => result.current.handleRecordPmccExpiration())
    expect(result.current.pmccRetireSheet).toBeNull()
    act(() => result.current.handleClosePmccShortEarly())
    expect(result.current.pmccRetireSheet).toBeNull()
    expect(result.current.overlayOpen).toBe(false)
  })

  it('keeps the context it opened with once the refetched position has no open short', () => {
    const { result, rerender } = renderHook(({ data }) => usePositionDetailSheets(data), {
      initialProps: { data: PMCC_SHORT_OPEN }
    })
    act(() => result.current.handleRecordPmccExpiration())

    rerender({ data: PMCC_LEAPS_ONLY })

    expect(result.current.pmccRetireSheet).toBe('expire')
    expect(result.current.pmccRetireContext).toEqual(CYCLE_9_RETIRE_CONTEXT)
  })

  it('opening one retire sheet closes the other', () => {
    const result = hookFor(PMCC_SHORT_OPEN)

    act(() => result.current.handleRecordPmccExpiration())
    act(() => result.current.handleClosePmccShortEarly())

    expect(result.current.pmccRetireSheet).toBe('close')
  })

  it('opening a retire sheet closes an open roll sheet', () => {
    const result = hookFor(PMCC_SHORT_OPEN)

    act(() => result.current.handleRollPmccShort())
    act(() => result.current.handleClosePmccShortEarly())

    expect(result.current.pmccRetireSheet).toBe('close')
    expect(result.current.rollPmccShortOpen).toBe(false)
  })

  it.each([
    ['handleRollPmccShort', 'rollPmccShortOpen'],
    ['handleRollPmccLeaps', 'rollPmccLeapsOpen'],
    ['handleSellPmccShort', 'pmccSellShortOpen']
  ] as const)('%s closes an open retire sheet', (open, flag) => {
    const result = hookFor(PMCC_SHORT_OPEN)

    act(() => result.current.handleRecordPmccExpiration())
    act(() => result.current[open]())

    expect(result.current[flag]).toBe(true)
    expect(result.current.pmccRetireSheet).toBeNull()
    expect(result.current.pmccRetireContext).toBeNull()
  })

  it('opening a retire sheet clears a recorded roll banner', () => {
    const result = hookFor(PMCC_SHORT_OPEN)

    act(() => result.current.handlePmccShortRollRecorded(UP_OUT_RESPONSE))
    act(() => result.current.handleClosePmccShortEarly())

    expect(result.current.pmccRollRecorded).toBeNull()
  })

  it('selling the next short call from the success view closes the retire sheet and opens the sell sheet', () => {
    const result = hookFor(PMCC_SHORT_OPEN)

    act(() => result.current.handleClosePmccShortEarly())
    act(() => result.current.handleSellNextPmccShort())

    expect(result.current.pmccRetireSheet).toBeNull()
    expect(result.current.pmccSellShortOpen).toBe(true)
    expect(result.current.pmccSellShortRecorded).toBe(false)
  })
})

/** [US-120] The LEAPS-only XYZ on 2027-07-19: cycle 8 retired 2027-07-16, nothing else open. */
const CLOSE_TIMELINE = {
  ...XYZ_TIMELINE,
  valuationDate: '2027-07-19',
  cycles: XYZ_TIMELINE.cycles.slice(0, 8)
}
const PMCC_TO_CLOSE: PositionDetail = {
  ...PMCC_SHORT_OPEN,
  legs: [XYZ_LEAPS],
  pmccOpenLegs: { long: XYZ_LEAPS, short: null },
  pmccShortRetiredOn: '2027-07-16',
  pmccTimeline: CLOSE_TIMELINE
}

/** The same PMCC as the close's refetch returns it. */
const PMCC_CLOSED_DETAIL: PositionDetail = {
  ...PMCC_TO_CLOSE,
  position: {
    ...PMCC_TO_CLOSE.position,
    phase: 'PMCC_CLOSED',
    status: 'CLOSED',
    closedDate: '2027-07-19'
  }
}

const CLOSE_CONTEXT = {
  leaps: XYZ_LEAPS,
  ledger: XYZ_LEDGER,
  timeline: CLOSE_TIMELINE,
  previousShortRetiredOn: '2027-07-16',
  today: '2027-07-19'
}

// [US-120] The Close Position sheet shares the PMCC slot and keeps the context it opened with, so
// its success view outlives the refetch that turns the position closed.
describe('usePositionDetailSheets — Close Position sheet', () => {
  it('opens on the held LEAPS, the ledger, the timeline, the fill floor and the valuation day', () => {
    const result = hookFor(PMCC_TO_CLOSE)
    expect(result.current.closePmccContext).toBeNull()

    act(() => result.current.handleClosePmcc())

    expect(result.current.closePmccContext).toEqual(CLOSE_CONTEXT)
    expect(result.current.overlayOpen).toBe(true)

    act(() => result.current.handleCloseClosePmcc())
    expect(result.current.closePmccContext).toBeNull()
    expect(result.current.overlayOpen).toBe(false)
  })

  it.each([
    ['a short call is open', PMCC_SHORT_OPEN],
    ['the PMCC has no open LEAPS', { ...PMCC_TO_CLOSE, pmccOpenLegs: null }],
    ['the PMCC has no ledger', { ...PMCC_TO_CLOSE, pmccLedger: null }],
    ['the PMCC has no timeline', { ...PMCC_TO_CLOSE, pmccTimeline: null }],
    ['the PMCC is closed', PMCC_CLOSED_DETAIL],
    ['the position is a wheel', CSP_DETAIL],
    ['the position is still loading', undefined]
  ])('stays closed when %s', (_case, data) => {
    const result = hookFor(data)

    act(() => result.current.handleClosePmcc())

    expect(result.current.closePmccContext).toBeNull()
    expect(result.current.overlayOpen).toBe(false)
  })

  it('keeps the context it opened with once the refetched position is closed', () => {
    const { result, rerender } = renderHook(({ data }) => usePositionDetailSheets(data), {
      initialProps: { data: PMCC_TO_CLOSE }
    })
    act(() => result.current.handleClosePmcc())

    rerender({ data: PMCC_CLOSED_DETAIL })

    expect(result.current.closePmccContext).toEqual(CLOSE_CONTEXT)
  })

  it.each([
    ['handleRollPmccLeaps', 'rollPmccLeapsOpen'],
    ['handleSellPmccShort', 'pmccSellShortOpen']
  ] as const)(
    '%s and the Close Position sheet replace each other in the slot (%s)',
    (open, flag) => {
      const result = hookFor(PMCC_TO_CLOSE)

      act(() => result.current[open]())
      act(() => result.current.handleClosePmcc())
      expect(result.current[flag]).toBe(false)
      expect(result.current.closePmccContext).toEqual(CLOSE_CONTEXT)

      act(() => result.current[open]())
      expect(result.current[flag]).toBe(true)
      expect(result.current.closePmccContext).toBeNull()
    }
  )

  it('opening it clears a recorded roll banner', () => {
    const result = hookFor(PMCC_TO_CLOSE)

    act(() => result.current.handlePmccShortRollRecorded(UP_OUT_RESPONSE))
    act(() => result.current.handleClosePmcc())

    expect(result.current.pmccRollRecorded).toBeNull()
  })
})

/** [US-111] What the Record Assignment sheet opens on for cycle 9's $118 · 2027-08-20 short. */
const ASSIGN_CONTEXT = {
  positionId: 'pos-1',
  ticker: 'XYZ',
  openShort: {
    strike: '118.0000',
    expiration: '2027-08-20',
    fillDate: '2027-07-23',
    contracts: 1,
    pricePerShare: '1.9500'
  },
  leaps: { strike: '85.0000', expiration: '2028-01-21', contracts: 1 },
  ledger: XYZ_LEDGER,
  openCycle: { number: 9, openedOn: '2027-07-23', netPerShare: '1.9500', netTotal: '195.0000' },
  lastTradeDate: '2027-07-23',
  today: '2027-08-13'
}

/** The same PMCC as the exercise's refetch returns it: closed, its legs still set. */
const PMCC_ASSIGNED_CLOSED: PositionDetail = {
  ...PMCC_SHORT_OPEN,
  position: {
    ...PMCC_SHORT_OPEN.position,
    phase: 'PMCC_CLOSED',
    status: 'CLOSED',
    closedDate: '2027-08-20'
  }
}

// [US-111] The Record Assignment sheet shares the PMCC slot and keeps the context it opened with,
// so its success view outlives the refetch that closes the position or drops the short.
describe('usePositionDetailSheets — Record Assignment sheet', () => {
  it('opens on the open short, the LEAPS, the ledger, cycle 9, the last trade and the valuation day', () => {
    const result = hookFor(PMCC_SHORT_OPEN)
    expect(result.current.pmccAssignContext).toBeNull()

    act(() => result.current.handleRecordPmccAssignment())

    expect(result.current.pmccAssignContext).toEqual(ASSIGN_CONTEXT)
    expect(result.current.overlayOpen).toBe(true)

    act(() => result.current.handleClosePmccAssign())
    expect(result.current.pmccAssignContext).toBeNull()
    expect(result.current.overlayOpen).toBe(false)
  })

  it('opens with no cycle when the timeline holds none for the open short', () => {
    const result = hookFor({
      ...PMCC_SHORT_OPEN,
      pmccTimeline: { ...XYZ_TIMELINE, cycles: XYZ_TIMELINE.cycles.slice(0, 8) }
    })

    act(() => result.current.handleRecordPmccAssignment())

    expect(result.current.pmccAssignContext).toEqual({ ...ASSIGN_CONTEXT, openCycle: null })
  })

  it.each([
    ['no short call is open', PMCC_LEAPS_ONLY],
    ['the PMCC has no timeline', { ...PMCC_SHORT_OPEN, pmccTimeline: null }],
    [
      'the ledger has no effective share cost',
      { ...PMCC_SHORT_OPEN, pmccLedger: { ...XYZ_LEDGER, effectiveShareCost: null } }
    ],
    ['the PMCC is closed', PMCC_ASSIGNED_CLOSED],
    ['the position is a wheel', CSP_DETAIL],
    ['the position is still loading', undefined]
  ])('stays closed when %s', (_case, data) => {
    const result = hookFor(data)

    act(() => result.current.handleRecordPmccAssignment())

    expect(result.current.pmccAssignContext).toBeNull()
    expect(result.current.overlayOpen).toBe(false)
  })

  it.each([
    ['closed by the exercise', PMCC_ASSIGNED_CLOSED],
    ['left holding only the LEAPS by cover-and-keep', PMCC_LEAPS_ONLY]
  ])('keeps the context it opened with once the refetched position is %s', (_case, data) => {
    const { result, rerender } = renderHook(({ data }) => usePositionDetailSheets(data), {
      initialProps: { data: PMCC_SHORT_OPEN }
    })
    act(() => result.current.handleRecordPmccAssignment())

    rerender({ data })

    expect(result.current.pmccAssignContext).toEqual(ASSIGN_CONTEXT)
  })

  it.each([
    ['handleRollPmccShort', 'rollPmccShortOpen'],
    ['handleRollPmccLeaps', 'rollPmccLeapsOpen']
  ] as const)('%s and the Record Assignment sheet replace each other in the slot', (open, flag) => {
    const result = hookFor(PMCC_SHORT_OPEN)

    act(() => result.current[open]())
    act(() => result.current.handleRecordPmccAssignment())
    expect(result.current[flag]).toBe(false)
    expect(result.current.pmccAssignContext).toEqual(ASSIGN_CONTEXT)

    act(() => result.current[open]())
    expect(result.current[flag]).toBe(true)
    expect(result.current.pmccAssignContext).toBeNull()
  })

  it('opening it clears a recorded roll banner', () => {
    const result = hookFor(PMCC_SHORT_OPEN)

    act(() => result.current.handlePmccShortRollRecorded(UP_OUT_RESPONSE))
    act(() => result.current.handleRecordPmccAssignment())

    expect(result.current.pmccRollRecorded).toBeNull()
  })

  it('selling the next short call from the cover-and-keep success closes it and opens the sell sheet', () => {
    const { result, rerender } = renderHook(({ data }) => usePositionDetailSheets(data), {
      initialProps: { data: PMCC_SHORT_OPEN }
    })
    act(() => result.current.handleRecordPmccAssignment())
    rerender({ data: PMCC_LEAPS_ONLY })

    act(() => result.current.handleSellNextPmccShort())

    expect(result.current.pmccAssignContext).toBeNull()
    expect(result.current.pmccSellShortOpen).toBe(true)
    expect(result.current.pmccSellShortRecorded).toBe(false)
  })
})
