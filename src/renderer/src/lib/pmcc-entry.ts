// [US-101] The PMCC contract picker's view model. Pure: the chain arrives through
// `useCallChain`, and everything here only filters, labels and classifies it.
import {
  addDays,
  differenceInCalendarDays,
  differenceInMilliseconds,
  format,
  parseISO,
  subDays
} from 'date-fns'
import Decimal from 'decimal.js'
import { shortExpiresBeforeLeaps, shortStrikeAboveLeaps } from '../../../main/core/pmcc-rules'
import { parseOccSymbol } from '../../../shared/option-symbol'
import type { OptionChainQuote } from '../api/market-data'
import { fmtMoney } from './format'

/** One leg's chain filter: a DTE band, an absolute-delta band, and which side of the
 *  underlying price its strikes sit on. */
export type LegPreset = {
  dteMin: number
  dteMax: number | null
  deltaMin: string
  deltaMax: string
  side: 'below' | 'above'
}

export const LEAPS_PRESET: LegPreset = {
  dteMin: 180,
  dteMax: null,
  deltaMin: '0.70',
  deltaMax: '0.85',
  side: 'below'
}

export const SHORT_PRESET: LegPreset = {
  dteMin: 20,
  dteMax: 45,
  deltaMin: '0.25',
  deltaMax: '0.35',
  side: 'above'
}

/** A kind, not the copy — the `PromoteBanner` / `promoteBannerMessage` split in `lib/promote.ts`. */
export type ChainNotice = 'loading' | 'empty' | 'unavailable' | 'stale' | null

export const CHAIN_NOTICE_COPY: Record<NonNullable<ChainNotice>, string> = {
  loading: 'Loading call contracts…',
  empty: 'No matching calls. Adjust filters or enter manually.',
  unavailable: 'Quotes unavailable. Enter your filled trade manually.',
  stale: 'Quote is stale. Verify against your actual fill.'
}

export function chainNoticeMessage(notice: ChainNotice): string | null {
  return notice === null ? null : CHAIN_NOTICE_COPY[notice]
}

/** [US-115] The live LEAPS that bounds a subsequent short call's chain: the short must expire
 *  before `expirationBefore` and strike above `strikeAbove`. */
export interface ShortCallChainBounds {
  expirationBefore: string
  strikeAbove: string
}

/** [US-129] What a chain pick writes into a leg: the contract, its strike and expiration, and
 *  its mid as the default fill. */
export type ContractSelection = {
  contractId: string
  strike: string
  expiration: string
  fillPrice: string
}

/** The detail page's `SNAPSHOT_STALE_THRESHOLD_MS`, so "stale" means the same thing everywhere. */
export const STALE_QUOTE_MS = 5 * 60 * 1000

export type FilterCallChainOptions = {
  /** The ticker: a contract whose OCC root differs (an adjusted contract) is dropped. */
  underlying?: string
  /** The leg's selected contract, kept in place even when its delta leaves the band. */
  keepContractId?: string
  /** The live LEAPS a short call must sit inside: drops every contract that breaks it. */
  bounds?: ShortCallChainBounds
}

/**
 * The contracts whose absolute delta sits inside the preset's band (plus the kept
 * contract, in place), then every contract without Greeks — missing Greeks must never
 * hide a structurally valid contract. Adjusted-root contracts never appear: a PMCC
 * entry records standard 100-share deliverables only, and with `bounds` neither does a
 * contract the LEAPS cannot cover — not even the kept one.
 */
export function filterCallChain(
  quotes: OptionChainQuote[],
  preset: LegPreset,
  { underlying, keepContractId, bounds }: FilterCallChainOptions = {}
): OptionChainQuote[] {
  const standard = quotes.filter(
    (q) =>
      (underlying === undefined || parseOccSymbol(q.contractId)?.underlying === underlying) &&
      (bounds === undefined || withinLeapsBounds(q, bounds))
  )
  const inBand = standard.filter((q) => {
    if (!q.greeks) return false
    if (q.contractId === keepContractId) return true
    const delta = new Decimal(q.greeks.delta).abs()
    return delta.gte(preset.deltaMin) && delta.lte(preset.deltaMax)
  })
  return [...inBand, ...standard.filter((q) => !q.greeks)]
}

/** A short-call quote that expires before the LEAPS and strikes above it. */
export const withinLeapsBounds = (q: OptionChainQuote, bounds: ShortCallChainBounds): boolean =>
  shortExpiresBeforeLeaps(q.expiration, bounds.expirationBefore) &&
  shortStrikeAboveLeaps(q.strike, bounds.strikeAbove)

/** A leg's chain request; `idle` — no valid ticker yet, so nothing was requested. */
export type ChainStatus = 'idle' | 'pending' | 'error' | 'success'

export type ChainNoticeInput = {
  status: ChainStatus
  contracts: OptionChainQuote[]
  selected?: OptionChainQuote
  now: Date
}

/** The leg's one notice, first match wins: loading > unavailable > empty > stale; none while idle. */
export function deriveChainNotice({
  status,
  contracts,
  selected,
  now
}: ChainNoticeInput): ChainNotice {
  if (status === 'idle') return null
  if (status === 'pending') return 'loading'
  if (status === 'error') return 'unavailable'
  if (contracts.length === 0) return 'empty'
  if (selected && differenceInMilliseconds(now, parseISO(selected.timestamp)) > STALE_QUOTE_MS) {
    return 'stale'
  }
  return null
}

/** [US-113] A leg's one notice: `deriveChainNotice` with the leg's selected quote found in its
 *  chain. The picker and the IV term-structure block both call this, so they cannot disagree. */
export function chainNoticeFor(
  chain: Pick<ChainNoticeInput, 'status' | 'contracts'>,
  contractId: string | undefined,
  now: Date
): ChainNotice {
  const selected = contractId ? chain.contracts.find((q) => q.contractId === contractId) : undefined
  return deriveChainNotice({ status: chain.status, contracts: chain.contracts, selected, now })
}

const isoDay = (date: Date): string => format(date, 'yyyy-MM-dd')

/** The preset's expiration window; with `bounds`, it ends no later than the day before the
 *  LEAPS expires, so the request never pages through contracts the LEAPS cannot cover. `null`
 *  when that day falls before the window opens: no contract the LEAPS covers is in it. */
export function chainWindow(
  preset: LegPreset,
  today: Date,
  bounds?: ShortCallChainBounds
): { expirationFrom: string; expirationTo?: string } | null {
  const expirationFrom = isoDay(addDays(today, preset.dteMin))
  const ends = [
    preset.dteMax === null ? undefined : isoDay(addDays(today, preset.dteMax)),
    bounds && isoDay(subDays(parseISO(bounds.expirationBefore), 1))
  ].filter((end): end is string => end !== undefined)
  // ISO days sort as strings: the earlier end wins.
  const [expirationTo] = ends.sort()
  if (expirationTo === undefined) return { expirationFrom }
  return expirationTo < expirationFrom ? null : { expirationFrom, expirationTo }
}

/** Halves the chain request when the underlying's price is known (the 250-contract page cap). */
export function strikeBounds(
  preset: LegPreset,
  underlyingPrice: string | null
): { strikeFrom?: string; strikeTo?: string } {
  if (underlyingPrice === null) return {}
  return preset.side === 'below' ? { strikeTo: underlyingPrice } : { strikeFrom: underlyingPrice }
}

/** [US-129] A short expiration label: `Sep 17 '27`. */
export const SHORT_EXPIRATION_FORMAT = "MMM d ''yy"

/** Strikes, mids and deltas on the ladder read to the cent. */
const CENTS = 2

/** One expiration button and its strike ladder. */
export type ExpirationGroup = { expiration: string; dte: number; contracts: OptionChainQuote[] }

/** Calendar days from `today` to a chain expiration (always an ISO day, unlike a typed input). */
const dteOf = (expiration: string, today: Date): number =>
  differenceInCalendarDays(parseISO(expiration), today)

const byStrike = (a: OptionChainQuote, b: OptionChainQuote): number =>
  new Decimal(a.strike).comparedTo(b.strike)

/** The chain by expiration, earliest first, each group's strikes ascending. */
export function groupChainByExpiration(
  contracts: OptionChainQuote[],
  today: Date
): ExpirationGroup[] {
  const byExpiration = contracts.reduce<Record<string, OptionChainQuote[]>>(
    (groups, q) => ({ ...groups, [q.expiration]: [...(groups[q.expiration] ?? []), q] }),
    {}
  )
  // ISO days sort as strings.
  return Object.keys(byExpiration)
    .sort()
    .map((expiration) => ({
      expiration,
      dte: dteOf(expiration, today),
      contracts: [...byExpiration[expiration]].sort(byStrike)
    }))
}

/** The expiration a pick step opens on: the picked contract's, else the first holding a contract
 *  with Greeks (an in-band one: `filterCallChain` keeps no other), else the first. */
export function defaultExpiration(
  groups: ExpirationGroup[],
  selectedContractId?: string
): string | null {
  const holding = (test: (q: OptionChainQuote) => boolean): ExpirationGroup | undefined =>
    groups.find((g) => g.contracts.some(test))
  const picked = selectedContractId
    ? holding((q) => q.contractId === selectedContractId)
    : undefined
  return (picked ?? holding((q) => q.greeks !== undefined) ?? groups[0])?.expiration ?? null
}

/** What picking `quote` writes into the leg; the fill defaults to the mid, half up to the cent. */
export function toContractSelection(quote: OptionChainQuote): ContractSelection {
  return {
    contractId: quote.contractId,
    strike: new Decimal(quote.strike).toFixed(CENTS),
    expiration: quote.expiration,
    fillPrice: new Decimal(quote.mid).toDecimalPlaces(CENTS, Decimal.ROUND_HALF_UP).toFixed(CENTS)
  }
}

/** `Sep 17 '27` — an expiration as the expiration buttons, ladder rows and step tabs name it. */
export const shortExpiration = (expiration: string): string =>
  format(parseISO(expiration), SHORT_EXPIRATION_FORMAT)

/** An expiration button's two lines: `Sep 17 '27` over `286 DTE`. */
export function expirationChipLabel(
  expiration: string,
  today: Date
): { date: string; dte: string } {
  return {
    date: shortExpiration(expiration),
    dte: `${dteOf(expiration, today)} DTE`
  }
}

const cents = (value: string): string => new Decimal(value).toFixed(CENTS)

/** A ladder row's four cells: `$90.00` · `0.78` · `21.00 × 21.60` · `21.30`; Δ reads `—`
 *  without Greeks. */
export function ladderCells(q: OptionChainQuote): {
  strike: string
  delta: string
  bidAsk: string
  mid: string
} {
  return {
    strike: fmtMoney(q.strike),
    delta: q.greeks ? new Decimal(q.greeks.delta).abs().toFixed(CENTS) : '—',
    bidAsk: `${cents(q.bid)} × ${cents(q.ask)}`,
    mid: cents(q.mid)
  }
}

/** A ladder row's accessible name: `Sep 17 '27 · $90.00 · Δ 0.78 · mid 21.30`. */
export function ladderRowLabel(q: OptionChainQuote): string {
  const { strike, delta, mid } = ladderCells(q)
  return `${shortExpiration(q.expiration)} · ${strike} · Δ ${delta} · mid ${mid}`
}
