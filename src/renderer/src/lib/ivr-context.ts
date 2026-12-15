// [US-114] What the underlying's IV rank means for the short call — the one registry the
// PMCC Roll Short Call sheet reads and the PMCC card reads, so the two cannot disagree.
// [US-112] The LEAPS half: the same number read for the leg bought, in the opposite direction.
// Both resolvers share one withheld path, so an unusable reading reads the same in both cells.
//
// The withheld wording below (`Stale · —`, `Expired · —`, `Predates earnings · —`) is
// canonical.
import Decimal from 'decimal.js'
import type { IvRank, IvRankPair } from '../api/ivr'
import { PMCC_LEAPS_ROLL_WINDOW_MAX_DTE } from '../../../main/core/alerts'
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

export type LeapsContextInput = {
  ivr: IvRankPair
  /** The card's ◆ — US-107's 60-day LEAPS roll window. */
  leapsInRollWindow: boolean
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

type RegistryRow<I> = {
  status: string
  tone: Read['tone']
  test: (input: I) => boolean
  text: (input: I) => string
}

/** An ordered registry: the first row whose test holds wins, and `otherwise` (FAIR) reads every
 *  usable reading no row claims. */
type Registry<I> = {
  rows: readonly RegistryRow<I>[]
  otherwise: Omit<RegistryRow<I>, 'test'>
}

type ShortRegistryInput = Omit<ShortCallContextInput, 'ivr'> & { zone: IvrZone }
type LeapsRegistryInput = Omit<LeapsContextInput, 'ivr'> & { zone: IvrZone }

/** The short-call registry. */
const SHORT_CALL_CONTEXT: Registry<ShortRegistryInput> = {
  rows: [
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
    }
  ],
  otherwise: {
    status: 'FAIR',
    tone: 'neutral',
    text: () => 'premium is fair — run the usual cycle'
  }
}

/** [US-112] The LEAPS registry. Inside the roll window DTE dominates, so the window sharpens a
 *  rich or thin read but leaves fair alone. */
const LEAPS_CONTEXT: Registry<LeapsRegistryInput> = {
  rows: [
    {
      status: 'PRICEY · WINDOW OPEN',
      tone: 'gold',
      test: (i) => i.zone === 'rich' && i.leapsInRollWindow,
      text: () => 'the window beats IV — roll on DTE, not on price'
    },
    {
      status: 'PRICEY TO ROLL',
      tone: 'gold',
      test: (i) => i.zone === 'rich',
      text: () => 'IV inflates the LEAPS mark and any roll — some of this P&L is vega'
    },
    {
      status: 'ROLL NOW',
      tone: 'green',
      test: (i) => i.zone === 'thin' && i.leapsInRollWindow,
      text: () =>
        `cheap time inside the ${PMCC_LEAPS_ROLL_WINDOW_MAX_DTE}-day window — a roll locks in low IV`
    },
    {
      status: 'CHEAP TO ROLL',
      tone: 'green',
      test: (i) => i.zone === 'thin',
      text: () => 'extending the LEAPS is cheap while IV is low'
    }
  ],
  otherwise: { status: 'FAIR', tone: 'neutral', text: () => 'no IV edge either way on the LEAPS' }
}

/** The read of a usable zone: the first row of `registry` that claims `input`, else FAIR. */
function readZone<I extends { zone: IvrZone }>({ rows, otherwise }: Registry<I>, input: I): Read {
  const row = rows.find((r) => r.test(input)) ?? otherwise
  return {
    kind: 'read',
    zone: input.zone,
    status: row.status,
    tone: row.tone,
    text: row.text(input)
  }
}

/**
 * The reading's zone, or why it is withheld. Anything the trader should not decide on is
 * withheld first — absence, then an unusable tier, then a usable reading with no rank (flat
 * 52-week window) — and only a usable rank yields a zone. Both resolvers go through here.
 */
function withheldOrZone({ ivRank }: IvRankPair): Withheld | IvrZone {
  if (ivRank === null) return withheld('n/a', 'n/a', 'no IV rank collected')
  if (!isUsableIvrState(ivRank.state)) {
    const title = TIER_TITLE[ivRank.state]
    return withheld(title, `${title} · —`, UNUSABLE_TEXT[ivRank.state](ivRank))
  }
  if (ivRank.value === null) return withheld('n/a', 'n/a', 'rank withheld — flat 52-week window')
  return ivrZone(ivRank.value)
}

/** The short-call read of a reading: what it means for the leg sold. */
export function shortCallContext({ ivr, ...rest }: ShortCallContextInput): ContextReading {
  const zone = withheldOrZone(ivr)
  return typeof zone === 'string' ? readZone(SHORT_CALL_CONTEXT, { ...rest, zone }) : zone
}

/** [US-112] The LEAPS read of the same reading: what it means for the leg bought. */
export function leapsContext({ ivr, ...rest }: LeapsContextInput): ContextReading {
  const zone = withheldOrZone(ivr)
  return typeof zone === 'string' ? readZone(LEAPS_CONTEXT, { ...rest, zone }) : zone
}

/**
 * US-70's inclusive window on ISO days: a print on or before the expiration is inside it.
 * A string compare never builds a `Date`, so the answer cannot depend on the host zone; an
 * empty or partial expiration is not a window yet.
 */
export function earningsInsideWindow(nextEarnings: string | null, expiration: string): boolean {
  return nextEarnings !== null && isIsoDay(expiration) && nextEarnings <= expiration
}
