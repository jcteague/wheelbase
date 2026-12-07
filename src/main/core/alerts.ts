// Pure alert-rule engine. Given a single position's evaluable inputs, returns
// the rules that matched and the rules that were skipped for missing data.
// No DB, broker, or logger imports.

import Decimal from 'decimal.js'
import { computeUnrealizedPnl } from './costbasis'
import { toFiniteDecimal } from './finite-decimal'
import {
  DEFAULT_PROFIT_TARGET_PERCENT,
  isProfitTargetReached,
  resolveProfitTarget
} from './profit-target'
import type { WheelPhase } from './types'

export type AlertUrgency = 'high' | 'medium' | 'low'
export type AlertStatus = 'open' | 'resolved' | 'dismissed'
export type RuleCode =
  | 'EXPIRATION_IMMINENT'
  | 'MANAGEMENT_WINDOW'
  | 'PROFIT_TARGET' // US-54
  | 'STRIKE_PROXIMITY' // US-55
  | 'EARNINGS_PROXIMITY' // US-56
  | 'COVERED_CALL_BREACH' // US-62
  | 'PMCC_ASSIGNMENT_RISK' // US-106
  | 'PMCC_LEAPS_ROLL_WINDOW' // US-107
  | 'NO_SHORT_OPEN' // US-123

/** Largest DTE that still counts as "expiration imminent" (inclusive). */
const EXPIRATION_IMMINENT_MAX_DTE = 5

/** Default upper bound of the management window, in calendar days to expiration. */
export const DEFAULT_MANAGEMENT_WINDOW_DTE = 21

/** Resolves the effective management-window DTE: per-position override wins
 *  when present, otherwise the batch/global default. */
export function resolveManagementWindowDte(
  override: number | null,
  defaultDte: number = DEFAULT_MANAGEMENT_WINDOW_DTE
): number {
  return override === null ? defaultDte : override
}

/** Widest gap between stock price and CSP strike that still warns, as a percent. */
const STRIKE_PROXIMITY_MAX_PERCENT = 1

/** Widest gap below a PMCC short-call strike that still warns, as a percent.
 *  There is no upper bound: any price at or above the strike also warns. */
const PMCC_ASSIGNMENT_RISK_MAX_PERCENT_BELOW = 2

/** Largest days-to-earnings that still counts as "earnings proximity" (inclusive). */
const EARNINGS_PROXIMITY_MAX_DAYS = 10

/** Largest LEAPS DTE that still falls inside the PMCC roll window (inclusive). */
export const PMCC_LEAPS_ROLL_WINDOW_MAX_DTE = 60

const QUICK_ACTION_REVIEW = 'Review position'

const MISSING_DTE = 'missing_dte'
const MISSING_OPTION_MARK = 'missing_option_mark'
const MISSING_UNDERLYING_PRICE = 'missing_underlying_price'
const MISSING_STRIKE = 'missing_strike'
const MISSING_EARNINGS_DATE = 'missing_earnings_date'
const MISSING_EXPIRATION = 'missing_expiration'
const INVALID_PROFIT_TARGET_INPUT = 'invalid_profit_target_input'
const MISSING_LEAPS_DTE = 'missing_leaps_dte'

/** Plain values the engine evaluates — no DB rows. */
export interface AlertEvaluationInput {
  positionId: string
  ticker: string // read only by the NO_SHORT_OPEN (US-123) summary
  phase: WheelPhase
  instrumentType: 'PUT' | 'CALL' | null
  strike: string | null // 4dp TEXT as stored on the leg
  dte: number | null // calendar days to expiration; null when unknown
  managementWindowDte?: number // batch-level global default, falls back to DEFAULT_MANAGEMENT_WINDOW_DTE
  managementWindowDteOverride: number | null // positions.management_window_dte_override (nullable)

  // US-54 PROFIT_TARGET inputs
  entryPremiumPerContract: string | null // legs.premium_per_contract (TEXT 4dp)
  contracts: number | null // legs.contracts
  currentOptionMid: string | null // pre-fetched OptionSnapshot.mid, or null if unavailable
  profitTargetPercentOverride: number | null // positions.profit_target_percent (nullable)
  profitTargetPercentDefault?: number // batch-level global default, falls back to DEFAULT_PROFIT_TARGET_PERCENT

  // US-55 STRIKE_PROXIMITY input
  currentUnderlyingPrice: string | null // pre-fetched IpcStockQuote.price, or null if unavailable

  // US-56 EARNINGS_PROXIMITY inputs
  daysToEarnings: number | null // calendar days to next earnings; null when unknown
  expiration: string | null // legs.expiration as YYYY-MM-DD; null when unknown

  // US-107 PMCC_LEAPS_ROLL_WINDOW inputs — the PMCC long leg. Every other
  // strike/dte/expiration field above describes the short leg only.
  leapsDte: number | null // calendar days to the LEAPS expiration; null when unknown
  leapsStrike: string | null // LEAPS legs.strike (TEXT 4dp)
}

/** Exactly the fields the EXPIRATION_IMMINENT helpers read. */
export type ExpirationImminentInput = Pick<AlertEvaluationInput, 'dte' | 'strike'>

/** Exactly the fields the MANAGEMENT_WINDOW helpers read. */
export type ManagementWindowInput = Pick<AlertEvaluationInput, 'dte'>

/** Exactly the fields the PROFIT_TARGET (US-54) helpers read. */
export type ProfitTargetInput = Pick<
  AlertEvaluationInput,
  'entryPremiumPerContract' | 'contracts' | 'currentOptionMid' | 'profitTargetPercentOverride'
>

/** Fields the price-vs-strike helpers read, shared by the STRIKE_PROXIMITY
 *  (US-55) and COVERED_CALL_BREACH (US-62) rules. */
export type PriceVsStrikeInput = Pick<AlertEvaluationInput, 'strike' | 'currentUnderlyingPrice'>

/** Exactly the fields the STRIKE_PROXIMITY (US-55) helpers read. */
export type StrikeProximityInput = PriceVsStrikeInput

/** Exactly the fields the EARNINGS_PROXIMITY (US-56) helpers read. */
export type EarningsProximityInput = Pick<AlertEvaluationInput, 'daysToEarnings' | 'expiration'>

/** Exactly the fields the COVERED_CALL_BREACH (US-62) helpers read. */
export type CoveredCallBreachInput = PriceVsStrikeInput

/** Exactly the fields the PMCC_ASSIGNMENT_RISK (US-106) helpers read. */
export type PmccAssignmentRiskInput = PriceVsStrikeInput

/** Exactly the fields the PMCC_LEAPS_ROLL_WINDOW (US-107) helpers read. */
export type PmccLeapsRollWindowInput = Pick<AlertEvaluationInput, 'leapsDte' | 'leapsStrike'>

/** Exactly the fields the NO_SHORT_OPEN (US-123) summary reads. */
export type NoShortOpenInput = Pick<AlertEvaluationInput, 'ticker' | 'leapsStrike'>

export interface AlertMatch {
  ruleCode: RuleCode
  urgency: AlertUrgency
  summary: string
  quickAction: string
}

export interface SkippedRule {
  ruleCode: RuleCode
  reason: string // e.g. 'missing_dte'
}

export interface PositionEvaluation {
  matches: AlertMatch[]
  skipped: SkippedRule[]
}

// ---------------------------------------------------------------------------
// Bound predicates — the one statement of each rule's threshold, shared by the
// RULES registry below and the US-108 PMCC card's signal registry.
// ---------------------------------------------------------------------------

/** EXPIRATION_IMMINENT: 0 to 5 days to expiration, inclusive. */
export function isExpirationImminent(dte: number): boolean {
  return dte >= 0 && dte <= EXPIRATION_IMMINENT_MAX_DTE
}

/** MANAGEMENT_WINDOW: past the imminent range, up to the window's DTE inclusive. */
export function isInManagementWindow(dte: number, windowDte: number): boolean {
  return dte > EXPIRATION_IMMINENT_MAX_DTE && dte <= windowDte
}

/** EARNINGS_PROXIMITY: earnings 0 to 10 days out, on or before the expiration. */
export function isEarningsProximate(daysToEarnings: number, dte: number): boolean {
  return (
    daysToEarnings >= 0 && daysToEarnings <= EARNINGS_PROXIMITY_MAX_DAYS && daysToEarnings <= dte
  )
}

/** PMCC_LEAPS_ROLL_WINDOW: 0 to 60 days left on the LEAPS, inclusive. */
export function isInLeapsRollWindow(leapsDte: number): boolean {
  return leapsDte >= 0 && leapsDte <= PMCC_LEAPS_ROLL_WINDOW_MAX_DTE
}

/** PMCC_ASSIGNMENT_RISK: the price at most 2% below the short-call strike, at or above it.
 *  Both fields must be numeric — the caller guards that first. */
export function isPmccAssignmentRisk(input: PmccAssignmentRiskInput): boolean {
  return percentBelowStrike(input).lte(PMCC_ASSIGNMENT_RISK_MAX_PERCENT_BELOW)
}

// ---------------------------------------------------------------------------
// Summary builders (named pure helpers)
// ---------------------------------------------------------------------------

export function formatStrike(strike: string | null): string {
  return `$${new Decimal(strike ?? '0').toFixed(2)}`
}

export function expirationImminentSummary(input: ExpirationImminentInput): string {
  return `Expires in ${input.dte} days at ${formatStrike(input.strike)} strike`
}

export function managementWindowSummary(input: ManagementWindowInput): string {
  return `${input.dte} DTE remaining — review for roll or close`
}

/** True when the premium/contracts satisfy computeUnrealizedPnl's preconditions,
 *  so capturedPercent can't throw. Guards against non-positive stored data. */
function hasComputableProfit(input: ProfitTargetInput): boolean {
  if (!Number.isInteger(input.contracts!) || input.contracts! < 1) return false
  try {
    return new Decimal(input.entryPremiumPerContract!).gt(0)
  } catch {
    return false
  }
}

/** Percent of max profit captured on a short option leg, as a Decimal. */
function capturedPercent(input: ProfitTargetInput): Decimal {
  return new Decimal(
    computeUnrealizedPnl({
      entryPremium: input.entryPremiumPerContract!,
      currentMid: input.currentOptionMid!,
      contracts: input.contracts!
    }).pnlPercent
  )
}

function profitTargetSummary(input: ProfitTargetInput): string {
  return `${capturedPercent(input).toFixed(1)}% of max profit captured — consider closing`
}

/** True when the string parses to a finite Decimal — the precondition every
 *  Decimal-backed rule needs before parsing to avoid a throw on malformed data. */
export function isNumeric(value: string | null): boolean {
  return toFiniteDecimal(value) !== null
}

/** Absolute gap between the stock price and the strike, as a percent Decimal. */
function proximityPercent(input: PriceVsStrikeInput): Decimal {
  const price = new Decimal(input.currentUnderlyingPrice!)
  const strike = new Decimal(input.strike!)
  return price.minus(strike).abs().dividedBy(strike).times(100)
}

/** Which side of the strike the stock trades on; at-the-money reads 'above'. */
export function priceDirection(input: PriceVsStrikeInput): 'above' | 'below' {
  return new Decimal(input.currentUnderlyingPrice!).gte(input.strike!) ? 'above' : 'below'
}

export function strikeProximitySummary(input: StrikeProximityInput): string {
  const pct = proximityPercent(input).toFixed(1)
  const direction = priceDirection(input)
  const base = `Stock is ${pct}% ${direction} the ${formatStrike(input.strike)} put strike`
  return direction === 'below' ? `${base} — now in the money` : base
}

function coveredCallBreachSummary(input: CoveredCallBreachInput): string {
  return `Stock is ${proximityPercent(input).toFixed(1)}% above the ${formatStrike(input.strike)} call strike — shares may be called away`
}

/** Assignment-risk copy around a named short-call strike — the queue summary names
 *  its figure, the card tooltip sits on the leg that already shows it. */
function pmccAssignmentRiskCopy(input: PmccAssignmentRiskInput, strikeName: string): string {
  const direction = priceDirection(input)
  const base = `Stock is ${proximityPercent(input).toFixed(1)}% ${direction} the ${strikeName}`
  return direction === 'below'
    ? `${base} — approaching assignment`
    : `${base} — in the money, LEAPS would have to cover`
}

function pmccAssignmentRiskSummary(input: PmccAssignmentRiskInput): string {
  return pmccAssignmentRiskCopy(input, `${formatStrike(input.strike)} short-call strike`)
}

/** The US-108 card's ▲ leg-mark tooltip: the summary without the strike figure. */
export function pmccAssignmentRiskTooltip(input: PmccAssignmentRiskInput): string {
  return pmccAssignmentRiskCopy(input, 'short-call strike')
}

/** Signed gap of the price below the strike, as an unrounded percent Decimal —
 *  negative once the price is above the strike. */
export function percentBelowStrike(input: PmccAssignmentRiskInput): Decimal {
  const strike = new Decimal(input.strike!)
  return strike.minus(input.currentUnderlyingPrice!).dividedBy(strike).times(100)
}

/** Relative-day copy: "today", "in 1 day", "in N days". */
function inDays(days: number): string {
  if (days === 0) return 'today'
  if (days === 1) return 'in 1 day'
  return `in ${days} days`
}

export function earningsProximitySummary(input: EarningsProximityInput): string {
  return `Earnings ${inDays(input.daysToEarnings!)} before your ${input.expiration} expiration`
}

function pmccLeapsRollWindowSummary(input: PmccLeapsRollWindowInput): string {
  return `LEAPS expires ${inDays(input.leapsDte!)} at ${formatStrike(input.leapsStrike)} strike — review for roll or close`
}

function noShortOpenSummary(input: NoShortOpenInput): string {
  return `No short call open — the ${input.ticker} ${formatStrike(input.leapsStrike)} LEAPS is uncovered.`
}

// ---------------------------------------------------------------------------
// Rule registry — ordered list of pure predicates. Append future rules here
// without touching the evaluation loop. The two DTE rules are mutually exclusive
// by their DTE ranges (EXPIRATION_IMMINENT takes precedence over MANAGEMENT_WINDOW);
// PROFIT_TARGET and STRIKE_PROXIMITY are independent and may co-fire with them.
// Each rule declares its own `missingData` guard, so a rule is skipped only when
// its own required inputs are absent.
// `RULE_LEG` says which leg each rule reads; a rule whose leg is absent produces
// neither a match nor a skip, so its stale alert resolves. Every rule reads the
// short leg (`dte`, `strike`, `expiration`) except the two LEAPS-leg rules, which
// read the PMCC LEAPS only (`leapsDte`, `leapsStrike`): PMCC_LEAPS_ROLL_WINDOW, and
// NO_SHORT_OPEN, which matches exactly when the short leg is absent.
// ---------------------------------------------------------------------------

/** Per-position thresholds resolved once per evaluation, combining each
 *  field's override (if any) with its batch/global default. */
interface ResolvedThresholds {
  managementWindowDte: number
  profitTargetPercent: number
}

/** The leg of the position a rule reads. */
export type RuleLeg = 'short' | 'leaps'

/** The leg each rule reads — one table for the engine's applicability filter and the
 *  Management Queue's PMCC badge. Exhaustive: a new rule code without a leg fails to compile. */
export const RULE_LEG: Readonly<Record<RuleCode, RuleLeg>> = {
  EXPIRATION_IMMINENT: 'short',
  MANAGEMENT_WINDOW: 'short',
  PROFIT_TARGET: 'short',
  STRIKE_PROXIMITY: 'short',
  EARNINGS_PROXIMITY: 'short',
  COVERED_CALL_BREACH: 'short',
  PMCC_ASSIGNMENT_RISK: 'short',
  PMCC_LEAPS_ROLL_WINDOW: 'leaps',
  NO_SHORT_OPEN: 'leaps'
}

/** Whether the leg a rule reads is open on this position: a short option is
 *  present when the input carries its instrument type; only a PMCC holds a LEAPS. */
const LEG_PRESENT: Record<RuleLeg, (input: AlertEvaluationInput) => boolean> = {
  short: (input) => input.instrumentType !== null,
  leaps: (input) => input.phase === 'PMCC_OPEN'
}

interface RuleDefinition {
  code: RuleCode
  urgency: AlertUrgency
  // Returns a skip reason when a required input is absent, else null.
  missingData?: (input: AlertEvaluationInput) => string | null
  test: (input: AlertEvaluationInput, resolved: ResolvedThresholds) => boolean
  summary: (input: AlertEvaluationInput) => string
}

const missingDteReason = (input: AlertEvaluationInput): string | null =>
  input.dte === null ? MISSING_DTE : null

/** Skip guard shared by the price-vs-strike rules (STRIKE_PROXIMITY,
 *  COVERED_CALL_BREACH, PMCC_ASSIGNMENT_RISK). When the rule's phase is
 *  active, both the underlying price and the strike must be numeric, else the
 *  rule skips with a reason rather than throwing on a malformed value or
 *  silently resolving on a null. */
const priceVsStrikeMissingData =
  (phase: WheelPhase) =>
  (input: AlertEvaluationInput): string | null => {
    if (input.phase !== phase) return null
    if (!isNumeric(input.currentUnderlyingPrice)) return MISSING_UNDERLYING_PRICE
    if (!isNumeric(input.strike)) return MISSING_STRIKE
    return null
  }

const RULES: RuleDefinition[] = [
  {
    code: 'EXPIRATION_IMMINENT',
    urgency: 'high',
    missingData: missingDteReason,
    test: (input) => input.dte !== null && isExpirationImminent(input.dte),
    summary: expirationImminentSummary
  },
  {
    code: 'MANAGEMENT_WINDOW',
    urgency: 'medium',
    missingData: missingDteReason,
    test: (input, resolved) =>
      input.dte !== null && isInManagementWindow(input.dte, resolved.managementWindowDte),
    summary: managementWindowSummary
  },
  {
    code: 'PROFIT_TARGET',
    urgency: 'low',
    missingData: (input) => {
      if (
        input.entryPremiumPerContract === null ||
        input.contracts === null ||
        input.currentOptionMid === null
      ) {
        return MISSING_OPTION_MARK
      }
      return hasComputableProfit(input) ? null : INVALID_PROFIT_TARGET_INPUT
    },
    test: (input, resolved) =>
      isProfitTargetReached(capturedPercent(input), resolved.profitTargetPercent),
    summary: profitTargetSummary
  },
  {
    code: 'STRIKE_PROXIMITY',
    urgency: 'medium',
    missingData: priceVsStrikeMissingData('CSP_OPEN'),
    test: (input) =>
      input.phase === 'CSP_OPEN' && proximityPercent(input).lte(STRIKE_PROXIMITY_MAX_PERCENT),
    summary: strikeProximitySummary
  },
  {
    code: 'EARNINGS_PROXIMITY',
    urgency: 'medium',
    // Guards every field the test and summary read: dte, expiration (interpolated
    // into the summary), and the earnings date itself.
    missingData: (input) =>
      missingDteReason(input) ??
      (input.expiration === null ? MISSING_EXPIRATION : null) ??
      (input.daysToEarnings === null ? MISSING_EARNINGS_DATE : null),
    test: (input) =>
      input.daysToEarnings !== null &&
      input.dte !== null &&
      isEarningsProximate(input.daysToEarnings, input.dte),
    summary: earningsProximitySummary
  },
  {
    code: 'COVERED_CALL_BREACH',
    urgency: 'medium',
    missingData: priceVsStrikeMissingData('CC_OPEN'),
    test: (input) =>
      input.phase === 'CC_OPEN' && new Decimal(input.currentUnderlyingPrice!).gte(input.strike!),
    summary: coveredCallBreachSummary
  },
  {
    code: 'PMCC_ASSIGNMENT_RISK',
    urgency: 'medium',
    missingData: priceVsStrikeMissingData('PMCC_OPEN'),
    test: (input) => input.phase === 'PMCC_OPEN' && isPmccAssignmentRisk(input),
    summary: pmccAssignmentRiskSummary
  },
  {
    code: 'PMCC_LEAPS_ROLL_WINDOW',
    urgency: 'medium',
    missingData: (input) => {
      if (input.leapsDte === null) return MISSING_LEAPS_DTE
      return isNumeric(input.leapsStrike) ? null : MISSING_STRIKE
    },
    test: (input) =>
      // Stryker disable next-line ConditionalExpression: missingData skips a null leapsDte first; this only narrows the type
      input.leapsDte !== null && isInLeapsRollWindow(input.leapsDte),
    summary: pmccLeapsRollWindowSummary
  },
  {
    code: 'NO_SHORT_OPEN',
    urgency: 'medium',
    // Only a LEAPS-only PMCC can match, so only it can be missing the strike its summary prints.
    missingData: (input) =>
      LEG_PRESENT.short(input) || isNumeric(input.leapsStrike) ? null : MISSING_STRIKE,
    test: (input) => !LEG_PRESENT.short(input),
    summary: noShortOpenSummary
  }
]

export function evaluatePosition(input: AlertEvaluationInput): PositionEvaluation {
  const resolved: ResolvedThresholds = {
    managementWindowDte: resolveManagementWindowDte(
      input.managementWindowDteOverride,
      input.managementWindowDte ?? DEFAULT_MANAGEMENT_WINDOW_DTE
    ),
    profitTargetPercent: resolveProfitTarget(
      input.profitTargetPercentOverride,
      input.profitTargetPercentDefault ?? DEFAULT_PROFIT_TARGET_PERCENT
    )
  }
  const skipReason = (rule: RuleDefinition): string | null =>
    rule.missingData ? rule.missingData(input) : null

  const applicable = RULES.filter((rule) => LEG_PRESENT[RULE_LEG[rule.code]](input))

  const skipped = applicable.flatMap((rule): SkippedRule[] => {
    const reason = skipReason(rule)
    return reason === null ? [] : [{ ruleCode: rule.code, reason }]
  })

  const matches = applicable
    .filter((rule) => skipReason(rule) === null && rule.test(input, resolved))
    .map(
      (rule): AlertMatch => ({
        ruleCode: rule.code,
        urgency: rule.urgency,
        summary: rule.summary(input),
        quickAction: QUICK_ACTION_REVIEW
      })
    )

  return { matches, skipped }
}
