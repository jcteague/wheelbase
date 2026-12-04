// [US-120] What the Close Position sheet renders: the `Your LEAPS` card, the `This position`
// card, the Result preview and the success state (plans/us-120/data-model.md § 6). Pure, no React.
// Every P&L figure is `settlePmccClose`'s; the ledger and timeline figures are read, not recomputed.
import { differenceInCalendarDays, parseISO } from 'date-fns'
import Decimal from 'decimal.js'
import {
  settlePmccClose,
  sharesFromContracts,
  type PmccLedgerResult
} from '../../../main/core/costbasis'
import { toFiniteDecimal } from '../../../main/core/finite-decimal'
import { shortExtrinsic } from '../../../main/core/pmcc-card'
import type { PmccTimeline, PmccTimelineSummary } from '../../../main/core/pmcc-timeline-types'
import type { LegDetail } from '../api/positions'
import type { OptionSnapshot } from '../api/market-data'
import { parseInputDecimal, parsePositiveInputDecimal } from './decimal-input'
import { fmtCount, fmtMoneyGrouped, fmtPct1 } from './format'
import { minusMoneyGrouped, signedMoneyGrouped } from './money-format'
import { usableSnapshot } from './option-mark'

const NONE = '—'

/** Calendar days from `from` to `to`, both `yyyy-MM-dd`. */
function daysBetween(from: string, to: string): number {
  return differenceInCalendarDays(parseISO(to), parseISO(from))
}

/** A ledger percent to one decimal (`62.2%`), `—` when the ledger has none. */
function recoveredText(percent: string | null): string {
  return percent === null ? NONE : fmtPct1(percent)
}

function toneOf(finalPnl: string): 'gain' | 'loss' {
  return new Decimal(finalPnl).lt(0) ? 'loss' : 'gain'
}

export type ClosePmccLeapsCard = {
  strike: string
  expires: string
  bought: string
  contracts: number
  leapsCost: string
  mid: string
  saleHint: string
  delta: string
  intrinsicExtrinsic: string
}

export type ClosePmccPositionCard = {
  line: string
  costBasis: string
  effectiveShareCost: string
}

/** `null` until a positive sale price is typed. */
export type ClosePmccResultView = {
  cashLine: string
  proceedsLabel: string
  proceeds: string
  fees: string
  costBasis: string
  finalPnl: string
  tone: 'gain' | 'loss'
  percentOfBasis: string | null
  reconciliation: string
  lossNote: string | null
} | null

export type ClosePmccSuccessView = {
  finalPnl: string
  tone: 'gain' | 'loss'
  summary: string
  detail: string
}

/** The held LEAPS as positions:get returns it in `pmccOpenLegs.long`. */
export type ClosePmccLeaps = Pick<
  LegDetail,
  'strike' | 'expiration' | 'contracts' | 'fillDate' | 'premiumPerContract'
>

/** The part of `pmccTimeline` the cards read: when the position started and its cycle count. */
export type ClosePmccTimeline = Pick<PmccTimeline, 'start'> & {
  summary: Pick<PmccTimelineSummary, 'cycleCount'>
}

export interface ClosePmccLeapsCardInput {
  leaps: ClosePmccLeaps
  ledger: Pick<PmccLedgerResult, 'leapsCostPerShare'>
  /** The LEAPS' option snapshot, as looked up by its OCC symbol; unusable ones read as none. */
  snapshot: OptionSnapshot | undefined
  /** The underlying's last price; null without a quote. */
  underlyingPrice: string | null
  /** The valuation day (`yyyy-MM-dd`) the DTE is counted from. */
  today: string
}

/** `$18.10 · $6.00`, `—` without a usable quote or a stock price. Intrinsic is the mid less
 *  `shortExtrinsic`'s extrinsic, so the two always sum to the mid. */
function intrinsicExtrinsicText(
  quote: OptionSnapshot | null,
  underlyingPrice: string | null,
  strike: string
): string {
  if (quote === null) return NONE
  const extrinsic = shortExtrinsic({ mid: quote.mid, price: underlyingPrice, strike })
  if (extrinsic === null) return NONE
  const intrinsic = new Decimal(quote.mid).minus(extrinsic).toString()
  return `${fmtMoneyGrouped(intrinsic)} · ${minusMoneyGrouped(extrinsic)}`
}

/** Δ to two places; `—` without greeks or when the provider's delta is not a finite number. */
function deltaText(delta: string | undefined): string {
  const parsed = delta === undefined ? null : toFiniteDecimal(delta)
  return parsed === null ? NONE : parsed.toFixed(2, Decimal.ROUND_HALF_UP)
}

export function closePmccLeapsCard({
  leaps,
  ledger,
  snapshot,
  underlyingPrice,
  today
}: ClosePmccLeapsCardInput): ClosePmccLeapsCard {
  const quote = usableSnapshot(snapshot)
  const delta = quote?.greeks?.delta
  const bid = quote && fmtMoneyGrouped(quote.bid)
  const ask = quote && fmtMoneyGrouped(quote.ask)
  return {
    strike: fmtMoneyGrouped(leaps.strike),
    expires: `${leaps.expiration} · ${daysBetween(today, leaps.expiration)} DTE`,
    bought: `${leaps.fillDate} at ${fmtMoneyGrouped(leaps.premiumPerContract)}`,
    contracts: leaps.contracts,
    leapsCost: `${minusMoneyGrouped(ledger.leapsCostPerShare)} / share`,
    mid: quote ? `${fmtMoneyGrouped(quote.mid)} (${bid} × ${ask})` : NONE,
    saleHint: quote ? `defaults to the mid · bid ${bid} · ask ${ask}` : 'no quote — type your fill',
    delta: deltaText(delta),
    intrinsicExtrinsic: intrinsicExtrinsicText(quote, underlyingPrice, leaps.strike)
  }
}

export interface ClosePmccPositionCardInput {
  ledger: PmccLedgerResult
  timeline: ClosePmccTimeline
}

export function closePmccPositionCard({
  ledger,
  timeline
}: ClosePmccPositionCardInput): ClosePmccPositionCard {
  const { cycleCount } = timeline.summary
  const held = `held since ${timeline.start}`
  const line =
    cycleCount === 0
      ? `0 cycles · no short call was ever sold · ${held}`
      : `${fmtCount(cycleCount, 'cycle')} · ${minusMoneyGrouped(ledger.shortCreditsPerShare)} / share credits realized · ${recoveredText(ledger.premiumRecoveredPercent)} of LEAPS cost recovered · ${held}`
  return {
    line,
    costBasis: `${minusMoneyGrouped(ledger.basisPerShare)} / share (${minusMoneyGrouped(ledger.basisTotal)})`,
    effectiveShareCost:
      ledger.effectiveShareCost === null ? NONE : minusMoneyGrouped(ledger.effectiveShareCost)
  }
}

export interface ClosePmccResultInput {
  /** The form's free text. */
  draft: { salePricePerShare: string; fees: string }
  /** The held LEAPS' contracts. */
  contracts: number
  ledger: PmccLedgerResult
}

/** `+183.5% of basis` / `−24.7% of basis`. */
function percentOfBasisText(percent: string | null): string | null {
  if (percent === null) return null
  const value = new Decimal(percent)
  return `${value.lt(0) ? '−' : '+'}${fmtPct1(value.abs().toString())} of basis`
}

/**
 * The gold note under a losing close. Shown only when the sale itself is below the LEAPS cost
 * and the net short-call credits fall short of that gap: a loss from fees alone, one with no
 * credits to recover it, or one whose credits cover the gap has nothing for the note to say
 * (research Open Question 7). Every figure is per share and free of fees.
 */
function lossNoteText(
  sale: Decimal,
  finalPnl: string,
  ledger: Pick<PmccLedgerResult, 'leapsCostPerShare' | 'shortCreditsPerShare'>
): string | null {
  const leapsCost = new Decimal(ledger.leapsCostPerShare)
  const credits = new Decimal(ledger.shortCreditsPerShare)
  const below = leapsCost.minus(sale)
  const unrecovered = below.minus(credits)
  if (!new Decimal(finalPnl).lt(0) || !below.gt(0) || !credits.gt(0) || !unrecovered.gt(0)) {
    return null
  }
  return `The LEAPS is being sold ${fmtMoneyGrouped(below.toString())} / share below its cost to date; short-call credits of ${fmtMoneyGrouped(ledger.shortCreditsPerShare)} recover all but ${fmtMoneyGrouped(unrecovered.toString())}`
}

export function closePmccResult({
  draft,
  contracts,
  ledger
}: ClosePmccResultInput): ClosePmccResultView {
  const sale = parsePositiveInputDecimal(draft.salePricePerShare)
  // Empty fees are $0.00, as the payload sends them.
  const fees = parseInputDecimal(draft.fees === '' ? '0' : draft.fees)
  // `settlePmccClose` throws on a non-finite input, so only a decided draft reaches it.
  if (sale === null || fees === null || fees.isNegative()) return null
  const settlement = settlePmccClose({
    salePricePerShare: sale.toString(),
    contracts,
    fees: fees.toString(),
    basisTotal: ledger.basisTotal
  })
  const shares = sharesFromContracts(contracts)
  const feesText = fmtMoneyGrouped(fees.toString())
  return {
    cashLine: `Proceeds ${minusMoneyGrouped(settlement.proceeds)} · fees ${feesText} · cost basis ${minusMoneyGrouped(ledger.basisTotal)}`,
    proceedsLabel: `Proceeds · ${fmtMoneyGrouped(sale.toString())} × ${shares} sh`,
    proceeds: signedMoneyGrouped(settlement.proceeds),
    // Always a deduction, so `−$0.00` keeps its minus.
    fees: `−${feesText}`,
    costBasis: signedMoneyGrouped(new Decimal(ledger.basisTotal).negated().toString()),
    finalPnl: signedMoneyGrouped(settlement.finalPnl),
    tone: toneOf(settlement.finalPnl),
    percentOfBasis: percentOfBasisText(settlement.percentOfBasis),
    reconciliation: `LEAPS cost ${minusMoneyGrouped(ledger.leapsCostPerShare)} − credits ${minusMoneyGrouped(ledger.shortCreditsPerShare)} = cost basis ${minusMoneyGrouped(ledger.basisPerShare)} / share · matches the Cost basis drawer`,
    lossNote: lossNoteText(sale, settlement.finalPnl, ledger)
  }
}

export interface ClosePmccSuccessInput {
  ticker: string
  leaps: Pick<LegDetail, 'strike' | 'expiration'>
  /** The terminal leg's sale price per share, 4 dp. */
  salePricePerShare: string
  fillDate: string
  /** The terminal snapshot's final P&L, 4 dp. */
  finalPnl: string
  ledger: Pick<PmccLedgerResult, 'basisPerShare' | 'premiumRecoveredPercent'>
  timeline: ClosePmccTimeline
}

export function closePmccSuccess({
  ticker,
  leaps,
  salePricePerShare,
  fillDate,
  finalPnl,
  ledger,
  timeline
}: ClosePmccSuccessInput): ClosePmccSuccessView {
  const held = fmtCount(daysBetween(timeline.start, fillDate), 'day')
  const cycles = fmtCount(timeline.summary.cycleCount, 'cycle')
  return {
    finalPnl: signedMoneyGrouped(finalPnl),
    tone: toneOf(finalPnl),
    summary: `held ${held} · ${cycles} · ${recoveredText(ledger.premiumRecoveredPercent)} of LEAPS cost recovered by credits`,
    detail: `${ticker} ${fmtMoneyGrouped(leaps.strike)} LEAPS · ${leaps.expiration} sold to close at ${fmtMoneyGrouped(salePricePerShare)} on ${fillDate} · cost basis ${minusMoneyGrouped(ledger.basisPerShare)} / share unchanged`
  }
}
