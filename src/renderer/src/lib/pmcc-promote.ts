// [US-122] The cross-page contract between the PMCC lens's Matching diagonal card and the PMCC
// entry form, plus the display decisions the promoted form makes.
//
// It sits beside US-68's `promote.ts` rather than inside it: the wheel codec and banner stay
// byte-for-byte unchanged, and this module reuses their threshold (`markMovedMaterially`) and
// override rule (`isPremiumOverridden`). I/O-free, like `promote.ts`: the payload travels on the
// hash query string (plans/us-122/contracts/pmcc-promote-navigation.md).
import { isAfter, isValid, parseISO } from 'date-fns'
import Decimal from 'decimal.js'
import { z } from 'zod'
import { shortExpiresBeforeLeaps, shortStrikeAboveLeaps } from '../../../main/core/pmcc-rules'
import { fmtMoneyGrouped } from '../../../shared/money-text'
import { buildOccSymbol } from '../../../shared/option-symbol'
import type { PmccScreenerCandidate } from '../api/pmcc-screener'
import type { MarketStatusDisplay } from '../components/MarketStatusPill'
import { isoDateSchema, positiveMoneySchema, tickerSchema } from '../schemas/common'
import { EMPTY_PMCC_DEFAULTS, type PmccEntryFormValues } from '../schemas/pmcc-entry'
import type { PmccLeg } from './pmcc-entry-steps'
import {
  instantSchema,
  isPremiumOverridden,
  markMovedMaterially,
  promotedThesisSchema,
  type FreshQuote,
  type PromoteBanner,
  type PromotedLegQuote
} from './promote'
import { fmtLongDate, fmtQuoteTime } from './screener-format'

type LegSource = Pick<PmccScreenerCandidate['long'], 'strike' | 'expiration' | 'mark'>

/** The screener fields a Review trade click carries. Narrower than `PmccScreenerCandidate` so
 *  the codec is testable from a literal. */
export type PmccPromoteSource = Pick<PmccScreenerCandidate, 'ticker' | 'timestamp'> & {
  long: LegSource
  short: LegSource
}

const CENTS = 2

const expirationSchema = isoDateSchema.refine((v) => isValid(parseISO(v)), 'Not a calendar day')

const pmccPromotedParamsSchema = z
  .object({
    ticker: tickerSchema,
    longStrike: positiveMoneySchema,
    longExpiration: expirationSchema,
    longMark: positiveMoneySchema,
    shortStrike: positiveMoneySchema,
    shortExpiration: expirationSchema,
    shortMark: positiveMoneySchema,
    quotedAt: instantSchema,
    thesis: promotedThesisSchema
  })
  .transform(({ ticker, quotedAt, thesis, ...p }) => ({
    ticker,
    long: { strike: p.longStrike, expiration: p.longExpiration, mark: p.longMark },
    short: { strike: p.shortStrike, expiration: p.shortExpiration, mark: p.shortMark },
    quotedAt,
    ...(thesis === undefined ? {} : { thesis })
  }))

/** The validated payload `NewPositionSheet` hands to `PmccEntryForm`. */
export type PmccPromotedCandidate = z.output<typeof pmccPromotedParamsSchema>

const PARAM_KEYS = Object.keys(pmccPromotedParamsSchema.in.shape) as Array<
  keyof z.input<typeof pmccPromotedParamsSchema>
>

/** A mark as a picked fill reads: 2 dp, half up (`toContractSelection`'s format). */
const cents = (value: Decimal.Value): string =>
  new Decimal(value).toDecimalPlaces(CENTS, Decimal.ROUND_HALF_UP).toFixed(CENTS)

/**
 * The navigation search string for a PMCC Review trade click — without its leading `?`.
 * Strikes are normalised like US-68's (`'42.0000'` → `'42'`); marks are 2 dp.
 */
export function buildPmccPromoteSearch(candidate: PmccPromoteSource, note?: string | null): string {
  const { long, short } = candidate
  const params = new URLSearchParams({
    promoted: '1',
    strategy: 'PMCC',
    ticker: candidate.ticker,
    longStrike: new Decimal(long.strike).toString(),
    longExpiration: long.expiration,
    longMark: cents(long.mark),
    shortStrike: new Decimal(short.strike).toString(),
    shortExpiration: short.expiration,
    shortMark: cents(short.mark),
    quotedAt: candidate.timestamp
  })
  const thesis = note?.trim()
  if (thesis) params.set('thesis', thesis)
  return params.toString()
}

/**
 * The promoted diagonal carried by a search string, or `null` when this is not a PMCC promote
 * or the payload could not be opened as one: a field missing or malformed, an expiration on or
 * before `today`, or a pair US-101 would reject (the short must expire before, and strike above,
 * the LEAPS). `null` opens the plain form.
 */
export function parsePmccPromotedParams(
  search: string,
  today: string
): PmccPromotedCandidate | null {
  const params = new URLSearchParams(search)
  if (params.get('promoted') !== '1' || params.get('strategy') !== 'PMCC') return null

  const parsed = pmccPromotedParamsSchema.safeParse(
    Object.fromEntries(PARAM_KEYS.map((key) => [key, params.get(key) ?? undefined]))
  )
  if (!parsed.success) return null
  const { long, short } = parsed.data
  const openable =
    isAfter(parseISO(short.expiration), parseISO(today)) &&
    isAfter(parseISO(long.expiration), parseISO(today)) &&
    shortExpiresBeforeLeaps(short.expiration, long.expiration) &&
    shortStrikeAboveLeaps(short.strike, long.strike)
  return openable ? parsed.data : null
}

/** The promoted leg's OCC call symbol — the `contractId` a ladder pick of it would set. */
export function promotedContractId(promoted: PmccPromotedCandidate, leg: PmccLeg): string {
  const { strike, expiration } = promoted[leg]
  return buildOccSymbol({ ticker: promoted.ticker, expiration, strike, instrumentType: 'CALL' })
}

/** The entry form's values for a promoted diagonal: both legs set as if picked from the ladder,
 *  the promoted marks as fills, one contract, and the thesis. Fees and fill dates stay US-129's. */
export function promotedPmccDefaults(
  promoted: PmccPromotedCandidate,
  today: string
): PmccEntryFormValues {
  const empty = EMPTY_PMCC_DEFAULTS(today)
  const leg = (role: PmccLeg): PmccEntryFormValues[PmccLeg] => ({
    ...empty[role],
    contractId: promotedContractId(promoted, role),
    strike: new Decimal(promoted[role].strike).toFixed(CENTS),
    expiration: promoted[role].expiration,
    fillPrice: promoted[role].mark
  })
  return {
    ...empty,
    ticker: promoted.ticker,
    contracts: '1',
    long: leg('long'),
    short: leg('short'),
    thesis: promoted.thesis ?? ''
  }
}

// ── The banner ─────────────────────────────────────────────────────────────────

const LEGS: readonly PmccLeg[] = ['long', 'short']

type NonEmpty<T> = readonly [T, ...T[]]

const isNonEmpty = <T>(items: readonly T[]): items is NonEmpty<T> => items.length > 0

type PromotedLeg = PmccPromotedCandidate['long']

/** One leg as the banner judges it. */
export type PmccBannerLeg = {
  promoted: PromotedLeg
  fresh: PromotedLegQuote
  /** The leg's fill field — free text, so it may not parse. */
  currentFill: string
  /** Still the promoted contract: a different pick, a hand entry or a new ticker ends it. */
  stillPromoted: boolean
}

export type PmccPromoteBannerInput = {
  ticker: string
  legs: Record<PmccLeg, PmccBannerLeg>
  marketDisplay: MarketStatusDisplay
  /** The screener's instant: what `offline`, `missing` and `stale` name, since they describe
   *  the pre-filled marks. */
  promotedQuotedAt: string
}

export type FreshDebit = { netDebit: string; percentOfWidth: string }

type LegContract = { leg: PmccLeg } & Pick<PromotedLeg, 'strike' | 'expiration'>
type LegMove = { leg: PmccLeg; promotedMark: string; freshMark: string }
type LegEdit = { leg: PmccLeg; enteredFill: string; promotedMark: string }
type LegFresh = { leg: PmccLeg; freshMark: string }

/** Exactly one banner state; a list-carrying state always names at least one leg. */
export type PmccPromoteBanner =
  | Extract<PromoteBanner, { kind: 'offline' }>
  | { kind: 'missing'; ticker: string; legs: NonEmpty<LegContract>; quotedAt: string }
  | Extract<PromoteBanner, { kind: 'stale' }>
  | { kind: 'moved'; legs: NonEmpty<LegMove>; freshDebit: FreshDebit | null }
  | { kind: 'edited'; legs: NonEmpty<LegEdit> }
  | { kind: 'match'; legs: NonEmpty<LegFresh> }
  | { kind: 'none' }

/** The diagonal's net debit at fresh marks, and its share of the promoted strike width, 2 dp. */
export function freshDebit(
  longMark: string,
  shortMark: string,
  longStrike: string,
  shortStrike: string
): FreshDebit {
  const net = new Decimal(longMark).minus(shortMark)
  const width = new Decimal(shortStrike).minus(longStrike)
  return { netDebit: cents(net), percentOfWidth: cents(net.div(width).times(100)) }
}

/** Each still-promoted leg with its landed fresh quote. */
function landedLegs(input: PmccPromoteBannerInput): Array<{ leg: PmccLeg; quote: FreshQuote }> {
  return LEGS.flatMap((leg) => {
    const { fresh, stillPromoted } = input.legs[leg]
    return stillPromoted && typeof fresh === 'object' ? [{ leg, quote: fresh }] : []
  })
}

/**
 * The single banner the promoted PMCC form shows, first match wins:
 * offline > missing > stale > moved > edited > match > none. Only legs still holding their
 * promoted contract take part; with none left there is nothing to reconcile. No state blocks
 * Record PMCC.
 */
export function derivePmccPromoteBanner(input: PmccPromoteBannerInput): PmccPromoteBanner {
  const { legs, marketDisplay, promotedQuotedAt: quotedAt } = input
  const active = LEGS.filter((leg) => legs[leg].stillPromoted)
  if (active.length === 0) return { kind: 'none' }

  if (active.some((leg) => legs[leg].fresh === 'failed')) return { kind: 'offline', quotedAt }

  const missing = active
    .filter((leg) => legs[leg].fresh === 'missing')
    .map((leg) => ({
      leg,
      strike: legs[leg].promoted.strike,
      expiration: legs[leg].promoted.expiration
    }))
  if (isNonEmpty(missing)) return { kind: 'missing', ticker: input.ticker, legs: missing, quotedAt }

  if (marketDisplay === 'CLOSED' || marketDisplay === 'EXT') {
    return { kind: 'stale', quotedAt, session: marketDisplay }
  }

  const landed = landedLegs(input)
  const moved = landed
    .filter(({ leg, quote }) => markMovedMaterially(legs[leg].promoted.mark, quote.mark))
    .map(({ leg, quote }) => ({
      leg,
      promotedMark: legs[leg].promoted.mark,
      freshMark: quote.mark
    }))
  if (isNonEmpty(moved)) {
    const [long, short] = landed
    return {
      kind: 'moved',
      legs: moved,
      // The net debit describes the promoted pair, so only while both legs are still it.
      freshDebit:
        long && short
          ? freshDebit(
              long.quote.mark,
              short.quote.mark,
              legs.long.promoted.strike,
              legs.short.promoted.strike
            )
          : null
    }
  }

  // The banner carries the fill as parsed (trimmed), not the raw text: a fill padded with
  // spaces is a valid entry, and the copy's money formatter cannot read it raw.
  const edited = active
    .filter((leg) => isPremiumOverridden(legs[leg].currentFill, legs[leg].promoted.mark))
    .map((leg) => ({
      leg,
      enteredFill: legs[leg].currentFill.trim(),
      promotedMark: legs[leg].promoted.mark
    }))
  if (isNonEmpty(edited)) return { kind: 'edited', legs: edited }

  const matched = landed.map(({ leg, quote }) => ({ leg, freshMark: quote.mark }))
  if (isNonEmpty(matched) && matched.length === active.length) {
    return { kind: 'match', legs: matched }
  }
  return { kind: 'none' }
}

/** The provenance strip's instant: the newest fresh quote that landed for a still-promoted
 *  leg, else the screener's. */
export function pmccProvenanceInstant(input: PmccPromoteBannerInput): string {
  return landedLegs(input)
    .map(({ quote }) => quote.timestamp)
    .reduce(
      (newest, timestamp) =>
        parseISO(timestamp).getTime() > parseISO(newest).getTime() ? timestamp : newest,
      input.promotedQuotedAt
    )
}

/** How each leg is named: in full where a contract or a move is described, short where the
 *  copy lists prices side by side (the AC's own wording). */
const LEG_NAME: Record<PmccLeg, { full: string; brief: string }> = {
  long: { full: 'LEAPS', brief: 'LEAPS' },
  short: { full: 'short call', brief: 'short' }
}

const money = fmtMoneyGrouped

const contractText = ({ leg, strike, expiration }: LegContract): string =>
  `${money(strike)} ${LEG_NAME[leg].full} expiring ${fmtLongDate(expiration)}`

/**
 * The trader-facing copy for each banner state, in one place — the component and e2e tests
 * assert these same strings. `null` when there is nothing to say.
 */
export function pmccPromoteBannerMessage(banner: PmccPromoteBanner): string | null {
  switch (banner.kind) {
    case 'offline':
      return `Couldn't refresh quotes — showing screener snapshot from ${fmtQuoteTime(banner.quotedAt)}. Verify before recording.`
    case 'missing': {
      const one = banner.legs.length === 1
      const snapshot = `pre-filled from the ${fmtQuoteTime(banner.quotedAt)} screener snapshot.`
      return `The ${banner.legs.map(contractText).join(' and the ')} ${one ? 'is' : 'are'} no longer in ${banner.ticker}'s chain — ${snapshot} ${one ? 'Choose a contract or enter your fill manually.' : 'Choose contracts or enter your fills manually.'}`
    }
    case 'stale':
      return banner.session === 'CLOSED'
        ? `Market closed — the pre-filled marks are stale after-hours snapshots (quoted ${fmtQuoteTime(banner.quotedAt)}). Verify before recording.`
        : `Extended hours — options aren't trading, so the pre-filled marks are stale snapshots (quoted ${fmtQuoteTime(banner.quotedAt)}). Verify before recording.`
    case 'moved': {
      const moves = banner.legs
        .map(
          ({ leg, promotedMark, freshMark }) =>
            `${LEG_NAME[leg].full} quoted ${money(promotedMark)} → now ${money(freshMark)}`
        )
        .join(' · ')
      const debit = banner.freshDebit
      return debit
        ? `Price moved: ${moves} — net debit at fresh marks ${money(debit.netDebit)} (${debit.percentOfWidth}% of width). Review before submitting.`
        : `Price moved: ${moves}. Review before submitting.`
    }
    case 'edited':
      return `Recording your entered prices, not the screener snapshot (${banner.legs
        .map(
          ({ leg, enteredFill, promotedMark }) =>
            `${LEG_NAME[leg].brief} ${money(enteredFill)} vs ${money(promotedMark)}`
        )
        .join(' · ')}).`
    case 'match':
      return `Fresh quotes ${banner.legs
        .map(({ leg, freshMark }) => `${LEG_NAME[leg].brief} ${money(freshMark)}`)
        .join(' · ')} — no material move from the promoted marks.`
    case 'none':
      return null
  }
}
