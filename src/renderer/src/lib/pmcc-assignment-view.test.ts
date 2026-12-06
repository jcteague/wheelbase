// [US-111] The Record Assignment sheet's view model: the assigned-short and LEAPS cards, the
// settlement options and the live Result card. Every expected value is a literal from
// plans/us-111/plan.md Area 10 and data-model.md § 7 (XYZ cycle 9's $118 call against the $85
// LEAPS, ledger $6.55 / share, quoted 2027-08-23). Minus signs are U+2212.
import { describe, expect, it } from 'vitest'
import type { LeapsMark } from '../../../main/core/costbasis'
import {
  LOSS_ASSIGNMENT_CONTEXT,
  XYZ_ASSIGNMENT_CONTEXT,
  XYZ_ASSIGNMENT_CONTEXT_1_OF_2,
  XYZ_ASSIGNMENT_LEAPS_SNAPSHOT,
  XYZ_ASSIGNMENT_PRICE
} from '../test-fixtures/pmcc-assignment'
import {
  assignedShortCard,
  assignmentLeapsCard,
  assignmentResultView,
  leapsMarkOf,
  preselectedSettlement,
  sellAndCoverNote,
  settlementOptions,
  type AssignmentDraft
} from './pmcc-assignment-view'

/** The XYZ quote: mid $37.20 with XYZ at $121.40 — extrinsic $0.80 a share. */
const XYZ_MARK: LeapsMark = { midPerShare: '37.2000', underlyingPrice: '121.4000' }

/** A mid at exactly the LEAPS' intrinsic ($121.40 − $85.00): no extrinsic. */
const NO_EXTRINSIC_MARK: LeapsMark = { midPerShare: '36.4000', underlyingPrice: '121.4000' }

const AC_CANNOT_COVER =
  '1 LEAPS contract cannot deliver 200 shares — sell and cover, or cover from the market'

const draft = (overrides: Partial<AssignmentDraft>): AssignmentDraft => ({
  settlement: 'SELL_AND_COVER',
  salePricePerShare: '37.20',
  sharePricePerShare: '121.40',
  leapsFees: '',
  shareFees: '',
  ...overrides
})

describe('assignedShortCard', () => {
  it('lays out the assigned $118 call and the shares it delivers', () => {
    expect(assignedShortCard(XYZ_ASSIGNMENT_CONTEXT, '2027-08-20')).toEqual({
      title: 'XYZ $118.00 call · assigned',
      stats: {
        Strike: '$118.00',
        Expiration: '2027-08-20',
        Sold: '2027-07-23 at $1.95',
        Contracts: '1',
        Held: '28 days'
      },
      deliveryLine: '100 shares delivered at $118.00 = $11,800.00 received'
    })
  })

  it('counts an early assignment from the sale: 2027-07-23 → 2027-08-11 is 19 days', () => {
    expect(assignedShortCard(XYZ_ASSIGNMENT_CONTEXT, '2027-08-11').stats.Held).toBe('19 days')
  })

  it('shows no days held while the assignment date is mid-edit', () => {
    expect(assignedShortCard(XYZ_ASSIGNMENT_CONTEXT, '2027-08-').stats.Held).toBe('—')
  })

  it('delivers 100 shares per short contract', () => {
    const card = assignedShortCard(XYZ_ASSIGNMENT_CONTEXT_1_OF_2, '2027-08-20')
    expect(card.stats.Contracts).toBe('2')
    expect(card.deliveryLine).toBe('200 shares delivered at $118.00 = $23,600.00 received')
  })
})

describe('leapsMarkOf', () => {
  it('names the extrinsic from the LEAPS mid and the stock price', () => {
    expect(leapsMarkOf(XYZ_ASSIGNMENT_LEAPS_SNAPSHOT, XYZ_ASSIGNMENT_PRICE)).toEqual({
      midPerShare: '37.2000',
      underlyingPrice: '121.4000'
    })
  })

  it('is null without a LEAPS quote', () => {
    expect(leapsMarkOf(undefined, XYZ_ASSIGNMENT_PRICE)).toBeNull()
  })

  it('is null without a stock price', () => {
    expect(leapsMarkOf(XYZ_ASSIGNMENT_LEAPS_SNAPSHOT, null)).toBeNull()
  })

  it('is null for an unusable LEAPS quote', () => {
    const unusable = { ...XYZ_ASSIGNMENT_LEAPS_SNAPSHOT, mid: 'NaN' }
    expect(leapsMarkOf(unusable, XYZ_ASSIGNMENT_PRICE)).toBeNull()
  })
})

describe('assignmentLeapsCard', () => {
  it('shows the LEAPS with its mid, bid × ask and intrinsic · extrinsic', () => {
    expect(
      assignmentLeapsCard(
        XYZ_ASSIGNMENT_CONTEXT,
        XYZ_ASSIGNMENT_LEAPS_SNAPSHOT,
        XYZ_ASSIGNMENT_PRICE
      )
    ).toEqual({
      stats: {
        Strike: '$85.00',
        Expiration: '2028-01-21 · 151 DTE',
        Contracts: '1',
        Mid: '$37.20 ($37.00 × $37.40)'
      },
      valueLine: 'intrinsic $36.40 · extrinsic $0.80'
    })
  })

  it('counts the DTE from the valuation day: 150 on 2027-08-24', () => {
    const ctx = { ...XYZ_ASSIGNMENT_CONTEXT, today: '2027-08-24' }
    const card = assignmentLeapsCard(ctx, XYZ_ASSIGNMENT_LEAPS_SNAPSHOT, XYZ_ASSIGNMENT_PRICE)
    expect(card.stats.Expiration).toBe('2028-01-21 · 150 DTE')
  })

  it('shows no mid and no value line without a LEAPS quote', () => {
    const card = assignmentLeapsCard(XYZ_ASSIGNMENT_CONTEXT, undefined, XYZ_ASSIGNMENT_PRICE)
    expect(card.stats.Mid).toBe('—')
    expect(card.valueLine).toBeNull()
  })

  it('keeps the mid but has no value line without a stock price', () => {
    const card = assignmentLeapsCard(XYZ_ASSIGNMENT_CONTEXT, XYZ_ASSIGNMENT_LEAPS_SNAPSHOT, null)
    expect(card.stats.Mid).toBe('$37.20 ($37.00 × $37.40)')
    expect(card.valueLine).toBeNull()
  })
})

describe('settlementOptions', () => {
  it('offers the three settlements with the quote-derived notes', () => {
    expect(settlementOptions(XYZ_ASSIGNMENT_CONTEXT, XYZ_MARK)).toEqual([
      {
        settlement: 'EXERCISE',
        label: 'Exercise the LEAPS',
        note: 'forfeits $80.00 extrinsic · position closes',
        disabledReason: null
      },
      {
        settlement: 'SELL_AND_COVER',
        label: 'Sell the LEAPS and buy shares to deliver',
        note: 'captures the extrinsic · position closes',
        disabledReason: null
      },
      {
        settlement: 'COVER_AND_KEEP',
        label: 'Buy shares to deliver, keep the LEAPS',
        note: 'cycle nets a loss · position continues LEAPS-only',
        disabledReason: null
      }
    ])
  })

  it("says exercise's extrinsic is unknown without a LEAPS quote", () => {
    const [exercise] = settlementOptions(XYZ_ASSIGNMENT_CONTEXT, null)
    expect(exercise.note).toBe('extrinsic unknown (no LEAPS quote) · position closes')
  })

  it('disables only exercise when 1 LEAPS cannot deliver a 2-contract short', () => {
    const options = settlementOptions(XYZ_ASSIGNMENT_CONTEXT_1_OF_2, XYZ_MARK)
    expect(options.map((option) => [option.settlement, option.disabledReason])).toEqual([
      ['EXERCISE', AC_CANNOT_COVER],
      ['SELL_AND_COVER', null],
      ['COVER_AND_KEEP', null]
    ])
  })
})

describe('a 2-contract short against 1 LEAPS prices no exercise', () => {
  it('the exercise option claims no extrinsic it cannot forfeit', () => {
    const [exercise] = settlementOptions(XYZ_ASSIGNMENT_CONTEXT_1_OF_2, XYZ_MARK)
    expect(exercise.note).toBe('not available for these contracts')
  })

  it('so does a 1-contract short against 2 LEAPS, where an exercise would leave one open', () => {
    const twoLeaps = {
      ...XYZ_ASSIGNMENT_CONTEXT,
      leaps: { ...XYZ_ASSIGNMENT_CONTEXT.leaps, contracts: 2 }
    }
    const [exercise] = settlementOptions(twoLeaps, XYZ_MARK)
    expect(exercise.note).toBe('not available for these contracts')
    expect(sellAndCoverNote(twoLeaps, XYZ_MARK)).toBeNull()
  })

  it('preselects sell and cover with no "better than exercising" note', () => {
    expect(preselectedSettlement(XYZ_ASSIGNMENT_CONTEXT_1_OF_2, XYZ_MARK)).toBe('SELL_AND_COVER')
    expect(sellAndCoverNote(XYZ_ASSIGNMENT_CONTEXT_1_OF_2, XYZ_MARK)).toBeNull()
  })

  it('shows no exercise Result beside the error', () => {
    const exercise = draft({ settlement: 'EXERCISE' })
    expect(assignmentResultView(XYZ_ASSIGNMENT_CONTEXT_1_OF_2, exercise, XYZ_MARK)).toBeNull()
  })

  it('still previews sell and cover for all 200 shares', () => {
    const view = assignmentResultView(XYZ_ASSIGNMENT_CONTEXT_1_OF_2, draft({}), XYZ_MARK)
    expect(view).toMatchObject({ kind: 'CLOSING' })
  })
})

describe('preselectedSettlement', () => {
  it('preselects sell and cover when the quoted extrinsic is positive', () => {
    expect(preselectedSettlement(XYZ_ASSIGNMENT_CONTEXT, XYZ_MARK)).toBe('SELL_AND_COVER')
  })

  it('preselects sell and cover at the smallest positive extrinsic ($0.0001 a share)', () => {
    const mark = { ...NO_EXTRINSIC_MARK, midPerShare: '36.4001' }
    expect(preselectedSettlement(XYZ_ASSIGNMENT_CONTEXT, mark)).toBe('SELL_AND_COVER')
  })

  it('preselects exercise when the quote shows no extrinsic', () => {
    expect(preselectedSettlement(XYZ_ASSIGNMENT_CONTEXT, NO_EXTRINSIC_MARK)).toBe('EXERCISE')
  })

  it('preselects exercise without a LEAPS quote when the LEAPS can cover', () => {
    expect(preselectedSettlement(XYZ_ASSIGNMENT_CONTEXT, null)).toBe('EXERCISE')
  })

  it('preselects sell and cover without a quote when the LEAPS cannot cover', () => {
    expect(preselectedSettlement(XYZ_ASSIGNMENT_CONTEXT_1_OF_2, null)).toBe('SELL_AND_COVER')
  })
})

describe('sellAndCoverNote', () => {
  it('names the extrinsic exercising would forfeit', () => {
    expect(sellAndCoverNote(XYZ_ASSIGNMENT_CONTEXT, XYZ_MARK)).toBe(
      'better than exercising by $80.00 — the extrinsic value the exercise would forfeit'
    )
  })

  it('is null when the quote shows no extrinsic', () => {
    expect(sellAndCoverNote(XYZ_ASSIGNMENT_CONTEXT, NO_EXTRINSIC_MARK)).toBeNull()
  })

  it('is null without a LEAPS quote', () => {
    expect(sellAndCoverNote(XYZ_ASSIGNMENT_CONTEXT, null)).toBeNull()
  })
})

describe('assignmentResultView — closing settlements', () => {
  it('exercise: pays the LEAPS strike, delivers at the short strike, realizes +$2,645.00', () => {
    expect(
      assignmentResultView(XYZ_ASSIGNMENT_CONTEXT, draft({ settlement: 'EXERCISE' }), XYZ_MARK)
    ).toEqual({
      kind: 'CLOSING',
      cashLine:
        'Pay $8,500.00 for 100 shares at $85.00 · deliver at $118.00 for $11,800.00 · settlement cash +$3,300.00',
      realizedLine: 'Realized P&L +$2,645.00 — settlement cash $3,300.00 less cost basis $655.00',
      realizedTone: 'gain',
      forfeitNote: 'Forfeits $80.00 of extrinsic value',
      belowCostNote: null
    })
  })

  it('exercise without a LEAPS quote has no forfeit note', () => {
    const view = assignmentResultView(
      XYZ_ASSIGNMENT_CONTEXT,
      draft({ settlement: 'EXERCISE' }),
      null
    )
    expect(view).toMatchObject({ kind: 'CLOSING', forfeitNote: null })
  })

  it('exercise with no extrinsic quoted has no forfeit note', () => {
    const view = assignmentResultView(
      XYZ_ASSIGNMENT_CONTEXT,
      draft({ settlement: 'EXERCISE' }),
      NO_EXTRINSIC_MARK
    )
    expect(view).toMatchObject({ kind: 'CLOSING', forfeitNote: null })
  })

  it('exercise ignores the share inputs it does not use, even when empty or negative', () => {
    const view = assignmentResultView(
      XYZ_ASSIGNMENT_CONTEXT,
      draft({
        settlement: 'EXERCISE',
        salePricePerShare: '',
        sharePricePerShare: '',
        shareFees: '-1'
      }),
      XYZ_MARK
    )
    expect(view).toMatchObject({ kind: 'CLOSING', realizedTone: 'gain' })
  })

  it('exercise lists its LEAPS fee before the settlement cash', () => {
    const view = assignmentResultView(
      XYZ_ASSIGNMENT_CONTEXT,
      draft({ settlement: 'EXERCISE', leapsFees: '1.65', shareFees: '9.99' }),
      XYZ_MARK
    )
    expect(view).toMatchObject({
      cashLine:
        'Pay $8,500.00 for 100 shares at $85.00 · deliver at $118.00 for $11,800.00 · fees −$1.65 · settlement cash +$3,298.35',
      realizedLine: 'Realized P&L +$2,643.35 — settlement cash $3,298.35 less cost basis $655.00'
    })
  })

  it('sell and cover: sells the LEAPS, buys the shares, realizes +$2,725.00', () => {
    expect(assignmentResultView(XYZ_ASSIGNMENT_CONTEXT, draft({}), XYZ_MARK)).toEqual({
      kind: 'CLOSING',
      cashLine:
        'Sell LEAPS +$3,720.00 · buy 100 shares −$12,140.00 · deliver at $118.00 +$11,800.00 · settlement cash +$3,380.00',
      realizedLine: 'Realized P&L +$2,725.00 — settlement cash $3,380.00 less cost basis $655.00',
      realizedTone: 'gain',
      forfeitNote: null,
      belowCostNote: null
    })
  })

  it('sell and cover adds both fees before the settlement cash', () => {
    const view = assignmentResultView(
      XYZ_ASSIGNMENT_CONTEXT,
      draft({ leapsFees: '0.65', shareFees: '1.00' }),
      XYZ_MARK
    )
    expect(view).toMatchObject({
      cashLine:
        'Sell LEAPS +$3,720.00 · buy 100 shares −$12,140.00 · deliver at $118.00 +$11,800.00 · fees −$1.65 · settlement cash +$3,378.35',
      realizedLine: 'Realized P&L +$2,723.35 — settlement cash $3,378.35 less cost basis $655.00'
    })
  })

  it('an assignment at a loss is shown as one, with the below-cost note', () => {
    expect(
      assignmentResultView(LOSS_ASSIGNMENT_CONTEXT, draft({ settlement: 'EXERCISE' }), null)
    ).toEqual({
      kind: 'CLOSING',
      cashLine:
        'Pay $8,000.00 for 100 shares at $80.00 · deliver at $99.00 for $9,900.00 · settlement cash +$1,900.00',
      realizedLine: 'Realized P&L −$65.00 — settlement cash $1,900.00 less cost basis $1,965.00',
      realizedTone: 'loss',
      forfeitNote: null,
      belowCostNote:
        'The short strike sat below your effective share cost of $99.65 — this assignment locks in a loss on the diagonal'
    })
  })

  it('has no below-cost note when the short strike equals the effective share cost', () => {
    const ctx = {
      ...LOSS_ASSIGNMENT_CONTEXT,
      openShort: { ...LOSS_ASSIGNMENT_CONTEXT.openShort, strike: '99.6500' }
    }
    const view = assignmentResultView(ctx, draft({ settlement: 'EXERCISE' }), null)
    expect(view).toMatchObject({ kind: 'CLOSING', realizedTone: 'even', belowCostNote: null })
  })

  it('reads a realized P&L of exactly zero as even', () => {
    const ctx = {
      ...XYZ_ASSIGNMENT_CONTEXT,
      ledger: { ...XYZ_ASSIGNMENT_CONTEXT.ledger, basisTotal: '3300.0000' }
    }
    const view = assignmentResultView(ctx, draft({ settlement: 'EXERCISE' }), XYZ_MARK)
    expect(view).toMatchObject({ kind: 'CLOSING', realizedTone: 'even' })
  })
})

describe('assignmentResultView — cover and keep', () => {
  it('pays the cover, turns cycle 9 into a loss and raises the basis', () => {
    expect(
      assignmentResultView(
        XYZ_ASSIGNMENT_CONTEXT,
        draft({ settlement: 'COVER_AND_KEEP' }),
        XYZ_MARK
      )
    ).toEqual({
      kind: 'COVER',
      cashLine:
        'Buy 100 shares −$12,140.00 · deliver at $118.00 +$11,800.00 · cost to cover −$340.00',
      cycleNetLine: 'Cycle 9 net −$1.45 / share (−$145.00)',
      cycleNetTone: 'loss',
      basisAfterLine:
        'Cost basis after: $9.95 / share (from $6.55) · effective share cost $94.95 (from $91.55)'
    })
  })

  it('carries the share fee into the cycle net and the basis', () => {
    expect(
      assignmentResultView(
        XYZ_ASSIGNMENT_CONTEXT,
        draft({ settlement: 'COVER_AND_KEEP', shareFees: '1.00', leapsFees: '9.99' }),
        XYZ_MARK
      )
    ).toEqual({
      kind: 'COVER',
      cashLine:
        'Buy 100 shares −$12,140.00 · deliver at $118.00 +$11,800.00 · fees −$1.00 · cost to cover −$340.00',
      cycleNetLine: 'Cycle 9 net −$1.46 / share (−$146.00)',
      cycleNetTone: 'loss',
      basisAfterLine:
        'Cost basis after: $9.96 / share (from $6.55) · effective share cost $94.96 (from $91.55)'
    })
  })

  it('reads shares bought below the strike as a cover credit', () => {
    expect(
      assignmentResultView(
        XYZ_ASSIGNMENT_CONTEXT,
        draft({ settlement: 'COVER_AND_KEEP', sharePricePerShare: '117.50' }),
        XYZ_MARK
      )
    ).toEqual({
      kind: 'COVER',
      cashLine:
        'Buy 100 shares −$11,750.00 · deliver at $118.00 +$11,800.00 · cover credit +$50.00',
      cycleNetLine: 'Cycle 9 net +$2.45 / share (+$245.00)',
      cycleNetTone: 'gain',
      basisAfterLine:
        'Cost basis after: $6.05 / share (from $6.55) · effective share cost $91.05 (from $91.55)'
    })
  })

  it('reads a cover that exactly uses up the cycle credit as even', () => {
    const view = assignmentResultView(
      XYZ_ASSIGNMENT_CONTEXT,
      draft({ settlement: 'COVER_AND_KEEP', sharePricePerShare: '119.95' }),
      XYZ_MARK
    )
    expect(view).toMatchObject({ kind: 'COVER', cycleNetTone: 'even' })
  })

  it('rounds the share price half up to 4 dp: 118.00005 covers at $0.0001 a share', () => {
    const view = assignmentResultView(
      XYZ_ASSIGNMENT_CONTEXT,
      draft({ settlement: 'COVER_AND_KEEP', sharePricePerShare: '118.00005' }),
      XYZ_MARK
    )
    expect(view).toMatchObject({
      cashLine:
        'Buy 100 shares −$11,800.01 · deliver at $118.00 +$11,800.00 · cost to cover −$0.01',
      cycleNetLine: 'Cycle 9 net +$1.95 / share (+$194.99)'
    })
  })

  it('ignores a LEAPS fee it does not use, even a negative one', () => {
    const view = assignmentResultView(
      XYZ_ASSIGNMENT_CONTEXT,
      draft({ settlement: 'COVER_AND_KEEP', salePricePerShare: '', leapsFees: '-1' }),
      XYZ_MARK
    )
    expect(view).toMatchObject({
      kind: 'COVER',
      cycleNetLine: 'Cycle 9 net −$1.45 / share (−$145.00)'
    })
  })

  it('has no below-cost note even when the strike sat below the effective share cost', () => {
    const view = assignmentResultView(
      LOSS_ASSIGNMENT_CONTEXT,
      draft({ settlement: 'COVER_AND_KEEP', sharePricePerShare: '99.40' }),
      null
    )
    expect(view).toMatchObject({ kind: 'COVER' })
    expect(view).not.toHaveProperty('belowCostNote')
  })

  it('reads the cycle net as unknown when no open cycle holds the short', () => {
    const ctx = { ...XYZ_ASSIGNMENT_CONTEXT, openCycle: null }
    const view = assignmentResultView(ctx, draft({ settlement: 'COVER_AND_KEEP' }), XYZ_MARK)
    expect(view).toMatchObject({ kind: 'COVER', cycleNetLine: 'Cycle net —', cycleNetTone: 'even' })
  })
})

describe('assignmentResultView — undecided input', () => {
  it.each<[string, Partial<AssignmentDraft>]>([
    ['sell and cover without a sale price', { salePricePerShare: '' }],
    ['sell and cover with a mid-edit sale price', { salePricePerShare: '37.' }],
    ['sell and cover with a zero sale price', { salePricePerShare: '0' }],
    ['sell and cover without a share price', { sharePricePerShare: '' }],
    [
      'cover and keep without a share price',
      { settlement: 'COVER_AND_KEEP', sharePricePerShare: '' }
    ],
    ['sell and cover with a negative fee', { shareFees: '-1' }],
    ['exercise with a negative fee', { settlement: 'EXERCISE', leapsFees: '-0.65' }],
    ['cover and keep with a mid-edit fee', { settlement: 'COVER_AND_KEEP', shareFees: '1.' }]
  ])('is null for %s', (_name, overrides) => {
    expect(assignmentResultView(XYZ_ASSIGNMENT_CONTEXT, draft(overrides), XYZ_MARK)).toBeNull()
  })
})
