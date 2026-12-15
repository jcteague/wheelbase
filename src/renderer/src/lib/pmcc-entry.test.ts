import { parseISO } from 'date-fns'
import { describe, expect, it } from 'vitest'
import type { OptionChainQuote } from '../api/market-data'
import {
  JAN_110,
  JAN_112_50,
  JUN_90,
  SEP_85,
  SEP_90,
  SEP_95,
  STEPS_TODAY
} from '../test-fixtures/pmcc-entry-steps'
import {
  LEAPS_PRESET,
  SHORT_PRESET,
  chainNoticeFor,
  chainNoticeMessage,
  chainWindow,
  defaultExpiration,
  deriveChainNotice,
  expirationChipLabel,
  filterCallChain,
  groupChainByExpiration,
  ladderRowLabel,
  strikeBounds,
  toContractSelection,
  type ShortCallChainBounds
} from './pmcc-entry'

const TODAY = new Date(2026, 8, 14)
const NOW = new Date('2026-09-14T15:00:00Z')

function quote(overrides: Partial<OptionChainQuote> & { delta?: string | null }): OptionChainQuote {
  const { delta = '0.80', ...rest } = overrides
  return {
    contractId: 'XYZ270917C00080000',
    strike: '80.0000',
    expiration: '2027-09-17',
    contractType: 'call',
    bid: '24.80',
    ask: '25.20',
    mid: '25.00',
    lastTrade: '25.00',
    openInterest: 100,
    volume: 10,
    ...(delta === null
      ? {}
      : { greeks: { delta, gamma: '0.0100', theta: '-0.0200', vega: '0.3000' } }),
    timestamp: '2026-09-14T14:59:00Z',
    ...rest
  }
}

const LEAPS_BOUNDS: ShortCallChainBounds = {
  expirationBefore: '2028-01-21',
  strikeAbove: '85.0000'
}

describe('filterCallChain', () => {
  it('keeps a Δ 0.80 call for the LEAPS preset and drops 0.60 and 0.90', () => {
    const kept = quote({ contractId: 'KEEP', delta: '0.80' })
    const low = quote({ contractId: 'LOW', delta: '0.60' })
    const high = quote({ contractId: 'HIGH', delta: '0.90' })

    expect(filterCallChain([low, kept, high], LEAPS_PRESET).map((q) => q.contractId)).toEqual([
      'KEEP'
    ])
  })

  it('keeps a contract without greeks, after the in-band contracts', () => {
    const noGreeks = quote({ contractId: 'NO_GREEKS', delta: null })
    const kept = quote({ contractId: 'KEEP', delta: '0.75' })

    expect(filterCallChain([noGreeks, kept], LEAPS_PRESET).map((q) => q.contractId)).toEqual([
      'KEEP',
      'NO_GREEKS'
    ])
  })

  it('reads a negative delta by its absolute value', () => {
    const oddlySigned = quote({ contractId: 'NEG', delta: '-0.30' })

    expect(filterCallChain([oddlySigned], SHORT_PRESET).map((q) => q.contractId)).toEqual(['NEG'])
  })

  it('retains an out-of-band Δ 0.60 call in place only when it is the kept contract', () => {
    const low = quote({ contractId: 'LOW', delta: '0.60' })
    const kept = quote({ contractId: 'KEEP', delta: '0.80' })

    expect(filterCallChain([low, kept], LEAPS_PRESET).map((q) => q.contractId)).toEqual(['KEEP'])
    expect(
      filterCallChain([low, kept], LEAPS_PRESET, { keepContractId: 'LOW' }).map((q) => q.contractId)
    ).toEqual(['LOW', 'KEEP'])
  })

  it('drops an adjusted-root contract whose OCC root is not the underlying', () => {
    const standard = quote({ contractId: 'XYZ270917C00080000' })
    const adjusted = quote({ contractId: 'XYZ1270917C00080000' })
    const unparseable = quote({ contractId: 'NOT-AN-OCC-SYMBOL' })

    expect(
      filterCallChain([adjusted, standard, unparseable], LEAPS_PRESET, {
        underlying: 'XYZ'
      }).map((q) => q.contractId)
    ).toEqual(['XYZ270917C00080000'])
  })

  it('drops an adjusted-root contract even when it is the kept contract', () => {
    const adjusted = quote({ contractId: 'XYZ1270917C00080000' })

    expect(
      filterCallChain([adjusted], LEAPS_PRESET, {
        underlying: 'XYZ',
        keepContractId: 'XYZ1270917C00080000'
      })
    ).toEqual([])
  })
})

describe('filterCallChain with LEAPS bounds', () => {
  const inBounds = { strike: '118.0000', expiration: '2027-08-20', delta: '0.30' }

  it('drops a strike at or below the LEAPS strike and keeps one above it', () => {
    const atLeaps = quote({ ...inBounds, contractId: 'AT', strike: '85.0000' })
    const belowLeaps = quote({ ...inBounds, contractId: 'BELOW', strike: '80.0000' })
    const above = quote({ ...inBounds, contractId: 'ABOVE' })

    expect(
      filterCallChain([atLeaps, belowLeaps, above], SHORT_PRESET, { bounds: LEAPS_BOUNDS }).map(
        (q) => q.contractId
      )
    ).toEqual(['ABOVE'])
  })

  it('drops an expiration on or after the LEAPS expiration and keeps one before it', () => {
    const onLeaps = quote({ ...inBounds, contractId: 'ON', expiration: '2028-01-21' })
    const afterLeaps = quote({ ...inBounds, contractId: 'AFTER', expiration: '2028-02-18' })
    const before = quote({ ...inBounds, contractId: 'BEFORE' })

    expect(
      filterCallChain([onLeaps, afterLeaps, before], SHORT_PRESET, { bounds: LEAPS_BOUNDS }).map(
        (q) => q.contractId
      )
    ).toEqual(['BEFORE'])
  })

  it('drops the kept contract when it breaks a bound', () => {
    const kept = quote({ ...inBounds, contractId: 'KEPT', strike: '80.0000' })

    expect(
      filterCallChain([kept], SHORT_PRESET, { keepContractId: 'KEPT', bounds: LEAPS_BOUNDS })
    ).toEqual([])
  })

  it('drops a contract without greeks when it breaks a bound', () => {
    const noGreeks = quote({ ...inBounds, contractId: 'NO_GREEKS', delta: null })
    const pastLeaps = quote({
      ...inBounds,
      contractId: 'PAST',
      expiration: '2028-02-18',
      delta: null
    })

    expect(
      filterCallChain([pastLeaps, noGreeks], SHORT_PRESET, { bounds: LEAPS_BOUNDS }).map(
        (q) => q.contractId
      )
    ).toEqual(['NO_GREEKS'])
  })
})

describe('deriveChainNotice', () => {
  const fresh = quote({ timestamp: '2026-09-14T14:59:00Z' })
  const stale = quote({ timestamp: '2026-09-14T14:54:00Z' })

  it('is loading while pending', () => {
    expect(deriveChainNotice({ status: 'pending', contracts: [], now: NOW })).toBe('loading')
  })

  it('shows nothing while idle (no valid ticker, nothing requested)', () => {
    expect(deriveChainNotice({ status: 'idle', contracts: [], now: NOW })).toBeNull()
  })

  it('is unavailable on error', () => {
    expect(deriveChainNotice({ status: 'error', contracts: [], now: NOW })).toBe('unavailable')
  })

  it('is empty on a successful empty chain', () => {
    expect(deriveChainNotice({ status: 'success', contracts: [], now: NOW })).toBe('empty')
  })

  it('is stale when the selected quote is 6 minutes old', () => {
    expect(
      deriveChainNotice({ status: 'success', contracts: [stale], selected: stale, now: NOW })
    ).toBe('stale')
  })

  it('is null when the selected quote is 1 minute old', () => {
    expect(
      deriveChainNotice({ status: 'success', contracts: [fresh], selected: fresh, now: NOW })
    ).toBeNull()
  })

  it('ranks pending above stale', () => {
    expect(
      deriveChainNotice({ status: 'pending', contracts: [stale], selected: stale, now: NOW })
    ).toBe('loading')
  })
})

describe('chainNoticeFor', () => {
  const now = new Date('2026-12-05T14:45:00Z')
  const staleJan110 = { ...JAN_110, timestamp: '2026-12-05T14:39:00Z' }
  const contracts = [staleJan110, JAN_112_50]

  it('is stale when the selected contract quote is 6 minutes old', () => {
    expect(chainNoticeFor({ status: 'success', contracts }, JAN_110.contractId, now)).toBe('stale')
  })

  it('is null when no contract is selected, however old the listed quotes are', () => {
    expect(chainNoticeFor({ status: 'success', contracts }, undefined, now)).toBeNull()
  })

  it('is null when the selected contract is not in the chain', () => {
    expect(chainNoticeFor({ status: 'success', contracts }, 'XYZ270115C00999000', now)).toBeNull()
  })

  it('is unavailable on error even with the stale selection still listed', () => {
    expect(chainNoticeFor({ status: 'error', contracts }, JAN_110.contractId, now)).toBe(
      'unavailable'
    )
  })
})

describe('chainNoticeMessage', () => {
  it.each([
    ['loading', 'Loading call contracts…'],
    ['unavailable', 'Quotes unavailable. Enter your filled trade manually.'],
    ['empty', 'No matching calls. Adjust filters or enter manually.'],
    ['stale', 'Quote is stale. Verify against your actual fill.']
  ] as const)('maps %s to its copy', (kind, copy) => {
    expect(chainNoticeMessage(kind)).toBe(copy)
  })

  it('maps null to null', () => {
    expect(chainNoticeMessage(null)).toBeNull()
  })
})

describe('chainWindow', () => {
  it('opens the LEAPS window 180 days out with no upper bound', () => {
    expect(chainWindow(LEAPS_PRESET, TODAY)).toEqual({ expirationFrom: '2027-03-13' })
  })

  it('bounds the short window to 20–45 days out', () => {
    expect(chainWindow(SHORT_PRESET, TODAY)).toEqual({
      expirationFrom: '2026-10-04',
      expirationTo: '2026-10-29'
    })
  })

  describe('with LEAPS bounds', () => {
    const leapsExpiring = (expirationBefore: string): ShortCallChainBounds => ({
      expirationBefore,
      strikeAbove: '85.0000'
    })

    it('ends the short window the day before a LEAPS 35 days out', () => {
      expect(chainWindow(SHORT_PRESET, TODAY, leapsExpiring('2026-10-19'))).toEqual({
        expirationFrom: '2026-10-04',
        expirationTo: '2026-10-18'
      })
    })

    it('ends the short window the day before a LEAPS 45 days out', () => {
      expect(chainWindow(SHORT_PRESET, TODAY, leapsExpiring('2026-10-29'))).toEqual({
        expirationFrom: '2026-10-04',
        expirationTo: '2026-10-28'
      })
    })

    it('keeps the 45-day end for a LEAPS 47 days out', () => {
      expect(chainWindow(SHORT_PRESET, TODAY, leapsExpiring('2026-10-30'))).toEqual({
        expirationFrom: '2026-10-04',
        expirationTo: '2026-10-29'
      })
    })

    it('keeps the 45-day end for a LEAPS 182 days out', () => {
      expect(chainWindow(SHORT_PRESET, TODAY, leapsExpiring('2027-03-15'))).toEqual({
        expirationFrom: '2026-10-04',
        expirationTo: '2026-10-29'
      })
    })

    it('ends an open-ended window the day before the LEAPS', () => {
      expect(chainWindow(LEAPS_PRESET, TODAY, leapsExpiring('2027-09-17'))).toEqual({
        expirationFrom: '2027-03-13',
        expirationTo: '2027-09-16'
      })
    })

    it('keeps a one-day window when the day before the LEAPS is the first day', () => {
      expect(chainWindow(SHORT_PRESET, TODAY, leapsExpiring('2026-10-05'))).toEqual({
        expirationFrom: '2026-10-04',
        expirationTo: '2026-10-04'
      })
    })

    it.each(['2026-10-04', '2026-09-30'])(
      'has no window when a LEAPS expiring %s ends it before it starts',
      (expirationBefore) => {
        expect(chainWindow(SHORT_PRESET, TODAY, leapsExpiring(expirationBefore))).toBeNull()
      }
    )
  })
})

describe('strikeBounds', () => {
  it('caps LEAPS strikes at the underlying price', () => {
    expect(strikeBounds(LEAPS_PRESET, '100.00')).toEqual({ strikeTo: '100.00' })
  })

  it('floors short strikes at the underlying price', () => {
    expect(strikeBounds(SHORT_PRESET, '100.00')).toEqual({ strikeFrom: '100.00' })
  })

  it('is unbounded without a price', () => {
    expect(strikeBounds(LEAPS_PRESET, null)).toEqual({})
  })
})

// [US-129] The expiration buttons and strike ladder, on OPT-34's Background chain.
describe('groupChainByExpiration', () => {
  const stepsToday = parseISO(STEPS_TODAY)

  it('groups by expiration, earliest first, each with its DTE', () => {
    const groups = groupChainByExpiration([SEP_90, JUN_90, SEP_85], stepsToday)
    expect(groups.map(({ expiration, dte }) => ({ expiration, dte }))).toEqual([
      { expiration: '2027-06-18', dte: 195 },
      { expiration: '2027-09-17', dte: 286 }
    ])
  })

  it('sorts strikes ascending within a group, comparing them as decimals', () => {
    // As strings, '100.0000' sorts before '95.0000'; as numbers it comes last.
    const sep100 = { ...SEP_95, contractId: 'XYZ270917C00100000', strike: '100.0000' }
    const [group] = groupChainByExpiration([SEP_95, sep100, SEP_90, SEP_85], stepsToday)
    expect(group.contracts.map((q) => q.strike)).toEqual([
      '85.0000',
      '90.0000',
      '95.0000',
      '100.0000'
    ])
  })

  it('returns every contract exactly once, whatever the input order', () => {
    const shuffled = [SEP_95, JUN_90, SEP_85, SEP_90]
    const ids = groupChainByExpiration(shuffled, stepsToday).flatMap((g) =>
      g.contracts.map((q) => q.contractId)
    )
    expect(ids).toHaveLength(shuffled.length)
    expect(new Set(ids)).toEqual(new Set(shuffled.map((q) => q.contractId)))
  })

  it('returns no groups for an empty chain', () => {
    expect(groupChainByExpiration([], stepsToday)).toEqual([])
  })
})

describe('defaultExpiration', () => {
  const stepsToday = parseISO(STEPS_TODAY)
  const ladder = (quotes: OptionChainQuote[]): ReturnType<typeof groupChainByExpiration> =>
    groupChainByExpiration(quotes, stepsToday)
  const greekless = (q: OptionChainQuote): OptionChainQuote => ({ ...q, greeks: undefined })

  it('opens on the first expiration holding a contract with Greeks when nothing is picked', () => {
    expect(defaultExpiration(ladder([JUN_90, SEP_85, SEP_90, SEP_95]))).toBe('2027-06-18')
  })

  it("opens on the picked contract's expiration", () => {
    expect(defaultExpiration(ladder([JUN_90, SEP_85, SEP_90]), SEP_85.contractId)).toBe(
      '2027-09-17'
    )
  })

  it('falls back to the first Greek-bearing expiration when the pick is not in the chain', () => {
    expect(defaultExpiration(ladder([JUN_90, SEP_90]), 'XYZ271217C00090000')).toBe('2027-06-18')
  })

  it('skips an expiration whose contracts all lack Greeks', () => {
    expect(defaultExpiration(ladder([greekless(JUN_90), SEP_90]))).toBe('2027-09-17')
  })

  it('opens on the first expiration when no contract has Greeks', () => {
    expect(defaultExpiration(ladder([greekless(SEP_90), greekless(JUN_90)]))).toBe('2027-06-18')
  })

  it('is null with no expirations', () => {
    expect(defaultExpiration([])).toBeNull()
  })
})

describe('toContractSelection', () => {
  it("carries the quote's contract, its strike to the cent, its expiration and its mid", () => {
    expect(toContractSelection(SEP_90)).toEqual({
      contractId: 'XYZ270917C00090000',
      strike: '90.00',
      expiration: '2027-09-17',
      fillPrice: '21.30'
    })
  })

  it('rounds a half-cent mid up', () => {
    expect(toContractSelection({ ...SEP_90, mid: '2.405' }).fillPrice).toBe('2.41')
  })
})

describe('expirationChipLabel', () => {
  it("reads the date as Sep 17 '27 over its DTE", () => {
    expect(expirationChipLabel('2027-09-17', parseISO(STEPS_TODAY))).toEqual({
      date: "Sep 17 '27",
      dte: '286 DTE'
    })
  })
})

describe('ladderRowLabel', () => {
  it('names the expiration, strike, delta and mid', () => {
    expect(ladderRowLabel(SEP_90)).toBe("Sep 17 '27 · $90.00 · Δ 0.78 · mid 21.30")
  })

  it('reads Δ — for a contract without Greeks', () => {
    expect(ladderRowLabel({ ...SEP_90, greeks: undefined })).toBe(
      "Sep 17 '27 · $90.00 · Δ — · mid 21.30"
    )
  })
})
