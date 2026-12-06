// [US-118] A PMCC's Net P&L line, folded from one mark per open leg against the cost basis —
// US-108's card fold, shared with the detail cockpit. Figures from plans/us-118/data-model.md § 6.
import { describe, expect, it } from 'vitest'
import { optionSnapshot } from '../test-fixtures/wheel-cards'
import { derivePmccNetPnl, type PmccNetPnlLeg } from './pmcc-net-pnl'

/** Background: LEAPS $24.20 × $24.80 (mid $24.50), short $0.15 × $0.25 (mid $0.20), basis $655. */
const BG_LEAPS: PmccNetPnlLeg = {
  contracts: 1,
  snapshot: optionSnapshot('24.20', '24.80', '24.50', '0.8200')
}
const BG_SHORT: PmccNetPnlLeg = { contracts: 1, snapshot: optionSnapshot('0.15', '0.25', '0.20') }
const BG_BASIS = '655.0000'

describe('derivePmccNetPnl', () => {
  it('values the Background at the LEAPS mark less the short mark less the basis', () => {
    // 2,450 − 20 − 655 = 1,775; 1,775 / 655 = 271.0%
    expect(derivePmccNetPnl({ leaps: BG_LEAPS, shorts: [BG_SHORT], basisTotal: BG_BASIS })).toEqual(
      {
        kind: 'valued',
        amount: '+$1,775.00',
        tone: 'gain',
        percentLine: '+271.0% of basis',
        wide: false
      }
    )
  })

  it('values the disagreeing lanes: LEAPS $37.20, short $3.60', () => {
    // 3,720 − 360 − 655 = 2,705
    const pnl = derivePmccNetPnl({
      leaps: { contracts: 1, snapshot: optionSnapshot('37.00', '37.40', '37.20', '0.9000') },
      shorts: [{ contracts: 1, snapshot: optionSnapshot('3.50', '3.70', '3.60') }],
      basisTotal: BG_BASIS
    })
    expect(pnl).toMatchObject({ kind: 'valued', amount: '+$2,705.00' })
  })

  it('values a LEAPS-only PMCC on the LEAPS alone', () => {
    // 2,410 − 850 = 1,560; 1,560 / 850 = 183.5%
    const pnl = derivePmccNetPnl({
      leaps: { contracts: 1, snapshot: optionSnapshot('23.80', '24.40', '24.10', '0.8100') },
      shorts: [],
      basisTotal: '850.0000'
    })
    expect(pnl).toMatchObject({
      kind: 'valued',
      amount: '+$1,560.00',
      percentLine: '+183.5% of basis'
    })
  })

  it('reads a loss in the loss tone with a U+2212 sign on both figures', () => {
    // 500 − 20 − 655 = −175; 175 / 655 = 26.7%
    const pnl = derivePmccNetPnl({
      leaps: { contracts: 1, snapshot: optionSnapshot('4.90', '5.10', '5.00') },
      shorts: [BG_SHORT],
      basisTotal: BG_BASIS
    })
    expect(pnl).toMatchObject({
      kind: 'valued',
      amount: '−$175.00',
      tone: 'loss',
      percentLine: '−26.7% of basis'
    })
  })

  it('scales every leg by its contract count', () => {
    // 3 × 2,450 − 3 × 20 − 1,965 = 5,325
    const pnl = derivePmccNetPnl({
      leaps: { ...BG_LEAPS, contracts: 3 },
      shorts: [{ ...BG_SHORT, contracts: 3 }],
      basisTotal: '1965.0000'
    })
    expect(pnl).toMatchObject({ kind: 'valued', amount: '+$5,325.00' })
  })

  it('reads "basis not positive" in place of a percent when the basis is zero', () => {
    const pnl = derivePmccNetPnl({ leaps: BG_LEAPS, shorts: [], basisTotal: '0.0000' })
    expect(pnl).toMatchObject({
      kind: 'valued',
      amount: '+$2,450.00',
      percentLine: 'basis not positive'
    })
  })

  it('flags a wide LEAPS spread: $23.00 × $26.00 on a $24.50 mid', () => {
    const pnl = derivePmccNetPnl({
      leaps: { contracts: 1, snapshot: optionSnapshot('23.00', '26.00', '24.50') },
      shorts: [BG_SHORT],
      basisTotal: BG_BASIS
    })
    expect(pnl).toMatchObject({ kind: 'valued', amount: '+$1,775.00', wide: true })
  })

  it('does not flag a wide short spread: the ⚠ rides on the LEAPS only', () => {
    const pnl = derivePmccNetPnl({
      leaps: BG_LEAPS,
      shorts: [{ contracts: 1, snapshot: optionSnapshot('0.05', '0.35', '0.20') }],
      basisTotal: BG_BASIS
    })
    expect(pnl).toMatchObject({ kind: 'valued', wide: false })
  })

  it.each<[string, Parameters<typeof derivePmccNetPnl>[0]]>([
    [
      'the LEAPS has no mark',
      { leaps: { contracts: 1, snapshot: null }, shorts: [BG_SHORT], basisTotal: BG_BASIS }
    ],
    [
      'the short has no mark',
      { leaps: BG_LEAPS, shorts: [{ contracts: 1, snapshot: null }], basisTotal: BG_BASIS }
    ],
    [
      'a leg has no whole contract',
      { leaps: BG_LEAPS, shorts: [{ ...BG_SHORT, contracts: 0 }], basisTotal: BG_BASIS }
    ],
    ['the basis is not a number', { leaps: BG_LEAPS, shorts: [BG_SHORT], basisTotal: 'abc' }]
  ])('is unavailable, without throwing, when %s', (_case, input) => {
    expect(derivePmccNetPnl(input)).toEqual({ kind: 'unavailable' })
  })
})
