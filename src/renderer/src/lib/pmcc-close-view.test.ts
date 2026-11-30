// [US-120] The Close Position sheet's view model: the `Your LEAPS` and `This position` cards,
// the Result preview and the success state. Every expected value is a literal from
// plans/us-120/data-model.md § 6–7 (the story's XYZ Background without cycle 9, valued 2027-07-19).
import { describe, expect, it } from 'vitest'
import type { PmccLedgerResult } from '../../../main/core/costbasis'
import type { OptionSnapshot } from '../api/market-data'
import { XYZ_LEAPS, XYZ_LEDGER, XYZ_LEDGER_3 } from '../test-fixtures/pmcc-sell-short'
import {
  closePmccLeapsCard,
  closePmccPositionCard,
  closePmccResult,
  closePmccSuccess,
  type ClosePmccLeapsCardInput,
  type ClosePmccResultView,
  type ClosePmccTimeline
} from './pmcc-close-view'

const TODAY = '2027-07-19'

const LEAPS_SNAPSHOT: OptionSnapshot = {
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

const XYZ_TIMELINE: ClosePmccTimeline = { start: '2026-09-14', summary: { cycleCount: 8 } }

/** The no-cycles position: a LEAPS bought 2027-06-01 at $19.80, never covered. */
const LEAPS_ONLY_LEDGER: PmccLedgerResult = {
  basisPerShare: '19.8000',
  basisTotal: '1980.0000',
  leapsCostPerShare: '19.8000',
  leapsCostTotal: '1980.0000',
  shortCreditsPerShare: '0.0000',
  shortCreditsTotal: '0.0000',
  effectiveShareCost: '104.8000',
  premiumRecoveredPercent: '0.0000'
}
const LEAPS_ONLY_TIMELINE: ClosePmccTimeline = { start: '2027-06-01', summary: { cycleCount: 0 } }

/** The XYZ LEAPS cost with net buyback debits: credits −$0.50, basis $23.00 / share. */
const NET_DEBIT_LEDGER: PmccLedgerResult = {
  basisPerShare: '23.0000',
  basisTotal: '2300.0000',
  leapsCostPerShare: '22.5000',
  leapsCostTotal: '2250.0000',
  shortCreditsPerShare: '-0.5000',
  shortCreditsTotal: '-50.0000',
  effectiveShareCost: '108.0000',
  premiumRecoveredPercent: '-2.2222'
}

function ledgerWithBasisTotal(basisTotal: string): PmccLedgerResult {
  return { ...XYZ_LEDGER, basisTotal }
}

const xyzResult = (salePricePerShare: string, fees = '0', contracts = 1): ClosePmccResultView =>
  closePmccResult({
    draft: { salePricePerShare, fees },
    contracts,
    ledger: contracts === 3 ? XYZ_LEDGER_3 : XYZ_LEDGER
  })

describe('closePmccLeapsCard', () => {
  const input: ClosePmccLeapsCardInput = {
    leaps: XYZ_LEAPS,
    ledger: XYZ_LEDGER,
    snapshot: LEAPS_SNAPSHOT,
    underlyingPrice: '103.1000',
    today: TODAY
  }

  it('shows the held $85.00 LEAPS with its DTE, purchase, cost to date and quote', () => {
    expect(closePmccLeapsCard(input)).toEqual({
      strike: '$85.00',
      expires: '2028-01-21 · 186 DTE',
      bought: '2027-07-09 at $23.50',
      contracts: 1,
      leapsCost: '$22.50 / share',
      mid: '$24.10 ($23.80 × $24.40)',
      saleHint: 'defaults to the mid · bid $23.80 · ask $24.40',
      delta: '0.81',
      intrinsicExtrinsic: '$18.10 · $6.00'
    })
  })

  it('reads every quote figure as — and asks for the fill when there is no snapshot', () => {
    const card = closePmccLeapsCard({ ...input, snapshot: undefined })
    expect(card.mid).toBe('—')
    expect(card.delta).toBe('—')
    expect(card.intrinsicExtrinsic).toBe('—')
    expect(card.saleHint).toBe('no quote — type your fill')
    // Positive control: the held-leg figures do not depend on the quote.
    expect(card.expires).toBe('2028-01-21 · 186 DTE')
  })

  it('treats a snapshot with an unparsable mid as no snapshot', () => {
    const card = closePmccLeapsCard({ ...input, snapshot: { ...LEAPS_SNAPSHOT, mid: 'NaN' } })
    expect(card.mid).toBe('—')
    expect(card.saleHint).toBe('no quote — type your fill')
  })

  it('reads intrinsic · extrinsic as — with a snapshot but no stock price', () => {
    const card = closePmccLeapsCard({ ...input, underlyingPrice: null })
    expect(card.intrinsicExtrinsic).toBe('—')
    expect(card.mid).toBe('$24.10 ($23.80 × $24.40)')
  })

  it('reads intrinsic as $0.00 when the stock is below the strike', () => {
    const card = closePmccLeapsCard({ ...input, underlyingPrice: '80.0000' })
    expect(card.intrinsicExtrinsic).toBe('$0.00 · $24.10')
  })

  it('reads Δ as — when the snapshot carries no greeks', () => {
    const card = closePmccLeapsCard({
      ...input,
      snapshot: { ...LEAPS_SNAPSHOT, greeks: undefined }
    })
    expect(card.delta).toBe('—')
    expect(card.mid).toBe('$24.10 ($23.80 × $24.40)')
  })

  it.each(['abc', '', 'NaN', 'Infinity'])('reads Δ as — when the provider sends %j', (delta) => {
    const card = closePmccLeapsCard({
      ...input,
      snapshot: {
        ...LEAPS_SNAPSHOT,
        greeks: { delta, gamma: '0.0080', theta: '-0.0210', vega: '0.2900' }
      }
    })
    expect(card.delta).toBe('—')
    expect(card.mid).toBe('$24.10 ($23.80 × $24.40)')
  })

  it('carries the held contracts', () => {
    expect(closePmccLeapsCard({ ...input, leaps: { ...XYZ_LEAPS, contracts: 3 } }).contracts).toBe(
      3
    )
  })
})

describe('closePmccPositionCard', () => {
  it('summarizes the XYZ cycles, credits, recovery and start date', () => {
    expect(closePmccPositionCard({ ledger: XYZ_LEDGER, timeline: XYZ_TIMELINE })).toEqual({
      line: '8 cycles · $14.00 / share credits realized · 62.2% of LEAPS cost recovered · held since 2026-09-14',
      costBasis: '$8.50 / share ($850.00)',
      effectiveShareCost: '$93.50'
    })
  })

  it('says no short call was ever sold for a LEAPS-only position', () => {
    const card = closePmccPositionCard({ ledger: LEAPS_ONLY_LEDGER, timeline: LEAPS_ONLY_TIMELINE })
    expect(card.line).toBe('0 cycles · no short call was ever sold · held since 2027-06-01')
    expect(card.costBasis).toBe('$19.80 / share ($1,980.00)')
  })

  it('reads one cycle in the singular', () => {
    const card = closePmccPositionCard({
      ledger: XYZ_LEDGER,
      timeline: { start: '2026-09-14', summary: { cycleCount: 1 } }
    })
    expect(card.line).toBe(
      '1 cycle · $14.00 / share credits realized · 62.2% of LEAPS cost recovered · held since 2026-09-14'
    )
  })

  it('reads the effective share cost as — when the ledger has none', () => {
    const card = closePmccPositionCard({
      ledger: { ...XYZ_LEDGER, effectiveShareCost: null },
      timeline: XYZ_TIMELINE
    })
    expect(card.effectiveShareCost).toBe('—')
  })

  it('shows a negative basis with the U+2212 minus', () => {
    const card = closePmccPositionCard({
      ledger: { ...XYZ_LEDGER, basisPerShare: '-1.5000', basisTotal: '-150.0000' },
      timeline: XYZ_TIMELINE
    })
    expect(card.costBasis).toBe('−$1.50 / share (−$150.00)')
  })
})

describe('closePmccResult', () => {
  it('settles a 24.10 sale against the $850.00 basis: +$1,560.00, a gain', () => {
    expect(xyzResult('24.10')).toEqual({
      cashLine: 'Proceeds $2,410.00 · fees $0.00 · cost basis $850.00',
      proceedsLabel: 'Proceeds · $24.10 × 100 sh',
      proceeds: '+$2,410.00',
      fees: '−$0.00',
      costBasis: '−$850.00',
      finalPnl: '+$1,560.00',
      tone: 'gain',
      percentOfBasis: '+183.5% of basis',
      reconciliation:
        'LEAPS cost $22.50 − credits $14.00 = cost basis $8.50 / share · matches the Cost basis drawer',
      lossNote: null
    })
  })

  it('subtracts fees of 0.65 once', () => {
    const result = xyzResult('24.10', '0.65')
    expect(result?.cashLine).toBe('Proceeds $2,410.00 · fees $0.65 · cost basis $850.00')
    expect(result?.fees).toBe('−$0.65')
    expect(result?.finalPnl).toBe('+$1,559.35')
  })

  it('reads empty fees as $0.00', () => {
    expect(xyzResult('24.10', '')?.finalPnl).toBe('+$1,560.00')
  })

  it('shows a 6.40 sale as a −$210.00 loss with the loss note', () => {
    const result = xyzResult('6.40')
    expect(result?.finalPnl).toBe('−$210.00')
    expect(result?.tone).toBe('loss')
    expect(result?.percentOfBasis).toBe('−24.7% of basis')
    expect(result?.lossNote).toBe(
      'The LEAPS is being sold $16.10 / share below its cost to date; short-call credits of $14.00 recover all but $2.10'
    )
  })

  it('keeps the loss note per share and free of fees: 6.40 with 0.65 fees is still all but $2.10', () => {
    const result = xyzResult('6.40', '0.65')
    expect(result?.finalPnl).toBe('−$210.65')
    expect(result?.lossNote).toBe(
      'The LEAPS is being sold $16.10 / share below its cost to date; short-call credits of $14.00 recover all but $2.10'
    )
  })

  it('scales proceeds and basis with three contracts, not the per-share figures', () => {
    const result = xyzResult('24.10', '0', 3)
    expect(result?.cashLine).toBe('Proceeds $7,230.00 · fees $0.00 · cost basis $2,550.00')
    expect(result?.proceedsLabel).toBe('Proceeds · $24.10 × 300 sh')
    expect(result?.finalPnl).toBe('+$4,680.00')
    expect(result?.reconciliation).toBe(
      'LEAPS cost $22.50 − credits $14.00 = cost basis $8.50 / share · matches the Cost basis drawer'
    )
  })

  it('closes a LEAPS with no cycles against its own cost', () => {
    const result = closePmccResult({
      draft: { salePricePerShare: '21.00', fees: '0' },
      contracts: 1,
      ledger: LEAPS_ONLY_LEDGER
    })
    expect(result?.cashLine).toBe('Proceeds $2,100.00 · fees $0.00 · cost basis $1,980.00')
    expect(result?.finalPnl).toBe('+$120.00')
    expect(result?.tone).toBe('gain')
  })

  it.each(['', '0', '0.00', '-1', 'abc', '2.'])('is null while the sale price is %j', (sale) => {
    expect(xyzResult(sale)).toBeNull()
  })

  it.each(['-0.65', 'x'])('is null while the fees are %j', (fees) => {
    expect(xyzResult('24.10', fees)).toBeNull()
  })

  it.each(['0.0000', '-150.0000'])(
    'has no percent of a basis of %s, and still settles the P&L',
    (basisTotal) => {
      const result = closePmccResult({
        draft: { salePricePerShare: '24.10', fees: '0' },
        contracts: 1,
        ledger: ledgerWithBasisTotal(basisTotal)
      })
      expect(result?.percentOfBasis).toBeNull()
      expect(result?.finalPnl).toBe(basisTotal === '0.0000' ? '+$2,410.00' : '+$2,560.00')
    }
  )

  it('shows a −$150.00 basis as added back, not subtracted', () => {
    const result = closePmccResult({
      draft: { salePricePerShare: '24.10', fees: '0' },
      contracts: 1,
      ledger: ledgerWithBasisTotal('-150.0000')
    })
    expect(result?.costBasis).toBe('+$150.00')
    expect(result?.cashLine).toBe('Proceeds $2,410.00 · fees $0.00 · cost basis −$150.00')
  })

  describe('loss note guards', () => {
    it('has no note for a loss caused by fees alone, the sale at the LEAPS cost', () => {
      const result = xyzResult('22.50', '1400.65')
      expect(result?.finalPnl).toBe('−$0.65')
      expect(result?.tone).toBe('loss')
      expect(result?.lossNote).toBeNull()
    })

    it('has no note for a loss caused by fees alone, the sale above the LEAPS cost', () => {
      const result = xyzResult('23.00', '1500')
      expect(result?.finalPnl).toBe('−$50.00')
      expect(result?.lossNote).toBeNull()
    })

    it('has no note when the credits cover a sale one cent below the LEAPS cost, fees making the loss', () => {
      const result = xyzResult('22.49', '1400')
      expect(result?.finalPnl).toBe('−$1.00')
      expect(result?.tone).toBe('loss')
      expect(result?.lossNote).toBeNull()
    })

    it('has a note one cent below the cost basis, the credits short by $0.01', () => {
      const result = xyzResult('8.49')
      expect(result?.finalPnl).toBe('−$1.00')
      expect(result?.lossNote).toBe(
        'The LEAPS is being sold $14.01 / share below its cost to date; short-call credits of $14.00 recover all but $0.01'
      )
    })

    it('has no note when the sale at the cost basis loses only its fees', () => {
      const result = xyzResult('8.50', '0.65')
      expect(result?.finalPnl).toBe('−$0.65')
      expect(result?.lossNote).toBeNull()
    })

    it('has no note when no short call ever earned a credit (LEAPS only, 15.00)', () => {
      const result = closePmccResult({
        draft: { salePricePerShare: '15.00', fees: '0' },
        contracts: 1,
        ledger: LEAPS_ONLY_LEDGER
      })
      expect(result?.finalPnl).toBe('−$480.00')
      expect(result?.tone).toBe('loss')
      expect(result?.lossNote).toBeNull()
    })

    it('has no note when buyback debits left the credits negative (−0.50, 6.40)', () => {
      const result = closePmccResult({
        draft: { salePricePerShare: '6.40', fees: '0' },
        contracts: 1,
        ledger: NET_DEBIT_LEDGER
      })
      expect(result?.tone).toBe('loss')
      expect(result?.lossNote).toBeNull()
      expect(result?.reconciliation).toBe(
        'LEAPS cost $22.50 − credits −$0.50 = cost basis $23.00 / share · matches the Cost basis drawer'
      )
    })

    it('has no note on a gain', () => {
      expect(xyzResult('8.50')?.lossNote).toBeNull()
      expect(xyzResult('8.50')?.finalPnl).toBe('+$0.00')
      expect(xyzResult('8.50')?.tone).toBe('gain')
    })
  })

  it('never shows the LEAPS leg alone (+$160.00) as the P&L', () => {
    const result = xyzResult('24.10')
    expect(result).not.toBeNull()
    expect(Object.values(result ?? {})).not.toContain('+$160.00')
    expect(Object.values(result ?? {}).join(' ')).not.toContain('160.00')
  })
})

describe('closePmccSuccess', () => {
  it('reports the final P&L, the holding period and the credits recovered', () => {
    expect(
      closePmccSuccess({
        ticker: 'XYZ',
        leaps: XYZ_LEAPS,
        salePricePerShare: '24.1000',
        fillDate: TODAY,
        finalPnl: '1560.0000',
        ledger: XYZ_LEDGER,
        timeline: XYZ_TIMELINE
      })
    ).toEqual({
      finalPnl: '+$1,560.00',
      tone: 'gain',
      summary: 'held 308 days · 8 cycles · 62.2% of LEAPS cost recovered by credits',
      detail:
        'XYZ $85.00 LEAPS · 2028-01-21 sold to close at $24.10 on 2027-07-19 · cost basis $8.50 / share unchanged'
    })
  })

  it('reports a loss in red tone with the U+2212 minus', () => {
    const view = closePmccSuccess({
      ticker: 'XYZ',
      leaps: XYZ_LEAPS,
      salePricePerShare: '6.4000',
      fillDate: TODAY,
      finalPnl: '-210.0000',
      ledger: XYZ_LEDGER,
      timeline: XYZ_TIMELINE
    })
    expect(view.finalPnl).toBe('−$210.00')
    expect(view.tone).toBe('loss')
  })

  it('reads one day and one cycle in the singular', () => {
    const view = closePmccSuccess({
      ticker: 'XYZ',
      leaps: XYZ_LEAPS,
      salePricePerShare: '24.1000',
      fillDate: '2026-09-15',
      finalPnl: '1560.0000',
      ledger: XYZ_LEDGER,
      timeline: { start: '2026-09-14', summary: { cycleCount: 1 } }
    })
    expect(view.summary).toBe('held 1 day · 1 cycle · 62.2% of LEAPS cost recovered by credits')
  })
})
