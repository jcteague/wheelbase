// [US-113] The PMCC entry form's IV term-structure read: the short call's implied volatility
// against the LEAPS's, as a spread, a ratio and one SHAPE · STATUS read in US-114's tone
// vocabulary. Pure, and read-only: nothing here feeds validation or the recorded payload.
import Decimal from 'decimal.js'
import type { OptionChainQuote } from '../api/market-data'
import { fmtPct1 } from './format'
import type { ContextTone } from './ivr-context'
import type { ChainNotice } from './pmcc-entry'

/** A ratio above this reads FRONT RICH; 1.10 itself is FLAT. Fixed, not configurable. */
export const IV_RATIO_RICH_MIN = 1.1
/** A ratio below this reads FRONT THIN; 0.90 itself is FLAT. */
export const IV_RATIO_THIN_MAX = 0.9

/** The two quote fields the block reads. */
export type LegQuoteSlice = Pick<OptionChainQuote, 'impliedVolatility' | 'timestamp'>

/** One leg as the block sees it. A manual leg has no quote, by construction. */
export type TermLeg = { source: 'manual' } | { source: 'chain'; quote: LegQuoteSlice | undefined }

/** The quote state the pickers' notices imply. */
export type TermQuoteState = 'ok' | 'stale' | 'unavailable'

export type TermStructureInput = { short: TermLeg; leaps: TermLeg; quoteState: TermQuoteState }

type ReadTone = Exclude<ContextTone, 'muted'>

type ReadFields = { shape: string; status: string; tone: ReadTone; text: string }

type TermReadRow = { read: ReadFields; test: (ratio: Decimal) => boolean }

/** Ordered; first match wins, else `FLAT_ROW`. Tested on the unrounded ratio, so both edges
 *  are FLAT. */
const TERM_STRUCTURE_READS = [
  {
    read: {
      shape: 'BACKWARDATION',
      status: 'FRONT RICH',
      tone: 'green',
      text: "the short call is quoted at richer IV than the LEAPS — you are selling vol dearer than you are buying it, the diagonal's edge"
    },
    test: (ratio) => ratio.greaterThan(IV_RATIO_RICH_MIN)
  },
  {
    read: {
      shape: 'CONTANGO',
      status: 'FRONT THIN',
      tone: 'gold',
      text: 'the LEAPS is quoted at richer IV than the short call — you are buying vol dearer than you are selling it, and the LEAPS mark can bleed it'
    },
    test: (ratio) => ratio.lessThan(IV_RATIO_THIN_MAX)
  }
] as const satisfies readonly TermReadRow[]

/** Neither edge crossed: 0.90 ≤ ratio ≤ 1.10. */
const FLAT_ROW = {
  shape: 'FLAT',
  status: 'FLAT',
  tone: 'neutral',
  text: 'no IV edge between the legs — the entry stands on strike, DTE and debit-to-width'
} as const satisfies ReadFields

/** One row's fields, kept together: a read cannot pair one row's shape with another's tone. */
type ReadRow = (typeof TERM_STRUCTURE_READS)[number]['read'] | typeof FLAT_ROW
export type TermShape = ReadRow['shape']
export type TermStatus = ReadRow['status']

export type TermStructureReading =
  | ({ kind: 'read'; spread: string; ratio: string } & ReadRow)
  | { kind: 'withheld'; status: string; tone: 'muted'; text: string }

/** What the withheld rules judge, before either leg's IV is looked at. */
type WithheldInput = { quoteState: TermQuoteState; shortManual: boolean; leapsManual: boolean }

type WithheldRow = { status: string; text: string; test: (input: WithheldInput) => boolean }

const NA = 'n/a'

/** Ordered; first match wins. A missing IV is judged only after every row here. */
const WITHHELD: readonly WithheldRow[] = [
  {
    status: 'Quotes unavailable · —',
    text: 'no live quote to read IV from',
    test: (i) => i.quoteState === 'unavailable'
  },
  {
    status: 'Stale · —',
    text: 'a quote is stale — verify against a live quote before reading it',
    test: (i) => i.quoteState === 'stale'
  },
  {
    status: NA,
    text: "manual entry — no quote to read either call's IV",
    test: (i) => i.shortManual && i.leapsManual
  },
  {
    status: NA,
    text: "manual entry — no quote to read the short call's IV",
    test: (i) => i.shortManual
  },
  {
    status: NA,
    text: 'manual entry — no quote to read the LEAPS IV',
    test: (i) => i.leapsManual
  }
]

function notQuotedText(shortIv: Decimal | null, leapsIv: Decimal | null): string {
  if (shortIv === null && leapsIv === null) return 'IV not quoted for either call'
  return shortIv === null ? 'IV not quoted for the short call' : 'IV not quoted for the LEAPS'
}

const withheld = (status: string, text: string): TermStructureReading => ({
  kind: 'withheld',
  status,
  tone: 'muted',
  text
})

/** The leg's IV when it has a positive one; a manual leg, a missing quote, a missing IV and a
 *  zero IV are all "not quoted", so a ratio never divides by zero. */
function usableIv(leg: TermLeg): Decimal | null {
  const iv = leg.source === 'chain' ? leg.quote?.impliedVolatility : undefined
  if (iv === undefined) return null
  const value = new Decimal(iv)
  return value.greaterThan(0) ? value : null
}

/** `+6.0 pts`, `−6.0 pts` (U+2212), `+1.0 pt`, `0.0 pts`: signed and unit-matched after rounding. */
function formatSpread(points: Decimal): string {
  const rounded = points.toDecimalPlaces(1, Decimal.ROUND_HALF_UP)
  const sign = rounded.greaterThan(0) ? '+' : rounded.lessThan(0) ? '−' : ''
  const unit = rounded.abs().equals(1) ? 'pt' : 'pts'
  return `${sign}${rounded.abs().toFixed(1)} ${unit}`
}

export function readTermStructure({
  short,
  leaps,
  quoteState
}: TermStructureInput): TermStructureReading {
  const held = WITHHELD.find((row) =>
    row.test({
      quoteState,
      shortManual: short.source === 'manual',
      leapsManual: leaps.source === 'manual'
    })
  )
  if (held) return withheld(held.status, held.text)
  const shortIv = usableIv(short)
  const leapsIv = usableIv(leaps)
  if (shortIv === null || leapsIv === null) return withheld(NA, notQuotedText(shortIv, leapsIv))
  const ratio = shortIv.dividedBy(leapsIv)
  const row: ReadRow = TERM_STRUCTURE_READS.find((r) => r.test(ratio))?.read ?? FLAT_ROW
  return {
    kind: 'read',
    ...row,
    spread: formatSpread(shortIv.minus(leapsIv).times(100)),
    ratio: ratio.toFixed(2, Decimal.ROUND_HALF_UP)
  }
}

/** A selected contract reads its chain quote; a leg with no contract was entered by hand. */
export function termLegOf(
  contractId: string | undefined,
  quote: LegQuoteSlice | undefined
): TermLeg {
  return contractId ? { source: 'chain', quote } : { source: 'manual' }
}

/** Either leg's notice withholds the read: unavailable over stale; loading and empty do not. */
export function termQuoteState(notices: readonly ChainNotice[]): TermQuoteState {
  if (notices.includes('unavailable')) return 'unavailable'
  if (notices.includes('stale')) return 'stale'
  return 'ok'
}

/** A leg's usable IV as a percent, `28.0%`, or `—` (manual, absent, or non-positive). */
export function legIvText(leg: TermLeg): string {
  const iv = usableIv(leg)
  return iv === null ? '—' : fmtPct1(iv.times(100).toString())
}

/** `quoted 10:12 ET` for a chain leg with a quote; `null` otherwise. */
export function legQuotedText(leg: TermLeg): string | null {
  return leg.source === 'chain' && leg.quote ? `quoted ${quoteTimeEt(leg.quote.timestamp)}` : null
}

const ET_CLOCK = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23'
})

/** An instant as the New York wall-clock time, `10:12 ET`. */
export function quoteTimeEt(timestamp: string): string {
  return `${ET_CLOCK.format(new Date(timestamp))} ET`
}
