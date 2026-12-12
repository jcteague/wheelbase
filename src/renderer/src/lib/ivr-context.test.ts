import { describe, expect, it } from 'vitest'
import type { IvRankPair } from '../api/ivr'
import { ivrReading, NO_IVR } from '../test-fixtures/ivr-pairs'
import {
  CONTEXT_TONE_CLASS,
  earningsInsideWindow,
  ivrZone,
  leapsContext,
  shortCallContext,
  type ShortCallContextInput
} from './ivr-context'

// [US-114] Story Background: XYZ IVR observed at the previous session's close.
// Ages from the "Only a usable reading gets a context sentence" outline.
const AGING_DAYS = 2
const STALE_DAYS = 5
const EXPIRED_DAYS = 12

function input(
  overrides: Partial<ShortCallContextInput> & Pick<ShortCallContextInput, 'ivr'>
): ShortCallContextInput {
  return {
    hasShortCall: true,
    earningsBeforeShortExpiry: false,
    nextEarnings: null,
    ...overrides
  }
}

describe('ivrZone', () => {
  it.each([
    ['22', 'thin'],
    ['29.9', 'thin'],
    ['30', 'fair'],
    ['45', 'fair'],
    ['60', 'fair'],
    ['60.1', 'rich'],
    ['62', 'rich']
  ] as const)('reads %s as %s', (value, zone) => {
    expect(ivrZone(value)).toBe(zone)
  })
})

describe('shortCallContext — usable readings, with a short call open', () => {
  it.each([
    {
      value: '62',
      earningsBeforeShortExpiry: false,
      nextEarnings: null,
      expected: {
        kind: 'read',
        zone: 'rich',
        status: 'RICH',
        tone: 'green',
        text: 'premium is rich — a roll up-and-out collects more than usual'
      }
    },
    {
      value: '22',
      earningsBeforeShortExpiry: false,
      nextEarnings: null,
      expected: {
        kind: 'read',
        zone: 'thin',
        status: 'THIN',
        tone: 'gold',
        text: 'premium is thin — the next cycle pays less; consider a longer DTE'
      }
    },
    {
      value: '45',
      earningsBeforeShortExpiry: false,
      nextEarnings: null,
      expected: {
        kind: 'read',
        zone: 'fair',
        status: 'FAIR',
        tone: 'neutral',
        text: 'premium is fair — run the usual cycle'
      }
    },
    {
      value: '62',
      earningsBeforeShortExpiry: true,
      nextEarnings: '2026-12-02',
      expected: {
        kind: 'read',
        zone: 'rich',
        status: 'RICH · EVENT-DRIVEN',
        tone: 'gold',
        text: "IV re-prices after the 2026-12-02 print — don't anchor on it"
      }
    }
  ])(
    'IVR $value with earningsBeforeShortExpiry $earningsBeforeShortExpiry reads $expected.status',
    ({ value, earningsBeforeShortExpiry, nextEarnings, expected }) => {
      expect(
        shortCallContext(input({ ivr: ivrReading(value), earningsBeforeShortExpiry, nextEarnings }))
      ).toEqual(expected)
    }
  )

  it('reads a thin reading as THIN even with a print inside the window (the qualifier needs rich)', () => {
    expect(
      shortCallContext(
        input({
          ivr: ivrReading('22'),
          earningsBeforeShortExpiry: true,
          nextEarnings: '2026-12-02'
        })
      )
    ).toMatchObject({ status: 'THIN', tone: 'gold' })
  })

  it('reads an aging reading as usable — 62 at 2 trading days is RICH in green', () => {
    expect(shortCallContext(input({ ivr: ivrReading('62', 'aging', AGING_DAYS) }))).toEqual({
      kind: 'read',
      zone: 'rich',
      status: 'RICH',
      tone: 'green',
      text: 'premium is rich — a roll up-and-out collects more than usual'
    })
  })
})

describe('shortCallContext — the rows US-112 needs with no short call open', () => {
  it('reads rich with no short call as "sell the next short call into it"', () => {
    expect(shortCallContext(input({ ivr: ivrReading('62'), hasShortCall: false }))).toEqual({
      kind: 'read',
      zone: 'rich',
      status: 'RICH',
      tone: 'green',
      text: 'premium is rich — sell the next short call into it'
    })
  })

  it('reads thin with no short call as "wait, or go longer DTE"', () => {
    expect(shortCallContext(input({ ivr: ivrReading('22'), hasShortCall: false }))).toEqual({
      kind: 'read',
      zone: 'thin',
      status: 'THIN',
      tone: 'gold',
      text: 'premium is thin — wait, or go longer DTE, before selling the next short'
    })
  })
})

describe('shortCallContext — readings that are withheld', () => {
  it('reads an absent reading of any reason as n/a', () => {
    const absent: IvRankPair = { ivRank: null, ivRankAbsence: { reason: 'pending' } }

    expect(shortCallContext(input({ ivr: absent }))).toEqual({
      kind: 'withheld',
      title: 'n/a',
      status: 'n/a',
      tone: 'muted',
      text: 'no IV rank collected'
    })
  })

  it('reads a stale reading by its age', () => {
    expect(shortCallContext(input({ ivr: ivrReading('62', 'stale', STALE_DAYS) }))).toEqual({
      kind: 'withheld',
      title: 'Stale',
      status: 'Stale · —',
      tone: 'muted',
      text: '5 trading days old — collect a fresh reading before acting on it'
    })
  })

  it('reads an expired reading as failing collection', () => {
    expect(shortCallContext(input({ ivr: ivrReading('62', 'expired', EXPIRED_DAYS) }))).toEqual({
      kind: 'withheld',
      title: 'Expired',
      status: 'Expired · —',
      tone: 'muted',
      text: 'last reading 12 trading days ago — collection has been failing'
    })
  })

  it('reads a reading observed before the last print as re-priced', () => {
    expect(shortCallContext(input({ ivr: ivrReading('62', 'predates_earnings', 1) }))).toEqual({
      kind: 'withheld',
      title: 'Predates earnings',
      status: 'Predates earnings · —',
      tone: 'muted',
      text: 'observed before the last print — IV has re-priced since'
    })
  })

  it('reads a fresh reading with no rank (flat 52-week window) as withheld', () => {
    expect(shortCallContext(input({ ivr: ivrReading(null) }))).toEqual({
      kind: 'withheld',
      title: 'n/a',
      status: 'n/a',
      tone: 'muted',
      text: 'rank withheld — flat 52-week window'
    })
  })

  it('withholds a stale reading even when a print falls inside the window', () => {
    expect(
      shortCallContext(
        input({
          ivr: ivrReading('62', 'stale', STALE_DAYS),
          earningsBeforeShortExpiry: true,
          nextEarnings: '2026-12-02'
        })
      )
    ).toMatchObject({ kind: 'withheld', status: 'Stale · —' })
  })
})

describe('earningsInsideWindow', () => {
  it.each([
    ['2026-12-02', '2026-11-27', false],
    ['2026-12-02', '2026-12-01', false],
    ['2026-12-02', '2026-12-02', true],
    ['2026-12-02', '2026-12-03', true],
    ['2026-12-02', '2026-12-18', true],
    [null, '2026-12-18', false],
    ['2026-12-02', '', false],
    ['2026-12-02', '2026-12', false],
    ['2026-12-02', '2026-12-1', false]
  ] as const)('print %s, expiration %s → %s', (nextEarnings, expiration, inside) => {
    expect(earningsInsideWindow(nextEarnings, expiration)).toBe(inside)
  })
})

describe('CONTEXT_TONE_CLASS', () => {
  it('maps each tone to its wb-* text token', () => {
    expect(CONTEXT_TONE_CLASS).toEqual({
      green: 'text-wb-green',
      gold: 'text-wb-gold',
      neutral: 'text-wb-text-secondary',
      muted: 'text-wb-text-muted'
    })
  })
})

// [US-112] The LEAPS reads the same number the other way: rich IV is dear time to buy or roll.
describe('leapsContext — usable readings', () => {
  it.each([
    {
      value: '62',
      leapsInRollWindow: false,
      zone: 'rich',
      status: 'PRICEY TO ROLL',
      tone: 'gold',
      text: 'IV inflates the LEAPS mark and any roll — some of this P&L is vega'
    },
    {
      value: '62',
      leapsInRollWindow: true,
      zone: 'rich',
      status: 'PRICEY · WINDOW OPEN',
      tone: 'gold',
      text: 'the window beats IV — roll on DTE, not on price'
    },
    {
      value: '22',
      leapsInRollWindow: false,
      zone: 'thin',
      status: 'CHEAP TO ROLL',
      tone: 'green',
      text: 'extending the LEAPS is cheap while IV is low'
    },
    {
      value: '22',
      leapsInRollWindow: true,
      zone: 'thin',
      status: 'ROLL NOW',
      tone: 'green',
      text: 'cheap time inside the 60-day window — a roll locks in low IV'
    },
    {
      value: '45',
      leapsInRollWindow: false,
      zone: 'fair',
      status: 'FAIR',
      tone: 'neutral',
      text: 'no IV edge either way on the LEAPS'
    },
    {
      value: '45',
      leapsInRollWindow: true,
      zone: 'fair',
      status: 'FAIR',
      tone: 'neutral',
      text: 'no IV edge either way on the LEAPS'
    }
  ] as const)(
    'reads $value with the roll window $leapsInRollWindow as $status',
    ({ value, leapsInRollWindow, zone, status, tone, text }) => {
      expect(leapsContext({ ivr: ivrReading(value), leapsInRollWindow })).toEqual({
        kind: 'read',
        zone,
        status,
        tone,
        text
      })
    }
  )

  it.each([
    ['29.9', 'CHEAP TO ROLL'],
    ['30', 'FAIR'],
    ['60', 'FAIR'],
    ['60.1', 'PRICEY TO ROLL']
  ])('reads the zone edge %s as %s', (value, status) => {
    expect(leapsContext({ ivr: ivrReading(value), leapsInRollWindow: false }).status).toBe(status)
  })

  it('reads an aging reading as usable — 62 at 2 trading days is PRICEY TO ROLL', () => {
    expect(
      leapsContext({ ivr: ivrReading('62', 'aging', AGING_DAYS), leapsInRollWindow: false })
    ).toMatchObject({ kind: 'read', status: 'PRICEY TO ROLL', tone: 'gold' })
  })
})

describe('leapsContext — readings that are withheld', () => {
  it('withholds a stale reading exactly as the short-call cell does', () => {
    expect(
      leapsContext({ ivr: ivrReading('62', 'stale', STALE_DAYS), leapsInRollWindow: true })
    ).toEqual({
      kind: 'withheld',
      title: 'Stale',
      status: 'Stale · —',
      tone: 'muted',
      text: '5 trading days old — collect a fresh reading before acting on it'
    })
  })

  it.each<[string, IvRankPair]>([
    ['absent', NO_IVR],
    ['stale', ivrReading('62', 'stale', STALE_DAYS)],
    ['expired', ivrReading('62', 'expired', EXPIRED_DAYS)],
    ['predates earnings', ivrReading('62', 'predates_earnings')],
    ['flat window', ivrReading(null)]
  ])('reads the %s reading the same in both cells', (_, ivr) => {
    const leaps = leapsContext({ ivr, leapsInRollWindow: true })
    expect(leaps.kind).toBe('withheld')
    expect(leaps).toEqual(
      shortCallContext({
        ivr,
        hasShortCall: true,
        earningsBeforeShortExpiry: true,
        nextEarnings: '2026-11-18'
      })
    )
  })
})
