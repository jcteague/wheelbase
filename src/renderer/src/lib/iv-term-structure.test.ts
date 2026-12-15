import { describe, expect, it } from 'vitest'
import {
  legIvText,
  legQuotedText,
  readTermStructure,
  termLegOf,
  termQuoteState,
  type TermLeg,
  type TermQuoteState,
  type TermStructureReading
} from './iv-term-structure'

const QUOTED_AT = '2026-09-14T14:12:00Z'

const chain = (impliedVolatility?: string): TermLeg => ({
  source: 'chain',
  quote: { impliedVolatility, timestamp: QUOTED_AT }
})
const MANUAL: TermLeg = { source: 'manual' }

const read = (
  short: TermLeg,
  leaps: TermLeg,
  quoteState: TermQuoteState = 'ok'
): TermStructureReading => readTermStructure({ short, leaps, quoteState })

const FRONT_RICH_TEXT =
  "the short call is quoted at richer IV than the LEAPS — you are selling vol dearer than you are buying it, the diagonal's edge"
const FRONT_THIN_TEXT =
  'the LEAPS is quoted at richer IV than the short call — you are buying vol dearer than you are selling it, and the LEAPS mark can bleed it'
const FLAT_TEXT = 'no IV edge between the legs — the entry stands on strike, DTE and debit-to-width'

describe('readTermStructure — the read follows the shape of the two IVs', () => {
  it.each([
    [
      '0.3400',
      '0.2800',
      {
        shape: 'BACKWARDATION',
        status: 'FRONT RICH',
        tone: 'green',
        spread: '+6.0 pts',
        ratio: '1.21',
        text: FRONT_RICH_TEXT
      }
    ],
    [
      '0.2800',
      '0.3400',
      {
        shape: 'CONTANGO',
        status: 'FRONT THIN',
        tone: 'gold',
        spread: '−6.0 pts',
        ratio: '0.82',
        text: FRONT_THIN_TEXT
      }
    ],
    [
      '0.3000',
      '0.2900',
      {
        shape: 'FLAT',
        status: 'FLAT',
        tone: 'neutral',
        spread: '+1.0 pt',
        ratio: '1.03',
        text: FLAT_TEXT
      }
    ]
  ])('short %s against LEAPS %s', (shortIv, leapsIv, expected) => {
    expect(read(chain(shortIv), chain(leapsIv))).toEqual({ kind: 'read', ...expected })
  })
})

describe('readTermStructure — shape edges are decided on the unrounded ratio', () => {
  it.each([
    ['0.3300', 'FLAT', 'FLAT', '1.10'],
    ['0.3315', 'BACKWARDATION', 'FRONT RICH', '1.11'],
    ['0.2700', 'FLAT', 'FLAT', '0.90'],
    ['0.2685', 'CONTANGO', 'FRONT THIN', '0.90']
  ])('short %s against LEAPS 0.3000 reads %s · %s (ratio %s)', (shortIv, shape, status, ratio) => {
    expect(read(chain(shortIv), chain('0.3000'))).toEqual(
      expect.objectContaining({ kind: 'read', shape, status, ratio })
    )
  })

  it('rounds a ratio tie half up: 1.105 displays 1.11, not half-even 1.10', () => {
    expect(read(chain('0.3315'), chain('0.3000'))).toEqual(
      expect.objectContaining({ ratio: '1.11' })
    )
  })
})

describe('readTermStructure — spread', () => {
  it('rounds a spread tie half up: 1.05 pts displays +1.1 pts', () => {
    expect(read(chain('0.3105'), chain('0.3000'))).toEqual(
      expect.objectContaining({ spread: '+1.1 pts' })
    )
  })

  it('reads equal IVs as an unsigned 0.0 pts, FLAT', () => {
    expect(read(chain('0.3000'), chain('0.3000'))).toEqual(
      expect.objectContaining({ spread: '0.0 pts', ratio: '1.00', shape: 'FLAT' })
    )
  })

  it('reads the refreshed quote 29.0% against 28.0% as +1.0 pt, ratio 1.04, FLAT', () => {
    expect(read(chain('0.2900'), chain('0.2800'))).toEqual(
      expect.objectContaining({ spread: '+1.0 pt', ratio: '1.04', shape: 'FLAT', status: 'FLAT' })
    )
  })

  it('reads a −1.0 pt spread in the singular with a minus sign', () => {
    expect(read(chain('0.2800'), chain('0.2900'))).toEqual(
      expect.objectContaining({ spread: '−1.0 pt' })
    )
  })
})

const withheld = (status: string, text: string): TermStructureReading => ({
  kind: 'withheld',
  status,
  tone: 'muted',
  text
})

describe('readTermStructure — withheld, first match wins', () => {
  it('quotes unavailable beats manual legs', () => {
    expect(read(MANUAL, MANUAL, 'unavailable')).toEqual(
      withheld('Quotes unavailable · —', 'no live quote to read IV from')
    )
  })

  it('stale beats a manual leg', () => {
    expect(read(MANUAL, chain('0.2800'), 'stale')).toEqual(
      withheld('Stale · —', 'a quote is stale — verify against a live quote before reading it')
    )
  })

  it('a manual short call beats a LEAPS with no IV', () => {
    expect(read(MANUAL, chain(undefined))).toEqual(
      withheld('n/a', "manual entry — no quote to read the short call's IV")
    )
  })

  it('a manual LEAPS withholds the read', () => {
    expect(read(chain('0.3400'), MANUAL)).toEqual(
      withheld('n/a', 'manual entry — no quote to read the LEAPS IV')
    )
  })

  it('both legs manual names either call', () => {
    expect(read(MANUAL, MANUAL)).toEqual(
      withheld('n/a', "manual entry — no quote to read either call's IV")
    )
  })

  it.each([
    [chain(undefined), chain('0.2800'), 'IV not quoted for the short call'],
    [chain('0.3400'), chain(undefined), 'IV not quoted for the LEAPS'],
    [chain(undefined), chain(undefined), 'IV not quoted for either call']
  ])('a missing IV names its leg: %#', (short, leaps, reason) => {
    expect(read(short, leaps)).toEqual(withheld('n/a', reason))
  })

  it('a chain leg with no quote at all counts as not quoted', () => {
    expect(read({ source: 'chain', quote: undefined }, chain('0.2800'))).toEqual(
      withheld('n/a', 'IV not quoted for the short call')
    )
  })

  it('a LEAPS IV of 0.0000 counts as not quoted and never divides', () => {
    expect(read(chain('0.3400'), chain('0.0000'))).toEqual(
      withheld('n/a', 'IV not quoted for the LEAPS')
    )
  })

  it('a short IV of 0.0000 counts as not quoted', () => {
    expect(read(chain('0.0000'), chain('0.2800'))).toEqual(
      withheld('n/a', 'IV not quoted for the short call')
    )
  })
})

describe('termQuoteState', () => {
  it.each([
    [['unavailable', 'stale'], 'unavailable'],
    [['stale', 'unavailable'], 'unavailable'],
    [[null, 'stale'], 'stale'],
    [['loading', 'empty'], 'ok'],
    [[null, null], 'ok']
  ] as const)('%j → %s', (notices, expected) => {
    expect(termQuoteState(notices)).toBe(expected)
  })
})

describe('termLegOf', () => {
  const quote = { impliedVolatility: '0.2800', timestamp: QUOTED_AT }

  it('is a chain leg carrying its quote when a contract is selected', () => {
    expect(termLegOf('XYZ270917C00080000', quote)).toEqual({ source: 'chain', quote })
  })

  it('is a manual leg when no contract is selected', () => {
    expect(termLegOf(undefined, quote)).toEqual({ source: 'manual' })
  })
})

describe('legIvText', () => {
  it.each([
    ['0.2800', '28.0%'],
    ['0.2845', '28.5%'],
    [undefined, '—'],
    ['0.0000', '—']
  ])('a chain leg quoted at %s reads %s', (iv, expected) => {
    expect(legIvText(chain(iv))).toBe(expected)
  })

  it('a manual leg reads —', () => {
    expect(legIvText(MANUAL)).toBe('—')
  })
})

describe('legQuotedText', () => {
  it('a chain leg with a quote shows its New York quote time', () => {
    expect(legQuotedText(chain('0.2800'))).toBe('quoted 10:12 ET')
  })

  it('a manual leg has no quote time', () => {
    expect(legQuotedText(MANUAL)).toBeNull()
  })

  it('a chain leg with no quote has no quote time', () => {
    expect(legQuotedText({ source: 'chain', quote: undefined })).toBeNull()
  })
})

describe('TermStructureReading', () => {
  it('pairs every read with its own row: BACKWARDATION never reads FLAT in gold', () => {
    const mismatched = {
      kind: 'read',
      shape: 'BACKWARDATION',
      status: 'FLAT',
      tone: 'gold',
      text: FRONT_RICH_TEXT,
      spread: '+6.0 pts',
      ratio: '1.21'
    } as const
    // @ts-expect-error — a read's shape, status, tone and text come from one registry row
    const reading: TermStructureReading = mismatched
    expect(reading).not.toEqual(read(chain('0.3400'), chain('0.2800')))
  })
})
