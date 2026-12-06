// [US-111] What the Record Assignment sheet renders: the assigned short call, the LEAPS, the
// three settlements and the live Result card (plans/us-111/data-model.md § 6). Pure, no React.
// Every figure is `settlePmccAssignment`'s, `extendCycleNet`'s or `projectPmccLedger`'s; the
// option states read `pmccAssignmentIssues`. Signs use the app's U+2212 minus.
import Decimal from 'decimal.js'
import {
  projectPmccLedger,
  settlePmccAssignment,
  sharesFromContracts,
  type LeapsMark,
  type PmccAssignmentSettlementResult,
  type PmccLedgerWithStrike
} from '../../../main/core/costbasis'
import { daysBetween } from '../../../main/core/dte'
import { shortExtrinsic } from '../../../main/core/pmcc-card'
import { cycleDaysHeld, extendCycleNet } from '../../../main/core/pmcc-cycle'
import {
  PMCC_ASSIGNMENT_READS,
  pmccAssignmentIssues,
  type PmccAssignedShortTerms
} from '../../../main/core/pmcc-rules'
import type { PmccCycleCommon } from '../../../main/core/pmcc-timeline-types'
import type { PmccAssignmentSettlement } from '../../../main/schemas'
import { money4 } from '../../../shared/decimal-text'
import type { OptionSnapshot } from '../api/market-data'
import type { AssignPmccFormValues } from '../schemas/assign-pmcc-short'
import { decidedDate } from '../schemas/common'
import { parseInputDecimal, parsePositiveInputDecimal } from './decimal-input'
import { fmtCount, fmtMoneyGrouped } from './format'
import { minusMoneyGrouped, signedMoneyGrouped } from './money-format'
import { usableSnapshot } from './option-mark'
import { basisAfterLine } from './pmcc-retire-copy'
import { signedPerShareAndTotal } from './pmcc-timeline-display'

const NONE = '—'
const EXERCISE_BLOCKED_NOTE = 'not available for these contracts'

/** What the sheet opens on, captured when it opens so the success view outlives the refetch. */
export interface PmccAssignmentContext {
  positionId: string
  ticker: string
  /** The short being assigned, with the price it was sold at. */
  openShort: PmccAssignedShortTerms & { pricePerShare: string }
  leaps: { strike: string; expiration: string; contracts: number }
  ledger: PmccLedgerWithStrike
  /** The timeline's cycle holding the short (`findOpenCycle`); null when none does. */
  openCycle: Pick<PmccCycleCommon, 'number' | 'openedOn' | 'netPerShare' | 'netTotal'> | null
  lastTradeDate: string
  /** The Eastern valuation day: the DTE is counted from it and the rules judge against it. */
  today: string
}

/** The form's free text the Result card reads. */
export type AssignmentDraft = Pick<
  AssignPmccFormValues,
  'settlement' | 'salePricePerShare' | 'sharePricePerShare' | 'leapsFees' | 'shareFees'
>

export interface AssignedShortCard {
  title: string
  stats: Record<'Strike' | 'Expiration' | 'Sold' | 'Contracts' | 'Held', string>
  deliveryLine: string
}

export interface AssignmentLeapsCard {
  stats: Record<'Strike' | 'Expiration' | 'Contracts' | 'Mid', string>
  /** `intrinsic $36.40 · extrinsic $0.80`; null without a LEAPS quote and a stock price. */
  valueLine: string | null
}

export interface SettlementOptionView {
  settlement: PmccAssignmentSettlement
  label: string
  note: string
  disabledReason: string | null
}

export type AssignmentTone = 'gain' | 'loss' | 'even'

/** One shape per settlement family; null while a required price is undecided. */
export type AssignmentResultView =
  | {
      kind: 'CLOSING'
      cashLine: string
      realizedLine: string
      realizedTone: AssignmentTone
      forfeitNote: string | null
      belowCostNote: string | null
    }
  | {
      kind: 'COVER'
      cashLine: string
      cycleNetLine: string
      cycleNetTone: AssignmentTone
      basisAfterLine: string
    }
  | null

const SETTLEMENT_LABEL = {
  EXERCISE: 'Exercise the LEAPS',
  SELL_AND_COVER: 'Sell the LEAPS and buy shares to deliver',
  COVER_AND_KEEP: 'Buy shares to deliver, keep the LEAPS'
} as const satisfies Record<PmccAssignmentSettlement, string>

const SETTLEMENT_ORDER = [
  'EXERCISE',
  'SELL_AND_COVER',
  'COVER_AND_KEEP'
] as const satisfies readonly PmccAssignmentSettlement[]

const POSITION_CLOSES = 'position closes'

function toneOf(value: string): AssignmentTone {
  const amount = new Decimal(value)
  if (amount.isZero()) return 'even'
  return amount.isNegative() ? 'loss' : 'gain'
}

/** `100 shares` — the shares the assigned short delivers. */
const sharesText = (ctx: PmccAssignmentContext): string =>
  `${sharesFromContracts(ctx.openShort.contracts)} shares`

/** The ` · fees −$1.65` part of a cash line; nothing when the fees are zero. */
const feesPart = (fees: string): string =>
  new Decimal(fees).isZero() ? '' : ` · fees −${fmtMoneyGrouped(fees)}`

export function assignedShortCard(
  ctx: PmccAssignmentContext,
  assignmentDate: string
): AssignedShortCard {
  const { strike, expiration, fillDate, contracts, pricePerShare } = ctx.openShort
  const assignedOn = decidedDate(assignmentDate)
  const deliveryCash = new Decimal(strike).times(sharesFromContracts(contracts)).toString()
  return {
    title: `${ctx.ticker} ${fmtMoneyGrouped(strike)} call · assigned`,
    stats: {
      Strike: fmtMoneyGrouped(strike),
      Expiration: expiration,
      Sold: `${fillDate} at ${fmtMoneyGrouped(pricePerShare)}`,
      Contracts: String(contracts),
      Held: assignedOn === undefined ? NONE : fmtCount(cycleDaysHeld(fillDate, assignedOn), 'day')
    },
    deliveryLine: `${sharesText(ctx)} delivered at ${fmtMoneyGrouped(strike)} = ${fmtMoneyGrouped(deliveryCash)} received`
  }
}

/** The LEAPS mark the settlement engine names the extrinsic from; null without a usable LEAPS
 *  quote or a stock price. */
export function leapsMarkOf(
  snapshot: OptionSnapshot | undefined,
  underlyingPrice: string | null
): LeapsMark | null {
  const quote = usableSnapshot(snapshot)
  return quote === null || underlyingPrice === null
    ? null
    : { midPerShare: quote.mid, underlyingPrice }
}

/** `intrinsic $36.40 · extrinsic $0.80`: intrinsic is the mid less `shortExtrinsic`'s extrinsic,
 *  so the two always sum to the mid. */
function valueLineOf(mark: LeapsMark | null, strike: string): string | null {
  if (mark === null) return null
  const extrinsic = shortExtrinsic({ mid: mark.midPerShare, price: mark.underlyingPrice, strike })
  if (extrinsic === null) return null
  const intrinsic = new Decimal(mark.midPerShare).minus(extrinsic).toString()
  return `intrinsic ${fmtMoneyGrouped(intrinsic)} · extrinsic ${minusMoneyGrouped(extrinsic)}`
}

export function assignmentLeapsCard(
  ctx: PmccAssignmentContext,
  snapshot: OptionSnapshot | undefined,
  underlyingPrice: string | null
): AssignmentLeapsCard {
  const { strike, expiration, contracts } = ctx.leaps
  const quote = usableSnapshot(snapshot)
  return {
    stats: {
      Strike: fmtMoneyGrouped(strike),
      Expiration: `${expiration} · ${daysBetween(ctx.today, expiration)} DTE`,
      Contracts: String(contracts),
      Mid:
        quote === null
          ? NONE
          : `${fmtMoneyGrouped(quote.mid)} (${fmtMoneyGrouped(quote.bid)} × ${fmtMoneyGrouped(quote.ask)})`
    },
    valueLine: valueLineOf(leapsMarkOf(snapshot, underlyingPrice), strike)
  }
}

/** The extrinsic an exercise would forfeit at the quote, in dollars; null with no mark, or when
 *  the LEAPS cannot deliver every assigned share and so no exercise can be priced. */
function quotedExtrinsic(ctx: PmccAssignmentContext, mark: LeapsMark | null): string | null {
  if (settlementBlocker(ctx, 'EXERCISE') !== null) return null
  return settlePmccAssignment({
    settlement: 'EXERCISE',
    shortStrike: ctx.openShort.strike,
    shortContracts: ctx.openShort.contracts,
    leapsStrike: ctx.leaps.strike,
    fees: '0',
    basisTotal: ctx.ledger.basisTotal,
    leapsMark: mark
  }).extrinsicForfeited
}

const isPositive = (amount: string | null): amount is string =>
  amount !== null && new Decimal(amount).gt(0)

/** The contract rule that rules a settlement out (the exercise's LEAPS / short mismatch), judged
 *  on today's dates: the rule reads only the contracts, never a date. */
function settlementBlocker(
  ctx: PmccAssignmentContext,
  settlement: PmccAssignmentSettlement
): string | null {
  const issue = pmccAssignmentIssues({
    settlement,
    openShort: ctx.openShort,
    leapsContracts: ctx.leaps.contracts,
    lastTradeDate: ctx.lastTradeDate,
    today: ctx.today,
    assignmentDate: ctx.today,
    settlementDate: ctx.today
  }).find(({ field }) => field === 'settlement')
  return issue?.message ?? null
}

function exerciseNote(ctx: PmccAssignmentContext, mark: LeapsMark | null): string {
  if (settlementBlocker(ctx, 'EXERCISE') !== null) return EXERCISE_BLOCKED_NOTE
  const extrinsic = quotedExtrinsic(ctx, mark)
  const forfeits =
    extrinsic === null
      ? 'extrinsic unknown (no LEAPS quote)'
      : `forfeits ${minusMoneyGrouped(extrinsic)} extrinsic`
  return `${forfeits} · ${POSITION_CLOSES}`
}

export function settlementOptions(
  ctx: PmccAssignmentContext,
  mark: LeapsMark | null
): SettlementOptionView[] {
  const note = {
    EXERCISE: exerciseNote(ctx, mark),
    SELL_AND_COVER: `captures the extrinsic · ${POSITION_CLOSES}`,
    COVER_AND_KEEP: 'cycle nets a loss · position continues LEAPS-only'
  } satisfies Record<PmccAssignmentSettlement, string>
  return SETTLEMENT_ORDER.map((settlement) => ({
    settlement,
    label: SETTLEMENT_LABEL[settlement],
    note: note[settlement],
    disabledReason: settlementBlocker(ctx, settlement)
  }))
}

/** Sell and cover when the quote shows extrinsic to capture; otherwise exercise when the LEAPS
 *  can deliver; otherwise sell and cover. */
export function preselectedSettlement(
  ctx: PmccAssignmentContext,
  mark: LeapsMark | null
): PmccAssignmentSettlement {
  if (isPositive(quotedExtrinsic(ctx, mark))) return 'SELL_AND_COVER'
  return settlementBlocker(ctx, 'EXERCISE') === null ? 'EXERCISE' : 'SELL_AND_COVER'
}

/** The note under a preselected sell and cover; null when the quote shows no extrinsic. */
export function sellAndCoverNote(
  ctx: PmccAssignmentContext,
  mark: LeapsMark | null
): string | null {
  const extrinsic = quotedExtrinsic(ctx, mark)
  return isPositive(extrinsic)
    ? `better than exercising by ${fmtMoneyGrouped(extrinsic)} — the extrinsic value the exercise would forfeit`
    : null
}

/** The draft's amounts as 4-dp engine inputs; an amount the settlement does not read is 0. */
interface DecidedAmounts {
  salePricePerShare: string
  sharePricePerShare: string
  leapsFees: string
  shareFees: string
}

function decidedPrice(value: string, used: boolean): string | null {
  if (!used) return '0'
  const price = parsePositiveInputDecimal(value)
  return price === null ? null : money4(price)
}

function decidedFee(value: string, used: boolean): string | null {
  if (!used) return '0'
  const fee = parseInputDecimal(value === '' ? '0' : value)
  return fee === null || fee.isNegative() ? null : money4(fee)
}

/** Null while a price the settlement reads is undecided, or a fee it reads is undecided or
 *  negative. Empty fees are $0.00, as the payload sends them. */
function decidedAmounts(draft: AssignmentDraft): DecidedAmounts | null {
  const reads = PMCC_ASSIGNMENT_READS[draft.settlement]
  const amounts = {
    salePricePerShare: decidedPrice(draft.salePricePerShare, reads.salePricePerShare),
    sharePricePerShare: decidedPrice(draft.sharePricePerShare, reads.sharePricePerShare),
    leapsFees: decidedFee(draft.leapsFees, reads.leapsFees),
    shareFees: decidedFee(draft.shareFees, reads.shareFees)
  }
  const { salePricePerShare, sharePricePerShare, leapsFees, shareFees } = amounts
  if (
    salePricePerShare === null ||
    sharePricePerShare === null ||
    leapsFees === null ||
    shareFees === null
  ) {
    return null
  }
  return { salePricePerShare, sharePricePerShare, leapsFees, shareFees }
}

function settle(
  ctx: PmccAssignmentContext,
  settlement: PmccAssignmentSettlement,
  amounts: DecidedAmounts,
  mark: LeapsMark | null
): PmccAssignmentSettlementResult {
  const common = { shortStrike: ctx.openShort.strike, shortContracts: ctx.openShort.contracts }
  switch (settlement) {
    case 'EXERCISE':
      return settlePmccAssignment({
        ...common,
        settlement,
        leapsStrike: ctx.leaps.strike,
        fees: amounts.leapsFees,
        basisTotal: ctx.ledger.basisTotal,
        leapsMark: mark
      })
    case 'SELL_AND_COVER':
      return settlePmccAssignment({
        ...common,
        settlement,
        leapsStrike: ctx.leaps.strike,
        leapsContracts: ctx.leaps.contracts,
        salePricePerShare: amounts.salePricePerShare,
        sharePricePerShare: amounts.sharePricePerShare,
        leapsFees: amounts.leapsFees,
        shareFees: amounts.shareFees,
        basisTotal: ctx.ledger.basisTotal
      })
    case 'COVER_AND_KEEP':
      return settlePmccAssignment({
        ...common,
        settlement,
        sharePricePerShare: amounts.sharePricePerShare,
        shareFees: amounts.shareFees
      })
  }
}

type ClosingResult = Extract<
  PmccAssignmentSettlementResult,
  { settlement: 'EXERCISE' | 'SELL_AND_COVER' }
>
type CoverResult = Extract<PmccAssignmentSettlementResult, { settlement: 'COVER_AND_KEEP' }>

/** `deliver at $118.00` — the assigned short's strike. */
const deliverAt = (ctx: PmccAssignmentContext): string =>
  `deliver at ${fmtMoneyGrouped(ctx.openShort.strike)}`

function closingCashLine(ctx: PmccAssignmentContext, result: ClosingResult): string {
  const cash = `${feesPart(result.fees)} · settlement cash ${signedMoneyGrouped(result.settlementCash)}`
  if (result.settlement === 'EXERCISE') {
    return `Pay ${fmtMoneyGrouped(result.exerciseCost)} for ${sharesText(ctx)} at ${fmtMoneyGrouped(ctx.leaps.strike)} · ${deliverAt(ctx)} for ${fmtMoneyGrouped(result.deliveryCash)}${cash}`
  }
  return `Sell LEAPS ${signedMoneyGrouped(result.saleProceeds)} · buy ${sharesText(ctx)} −${fmtMoneyGrouped(result.shareCost)} · ${deliverAt(ctx)} ${signedMoneyGrouped(result.deliveryCash)}${cash}`
}

/** Only an extrinsic the quote shows is forfeited. */
function forfeitNoteOf(result: ClosingResult): string | null {
  if (result.settlement !== 'EXERCISE' || !isPositive(result.extrinsicForfeited)) return null
  return `Forfeits ${fmtMoneyGrouped(result.extrinsicForfeited)} of extrinsic value`
}

function belowCostNoteOf({ openShort, ledger }: PmccAssignmentContext): string | null {
  if (!new Decimal(openShort.strike).lt(ledger.effectiveShareCost)) return null
  return `The short strike sat below your effective share cost of ${fmtMoneyGrouped(ledger.effectiveShareCost)} — this assignment locks in a loss on the diagonal`
}

function closingView(ctx: PmccAssignmentContext, result: ClosingResult): AssignmentResultView {
  return {
    kind: 'CLOSING',
    cashLine: closingCashLine(ctx, result),
    realizedLine: `Realized P&L ${signedMoneyGrouped(result.realizedPnl)} — settlement cash ${minusMoneyGrouped(result.settlementCash)} less cost basis ${minusMoneyGrouped(ctx.ledger.basisTotal)}`,
    realizedTone: toneOf(result.realizedPnl),
    forfeitNote: forfeitNoteOf(result),
    belowCostNote: belowCostNoteOf(ctx)
  }
}

/** `cost to cover −$340.00`, or `cover credit +$50.00` for shares bought below the strike. */
function coverPart({ coverCost, coverDirection }: CoverResult): string {
  const received = new Decimal(coverCost).negated().toString()
  return coverDirection === 'credit'
    ? `cover credit ${signedMoneyGrouped(received)}`
    : `cost to cover ${minusMoneyGrouped(received)}`
}

/** `Cycle 9 net −$1.45 / share (−$145.00)`: the open cycle's net with the cover folded in, per
 *  LEAPS share. */
function cycleNetOf(
  ctx: PmccAssignmentContext,
  { contribution }: CoverResult
): Pick<Extract<AssignmentResultView, { kind: 'COVER' }>, 'cycleNetLine' | 'cycleNetTone'> {
  const { openCycle } = ctx
  if (openCycle === null) return { cycleNetLine: `Cycle net ${NONE}`, cycleNetTone: 'even' }
  const net = extendCycleNet(openCycle, contribution, sharesFromContracts(ctx.leaps.contracts))
  return {
    cycleNetLine: `Cycle ${openCycle.number} net ${signedPerShareAndTotal(net.netPerShare, net.netTotal)}`,
    cycleNetTone: toneOf(net.netTotal)
  }
}

function coverView(ctx: PmccAssignmentContext, result: CoverResult): AssignmentResultView {
  const { ledger } = ctx
  const after = projectPmccLedger({
    ledger,
    leapsContracts: ctx.leaps.contracts,
    longStrike: ctx.leaps.strike,
    contributions: [result.contribution]
  })
  return {
    kind: 'COVER',
    cashLine: `Buy ${sharesText(ctx)} −${fmtMoneyGrouped(result.shareCost)} · ${deliverAt(ctx)} ${signedMoneyGrouped(result.deliveryCash)}${feesPart(result.contribution.fees)} · ${coverPart(result)}`,
    ...cycleNetOf(ctx, result),
    basisAfterLine: `${basisAfterLine(after.basisPerShare, ledger.basisPerShare)} · effective share cost ${minusMoneyGrouped(after.effectiveShareCost)} (from ${minusMoneyGrouped(ledger.effectiveShareCost)})`
  }
}

/** The Result card for the draft: realized P&L for a closing settlement, the cycle net and the
 *  basis after for cover-and-keep; null while a price the settlement reads is undecided. */
export function assignmentResultView(
  ctx: PmccAssignmentContext,
  draft: AssignmentDraft,
  mark: LeapsMark | null
): AssignmentResultView {
  // A settlement the contracts rule out has no Result: its error stands in for it.
  if (settlementBlocker(ctx, draft.settlement) !== null) return null
  const amounts = decidedAmounts(draft)
  // `settlePmccAssignment` throws on a non-finite input, so only a decided draft reaches it.
  if (amounts === null) return null
  const result = settle(ctx, draft.settlement, amounts, mark)
  return result.settlement === 'COVER_AND_KEEP' ? coverView(ctx, result) : closingView(ctx, result)
}
