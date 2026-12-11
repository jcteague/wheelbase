// Wheel phase state machine.
// Pure engine — no database or broker imports allowed here.

import Decimal from 'decimal.js'
import {
  expirationNotPassedMessage,
  FEES_NOT_NEGATIVE,
  NO_OPEN_SHORT_TO_ASSIGN,
  NO_OPEN_SHORT_TO_RETIRE,
  pmccAssignmentIssues,
  pmccClosingDate,
  pmccCrossLegIssues,
  pmccLeapsCloseIssues,
  pmccLeapsRollIssues,
  pmccShortCloseIssues,
  pmccShortRollIssues,
  pmccSubsequentShortIssues,
  SHORT_CALL_ALREADY_OPEN,
  SHORT_CALL_OPEN,
  type PmccAssignedShortTerms,
  type PmccAssignmentValues,
  type PmccFillDateFloor,
  type PmccIssue,
  type PmccSubsequentShortContext,
  type PmccSubsequentShortField
} from './pmcc-rules'
import { ccRollFillDateIssues, type OpenLegDates } from './fill-date-window'
import { PMCC_ASSIGNMENT_SETTLEMENT } from '../schemas'
import type { OptionInstrumentType, PmccClosedPhase, PmccOpenPhase, WheelPhase } from './types'

export class ValidationError extends Error {
  constructor(
    public readonly field: string,
    public readonly code: string,
    message: string
  ) {
    super(message)
    this.name = 'ValidationError'
  }
}

export interface OpenWheelInput {
  ticker: string
  strike: string
  expiration: string
  contracts: number
  premiumPerContract: string
  fillDate: string
  referenceDate: string
}

export interface OpenWheelResult {
  phase: 'CSP_OPEN'
}

const TICKER_RE = /^[A-Z]{1,5}$/
const TICKER_MESSAGE = 'Ticker must be 1–5 uppercase letters'
const NO_OPEN_COVERED_CALL_MESSAGE = 'No open covered call on this position'

function requirePositiveStrike(strike: string, field: string = 'strike'): void {
  if (new Decimal(strike).lte(0)) {
    throw new ValidationError(field, 'must_be_positive', 'Strike must be positive')
  }
}

function requirePositiveDecimal(value: string, field: string, label: string): void {
  if (new Decimal(value).lte(0)) {
    throw new ValidationError(field, 'must_be_positive', `${label} must be greater than zero`)
  }
}

function requirePositivePremium(premiumPerContract: string): void {
  requirePositiveDecimal(premiumPerContract, 'premiumPerContract', 'Premium per contract')
}

function requirePositiveClosePrice(closePricePerContract: string): void {
  requirePositiveDecimal(closePricePerContract, 'closePricePerContract', 'Close price')
}

function requireCcOpenPhase(currentPhase: WheelPhase): void {
  if (currentPhase !== 'CC_OPEN') {
    throw new ValidationError('__phase__', 'invalid_phase', NO_OPEN_COVERED_CALL_MESSAGE)
  }
}

function requireFillDateOnOrAfterOpen(fillDate: string, openDate: string, message: string): void {
  if (fillDate < openDate) {
    throw new ValidationError('fillDate', 'close_date_before_open', message)
  }
}

export function openWheel(input: OpenWheelInput): OpenWheelResult {
  if (!TICKER_RE.test(input.ticker)) {
    throw new ValidationError('ticker', 'invalid_format', TICKER_MESSAGE)
  }

  requirePositiveStrike(input.strike)

  if (!Number.isInteger(input.contracts) || input.contracts <= 0) {
    throw new ValidationError(
      'contracts',
      'must_be_positive_integer',
      'Contracts must be a positive integer'
    )
  }

  requirePositivePremium(input.premiumPerContract)

  if (input.fillDate > input.referenceDate) {
    throw new ValidationError('fillDate', 'cannot_be_future', 'Fill date cannot be in the future')
  }

  if (input.expiration < input.fillDate) {
    throw new ValidationError(
      'expiration',
      'must_be_before_fill_date',
      'Expiration cannot be before fill date'
    )
  }

  return { phase: 'CSP_OPEN' }
}

export interface OpenPmccLegInput {
  underlying: string
  instrumentType: OptionInstrumentType
  deliverableShares: number
  strike: string
  expiration: string
  contracts: number
  fillPrice: string
  fillDate: string
  fees: string
}

export interface OpenPmccInput {
  ticker: string
  long: OpenPmccLegInput
  short: OpenPmccLegInput
  referenceDate: string
}

export interface OpenPmccResult {
  phase: 'PMCC_OPEN'
}

type PmccSide = 'long' | 'short'

/** Every field path `openPmcc` can reject on — a misspelled path is a typecheck failure. */
export type PmccField = 'ticker' | '__pair__' | `${PmccSide}.${keyof OpenPmccLegInput}`

const PMCC_SIDES: readonly PmccSide[] = ['long', 'short']

function rejectPmcc(field: PmccField | SellPmccShortField, code: string, message: string): never {
  throw new ValidationError(field, code, message)
}

/** Throws a shared-rule issue (`pmcc-rules.ts`) as the engine's `ValidationError`. */
function throwIssue({ field, code, message }: PmccIssue<string>): never {
  throw new ValidationError(field, code, message)
}

function requireCall(instrumentType: OptionInstrumentType, field: PmccField): void {
  if (instrumentType !== 'CALL') {
    rejectPmcc(field, 'not_a_call', 'PMCC entry requires two call options.')
  }
}

function requireStandardDeliverable(deliverableShares: number, field: PmccField): void {
  if (deliverableShares !== 100) {
    rejectPmcc(
      field,
      'nonstandard_deliverable',
      'This entry supports standard 100-share contracts only.'
    )
  }
}

function requirePositiveWholeContracts(
  contracts: number,
  field: PmccField | SellPmccShortField
): void {
  if (!Number.isInteger(contracts) || contracts <= 0) {
    rejectPmcc(field, 'must_be_positive_integer', 'Contracts must be a positive whole number.')
  }
}

function requirePositiveFillPrice(fillPrice: string, field: PmccField | SellPmccShortField): void {
  if (new Decimal(fillPrice).lte(0)) {
    rejectPmcc(field, 'must_be_positive', 'Actual fill price must be greater than zero.')
  }
}

function requireNonNegativeFees(fees: string, field: PmccField | SellPmccShortField): void {
  if (new Decimal(fees).lt(0)) {
    rejectPmcc(field, FEES_NOT_NEGATIVE.code, FEES_NOT_NEGATIVE.message)
  }
}

/**
 * Validates a poor man's covered call entry: a long LEAPS call plus a shorter-dated, higher-strike
 * short call on the same underlying, opened for a net debit. Rules are checked in a fixed order
 * (per-leg rules long then short, then the cross-leg rules shared with the entry form via
 * `pmccCrossLegIssues`) and the first failure throws. ISO dates compare as strings.
 */
export function openPmcc(input: OpenPmccInput): OpenPmccResult {
  const { long, short, referenceDate } = input
  function eachLeg(check: (leg: OpenPmccLegInput, side: PmccSide) => void): void {
    PMCC_SIDES.forEach((side) => check(input[side], side))
  }

  if (!TICKER_RE.test(input.ticker)) {
    rejectPmcc('ticker', 'invalid_format', TICKER_MESSAGE)
  }
  eachLeg((leg, side) => {
    if (leg.underlying !== input.ticker) {
      rejectPmcc(
        `${side}.underlying`,
        'underlying_mismatch',
        'Both calls must have the same underlying.'
      )
    }
  })
  eachLeg((leg, side) => requireCall(leg.instrumentType, `${side}.instrumentType`))
  eachLeg((leg, side) =>
    requireStandardDeliverable(leg.deliverableShares, `${side}.deliverableShares`)
  )
  eachLeg((leg, side) => requirePositiveWholeContracts(leg.contracts, `${side}.contracts`))
  if (long.contracts !== short.contracts) {
    rejectPmcc(
      'short.contracts',
      'quantity_mismatch',
      'Opening quantities must match for this PMCC entry.'
    )
  }
  eachLeg((leg, side) => requirePositiveStrike(leg.strike, `${side}.strike` satisfies PmccField))
  eachLeg((leg, side) => requirePositiveFillPrice(leg.fillPrice, `${side}.fillPrice`))
  eachLeg((leg, side) => requireNonNegativeFees(leg.fees, `${side}.fees`))
  const [crossLegIssue] = pmccCrossLegIssues({ long, short, referenceDate })
  if (crossLegIssue) throwIssue(crossLegIssue)

  return { phase: 'PMCC_OPEN' }
}

export interface CloseCspInput {
  currentPhase: WheelPhase
  closePricePerContract: string
  openPremiumPerContract: string
  closeFillDate: string
  openFillDate: string
  expiration: string
}

export interface CloseCspResult {
  phase: 'CSP_CLOSED_PROFIT' | 'CSP_CLOSED_LOSS'
}

export function closeCsp(input: CloseCspInput): CloseCspResult {
  if (input.currentPhase !== 'CSP_OPEN') {
    throw new ValidationError('__phase__', 'invalid_phase', 'Position is not in CSP_OPEN phase')
  }

  requirePositiveClosePrice(input.closePricePerContract)

  if (input.closeFillDate < input.openFillDate) {
    throw new ValidationError(
      'fillDate',
      'close_date_before_open',
      'Close date cannot be before the open date'
    )
  }

  if (input.closeFillDate > input.expiration) {
    throw new ValidationError(
      'fillDate',
      'close_date_after_expiration',
      'Close date cannot be after expiration date'
    )
  }

  const netPnl = new Decimal(input.openPremiumPerContract).minus(input.closePricePerContract)
  return { phase: netPnl.gt(0) ? 'CSP_CLOSED_PROFIT' : 'CSP_CLOSED_LOSS' }
}

export interface ExpireCspInput {
  currentPhase: WheelPhase
  expirationDate: string
  referenceDate: string
}

export interface ExpireCspResult {
  phase: 'WHEEL_COMPLETE'
}

export function expireCsp(input: ExpireCspInput): ExpireCspResult {
  if (input.currentPhase !== 'CSP_OPEN') {
    throw new ValidationError('__phase__', 'invalid_phase', 'Position is not in CSP_OPEN phase')
  }

  if (input.referenceDate < input.expirationDate) {
    throw new ValidationError(
      'expiration',
      'too_early',
      'Cannot record expiration before the expiration date'
    )
  }

  return { phase: 'WHEEL_COMPLETE' }
}

export interface OpenCoveredCallInput {
  currentPhase: WheelPhase
  strike: string
  contracts: number
  positionContracts: number
  premiumPerContract: string
  fillDate: string
  assignmentDate: string
  referenceDate: string
  expiration: string
}

export interface OpenCoveredCallResult {
  phase: 'CC_OPEN'
}

export function openCoveredCall(input: OpenCoveredCallInput): OpenCoveredCallResult {
  if (input.currentPhase === 'CC_OPEN') {
    throw new ValidationError(
      '__phase__',
      'invalid_phase',
      'A covered call is already open on this position'
    )
  }

  if (input.currentPhase !== 'HOLDING_SHARES') {
    throw new ValidationError(
      '__phase__',
      'invalid_phase',
      'Position is not in HOLDING_SHARES phase'
    )
  }

  requirePositiveStrike(input.strike)
  requirePositivePremium(input.premiumPerContract)

  if (input.contracts > input.positionContracts) {
    throw new ValidationError(
      'contracts',
      'exceeds_shares',
      `Contracts cannot exceed shares held (${input.positionContracts})`
    )
  }

  if (input.fillDate < input.assignmentDate) {
    throw new ValidationError(
      'fillDate',
      'before_assignment',
      'Fill date cannot be before the assignment date'
    )
  }

  if (input.fillDate > input.referenceDate) {
    throw new ValidationError('fillDate', 'cannot_be_future', 'Fill date cannot be in the future')
  }

  if (input.expiration < input.fillDate) {
    throw new ValidationError(
      'expiration',
      'before_fill_date',
      'Expiration cannot be before fill date'
    )
  }

  return { phase: 'CC_OPEN' }
}

export interface RecordCallAwayInput {
  currentPhase: WheelPhase
  contracts: number
  fillDate: string
  ccOpenFillDate: string
}

export interface RecordCallAwayResult {
  phase: 'WHEEL_COMPLETE'
}

export function recordCallAway(input: RecordCallAwayInput): RecordCallAwayResult {
  requireCcOpenPhase(input.currentPhase)

  if (input.contracts > 1) {
    throw new ValidationError(
      'contracts',
      'multi_contract_unsupported',
      'Multi-contract call-away is not yet supported'
    )
  }

  requireFillDateOnOrAfterOpen(
    input.fillDate,
    input.ccOpenFillDate,
    'Fill date cannot be before the CC open date'
  )

  return { phase: 'WHEEL_COMPLETE' }
}

export interface RecordAssignmentInput {
  currentPhase: WheelPhase
  assignmentDate: string
  openFillDate: string
}

export interface RecordAssignmentResult {
  phase: 'HOLDING_SHARES'
}

export function recordAssignment(input: RecordAssignmentInput): RecordAssignmentResult {
  if (input.currentPhase !== 'CSP_OPEN') {
    throw new ValidationError(
      '__phase__',
      'invalid_phase',
      'Assignment can only be recorded on a CSP_OPEN position'
    )
  }

  if (input.assignmentDate < input.openFillDate) {
    throw new ValidationError(
      'assignmentDate',
      'date_before_open',
      'Assignment date cannot be before the CSP open date'
    )
  }

  return { phase: 'HOLDING_SHARES' }
}

export interface ExpireCcInput {
  currentPhase: WheelPhase
  expirationDate: string
  referenceDate: string
}

export interface ExpireCcResult {
  phase: 'HOLDING_SHARES'
}

export function expireCc(input: ExpireCcInput): ExpireCcResult {
  if (input.currentPhase !== 'CC_OPEN') {
    throw new ValidationError('__phase__', 'invalid_phase', 'No open covered call on this position')
  }

  if (input.referenceDate < input.expirationDate) {
    throw new ValidationError(
      'expiration',
      'too_early',
      `Cannot record expiration before the expiration date (${input.expirationDate})`
    )
  }

  return { phase: 'HOLDING_SHARES' }
}

export interface CloseCoveredCallInput {
  currentPhase: WheelPhase
  closePricePerContract: string
  openFillDate: string
  fillDate: string
  expiration: string
}

export interface CloseCoveredCallResult {
  phase: 'HOLDING_SHARES'
}

export function closeCoveredCall(input: CloseCoveredCallInput): CloseCoveredCallResult {
  requireCcOpenPhase(input.currentPhase)

  requirePositiveClosePrice(input.closePricePerContract)

  requireFillDateOnOrAfterOpen(
    input.fillDate,
    input.openFillDate,
    'Fill date cannot be before the CC open date'
  )

  if (input.fillDate > input.expiration) {
    throw new ValidationError(
      'fillDate',
      'close_date_after_expiration',
      'Fill date cannot be after the CC expiration date — use Record Expiry instead'
    )
  }

  return { phase: 'HOLDING_SHARES' }
}

export interface RollCspInput {
  currentPhase: WheelPhase
  currentExpiration: string
  newExpiration: string
  costToClosePerContract: string
  newPremiumPerContract: string
}

export interface RollCspResult {
  phase: 'CSP_OPEN'
}

export function rollCsp(input: RollCspInput): RollCspResult {
  if (input.currentPhase !== 'CSP_OPEN') {
    throw new ValidationError('__phase__', 'invalid_phase', 'Position is not in CSP_OPEN phase')
  }

  if (input.newExpiration <= input.currentExpiration) {
    throw new ValidationError(
      'newExpiration',
      'must_be_after_current',
      'New expiration must be after the current expiration'
    )
  }

  requirePositiveDecimal(input.costToClosePerContract, 'costToClosePerContract', 'Cost to close')
  requirePositiveDecimal(input.newPremiumPerContract, 'newPremiumPerContract', 'New premium')

  return { phase: 'CSP_OPEN' }
}

/** [US-127] The open covered call a roll buys back: its strike and its fill-date window. */
export type OpenCoveredCallTerms = OpenLegDates & { readonly strike: string }

export interface RollCcInput {
  currentPhase: WheelPhase
  /** The open covered call being rolled; `null` when the position has none. */
  openCall: OpenCoveredCallTerms | null
  /** The roll's fill date. */
  fillDate: string
  /** Eastern ISO day the fill date is judged against. */
  referenceDate: string
  newStrike: string
  newExpiration: string
  costToClosePerContract: string
  newPremiumPerContract: string
}

export interface RollCcResult {
  phase: 'CC_OPEN'
}

/**
 * Validates rolling a covered call. Rules run in a fixed order and the first failure throws:
 * phase → open call → [US-127] fill-date window (on/after the open call's sale, on/before its
 * expiration, not after `referenceDate`) → new expiration on/after current → changed → money.
 */
export function rollCc(input: RollCcInput): RollCcResult {
  requireCcOpenPhase(input.currentPhase)

  const { openCall } = input
  if (openCall === null) {
    throw new ValidationError('__root__', 'no_open_covered_call', NO_OPEN_COVERED_CALL_MESSAGE)
  }

  const [fillDateIssue] = ccRollFillDateIssues({
    openLeg: openCall,
    fillDate: input.fillDate,
    today: input.referenceDate
  })
  if (fillDateIssue) throwIssue(fillDateIssue)

  if (input.newExpiration < openCall.expiration) {
    throw new ValidationError(
      'newExpiration',
      'must_be_on_or_after_current',
      'New expiration must be on or after the current expiration'
    )
  }

  if (input.newStrike === openCall.strike && input.newExpiration === openCall.expiration) {
    throw new ValidationError(
      '__roll__',
      'no_change',
      'Roll must change at least one of strike or expiration'
    )
  }

  requirePositiveDecimal(input.costToClosePerContract, 'costToClosePerContract', 'Cost to close')
  requirePositiveDecimal(input.newPremiumPerContract, 'newPremiumPerContract', 'New premium')

  return { phase: 'CC_OPEN' }
}

/** [US-104] The PMCC phase guard — shared by every PMCC write engine and the services' leg lookup. */
export function requirePmccOpenPhase(
  currentPhase: WheelPhase
): asserts currentPhase is PmccOpenPhase {
  if (currentPhase !== 'PMCC_OPEN') {
    throw new ValidationError('__phase__', 'invalid_phase', 'Position is not in PMCC_OPEN phase')
  }
}

/** The strike and expiration of a PMCC leg — what the LEAPS roll rules compare. */
export interface PmccLegTerms {
  strike: string
  expiration: string
}

/** A PMCC leg's terms and the day it was filled — what a roll's fill-date rules compare. */
export interface PmccFilledLegTerms extends PmccLegTerms {
  fillDate: string
}

/** The terms of a PMCC short call the roll rules read; callers may pass a richer leg. */
export type PmccShortCallTerms = PmccFilledLegTerms

const NO_OPEN_SHORT_TO_ROLL = {
  code: 'no_open_short_call',
  message: 'This PMCC has no open short call to roll.'
} as const

/**
 * The open short call a roll or a retirement acts on, returned as the caller's own leg. A PMCC
 * holding only its LEAPS has none and is rejected on `__root__` with the action's own message.
 */
function requireOpenShort<S extends PmccShortCallTerms>(
  openShort: S | null,
  rule: Pick<PmccIssue<string>, 'code' | 'message'>
): S {
  if (openShort === null) throwIssue({ field: '__root__', ...rule })
  return openShort
}

export interface RollPmccShortCallInput<S extends PmccShortCallTerms = PmccShortCallTerms> {
  currentPhase: WheelPhase
  /** The open short call being rolled; `null` when the PMCC holds only its LEAPS. */
  openShort: S | null
  leapsExpiration: string
  /** The roll's fill date; must be on or after the open short's own fill date. */
  fillDate: string
  /** Omitted for a roll out at the current strike. */
  newStrike?: string
  newExpiration: string
  costToClosePerContract: string
  newPremiumPerContract: string
}

export interface RollPmccShortCallAccepted<S extends PmccShortCallTerms = PmccShortCallTerms> {
  phase: 'PMCC_OPEN'
  /** The caller's open short, now known to exist. */
  openShort: S
  /** The replacement strike — the current strike when the input omitted it. */
  newStrike: string
}

/**
 * [US-104] Validates rolling a PMCC's short call. Rules run in a fixed order and the first
 * failure throws: phase → open short → fill date (on/after the open, on/before its expiration) →
 * money → strike → LEAPS coverage → on/after current → after the roll fill → changed. The phase
 * is unchanged.
 */
export function rollPmccShortCall<S extends PmccShortCallTerms>(
  input: RollPmccShortCallInput<S>
): RollPmccShortCallAccepted<S> {
  requirePmccOpenPhase(input.currentPhase)

  const openShort = requireOpenShort(input.openShort, NO_OPEN_SHORT_TO_ROLL)
  const newStrike = input.newStrike ?? openShort.strike
  const [firstIssue] = pmccShortRollIssues({ ...input, openShort, newStrike })
  // The fill-date rules lead the list and are checked before the money rules; the rest after.
  if (firstIssue?.field === 'fillDate') throwIssue(firstIssue)

  requirePositiveDecimal(input.costToClosePerContract, 'costToClosePerContract', 'Cost to close')
  requirePositiveDecimal(
    input.newPremiumPerContract,
    'newPremiumPerContract',
    'Replacement premium'
  )
  requirePositiveStrike(newStrike, 'newStrike')

  if (firstIssue) throwIssue(firstIssue)

  return { phase: 'PMCC_OPEN', openShort, newStrike }
}

export interface ExpirePmccShortInput<S extends PmccShortCallTerms = PmccShortCallTerms> {
  currentPhase: WheelPhase
  /** The open short call; `null` when the PMCC holds only its LEAPS. */
  openShort: S | null
  /** The Eastern valuation date; the expiration must be strictly before it. */
  referenceDate: string
}

export interface ExpirePmccShortAccepted<S extends PmccShortCallTerms = PmccShortCallTerms> {
  phase: 'PMCC_OPEN'
  /** The caller's open short, now known to exist. */
  openShort: S
  /** The terminal leg's fill date: always the contract's expiration. */
  fillDate: S['expiration']
}

/**
 * [US-119] Validates recording a PMCC short call's expiration. Rules run in a fixed order and the
 * first failure throws: phase → open short → the reference date strictly after the expiration.
 * The phase is unchanged and the terminal leg fills on the expiration.
 */
export function expirePmccShort<S extends PmccShortCallTerms>(
  input: ExpirePmccShortInput<S>
): ExpirePmccShortAccepted<S> {
  requirePmccOpenPhase(input.currentPhase)

  const openShort = requireOpenShort(input.openShort, NO_OPEN_SHORT_TO_RETIRE)
  if (input.referenceDate <= openShort.expiration) {
    throwIssue({
      field: 'expiration',
      code: 'too_early',
      message: expirationNotPassedMessage(openShort.expiration)
    })
  }

  return { phase: 'PMCC_OPEN', openShort, fillDate: openShort.expiration }
}

export interface ClosePmccShortEarlyInput<S extends PmccShortCallTerms = PmccShortCallTerms> {
  currentPhase: WheelPhase
  /** The open short call; `null` when the PMCC holds only its LEAPS. */
  openShort: S | null
  /** Per-share buyback price, 4-dp string. */
  costToClosePerContract: string
  /** 4-dp string; '0.0000' when the trader entered none. */
  fees: string
  fillDate: string
  /** The Eastern valuation date; the fill date may not be after it. */
  referenceDate: string
}

export interface ClosePmccShortEarlyAccepted<S extends PmccShortCallTerms = PmccShortCallTerms> {
  phase: 'PMCC_OPEN'
  /** The caller's open short, now known to exist. */
  openShort: S
}

/**
 * [US-119] Validates buying back a PMCC short call before its expiration. Rules run in a fixed
 * order and the first failure throws: phase → open short → cost to close → fees → the fill-date
 * rules shared with the Close Short Early form (`pmccShortCloseIssues`). A cost above the credit
 * is a losing cycle, not an error. The phase is unchanged.
 */
export function closePmccShortEarly<S extends PmccShortCallTerms>(
  input: ClosePmccShortEarlyInput<S>
): ClosePmccShortEarlyAccepted<S> {
  requirePmccOpenPhase(input.currentPhase)

  const openShort = requireOpenShort(input.openShort, NO_OPEN_SHORT_TO_RETIRE)
  requirePositiveDecimal(input.costToClosePerContract, 'costToClosePerContract', 'Cost to close')
  requireNonNegativeFees(input.fees, 'fees')

  const [firstIssue] = pmccShortCloseIssues({
    openShort,
    fillDate: input.fillDate,
    today: input.referenceDate
  })
  if (firstIssue) throwIssue(firstIssue)

  return { phase: 'PMCC_OPEN', openShort }
}

/** Every field `sellPmccShort` can reject on: the shared rules' fields plus the money fields,
 *  the open-short guard's `__root__` and the phase guard's `__phase__`. */
export type SellPmccShortField =
  | PmccSubsequentShortField
  | 'fillPrice'
  | 'fees'
  | '__root__'
  | '__phase__'

export interface SellPmccShortInput extends PmccSubsequentShortContext {
  currentPhase: WheelPhase
  /** The PMCC's open short call; must be `null` — only one short call can be open at a time. */
  openShort: PmccShortCallTerms | null
  strike: string
  expiration: string
  contracts: number
  /** The actual sale price per share. */
  fillPrice: string
  fees: string
  fillDate: string
}

/** A sale does not move the phase. */
export interface SellPmccShortAccepted {
  phase: 'PMCC_OPEN'
}

/**
 * [US-115] Validates selling a subsequent short call against a PMCC's open LEAPS. Rules run in
 * the order of data-model §3 and the first failure throws: phase → no open short → contracts →
 * strike → sale price → fees → the rules shared with the Sell Short Call form
 * (`pmccSubsequentShortIssues`). The phase is unchanged.
 */
export function sellPmccShort(input: SellPmccShortInput): SellPmccShortAccepted {
  requirePmccOpenPhase(input.currentPhase)
  // The mirror of rollPmccShortCall's no-open-short guard: an open short is rolled, not added to.
  if (input.openShort !== null) throwIssue({ field: '__root__', ...SHORT_CALL_ALREADY_OPEN })

  requirePositiveWholeContracts(input.contracts, 'contracts')
  requirePositiveStrike(input.strike)
  requirePositiveFillPrice(input.fillPrice, 'fillPrice')
  requireNonNegativeFees(input.fees, 'fees')

  const [firstIssue] = pmccSubsequentShortIssues({ ...input, short: input })
  if (firstIssue) throwIssue(firstIssue)

  return { phase: 'PMCC_OPEN' }
}

export interface RollPmccLeapsInput {
  currentPhase: WheelPhase
  /** The open LEAPS being rolled. */
  currentLeaps: PmccLegTerms
  /** The open short call the replacement must cover; `null` when the PMCC holds only its LEAPS. */
  openShort: PmccLegTerms | null
  /** The latest fill date among the position's legs (`latestFillDate`); never before the LEAPS' fill. */
  lastEventDate: string
  /** The roll's fill date; on/before the current LEAPS' expiration, on/after `lastEventDate`. */
  fillDate: string
  newStrike: string
  newExpiration: string
  proceedsPerContract: string
  replacementDebitPerContract: string
}

export interface RollPmccLeapsAccepted {
  phase: 'PMCC_OPEN'
}

/**
 * [US-105] Validates rolling a PMCC's LEAPS. Rules run in a fixed order and the first failure
 * throws: phase → proceeds → replacement debit → strike positive → fill date (on/before the
 * LEAPS' expiration, on/after the last recorded event) → covers the open short → strike below the open short →
 * after the roll fill → changed. The two shape rules are skipped with no open short. There is
 * deliberately no on-or-after-current rule. The phase is unchanged.
 */
export function rollPmccLeaps(input: RollPmccLeapsInput): RollPmccLeapsAccepted {
  requirePmccOpenPhase(input.currentPhase)
  requirePositiveDecimal(input.proceedsPerContract, 'proceedsPerContract', 'Proceeds from close')
  requirePositiveDecimal(
    input.replacementDebitPerContract,
    'replacementDebitPerContract',
    'Replacement debit'
  )
  requirePositiveStrike(input.newStrike, 'newStrike')

  const [firstIssue] = pmccLeapsRollIssues(input)
  if (firstIssue) throwIssue(firstIssue)

  return { phase: 'PMCC_OPEN' }
}

export interface ClosePmccLeapsInput {
  currentPhase: WheelPhase
  /** The open short call; `null` when the PMCC holds only its LEAPS — the only state that closes. */
  openShort: PmccLegTerms | null
  /** The actual sale price per share, 4-dp string. */
  salePricePerShare: string
  /** 4-dp string; '0.0000' when the trader entered none. */
  fees: string
  fillDate: string
  /** The binding fill-date floor (`pmccFillDateFloor`). */
  floor: PmccFillDateFloor
  /** The New York date the fill may not be after. */
  today: string
}

/** Selling the LEAPS ends the PMCC. */
export interface ClosePmccLeapsAccepted {
  phase: PmccClosedPhase
}

/**
 * [US-120] Validates closing a PMCC by selling its LEAPS. Rules run in a fixed order and the first
 * failure throws: phase → no open short (selling the LEAPS under one would leave it naked) → the
 * rules shared with the Close Position form (`pmccLeapsCloseIssues`). The position ends in
 * `PMCC_CLOSED`.
 */
export function closePmccLeaps(input: ClosePmccLeapsInput): ClosePmccLeapsAccepted {
  requirePmccOpenPhase(input.currentPhase)
  if (input.openShort !== null) throwIssue({ field: '__root__', ...SHORT_CALL_OPEN })

  const [firstIssue] = pmccLeapsCloseIssues(input)
  if (firstIssue) throwIssue(firstIssue)

  return { phase: 'PMCC_CLOSED' }
}

export interface AssignPmccShortInput extends Omit<PmccAssignmentValues, 'openShort'> {
  currentPhase: WheelPhase
  /** The open short call being assigned; `null` when the PMCC holds only its LEAPS. */
  openShort: PmccAssignedShortTerms | null
}

/** The outcome of a settlement: an exercise or a sale ends the PMCC; a cover keeps the LEAPS. */
export type AssignPmccShortAccepted =
  | {
      settlement: 'EXERCISE' | 'SELL_AND_COVER'
      phase: PmccClosedPhase
      closes: true
      closingDate: string
    }
  | { settlement: 'COVER_AND_KEEP'; phase: PmccOpenPhase; closes: false; closingDate: string }

/**
 * [US-111] Validates recording the assignment of a PMCC's short call. Rules run in a fixed order
 * and the first failure throws: phase → open short → the rules shared with the Record Assignment
 * form (`pmccAssignmentIssues`). The outcome comes from `PMCC_ASSIGNMENT_SETTLEMENT`, and the
 * closing date is the one the snapshot is written for (`pmccClosingDate`).
 */
export function assignPmccShort(input: AssignPmccShortInput): AssignPmccShortAccepted {
  requirePmccOpenPhase(input.currentPhase)

  const openShort = requireOpenShort(input.openShort, NO_OPEN_SHORT_TO_ASSIGN)
  const [firstIssue] = pmccAssignmentIssues({ ...input, openShort })
  if (firstIssue) throwIssue(firstIssue)

  const { settlement } = input
  const closingDate = pmccClosingDate(input)
  // One lookup per settlement family, so the literal phase and `closes` narrow together.
  // Stryker disable next-line ConditionalExpression,EqualityOperator,BlockStatement,StringLiteral: equivalent — both branches return the same value; the split only lets TypeScript narrow
  if (settlement === 'COVER_AND_KEEP') {
    const { phase, closes } = PMCC_ASSIGNMENT_SETTLEMENT[settlement]
    return { settlement, phase, closes, closingDate }
  }
  const { phase, closes } = PMCC_ASSIGNMENT_SETTLEMENT[settlement]
  return { settlement, phase, closes, closingDate }
}
