// [US-122] Promote a PMCC screener diagonal to the PMCC entry form — pure helpers.
import { describe, expect, it } from 'vitest'
import type { PromotedLegQuote } from './promote'
import {
  buildPmccPromoteSearch,
  derivePmccPromoteBanner,
  freshDebit,
  pmccPromoteBannerMessage,
  pmccProvenanceInstant,
  type PmccPromoteBanner,
  type PmccPromoteBannerInput,
  parsePmccPromotedParams,
  promotedContractId,
  promotedPmccDefaults,
  type PmccPromotedCandidate,
  type PmccPromoteSource
} from './pmcc-promote'

const TODAY = '2026-09-18'

// OPT-28's Background diagonal. Strikes arrive 4dp from the screener IPC.
const XLF: PmccPromoteSource = {
  ticker: 'XLF',
  timestamp: '2026-09-18T14:42:15Z',
  long: { strike: '42.0000', expiration: '2028-01-21', mark: '10.30' },
  short: { strike: '53.0000', expiration: '2026-10-23', mark: '0.64' }
}

const NOTE = 'Core financials ETF — run a PMCC while IVR stays under 50'

const XLF_NO_THESIS: PmccPromotedCandidate = {
  ticker: 'XLF',
  long: { strike: '42', expiration: '2028-01-21', mark: '10.30' },
  short: { strike: '53', expiration: '2026-10-23', mark: '0.64' },
  quotedAt: '2026-09-18T14:42:15Z'
}

const XLF_PROMOTED: PmccPromotedCandidate = { ...XLF_NO_THESIS, thesis: NOTE }

const VALID_PARAMS: Record<string, string> = {
  promoted: '1',
  strategy: 'PMCC',
  ticker: 'XLF',
  longStrike: '42',
  longExpiration: '2028-01-21',
  longMark: '10.30',
  shortStrike: '53',
  shortExpiration: '2026-10-23',
  shortMark: '0.64',
  quotedAt: '2026-09-18T14:42:15Z'
}

const search = (overrides: Record<string, string | null> = {}): string => {
  const merged = { ...VALID_PARAMS, ...overrides }
  const params = new URLSearchParams()
  Object.entries(merged).forEach(([key, value]) => {
    if (value !== null) params.set(key, value)
  })
  return params.toString()
}

const withMarks = (longMark: string, shortMark: string): PmccPromoteSource => ({
  ...XLF,
  long: { ...XLF.long, mark: longMark },
  short: { ...XLF.short, mark: shortMark }
})

describe('buildPmccPromoteSearch', () => {
  it('encodes the diagonal as the navigation contract params', () => {
    expect(buildPmccPromoteSearch(XLF, `  ${NOTE}  `)).toBe(
      'promoted=1&strategy=PMCC&ticker=XLF&longStrike=42&longExpiration=2028-01-21&longMark=10.30' +
        '&shortStrike=53&shortExpiration=2026-10-23&shortMark=0.64' +
        '&quotedAt=2026-09-18T14%3A42%3A15Z' +
        '&thesis=Core+financials+ETF+%E2%80%94+run+a+PMCC+while+IVR+stays+under+50'
    )
  })

  it.each([
    ['10.3000', '0.64', '10.30', '0.64'],
    ['10.30', '0.645', '10.30', '0.65'],
    ['10.30', '0.6449', '10.30', '0.64']
  ])(
    'writes marks %s / %s at 2 dp, half up, as %s / %s',
    (longMark, shortMark, longOut, shortOut) => {
      const params = new URLSearchParams(buildPmccPromoteSearch(withMarks(longMark, shortMark)))
      expect([params.get('longMark'), params.get('shortMark')]).toEqual([longOut, shortOut])
    }
  )

  it.each([[undefined], [null], ['   ']])('omits thesis for the note %j', (note) => {
    const params = new URLSearchParams(buildPmccPromoteSearch(XLF, note))
    expect(params.has('thesis')).toBe(false)
    expect(params.get('ticker')).toBe('XLF')
  })
})

describe('parsePmccPromotedParams', () => {
  it('round-trips a built search into the nested candidate', () => {
    expect(parsePmccPromotedParams(buildPmccPromoteSearch(XLF, NOTE), TODAY)).toEqual(XLF_PROMOTED)
  })

  it('parses a payload with no thesis', () => {
    expect(parsePmccPromotedParams(search(), TODAY)).toEqual(XLF_NO_THESIS)
  })

  it('is null without promoted=1', () => {
    expect(parsePmccPromotedParams(search({ promoted: null }), TODAY)).toBeNull()
  })

  it('is null for a wheel promote (no strategy=PMCC)', () => {
    expect(parsePmccPromotedParams(search({ strategy: null }), TODAY)).toBeNull()
  })

  it.each([
    'ticker',
    'longStrike',
    'longExpiration',
    'longMark',
    'shortStrike',
    'shortExpiration',
    'shortMark',
    'quotedAt'
  ])('is null when %s is missing', (field) => {
    expect(parsePmccPromotedParams(search({ [field]: null }), TODAY)).toBeNull()
  })

  it.each([
    ['longStrike', '0'],
    ['shortStrike', '-53'],
    ['longMark', '0'],
    ['shortMark', 'abc'],
    ['longExpiration', '2028-13-45'],
    ['shortExpiration', '10/23/2026'],
    ['quotedAt', 'not-an-instant'],
    ['ticker', 'TOOLONG']
  ])('is null when %s is %j', (field, value) => {
    expect(parsePmccPromotedParams(search({ [field]: value }), TODAY)).toBeNull()
  })

  it('accepts a 500-character thesis', () => {
    const thesis = 'x'.repeat(500)
    expect(parsePmccPromotedParams(search({ thesis }), TODAY)?.thesis).toBe(thesis)
  })

  it('keeps the first 500 characters of a longer thesis', () => {
    const thesis = `${'x'.repeat(500)}y`
    expect(parsePmccPromotedParams(search({ thesis }), TODAY)).toEqual({
      ...XLF_NO_THESIS,
      thesis: 'x'.repeat(500)
    })
  })

  describe('expirations must be after today', () => {
    it('is null for a short call expiring today', () => {
      expect(parsePmccPromotedParams(search({ shortExpiration: TODAY }), TODAY)).toBeNull()
    })

    it('parses a short call expiring tomorrow', () => {
      expect(
        parsePmccPromotedParams(search({ shortExpiration: '2026-09-19' }), TODAY)?.short.expiration
      ).toBe('2026-09-19')
    })

    it('is null for a LEAPS expiring today', () => {
      expect(
        parsePmccPromotedParams(
          search({ longExpiration: TODAY, shortExpiration: '2026-09-17' }),
          TODAY
        )
      ).toBeNull()
    })
  })

  describe('pair rules', () => {
    it('is null when the short expires with the LEAPS', () => {
      expect(parsePmccPromotedParams(search({ shortExpiration: '2028-01-21' }), TODAY)).toBeNull()
    })

    it('parses a short expiring the day before the LEAPS', () => {
      expect(
        parsePmccPromotedParams(search({ shortExpiration: '2028-01-20' }), TODAY)?.short.expiration
      ).toBe('2028-01-20')
    })

    it('is null when the short strike equals the LEAPS strike', () => {
      expect(parsePmccPromotedParams(search({ shortStrike: '42' }), TODAY)).toBeNull()
    })

    it('parses a short strike one cent above the LEAPS strike', () => {
      expect(parsePmccPromotedParams(search({ shortStrike: '42.01' }), TODAY)?.short.strike).toBe(
        '42.01'
      )
    })
  })

  // OPT-28 "A malformed or expired handoff opens a plain PMCC entry", verbatim.
  it.each([
    'longStrike=42&longExpiration=2028-01-21&longMark=10.30&shortStrike=53',
    'longStrike=42&longExpiration=2028-01-21&longMark=10.30&shortStrike=53&shortExpiration=2026-09-11&shortMark=0.64&quotedAt=2026-09-18T14:42:15Z',
    'longStrike=42&longExpiration=2026-10-23&longMark=10.30&shortStrike=53&shortExpiration=2028-01-21&shortMark=0.64&quotedAt=2026-09-18T14:42:15Z'
  ])('is null for the malformed handoff %s', (params) => {
    expect(
      parsePmccPromotedParams(`promoted=1&strategy=PMCC&ticker=XLF&${params}`, TODAY)
    ).toBeNull()
  })
})

describe('promotedContractId', () => {
  it.each([
    ['long', 'XLF280121C00042000'],
    ['short', 'XLF261023C00053000']
  ] as const)('builds the %s leg OCC call symbol %s', (leg, symbol) => {
    expect(promotedContractId(XLF_PROMOTED, leg)).toBe(symbol)
  })
})

describe('promotedPmccDefaults', () => {
  it('seeds both legs as ladder picks with the promoted marks as fills', () => {
    expect(promotedPmccDefaults(XLF_PROMOTED, TODAY)).toEqual({
      ticker: 'XLF',
      contracts: '1',
      long: {
        contractId: 'XLF280121C00042000',
        strike: '42.00',
        expiration: '2028-01-21',
        fillPrice: '10.30',
        fees: '0.00',
        fillDate: TODAY
      },
      short: {
        contractId: 'XLF261023C00053000',
        strike: '53.00',
        expiration: '2026-10-23',
        fillPrice: '0.64',
        fees: '0.00',
        fillDate: TODAY
      },
      thesis: NOTE,
      notes: ''
    })
  })

  it('leaves the thesis empty when nothing was promoted for it', () => {
    expect(promotedPmccDefaults(XLF_NO_THESIS, TODAY).thesis).toBe('')
  })
})

// ── Banner ─────────────────────────────────────────────────────────────────────
const SCREENER_AT = '2026-09-18T10:42:15-04:00'
const FRESH_AT = '2026-09-18T10:58:40-04:00'
const CLOSE_AT = '2026-09-18T16:00:02-04:00'

const fresh = (mark: string, timestamp = FRESH_AT): PromotedLegQuote => ({ mark, timestamp })

type LegOverrides = Partial<PmccPromoteBannerInput['legs']['long']>

function bannerInput(
  long: LegOverrides = {},
  short: LegOverrides = {},
  rest: Partial<Omit<PmccPromoteBannerInput, 'legs'>> = {}
): PmccPromoteBannerInput {
  return {
    ticker: 'XLF',
    marketDisplay: 'LIVE',
    promotedQuotedAt: SCREENER_AT,
    legs: {
      long: {
        promoted: { strike: '42', expiration: '2028-01-21', mark: '10.30' },
        fresh: fresh('10.30'),
        currentFill: '10.30',
        stillPromoted: true,
        ...long
      },
      short: {
        promoted: { strike: '53', expiration: '2026-10-23', mark: '0.64' },
        fresh: fresh('0.64'),
        currentFill: '0.64',
        stillPromoted: true,
        ...short
      }
    },
    ...rest
  }
}

const kindOf = (input: PmccPromoteBannerInput): PmccPromoteBanner['kind'] =>
  derivePmccPromoteBanner(input).kind

describe('derivePmccPromoteBanner — precedence', () => {
  it('offline outranks missing', () => {
    expect(kindOf(bannerInput({ fresh: 'failed' }, { fresh: 'missing' }))).toBe('offline')
  })

  it('missing outranks stale', () => {
    expect(kindOf(bannerInput({ fresh: 'missing' }, {}, { marketDisplay: 'CLOSED' }))).toBe(
      'missing'
    )
  })

  it.each(['CLOSED', 'EXT'] as const)('stale (%s) outranks moved', (marketDisplay) => {
    expect(
      derivePmccPromoteBanner(bannerInput({ fresh: fresh('10.85') }, {}, { marketDisplay }))
    ).toEqual({
      kind: 'stale',
      quotedAt: SCREENER_AT,
      session: marketDisplay
    })
  })

  it('moved outranks edited', () => {
    expect(kindOf(bannerInput({ fresh: fresh('10.85'), currentFill: '10.40' }))).toBe('moved')
  })

  it('edited outranks match', () => {
    expect(kindOf(bannerInput({ currentFill: '10.40' }))).toBe('edited')
  })

  it('is none while every quote is pending', () => {
    expect(kindOf(bannerInput({ fresh: 'pending' }, { fresh: 'pending' }))).toBe('none')
  })

  it('is none once no leg is still promoted, whatever the quotes say', () => {
    expect(
      kindOf(
        bannerInput(
          { fresh: 'failed', stillPromoted: false },
          { fresh: 'failed', stillPromoted: false }
        )
      )
    ).toBe('none')
  })

  it('ignores a leg that is no longer promoted', () => {
    expect(
      derivePmccPromoteBanner(
        bannerInput(
          { fresh: fresh('10.60') },
          { fresh: fresh('0.48'), currentFill: '0.48', stillPromoted: false }
        )
      )
    ).toEqual({ kind: 'match', legs: [{ leg: 'long', freshMark: '10.60' }] })
  })
})

describe('derivePmccPromoteBanner — moved threshold, per leg', () => {
  // max($0.05, 5% of 10.30 = 0.515): a move of exactly 0.515 is silent.
  it.each([
    ['10.815', 'match'],
    ['10.8151', 'moved']
  ])('a LEAPS fresh mark of %s reads %s', (mark, kind) => {
    expect(kindOf(bannerInput({ fresh: fresh(mark) }))).toBe(kind)
  })

  // The $0.05 floor outranks 5% of 0.64 = 0.032.
  it.each([
    ['0.69', 'match'],
    ['0.6901', 'moved']
  ])('a short fresh mark of %s reads %s', (mark, kind) => {
    expect(kindOf(bannerInput({}, { fresh: fresh(mark) }))).toBe(kind)
  })

  it('carries each moved leg and the net debit at fresh marks', () => {
    expect(
      derivePmccPromoteBanner(bannerInput({ fresh: fresh('10.85') }, { fresh: fresh('0.55') }))
    ).toEqual({
      kind: 'moved',
      legs: [
        { leg: 'long', promotedMark: '10.30', freshMark: '10.85' },
        { leg: 'short', promotedMark: '0.64', freshMark: '0.55' }
      ],
      freshDebit: { netDebit: '10.30', percentOfWidth: '93.64' }
    })
  })

  it('has no net debit once the short is no longer promoted', () => {
    expect(
      derivePmccPromoteBanner(
        bannerInput({ fresh: fresh('10.85') }, { stillPromoted: false, currentFill: '0.48' })
      )
    ).toEqual({
      kind: 'moved',
      legs: [{ leg: 'long', promotedMark: '10.30', freshMark: '10.85' }],
      freshDebit: null
    })
  })
})

describe('derivePmccPromoteBanner — edited', () => {
  it('names the leg whose fill differs from its promoted mark', () => {
    expect(derivePmccPromoteBanner(bannerInput({ currentFill: '10.40' }))).toEqual({
      kind: 'edited',
      legs: [{ leg: 'long', enteredFill: '10.40', promotedMark: '10.30' }]
    })
  })

  it('announces a fill typed with surrounding spaces as its parsed price', () => {
    const banner = derivePmccPromoteBanner(bannerInput({ currentFill: ' 10.40 ' }))
    expect(pmccPromoteBannerMessage(banner)).toBe(
      'Recording your entered prices, not the screener snapshot (LEAPS $10.40 vs $10.30).'
    )
  })

  it.each([
    ['a cleared fill', ''],
    ['the same price written shorter', '10.3']
  ])('%s is not an edit', (_name, currentFill) => {
    expect(kindOf(bannerInput({ currentFill }))).toBe('match')
  })
})

describe('derivePmccPromoteBanner — missing', () => {
  it('names the missing contract and the screener instant', () => {
    expect(derivePmccPromoteBanner(bannerInput({ fresh: 'missing' }))).toEqual({
      kind: 'missing',
      ticker: 'XLF',
      legs: [{ leg: 'long', strike: '42', expiration: '2028-01-21' }],
      quotedAt: SCREENER_AT
    })
  })
})

describe('freshDebit', () => {
  it.each([
    ['10.85', '0.64', '10.21', '92.82'],
    ['10.30', '0.55', '9.75', '88.64'],
    ['10.85', '0.55', '10.30', '93.64']
  ])(
    'LEAPS %s, short %s → net debit %s, %s%% of width',
    (longMark, shortMark, netDebit, percentOfWidth) => {
      expect(freshDebit(longMark, shortMark, '42', '53')).toEqual({ netDebit, percentOfWidth })
    }
  )
})

describe('freshDebit — rounding', () => {
  it('rounds a percentage on an exact half cent up', () => {
    // 0.01 ÷ 8.00 × 100 = 0.125: half up gives 0.13, banker's rounding 0.12.
    expect(freshDebit('1.01', '1.00', '42', '50')).toEqual({
      netDebit: '0.01',
      percentOfWidth: '0.13'
    })
  })
})

describe('pmccProvenanceInstant', () => {
  it('is the newer of the landed fresh quotes', () => {
    expect(
      pmccProvenanceInstant(
        bannerInput(
          { fresh: fresh('10.60', '2026-09-18T10:58:10-04:00') },
          { fresh: fresh('0.68', FRESH_AT) }
        )
      )
    ).toBe(FRESH_AT)
  })

  it('is the landed quote’s when the other leg is missing', () => {
    expect(
      pmccProvenanceInstant(bannerInput({ fresh: 'missing' }, { fresh: fresh('0.64', FRESH_AT) }))
    ).toBe(FRESH_AT)
  })

  it('is the screener instant when no fresh quote landed', () => {
    expect(pmccProvenanceInstant(bannerInput({ fresh: 'failed' }, { fresh: 'failed' }))).toBe(
      SCREENER_AT
    )
  })

  it('ignores a leg that is no longer promoted', () => {
    expect(
      pmccProvenanceInstant(
        bannerInput({ fresh: 'pending' }, { fresh: fresh('0.48', FRESH_AT), stillPromoted: false })
      )
    ).toBe(SCREENER_AT)
  })
})

describe('pmccPromoteBannerMessage', () => {
  const LONG_CONTRACT = { leg: 'long', strike: '42', expiration: '2028-01-21' } as const
  const SHORT_CONTRACT = { leg: 'short', strike: '53', expiration: '2026-10-23' } as const

  it.each<[string, PmccPromoteBanner, string]>([
    [
      'offline',
      { kind: 'offline', quotedAt: SCREENER_AT },
      "Couldn't refresh quotes — showing screener snapshot from 10:42:15. Verify before recording."
    ],
    [
      'missing LEAPS',
      { kind: 'missing', ticker: 'XLF', legs: [LONG_CONTRACT], quotedAt: SCREENER_AT },
      "The $42.00 LEAPS expiring Jan 21, 2028 is no longer in XLF's chain — pre-filled from the 10:42:15 screener snapshot. Choose a contract or enter your fill manually."
    ],
    [
      'missing short',
      { kind: 'missing', ticker: 'XLF', legs: [SHORT_CONTRACT], quotedAt: SCREENER_AT },
      "The $53.00 short call expiring Oct 23, 2026 is no longer in XLF's chain — pre-filled from the 10:42:15 screener snapshot. Choose a contract or enter your fill manually."
    ],
    [
      'missing both',
      {
        kind: 'missing',
        ticker: 'XLF',
        legs: [LONG_CONTRACT, SHORT_CONTRACT],
        quotedAt: SCREENER_AT
      },
      "The $42.00 LEAPS expiring Jan 21, 2028 and the $53.00 short call expiring Oct 23, 2026 are no longer in XLF's chain — pre-filled from the 10:42:15 screener snapshot. Choose contracts or enter your fills manually."
    ],
    [
      'stale CLOSED',
      { kind: 'stale', quotedAt: CLOSE_AT, session: 'CLOSED' },
      'Market closed — the pre-filled marks are stale after-hours snapshots (quoted 16:00:02). Verify before recording.'
    ],
    [
      'stale EXT',
      { kind: 'stale', quotedAt: CLOSE_AT, session: 'EXT' },
      "Extended hours — options aren't trading, so the pre-filled marks are stale snapshots (quoted 16:00:02). Verify before recording."
    ],
    [
      'moved LEAPS',
      {
        kind: 'moved',
        legs: [{ leg: 'long', promotedMark: '10.30', freshMark: '10.85' }],
        freshDebit: { netDebit: '10.21', percentOfWidth: '92.82' }
      },
      'Price moved: LEAPS quoted $10.30 → now $10.85 — net debit at fresh marks $10.21 (92.82% of width). Review before submitting.'
    ],
    [
      'moved short',
      {
        kind: 'moved',
        legs: [{ leg: 'short', promotedMark: '0.64', freshMark: '0.55' }],
        freshDebit: { netDebit: '9.75', percentOfWidth: '88.64' }
      },
      'Price moved: short call quoted $0.64 → now $0.55 — net debit at fresh marks $9.75 (88.64% of width). Review before submitting.'
    ],
    [
      'moved both',
      {
        kind: 'moved',
        legs: [
          { leg: 'long', promotedMark: '10.30', freshMark: '10.85' },
          { leg: 'short', promotedMark: '0.64', freshMark: '0.55' }
        ],
        freshDebit: { netDebit: '10.30', percentOfWidth: '93.64' }
      },
      'Price moved: LEAPS quoted $10.30 → now $10.85 · short call quoted $0.64 → now $0.55 — net debit at fresh marks $10.30 (93.64% of width). Review before submitting.'
    ],
    [
      'moved without a fresh net debit',
      {
        kind: 'moved',
        legs: [{ leg: 'long', promotedMark: '10.30', freshMark: '10.85' }],
        freshDebit: null
      },
      'Price moved: LEAPS quoted $10.30 → now $10.85. Review before submitting.'
    ],
    [
      'edited one leg',
      { kind: 'edited', legs: [{ leg: 'long', enteredFill: '10.40', promotedMark: '10.30' }] },
      'Recording your entered prices, not the screener snapshot (LEAPS $10.40 vs $10.30).'
    ],
    [
      'edited both legs',
      {
        kind: 'edited',
        legs: [
          { leg: 'long', enteredFill: '10.4', promotedMark: '10.30' },
          { leg: 'short', enteredFill: '0.60', promotedMark: '0.64' }
        ]
      },
      'Recording your entered prices, not the screener snapshot (LEAPS $10.40 vs $10.30 · short $0.60 vs $0.64).'
    ],
    [
      'match both',
      {
        kind: 'match',
        legs: [
          { leg: 'long', freshMark: '10.60' },
          { leg: 'short', freshMark: '0.68' }
        ]
      },
      'Fresh quotes LEAPS $10.60 · short $0.68 — no material move from the promoted marks.'
    ],
    [
      'match one leg',
      { kind: 'match', legs: [{ leg: 'long', freshMark: '10.30' }] },
      'Fresh quotes LEAPS $10.30 — no material move from the promoted marks.'
    ]
  ])('%s', (_name, banner, message) => {
    expect(pmccPromoteBannerMessage(banner)).toBe(message)
  })

  it('says nothing for none', () => {
    expect(pmccPromoteBannerMessage({ kind: 'none' })).toBeNull()
  })
})
