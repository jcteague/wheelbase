// [US-114] What the underlying's IV rank means for the short call — the one registry the
// PMCC Roll Short Call sheet reads, and the one US-112's card will read, so the two
// cannot disagree. Built to US-112's data-model §4 (short-call half); US-112 adds the
// LEAPS half when it lands.
//
// The withheld wording below (`Stale · —`, `Expired · —`, `Predates earnings · —`) is
// canonical: US-112 follows it rather than its own data-model's bare statuses.
import Decimal from 'decimal.js'
import type { IvRank, IvRankPair } from '../api/ivr'
import { isIsoDay } from '../../../main/core/trading-calendar'
import { isUsableIvrState, TIER_TITLE, tradingDaysLabel } from './ivr-tooltip'

/** A rank below this reads thin; 30 itself is fair. Epic 12's fixed default. */
export const IVR_THIN_BELOW = 30
/** A rank above this reads rich; 60 itself is fair. Epic 12's fixed default. */
export const IVR_RICH_ABOVE = 60

export type IvrZone = 'thin' | 'fair' | 'rich'

export function ivrZone(value: string): IvrZone {
  const rank = new Decimal(value)
  if (rank.lessThan(IVR_THIN_BELOW)) return 'thin'
  if (rank.greaterThan(IVR_RICH_ABOVE)) return 'rich'
  return 'fair'
}

export type ContextTone = 'green' | 'gold' | 'neutral' | 'muted'

export const CONTEXT_TONE_CLASS = {
  green: 'text-wb-green',
  gold: 'text-wb-gold',
  neutral: 'text-wb-text-secondary',
  muted: 'text-wb-text-muted'
} as const satisfies Record<ContextTone, string>

export type ShortCallContextInput = {
  ivr: IvRankPair
  /** Whether a short call is open. Always true in a roll sheet; US-112's card reads both. */
  hasShortCall: boolean
  /** Whether the next print falls inside the short-call window being judged. */
  earningsBeforeShortExpiry: boolean
  nextEarnings: string | null
}

/** A usable reading carries a zone and a non-muted tone; a withheld one carries neither —
 *  an unusable number gets no read word, so it cannot anchor a decision. */
export type ContextReading =
  | {
      kind: 'read'
      zone: IvrZone
      status: string
      tone: Exclude<ContextTone, 'muted'>
      text: string
    }
  | { kind: 'withheld'; title: string; status: string; tone: 'muted'; text: string }

type Withheld = Extract<ContextReading, { kind: 'withheld' }>
type Read = Extract<ContextReading, { kind: 'read' }>

function withheld(title: string, status: string, text: string): Withheld {
  return { kind: 'withheld', title, status, tone: 'muted', text }
}

type UnusableState = Exclude<IvRank['state'], 'fresh' | 'aging'>

/** Why an unusable tier cannot be decided on, in one line. */
const UNUSABLE_TEXT: Record<UnusableState, (reading: IvRank) => string> = {
  stale: (r) =>
    `${tradingDaysLabel(r.ageTradingDays)} old — collect a fresh reading before acting on it`,
  expired: (r) =>
    `last reading ${tradingDaysLabel(r.ageTradingDays)} ago — collection has been failing`,
  predates_earnings: () => 'observed before the last print — IV has re-priced since'
}

type RegistryInput = Omit<ShortCallContextInput, 'ivr'> & { zone: IvrZone }

type RegistryRow = {
  status: string
  tone: Read['tone']
  test: (input: RegistryInput) => boolean
  text: (input: RegistryInput) => string
}

/** Registry row 6: what every usable reading no earlier row claims reads as. */
const FAIR_ROW: RegistryRow = {
  status: 'FAIR',
  tone: 'neutral',
  test: () => true,
  text: () => 'premium is fair — run the usual cycle'
}

/** US-112's short-call registry, in order; the first row whose test holds wins, and
 *  `FAIR_ROW` closes it. */
const SHORT_CALL_CONTEXT: readonly RegistryRow[] = [
  {
    status: 'RICH · EVENT-DRIVEN',
    tone: 'gold',
    test: (i) => i.zone === 'rich' && i.earningsBeforeShortExpiry,
    text: (i) => `IV re-prices after the ${i.nextEarnings} print — don't anchor on it`
  },
  {
    status: 'RICH',
    tone: 'green',
    test: (i) => i.zone === 'rich' && i.hasShortCall,
    text: () => 'premium is rich — a roll up-and-out collects more than usual'
  },
  {
    status: 'RICH',
    tone: 'green',
    test: (i) => i.zone === 'rich',
    text: () => 'premium is rich — sell the next short call into it'
  },
  {
    status: 'THIN',
    tone: 'gold',
    test: (i) => i.zone === 'thin' && i.hasShortCall,
    text: () => 'premium is thin — the next cycle pays less; consider a longer DTE'
  },
  {
    status: 'THIN',
    tone: 'gold',
    test: (i) => i.zone === 'thin',
    text: () => 'premium is thin — wait, or go longer DTE, before selling the next short'
  },
  FAIR_ROW
]

function readZone(input: RegistryInput): Read {
  const row = SHORT_CALL_CONTEXT.find((r) => r.test(input)) ?? FAIR_ROW
  return {
    kind: 'read',
    zone: input.zone,
    status: row.status,
    tone: row.tone,
    text: row.text(input)
  }
}

/**
 * The short-call read of a reading. Anything the trader should not decide on is withheld
 * first — absence, then an unusable tier, then a usable reading with no rank (flat
 * 52-week window) — and only a usable rank reaches the registry.
 */
export function shortCallContext({ ivr, ...rest }: ShortCallContextInput): ContextReading {
  const { ivRank } = ivr
  if (ivRank === null) return withheld('n/a', 'n/a', 'no IV rank collected')
  if (!isUsableIvrState(ivRank.state)) {
    const title = TIER_TITLE[ivRank.state]
    return withheld(title, `${title} · —`, UNUSABLE_TEXT[ivRank.state](ivRank))
  }
  if (ivRank.value === null) return withheld('n/a', 'n/a', 'rank withheld — flat 52-week window')
  return readZone({ ...rest, zone: ivrZone(ivRank.value) })
}

/**
 * US-70's inclusive window on ISO days: a print on or before the expiration is inside it.
 * A string compare never builds a `Date`, so the answer cannot depend on the host zone; an
 * empty or partial expiration is not a window yet.
 */
export function earningsInsideWindow(nextEarnings: string | null, expiration: string): boolean {
  return nextEarnings !== null && isIsoDay(expiration) && nextEarnings <= expiration
}
