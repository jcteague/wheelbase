// Pure PMCC cockpit lane engine [US-118]: the SHORT CALL and LEAPS lanes of a PMCC's detail
// hero, each an ordered registry of rules that returns the first matching status, its tone and a
// one-sentence reason. Every threshold and predicate is imported from its owner (alerts,
// profit target, the PMCC card); `isLeapsBroken` is the only new one. Plain values in, plain
// values out, so an alert (US-123) can reuse the lanes. No DB, broker, or logger imports.

import Decimal from 'decimal.js'
import { fmtMoneyGrouped, signedMoneyGrouped } from '../../shared/money-text'
import {
  isExpirationImminent,
  isInLeapsRollWindow,
  isInManagementWindow,
  isNumeric,
  isPmccAssignmentRisk,
  percentBelowStrike,
  priceDirection
} from './alerts'
import { toFiniteDecimal } from './finite-decimal'
import {
  LEAPS_DELTA_FLOOR,
  isLeapsDeltaBelowFloor,
  isShortBelowBreakeven,
  pmccBreakeven,
  pmccMaxIfCalled,
  shortCapturedPercent
} from './pmcc-card'
import type { PmccTimeline } from './pmcc-timeline-types'
import { isProfitTargetReached } from './profit-target'

// ---------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------

export type LaneTone = 'red' | 'gold' | 'green' | 'muted'

export const SHORT_LANE_STATUSES = [
  'BELOW BREAKEVEN',
  'ASSIGNMENT RISK',
  'EXPIRED · RECORD IT',
  'TAKE PROFIT',
  'EXPIRING',
  'MANAGEMENT WINDOW',
  'HOLD',
  'NO SHORT CALL'
] as const
export type ShortLaneStatus = (typeof SHORT_LANE_STATUSES)[number]

export const LEAPS_LANE_STATUSES = ['BROKEN', 'DELTA DECAYING', 'ROLL WINDOW', 'HEALTHY'] as const
export type LeapsLaneStatus = (typeof LEAPS_LANE_STATUSES)[number]

/** Every status a lane can show; `CLOSED` comes only from `CLOSED_LANE`, never a live engine. */
export type PmccLaneStatus = ShortLaneStatus | LeapsLaneStatus | 'CLOSED'

export interface LaneVerdict<S extends PmccLaneStatus> {
  status: S
  tone: LaneTone
  reason: string
}

/** The one terminal verdict: both lanes of a closed PMCC. */
export const CLOSED_LANE: LaneVerdict<'CLOSED'> = { status: 'CLOSED', tone: 'muted', reason: '' }

const TONE_SEVERITY: Record<LaneTone, number> = { muted: 0, green: 1, gold: 2, red: 3 }

/** The worse of two tones (red › gold › green › muted): the hero's tint. */
export function worseTone(a: LaneTone, b: LaneTone): LaneTone {
  // Stryker disable next-line EqualityOperator: equivalent — equal severities mean the same tone, so either is returned
  return TONE_SEVERITY[b] > TONE_SEVERITY[a] ? b : a
}

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

export interface OpenShortFacts {
  strike: string
  expiration: string
  /** Days from the valuation date to the expiration; negative once it has passed. */
  dte: number
  /** The open short leg's fill per share. */
  entryPremium: string
  contracts: number
  mid: string | null
}

export type ShortLaneInput =
  | { kind: 'NONE'; uncoveredDays: number }
  | {
      kind: 'OPEN'
      short: OpenShortFacts
      /** The stock price. */
      price: string | null
      leapsStrike: string
      basisPerShare: string
      profitTargetPercent: number
      managementWindowDte: number
    }

type OpenShortInput = Extract<ShortLaneInput, { kind: 'OPEN' }>

export interface LeapsLaneInput {
  strike: string
  dte: number
  delta: string | null
  price: string | null
}

// ---------------------------------------------------------------------------
// Rule shape
// ---------------------------------------------------------------------------

/**
 * A lane rule, typed by what it matched: `match` finds the values the copy reads or returns
 * `null`, and `tone` and `reason` take only that match, so neither runs where the rule did not
 * fire.
 */
interface LaneRule<I, M extends object, S extends PmccLaneStatus> {
  status: S
  match: (input: I) => M | null
  tone: (match: M) => LaneTone
  reason: (match: M) => string
}

/** A rule with its match type erased, so one registry can hold every rule of a lane. */
export interface LaneRuleEntry<I, S extends PmccLaneStatus> {
  status: S
  /** The verdict this rule gives, or `null` when it does not fire. */
  evaluate: (input: I) => LaneVerdict<S> | null
}

/** Closes over the rule's match type, as the PMCC card's `defineAction` does. */
function defineLaneRule<I, M extends object, S extends PmccLaneStatus>(
  rule: LaneRule<I, M, S>
): LaneRuleEntry<I, S> {
  return {
    status: rule.status,
    evaluate: (input) => {
      const match = rule.match(input)
      return match === null
        ? null
        : { status: rule.status, tone: rule.tone(match), reason: rule.reason(match) }
    }
  }
}

/** The first verdict in registry order. Each registry ends in a rule that always fires. */
function firstVerdict<I, S extends PmccLaneStatus>(
  rules: readonly LaneRuleEntry<I, S>[],
  input: I
): LaneVerdict<S> {
  const verdict = rules.reduce<LaneVerdict<S> | null>(
    (found, rule) => found ?? rule.evaluate(input),
    null
  )
  // Stryker disable next-line ConditionalExpression,BlockStatement,StringLiteral,CallExpression: unreachable — HOLD and HEALTHY always fire
  if (verdict === null) throw new Error('lane registry has no catch-all rule')
  return verdict
}

// ---------------------------------------------------------------------------
// Copy helpers
// ---------------------------------------------------------------------------

const red = (): LaneTone => 'red'
const gold = (): LaneTone => 'gold'
const green = (): LaneTone => 'green'

/** A percent at 1 dp, half up, with the app's U+2212 minus: `89.7%`, `−84.6%`. */
function pct1(value: Decimal): string {
  const rounded = value.toDecimalPlaces(1, Decimal.ROUND_HALF_UP)
  return `${rounded.lt(0) ? '−' : ''}${rounded.abs().toFixed(1)}%`
}

/** The clauses that are present, joined by ` · `. */
function clauses(...parts: (string | null)[]): string {
  return parts.filter((part): part is string => part !== null).join(' · ')
}

/** A whole number of days, `1 day` in the singular: `3 days`, `0 days`. */
export function dayCount(n: number): string {
  return `${n} ${n === 1 ? 'day' : 'days'}`
}

// ---------------------------------------------------------------------------
// Short lane — named matches. Each reads only what its copy needs.
// ---------------------------------------------------------------------------

type ShortWithPrice = Pick<OpenShortInput, 'short' | 'price'>

/** The rule's match on an open short; a `NONE` input never reaches an open-short rule. */
function whenOpen<M extends object>(
  match: (input: OpenShortInput) => M | null
): (input: ShortLaneInput) => M | null {
  return (input) => (input.kind === 'OPEN' ? match(input) : null)
}

function isExpired({ short }: Pick<OpenShortInput, 'short'>): boolean {
  return short.dte < 0
}

/** The stock price when it is a usable number. */
function knownPrice({ price }: Pick<OpenShortInput, 'price'>): string | null {
  return isNumeric(price) ? price : null
}

/** The stock at or above the short strike; `false` with no quote. */
function isStockAtOrAbove(input: ShortWithPrice): boolean {
  const price = knownPrice(input)
  return (
    price !== null &&
    priceDirection({ strike: input.short.strike, currentUnderlyingPrice: price }) === 'above'
  )
}

function capturedOf({ short }: Pick<OpenShortInput, 'short'>): Decimal | null {
  return shortCapturedPercent({
    entryPremium: short.entryPremium,
    mid: short.mid,
    contracts: short.contracts
  })
}

/** How far the stock sits below the short strike, as a percent; `null` with no quote. */
function belowStrikeOf(input: ShortWithPrice): Decimal | null {
  const price = knownPrice(input)
  return price === null
    ? null
    : percentBelowStrike({ strike: input.short.strike, currentUnderlyingPrice: price })
}

function capturedClause(captured: Decimal | null): string | null {
  return captured === null ? null : `${pct1(captured)} of max captured`
}

function belowStrikeClause(below: Decimal | null): string | null {
  return below === null ? null : `${pct1(below)} below strike`
}

interface NoShortMatch {
  uncoveredDays: number
}

function noShortMatch(input: ShortLaneInput): NoShortMatch | null {
  return input.kind === 'NONE' ? { uncoveredDays: input.uncoveredDays } : null
}

function noShortReason({ uncoveredDays }: NoShortMatch): string {
  return `${dayCount(uncoveredDays)} uncovered · sell one to resume income`
}

interface BelowBreakevenMatch {
  strike: string
  breakeven: string
  lockIn: string
  throughStrike: boolean
}

/** Under the breakeven: always while open; once expired, only if the stock closed through it. */
function belowBreakevenMatch(
  input: Pick<OpenShortInput, 'short' | 'price' | 'leapsStrike' | 'basisPerShare'>
): BelowBreakevenMatch | null {
  const { short, leapsStrike, basisPerShare } = input
  const below = isShortBelowBreakeven({ shortStrike: short.strike, leapsStrike, basisPerShare })
  const throughStrike = isStockAtOrAbove(input)
  if (!below || (isExpired(input) && !throughStrike)) return null
  return {
    strike: short.strike,
    breakeven: pmccBreakeven(leapsStrike, basisPerShare),
    lockIn: pmccMaxIfCalled({
      shortStrike: short.strike,
      leapsStrike,
      basisPerShare,
      shortContracts: short.contracts
    }),
    throughStrike
  }
}

function belowBreakevenReason(match: BelowBreakevenMatch): string {
  const gap = new Decimal(match.breakeven).minus(match.strike).toString()
  return clauses(
    `strike ${fmtMoneyGrouped(match.strike)} is ${fmtMoneyGrouped(gap)} under your effective share cost`,
    `call-away locks in ${signedMoneyGrouped(match.lockIn)}`,
    match.throughStrike ? 'stock is through the strike' : null
  )
}

interface ThroughStrikeMatch {
  strike: string
  price: string
  captured: Decimal | null
}

interface AssignmentBand {
  strike: string
  price: string
  above: boolean
}

/**
 * An unexpired short with the stock inside the 2% assignment band (`isPmccAssignmentRisk`), and
 * which side of the strike it is on; `null` when expired, with no quote, or outside the band.
 */
function assignmentBand(input: ShortWithPrice): AssignmentBand | null {
  const price = knownPrice(input)
  if (isExpired(input) || price === null) return null
  const risk = { strike: input.short.strike, currentUnderlyingPrice: price }
  return isPmccAssignmentRisk(risk)
    ? { strike: risk.strike, price, above: priceDirection(risk) === 'above' }
    : null
}

/** Inside the band with the stock at or above the strike. */
function throughStrikeMatch(input: ShortWithPrice): ThroughStrikeMatch | null {
  const band = assignmentBand(input)
  return band?.above === true
    ? { strike: band.strike, price: band.price, captured: capturedOf(input) }
    : null
}

function throughStrikeReason({ strike, price, captured }: ThroughStrikeMatch): string {
  const itm = new Decimal(price).minus(strike)
  return clauses(
    itm.isZero()
      ? `at the ${fmtMoneyGrouped(strike)} strike`
      : `in the money by ${fmtMoneyGrouped(itm.toString())}`,
    captured === null ? null : `${pct1(captured)} of max`,
    'LEAPS would have to cover'
  )
}

interface NearStrikeMatch {
  below: Decimal
  captured: Decimal | null
}

/** Inside the band with the stock still below the strike. */
function nearStrikeMatch(input: ShortWithPrice): NearStrikeMatch | null {
  const band = assignmentBand(input)
  return band?.above === false
    ? {
        below: percentBelowStrike({ strike: band.strike, currentUnderlyingPrice: band.price }),
        captured: capturedOf(input)
      }
    : null
}

function nearStrikeReason({ below, captured }: NearStrikeMatch): string {
  return clauses(belowStrikeClause(below), capturedClause(captured))
}

interface ExpiredThroughMatch {
  expiration: string
}

/** Expired and assigned-looking: the stock is at or above the strike past the expiration. */
function expiredThroughMatch(input: ShortWithPrice): ExpiredThroughMatch | null {
  return isExpired(input) && isStockAtOrAbove(input) ? { expiration: input.short.expiration } : null
}

function expiredThroughReason({ expiration }: ExpiredThroughMatch): string {
  return `expired ${expiration} at or above the strike · record the assignment`
}

interface ExpiredMatch {
  expiration: string
  /** Whether the stock's side of the strike is known; at or above was matched earlier. */
  priceKnown: boolean
}

function expiredMatch(input: ShortWithPrice): ExpiredMatch | null {
  return isExpired(input)
    ? { expiration: input.short.expiration, priceKnown: knownPrice(input) !== null }
    : null
}

function expiredReason({ expiration, priceKnown }: ExpiredMatch): string {
  return priceKnown
    ? `expired ${expiration} below the strike · record the expiration`
    : `expired ${expiration} · record the expiration or the assignment`
}

interface CapturedMatch {
  captured: Decimal | null
  below: Decimal | null
}

function takeProfitMatch(
  input: Pick<OpenShortInput, 'short' | 'price' | 'profitTargetPercent'>
): CapturedMatch | null {
  const captured = capturedOf(input)
  return captured !== null && isProfitTargetReached(captured, input.profitTargetPercent)
    ? { captured, below: belowStrikeOf(input) }
    : null
}

function takeProfitReason({ captured, below }: CapturedMatch): string {
  return clauses(capturedClause(captured), belowStrikeClause(below))
}

interface DteMatch {
  dte: number
}

function expiringMatch({ short }: Pick<OpenShortInput, 'short'>): DteMatch | null {
  return isExpirationImminent(short.dte) ? { dte: short.dte } : null
}

function expiringReason({ dte }: DteMatch): string {
  return `${dte}d left · roll, close or let it expire`
}

interface ManagementWindowMatch {
  dte: number
  window: number
}

function managementWindowMatch({
  short,
  managementWindowDte
}: Pick<OpenShortInput, 'short' | 'managementWindowDte'>): ManagementWindowMatch | null {
  return isInManagementWindow(short.dte, managementWindowDte)
    ? { dte: short.dte, window: managementWindowDte }
    : null
}

function managementWindowReason({ dte, window }: ManagementWindowMatch): string {
  return `${dte}d left · inside the ${window}-day management window`
}

function holdMatch(input: ShortWithPrice): CapturedMatch {
  return { captured: capturedOf(input), below: belowStrikeOf(input) }
}

function holdReason({ captured, below }: CapturedMatch): string {
  return clauses(capturedClause(captured), belowStrikeClause(below), 'let theta work')
}

// ---------------------------------------------------------------------------
// Short lane registry — ordered by precedence. An expired short is read from the stock, not its
// quote: past the expiration only BELOW BREAKEVEN (stock through), red ASSIGNMENT RISK (stock
// at or above) and EXPIRED · RECORD IT can fire. HOLD always fires on an open short.
// ---------------------------------------------------------------------------

export const SHORT_LANE_RULES: readonly LaneRuleEntry<ShortLaneInput, ShortLaneStatus>[] = [
  defineLaneRule({
    status: 'NO SHORT CALL',
    match: noShortMatch,
    tone: gold,
    reason: noShortReason
  }),
  defineLaneRule({
    status: 'BELOW BREAKEVEN',
    match: whenOpen(belowBreakevenMatch),
    tone: red,
    reason: belowBreakevenReason
  }),
  defineLaneRule({
    status: 'ASSIGNMENT RISK',
    match: whenOpen(throughStrikeMatch),
    tone: red,
    reason: throughStrikeReason
  }),
  defineLaneRule({
    status: 'ASSIGNMENT RISK',
    match: whenOpen(nearStrikeMatch),
    tone: gold,
    reason: nearStrikeReason
  }),
  defineLaneRule({
    status: 'ASSIGNMENT RISK',
    match: whenOpen(expiredThroughMatch),
    tone: red,
    reason: expiredThroughReason
  }),
  defineLaneRule({
    status: 'EXPIRED · RECORD IT',
    match: whenOpen(expiredMatch),
    tone: gold,
    reason: expiredReason
  }),
  defineLaneRule({
    status: 'TAKE PROFIT',
    match: whenOpen(takeProfitMatch),
    tone: gold,
    reason: takeProfitReason
  }),
  defineLaneRule({
    status: 'EXPIRING',
    match: whenOpen(expiringMatch),
    tone: gold,
    reason: expiringReason
  }),
  defineLaneRule({
    status: 'MANAGEMENT WINDOW',
    match: whenOpen(managementWindowMatch),
    tone: gold,
    reason: managementWindowReason
  }),
  defineLaneRule({
    status: 'HOLD',
    match: whenOpen(holdMatch),
    tone: green,
    reason: holdReason
  })
]

/** The short-call lane's verdict: the first rule in `SHORT_LANE_RULES` that fires. */
export function shortLaneStatus(input: ShortLaneInput): LaneVerdict<ShortLaneStatus> {
  return firstVerdict(SHORT_LANE_RULES, input)
}

// ---------------------------------------------------------------------------
// LEAPS lane
// ---------------------------------------------------------------------------

/** The stock at or below the LEAPS strike: it has no intrinsic value left. `false` with no quote. */
export function isLeapsBroken({
  strike,
  price
}: Pick<LeapsLaneInput, 'strike' | 'price'>): boolean {
  const parsed = toFiniteDecimal(price)
  return parsed !== null && parsed.lte(strike)
}

interface BrokenMatch {
  strike: string
  shortfall: Decimal
}

function brokenMatch(input: Pick<LeapsLaneInput, 'strike' | 'price'>): BrokenMatch | null {
  const price = toFiniteDecimal(input.price)
  // Stryker disable next-line ConditionalExpression: equivalent — isLeapsBroken is false without a finite price; the check narrows the type
  return price !== null && isLeapsBroken(input)
    ? { strike: input.strike, shortfall: new Decimal(input.strike).minus(price) }
    : null
}

function brokenReason({ strike, shortfall }: BrokenMatch): string {
  const where = shortfall.isZero()
    ? `stock at the ${fmtMoneyGrouped(strike)} strike`
    : `stock ${fmtMoneyGrouped(shortfall.toString())} below the ${fmtMoneyGrouped(strike)} strike`
  return `${where} · the LEAPS is all extrinsic`
}

interface DeltaDecayingMatch {
  delta: Decimal
}

function deltaDecayingMatch({ delta }: Pick<LeapsLaneInput, 'delta'>): DeltaDecayingMatch | null {
  const parsed = toFiniteDecimal(delta)
  // Stryker disable next-line ConditionalExpression: equivalent — isLeapsDeltaBelowFloor is false without a finite delta; the check narrows the type
  return parsed !== null && isLeapsDeltaBelowFloor(delta) ? { delta: parsed } : null
}

function deltaDecayingReason({ delta }: DeltaDecayingMatch): string {
  return `Δ ${delta.toFixed(2)} below ${LEAPS_DELTA_FLOOR.toFixed(2)} · no longer tracking as synthetic stock`
}

function rollWindowMatch({ dte }: Pick<LeapsLaneInput, 'dte'>): DteMatch | null {
  return isInLeapsRollWindow(dte) ? { dte } : null
}

function rollWindowReason({ dte }: DteMatch): string {
  return `${dte}d · roll while it still has time value to sell`
}

interface HealthyMatch {
  tracking: boolean
  above: Decimal | null
}

function healthyMatch({ strike, delta, price }: LeapsLaneInput): HealthyMatch {
  return {
    tracking: isNumeric(delta),
    above: isNumeric(price)
      ? percentBelowStrike({ strike, currentUnderlyingPrice: price }).neg()
      : null
  }
}

function healthyReason({ tracking, above }: HealthyMatch): string {
  const reason = clauses(
    tracking ? 'tracking as synthetic stock' : null,
    above === null ? null : `${pct1(above)} above strike`
  )
  return reason === '' ? 'no quote this poll' : reason
}

/** Ordered by precedence; HEALTHY always fires. */
export const LEAPS_LANE_RULES: readonly LaneRuleEntry<LeapsLaneInput, LeapsLaneStatus>[] = [
  defineLaneRule({ status: 'BROKEN', match: brokenMatch, tone: red, reason: brokenReason }),
  defineLaneRule({
    status: 'DELTA DECAYING',
    match: deltaDecayingMatch,
    tone: gold,
    reason: deltaDecayingReason
  }),
  defineLaneRule({
    status: 'ROLL WINDOW',
    match: rollWindowMatch,
    tone: gold,
    reason: rollWindowReason
  }),
  defineLaneRule({ status: 'HEALTHY', match: healthyMatch, tone: green, reason: healthyReason })
]

/** The LEAPS lane's verdict: the first rule in `LEAPS_LANE_RULES` that fires. */
export function leapsLaneStatus(input: LeapsLaneInput): LaneVerdict<LeapsLaneStatus> {
  return firstVerdict(LEAPS_LANE_RULES, input)
}

// ---------------------------------------------------------------------------
// Timeline
// ---------------------------------------------------------------------------

/**
 * How many days the LEAPS has gone uncovered up to the valuation date: the last gap's days when
 * it runs to the window end (`TRAILING`, or `WHOLE_WINDOW` when no cycle was ever sold), else 0.
 */
export function currentUncoveredDays({ gaps }: Pick<PmccTimeline, 'gaps'>): number {
  const last = gaps.at(-1)
  return last !== undefined && (last.kind === 'TRAILING' || last.kind === 'WHOLE_WINDOW')
    ? last.days
    : 0
}
