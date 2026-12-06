// Cost basis math.
// Pure engine — no database or broker imports allowed here.
//
// Formula: assignment_strike - CSP_premiums - CC_premiums + roll_debits - roll_credits

import Decimal from 'decimal.js'
import { fixed4, money4 } from '../../shared/decimal-text'
import { netDirection, type NetDirection } from '../../shared/net-direction'
import { toFiniteDecimal } from './finite-decimal'

Decimal.set({ rounding: Decimal.ROUND_HALF_UP })

const SHARES_PER_CONTRACT = 100

export interface CspLegInput {
  strike: string
  premiumPerContract: string
  contracts: number
}

export interface CostBasisResult {
  basisPerShare: string
  totalPremiumCollected: string
}

function round4(value: Decimal): Decimal {
  return value.toDecimalPlaces(4)
}

/** The shares `contracts` option contracts cover: 100 each. */
export function sharesFromContracts(contracts: number): number {
  return contracts * SHARES_PER_CONTRACT
}

/** An option mid as a Decimal; throws `<name> must be >= 0` unless it is a finite, non-negative number. */
function parseMid(value: string, name: string): Decimal {
  const mid = toFiniteDecimal(value)
  if (mid === null || mid.lt(0)) {
    throw new Error(`${name} must be >= 0`)
  }
  return mid
}

/** Throws a `RangeError` unless `contracts` is a positive integer. */
function assertPositiveContracts(contracts: number, name = 'contracts'): void {
  if (!Number.isInteger(contracts) || contracts < 1) {
    throw new RangeError(`${name} must be a positive integer`)
  }
}

/** The string as a finite Decimal; throws `<name> must be a finite number` (a `RangeError`) otherwise. */
function parseFinite(value: string, name: string): Decimal {
  const parsed = toFiniteDecimal(value)
  if (parsed === null) {
    throw new RangeError(`${name} must be a finite number`)
  }
  return parsed
}

function calculateCycleDays(positionOpenedDate: string, fillDate: string): number {
  const openedMs = new Date(positionOpenedDate).getTime()
  const fillMs = new Date(fillDate).getTime()
  return Math.round((fillMs - openedMs) / (1000 * 60 * 60 * 24))
}

export function calculateInitialCspBasis(leg: CspLegInput): CostBasisResult {
  const strike = new Decimal(leg.strike)
  const premium = new Decimal(leg.premiumPerContract)

  const basisPerShare = round4(strike.minus(premium))
  const totalPremiumCollected = round4(premium.times(sharesFromContracts(leg.contracts)))

  return {
    basisPerShare: basisPerShare.toString(),
    totalPremiumCollected: totalPremiumCollected.toString()
  }
}

export interface CspCloseInput {
  openPremiumPerContract: string
  closePricePerContract: string
  contracts: number
}

export interface CspCloseResult {
  finalPnl: string
  pnlPercentage: string
}

export interface CspExpirationInput {
  openPremiumPerContract: string
  contracts: number
}

export interface CspExpirationResult {
  finalPnl: string
  pnlPercentage: string
}

export function calculateCspClose(input: CspCloseInput): CspCloseResult {
  const openPremium = new Decimal(input.openPremiumPerContract)
  const closePrice = new Decimal(input.closePricePerContract)
  const netPnlPerContract = openPremium.minus(closePrice)

  const finalPnl = round4(netPnlPerContract.times(sharesFromContracts(input.contracts)))
  const pnlPercentage = round4(netPnlPerContract.dividedBy(openPremium).times(100))

  return {
    finalPnl: money4(finalPnl),
    pnlPercentage: fixed4(pnlPercentage)
  }
}

export interface AssignmentBasisLeg {
  legRole: string
  premiumPerContract: string
  contracts: number
  label?: string
}

export interface AssignmentBasisInput {
  strike: string
  contracts: number
  premiumLegs: AssignmentBasisLeg[]
}

export interface WaterfallEntry {
  label: string
  amount: string
}

export interface AssignmentBasisResult {
  basisPerShare: string
  sharesHeld: number
  totalPremiumCollected: string
  premiumWaterfall: WaterfallEntry[]
}

const LEG_ROLE_LABEL: Record<string, string> = {
  CSP_OPEN: 'CSP premium',
  ROLL_TO: 'Roll credit'
}

export function calculateAssignmentBasis(input: AssignmentBasisInput): AssignmentBasisResult {
  const strike = new Decimal(input.strike)

  const totalPremiumPerShare = input.premiumLegs.reduce(
    (sum, leg) => sum.plus(new Decimal(leg.premiumPerContract)),
    new Decimal(0)
  )

  const totalPremiumCollected = input.premiumLegs.reduce(
    (sum, leg) =>
      sum.plus(new Decimal(leg.premiumPerContract).times(sharesFromContracts(leg.contracts))),
    new Decimal(0)
  )

  const premiumWaterfall: WaterfallEntry[] = input.premiumLegs.map((leg) => ({
    label: leg.label ?? LEG_ROLE_LABEL[leg.legRole] ?? leg.legRole,
    amount: leg.premiumPerContract
  }))

  return {
    basisPerShare: money4(strike.minus(totalPremiumPerShare)),
    sharesHeld: sharesFromContracts(input.contracts),
    totalPremiumCollected: money4(totalPremiumCollected),
    premiumWaterfall
  }
}

export interface CcOpenBasisInput {
  prevBasisPerShare: string
  prevTotalPremiumCollected: string
  ccPremiumPerContract: string
  contracts: number
  positionContracts: number
}

export interface CcOpenBasisResult {
  basisPerShare: string
  totalPremiumCollected: string
}

export function calculateCcOpenBasis(input: CcOpenBasisInput): CcOpenBasisResult {
  const prev = new Decimal(input.prevBasisPerShare)
  const premium = new Decimal(input.ccPremiumPerContract)
  const prevTotal = new Decimal(input.prevTotalPremiumCollected)

  // Prorate per-share basis reduction: total CC income spread across all shares held
  const totalCcIncome = premium.times(sharesFromContracts(input.contracts))
  const totalShares = sharesFromContracts(input.positionContracts)
  const basisReductionPerShare = totalCcIncome.dividedBy(totalShares)
  const basisPerShare = round4(prev.minus(basisReductionPerShare))
  const totalPremiumCollected = round4(prevTotal.plus(totalCcIncome))

  return {
    basisPerShare: money4(basisPerShare),
    totalPremiumCollected: money4(totalPremiumCollected)
  }
}

export function calculateCspExpiration(input: CspExpirationInput): CspExpirationResult {
  const openPremium = new Decimal(input.openPremiumPerContract)

  // CSP expires worthless: we keep 100% of the premium
  const finalPnl = round4(openPremium.times(sharesFromContracts(input.contracts)))

  return {
    finalPnl: money4(finalPnl),
    pnlPercentage: '100.0000'
  }
}

export interface CcCloseInput {
  openPremiumPerContract: string
  closePricePerContract: string
  contracts: number
}

export interface CcCloseResult {
  ccLegPnl: string
}

export function calculateCcClose(input: CcCloseInput): CcCloseResult {
  const open = new Decimal(input.openPremiumPerContract)
  const close = new Decimal(input.closePricePerContract)
  const ccLegPnl = round4(open.minus(close).times(sharesFromContracts(input.contracts)))
  return { ccLegPnl: money4(ccLegPnl) }
}

export interface CallAwayInput {
  ccStrike: string
  basisPerShare: string
  contracts: number
  positionOpenedDate: string
  fillDate: string
}

export interface CallAwayResult {
  finalPnl: string
  capitalDeployed: string
  cycleDays: number
  annualizedReturn: string
}

export interface RollBasisInput {
  prevBasisPerShare: string
  prevTotalPremiumCollected: string
  costToClosePerContract: string
  newPremiumPerContract: string
  contracts: number
  legType: 'CSP' | 'CC'
  prevStrike?: string
  newStrike?: string
  /** Required for CC rolls to prorate basis reduction across all held shares */
  positionContracts?: number
}

export interface RollBasisResult {
  basisPerShare: string
  totalPremiumCollected: string
}

export function calculateRollBasis(input: RollBasisInput): RollBasisResult {
  if (
    input.legType === 'CSP' &&
    (input.prevStrike === undefined || input.newStrike === undefined)
  ) {
    throw new Error('calculateRollBasis: prevStrike and newStrike are required for CSP rolls')
  }

  if (input.legType === 'CC' && input.positionContracts === undefined) {
    throw new Error('calculateRollBasis: positionContracts is required for CC rolls')
  }

  const net = new Decimal(input.newPremiumPerContract).minus(input.costToClosePerContract)
  const prev = new Decimal(input.prevBasisPerShare)
  const netTotal = net.times(sharesFromContracts(input.contracts))

  let basisPerShare: Decimal

  if (input.legType === 'CC') {
    // Prorate CC roll basis reduction across all held shares (like calculateCcOpenBasis)
    const totalShares = sharesFromContracts(input.positionContracts!)
    const basisReductionPerShare = netTotal.dividedBy(totalShares)
    basisPerShare = round4(prev.minus(basisReductionPerShare))
  } else {
    const isCspDifferentStrike = input.newStrike !== input.prevStrike
    basisPerShare = isCspDifferentStrike
      ? round4(prev.plus(new Decimal(input.newStrike!).minus(input.prevStrike!)).minus(net))
      : round4(prev.minus(net))
  }

  const totalPremiumCollected = round4(new Decimal(input.prevTotalPremiumCollected).plus(netTotal))

  return {
    basisPerShare: money4(basisPerShare),
    totalPremiumCollected: money4(totalPremiumCollected)
  }
}

export interface UnrealizedPnlInput {
  entryPremium: string
  currentMid: string
  contracts: number
}

export interface UnrealizedPnlResult {
  pnl: string
  pnlPercent: string
  maxProfit: string
}

export function computeUnrealizedPnl(input: UnrealizedPnlInput): UnrealizedPnlResult {
  const entry = new Decimal(input.entryPremium)
  if (!entry.isFinite() || entry.lte(0)) {
    throw new Error('entryPremium must be > 0')
  }
  const current = parseMid(input.currentMid, 'currentMid')
  assertPositiveContracts(input.contracts)

  const shares = sharesFromContracts(input.contracts)
  const maxProfitDec = entry.times(shares)
  const pnlDec = entry.minus(current).times(shares)
  const pnlPercentDec = pnlDec.dividedBy(maxProfitDec).times(100)

  return {
    pnl: money4(pnlDec),
    pnlPercent: fixed4(pnlPercentDec),
    maxProfit: money4(maxProfitDec)
  }
}

export interface PmccUnrealizedPnlInput {
  legs: { side: 'LONG' | 'SHORT'; mid: string; contracts: number }[]
  basisTotal: string
}

export interface PmccUnrealizedPnlResult {
  gross: string
  pnl: string
  pnlPercentOfBasis: string | null
}

/** One leg's signed mark in dollars: `+` for the LEAPS, `−` for a short. Throws on a bad mid or count. */
function legMarkDollars(leg: PmccUnrealizedPnlInput['legs'][number]): Decimal {
  const mid = parseMid(leg.mid, 'mid')
  assertPositiveContracts(leg.contracts)
  const dollars = mid.times(sharesFromContracts(leg.contracts))
  return leg.side === 'SHORT' ? dollars.negated() : dollars
}

/** Marks every open PMCC leg at its mid and nets the result against the position's cost basis. */
export function computePmccUnrealizedPnl(input: PmccUnrealizedPnlInput): PmccUnrealizedPnlResult {
  const basisTotal = parseFinite(input.basisTotal, 'basisTotal')
  if (!input.legs.some((leg) => leg.side === 'LONG')) {
    throw new Error('legs must include a LONG leg')
  }
  const marks = input.legs.map(legMarkDollars)

  const gross = marks.reduce((total, mark) => total.plus(mark), new Decimal(0))
  const pnl = gross.minus(basisTotal)

  return {
    gross: money4(gross),
    pnl: money4(pnl),
    pnlPercentOfBasis: basisTotal.gt(0) ? fixed4(pnl.dividedBy(basisTotal).times(100)) : null
  }
}

export function calculateCallAway(input: CallAwayInput): CallAwayResult {
  const ccStrike = new Decimal(input.ccStrike)
  const basisPerShare = new Decimal(input.basisPerShare)
  const sharesHeld = sharesFromContracts(input.contracts)

  const finalPnl = round4(ccStrike.minus(basisPerShare).times(sharesHeld))
  const capitalDeployed = round4(basisPerShare.times(sharesHeld))
  const cycleDays = calculateCycleDays(input.positionOpenedDate, input.fillDate)

  const annualizedReturn =
    cycleDays <= 0
      ? new Decimal('0')
      : round4(
          finalPnl
            .dividedBy(capitalDeployed)
            .times(new Decimal(365).dividedBy(cycleDays))
            .times(100)
        )

  return {
    finalPnl: money4(finalPnl),
    capitalDeployed: money4(capitalDeployed),
    cycleDays,
    annualizedReturn: fixed4(annualizedReturn)
  }
}

export interface PmccOpeningLegInput {
  strike: string
  fillPrice: string
  fees: string
}

export interface PmccOpeningDebitInput {
  contracts: number
  long: PmccOpeningLegInput
  short: PmccOpeningLegInput
}

export interface PmccOpeningDebitResult {
  leapsCost: string
  shortCredit: string
  fees: string
  initialNetDebit: string
  netDebitBeforeFees: string
  basisPerShare: string
  strikeWidthPerShare: string
  debitToWidthPercent: string | null
}

export function calculatePmccOpeningDebit(input: PmccOpeningDebitInput): PmccOpeningDebitResult {
  const shares = sharesFromContracts(input.contracts)
  const longFill = new Decimal(input.long.fillPrice)
  const shortFill = new Decimal(input.short.fillPrice)

  const leapsCost = longFill.times(shares)
  const shortCredit = shortFill.times(shares)
  const fees = new Decimal(input.long.fees).plus(input.short.fees)
  const netDebitBeforeFees = leapsCost.minus(shortCredit)
  const initialNetDebit = netDebitBeforeFees.plus(fees)
  const strikeWidth = new Decimal(input.short.strike).minus(input.long.strike)

  // Fees are excluded from the ratio: it compares the per-share spread paid to the strike width.
  const debitToWidthPercent = strikeWidth.lte(0)
    ? null
    : fixed4(longFill.minus(shortFill).dividedBy(strikeWidth).times(100))

  return {
    leapsCost: money4(leapsCost),
    shortCredit: money4(shortCredit),
    fees: money4(fees),
    initialNetDebit: money4(initialNetDebit),
    netDebitBeforeFees: money4(netDebitBeforeFees),
    basisPerShare: money4(initialNetDebit.dividedBy(shares)),
    strikeWidthPerShare: money4(strikeWidth),
    debitToWidthPercent
  }
}

export type PmccLedgerSide = 'LONG' | 'SHORT'

/** One signed cash flow on a PMCC: `+` debit, `−` credit per share, plus fees in dollars. */
export interface PmccContribution {
  side: PmccLedgerSide
  cashPerShare: string
  contracts: number
  fees: string
}

export interface PmccLedgerInput {
  leapsContracts: number
  longStrike: string | null
  contributions: PmccContribution[]
}

export interface PmccLedgerResult {
  basisPerShare: string
  basisTotal: string
  leapsCostPerShare: string
  leapsCostTotal: string
  shortCreditsPerShare: string
  shortCreditsTotal: string
  effectiveShareCost: string | null
  premiumRecoveredPercent: string | null
}

/** A contribution's signed dollars: `+` debit, `−` credit, fees included. */
export function contributionDollars(contribution: PmccContribution): Decimal {
  return new Decimal(contribution.cashPerShare)
    .times(sharesFromContracts(contribution.contracts))
    .plus(contribution.fees)
}

function sumSide(contributions: readonly PmccContribution[], side: PmccLedgerSide): Decimal {
  return contributions
    .filter((contribution) => contribution.side === side)
    .reduce((total, contribution) => total.plus(contributionDollars(contribution)), new Decimal(0))
}

/** A PMCC ledger computed with a known LEAPS strike: its effective share cost is always reported. */
export type PmccLedgerWithStrike = PmccLedgerResult & { effectiveShareCost: string }

interface LedgerTotalsInput {
  leapsContracts: number
  longStrike: string | null
  leapsCostTotal: Decimal
  shortCreditsTotal: Decimal
}

/**
 * Every ledger figure from the two dollar totals: one per-share division, one rounding each.
 * Callers validate `leapsContracts` first, before reading any contribution.
 */
function ledgerFromTotals(input: LedgerTotalsInput & { longStrike: string }): PmccLedgerWithStrike
function ledgerFromTotals(input: LedgerTotalsInput): PmccLedgerResult
function ledgerFromTotals(input: LedgerTotalsInput): PmccLedgerResult {
  const shares = sharesFromContracts(input.leapsContracts)
  const { leapsCostTotal, shortCreditsTotal } = input
  const basisTotal = leapsCostTotal.minus(shortCreditsTotal)
  const basisPerShare = basisTotal.dividedBy(shares)

  return {
    basisPerShare: money4(basisPerShare),
    basisTotal: money4(basisTotal),
    leapsCostPerShare: money4(leapsCostTotal.dividedBy(shares)),
    leapsCostTotal: money4(leapsCostTotal),
    shortCreditsPerShare: money4(shortCreditsTotal.dividedBy(shares)),
    shortCreditsTotal: money4(shortCreditsTotal),
    effectiveShareCost:
      input.longStrike === null ? null : money4(basisPerShare.plus(input.longStrike)),
    premiumRecoveredPercent: leapsCostTotal.lte(0)
      ? null
      : fixed4(shortCreditsTotal.dividedBy(leapsCostTotal).times(100))
  }
}

/** With a known LEAPS strike the effective share cost is always reported. */
export function calculatePmccLedger(
  input: PmccLedgerInput & { longStrike: string }
): PmccLedgerWithStrike
export function calculatePmccLedger(input: PmccLedgerInput): PmccLedgerResult
export function calculatePmccLedger(input: PmccLedgerInput): PmccLedgerResult {
  assertPositiveContracts(input.leapsContracts, 'leapsContracts')
  return ledgerFromTotals({
    leapsContracts: input.leapsContracts,
    longStrike: input.longStrike,
    leapsCostTotal: sumSide(input.contributions, 'LONG'),
    shortCreditsTotal: sumSide(input.contributions, 'SHORT').negated()
  })
}

/** The two dollar totals a PMCC ledger is projected from; any full ledger satisfies it. */
export type PmccLedgerTotals = Pick<PmccLedgerResult, 'leapsCostTotal' | 'shortCreditsTotal'>

export interface ProjectPmccLedgerInput {
  ledger: PmccLedgerTotals
  leapsContracts: number
  longStrike: string
  contributions: readonly PmccContribution[]
}

/**
 * The ledger after `contributions`, projected from an existing ledger's dollar totals. Equals
 * `calculatePmccLedger` over the existing contributions plus these, since 4-dp dollars sum exactly.
 */
export function projectPmccLedger(input: ProjectPmccLedgerInput): PmccLedgerWithStrike {
  assertPositiveContracts(input.leapsContracts, 'leapsContracts')
  return ledgerFromTotals({
    leapsContracts: input.leapsContracts,
    longStrike: input.longStrike,
    leapsCostTotal: new Decimal(input.ledger.leapsCostTotal).plus(
      sumSide(input.contributions, 'LONG')
    ),
    // A credit is negative cash, so subtracting the SHORT sum adds it to the credits.
    shortCreditsTotal: new Decimal(input.ledger.shortCreditsTotal).minus(
      sumSide(input.contributions, 'SHORT')
    )
  })
}

export interface PmccCloseSettlementInput {
  salePricePerShare: string
  /** The held LEAPS' contracts. */
  contracts: number
  fees: string
  /** The US-103 ledger's basisTotal before the sale (may be ≤ 0 when credits ≥ LEAPS cost). */
  basisTotal: string
}

export interface PmccCloseSettlement {
  /** sale × 100 × contracts */
  proceeds: string
  /** proceeds − fees */
  settlementCash: string
  /** settlementCash − basisTotal */
  finalPnl: string
  /** finalPnl ÷ basisTotal × 100, 4 dp; null when basisTotal ≤ 0. */
  percentOfBasis: string | null
}

/** Settles a PMCC closed by selling its LEAPS: the sale's cash, net of fees, against the ledger basis. */
export function settlePmccClose(input: PmccCloseSettlementInput): PmccCloseSettlement {
  assertPositiveContracts(input.contracts)
  const salePrice = parseFinite(input.salePricePerShare, 'salePricePerShare')
  const fees = parseFinite(input.fees, 'fees')
  const basisTotal = parseFinite(input.basisTotal, 'basisTotal')

  const proceeds = salePrice.times(sharesFromContracts(input.contracts))
  const settlementCash = proceeds.minus(fees)
  const finalPnl = settlementCash.minus(basisTotal)

  return {
    proceeds: money4(proceeds),
    settlementCash: money4(settlementCash),
    finalPnl: money4(finalPnl),
    percentOfBasis: basisTotal.gt(0) ? fixed4(finalPnl.dividedBy(basisTotal).times(100)) : null
  }
}

interface AssignmentCommon {
  shortStrike: string
  /** The assigned short's contracts: the shares delivered are 100 × this. */
  shortContracts: number
}

/** The LEAPS quote that names the extrinsic; null when there is none. */
export interface LeapsMark {
  midPerShare: string
  underlyingPrice: string
}

export type PmccAssignmentSettlementInput =
  | (AssignmentCommon & {
      settlement: 'EXERCISE'
      leapsStrike: string
      /** On the LEAPS_EXERCISED leg. */
      fees: string
      /** The US-103 ledger's basisTotal before the assignment. */
      basisTotal: string
      leapsMark: LeapsMark | null
    })
  | (AssignmentCommon & {
      settlement: 'SELL_AND_COVER'
      leapsStrike: string
      leapsContracts: number
      salePricePerShare: string
      sharePricePerShare: string
      leapsFees: string
      shareFees: string
      basisTotal: string
    })
  | (AssignmentCommon & {
      settlement: 'COVER_AND_KEEP'
      sharePricePerShare: string
      shareFees: string
    })

export type PmccAssignmentSettlementResult =
  | {
      settlement: 'EXERCISE'
      /** leapsStrike × 100 × shortContracts */
      exerciseCost: string
      /** shortStrike × 100 × shortContracts */
      deliveryCash: string
      fees: string
      /** deliveryCash − exerciseCost − fees */
      settlementCash: string
      /** settlementCash − basisTotal */
      realizedPnl: string
      /** (mid − max(0, underlying − leapsStrike)) × 100 × shortContracts; null with no mark. */
      extrinsicForfeited: string | null
    }
  | {
      settlement: 'SELL_AND_COVER'
      /** sale × 100 × leapsContracts */
      saleProceeds: string
      /** sharePrice × 100 × shortContracts */
      shareCost: string
      deliveryCash: string
      /** leapsFees + shareFees */
      fees: string
      /** saleProceeds + deliveryCash − shareCost − fees */
      settlementCash: string
      realizedPnl: string
      /** (sale − (sharePrice − leapsStrike)) × 100 × leapsContracts: the sale's premium over exercise parity. */
      extrinsicCaptured: string
    }
  | {
      settlement: 'COVER_AND_KEEP'
      shareCost: string
      deliveryCash: string
      /** shareCost − deliveryCash, signed: + debit, − credit. */
      coverCost: string
      /** sharePrice − shortStrike, signed. */
      coverPerShare: string
      coverDirection: NetDirection
      /** The cover on the short side: cashPerShare = coverPerShare, fees = shareFees. */
      contribution: PmccContribution
    }

type AssignmentSettlement = PmccAssignmentSettlementInput['settlement']

type AssignmentInput<S extends AssignmentSettlement> = Extract<
  PmccAssignmentSettlementInput,
  { settlement: S }
>

type AssignmentResult<S extends AssignmentSettlement> = Extract<
  PmccAssignmentSettlementResult,
  { settlement: S }
>

interface Delivery {
  shortStrike: Decimal
  /** 100 × shortContracts */
  shares: number
  /** shortStrike × shares: the cash the assignment pays for the shares delivered. */
  deliveryCash: Decimal
}

/** The assigned short's delivery; throws a `RangeError` on a bad strike or contract count. */
function delivery(input: AssignmentCommon): Delivery {
  assertPositiveContracts(input.shortContracts, 'shortContracts')
  const shortStrike = parseFinite(input.shortStrike, 'shortStrike')
  const shares = sharesFromContracts(input.shortContracts)
  return { shortStrike, shares, deliveryCash: shortStrike.times(shares) }
}

/** A closing settlement's cash and the P&L it realizes against the ledger basis. */
function realizedAgainstBasis(
  settlementCash: Decimal,
  basisTotal: Decimal
): { settlementCash: string; realizedPnl: string } {
  return {
    settlementCash: money4(settlementCash),
    realizedPnl: money4(settlementCash.minus(basisTotal))
  }
}

/** A LEAPS mark's extrinsic per share: its mid less its intrinsic at the underlying price. */
function markExtrinsic(mark: LeapsMark, leapsStrike: Decimal): Decimal {
  const mid = parseFinite(mark.midPerShare, 'midPerShare')
  const underlying = parseFinite(mark.underlyingPrice, 'underlyingPrice')
  return mid.minus(Decimal.max(0, underlying.minus(leapsStrike)))
}

function settleExercise(input: AssignmentInput<'EXERCISE'>): AssignmentResult<'EXERCISE'> {
  const { shares, deliveryCash } = delivery(input)
  const leapsStrike = parseFinite(input.leapsStrike, 'leapsStrike')
  const fees = parseFinite(input.fees, 'fees')
  const basisTotal = parseFinite(input.basisTotal, 'basisTotal')

  const exerciseCost = leapsStrike.times(shares)

  return {
    settlement: 'EXERCISE',
    exerciseCost: money4(exerciseCost),
    deliveryCash: money4(deliveryCash),
    fees: money4(fees),
    ...realizedAgainstBasis(deliveryCash.minus(exerciseCost).minus(fees), basisTotal),
    extrinsicForfeited:
      input.leapsMark === null
        ? null
        : money4(markExtrinsic(input.leapsMark, leapsStrike).times(shares))
  }
}

function settleSellAndCover(
  input: AssignmentInput<'SELL_AND_COVER'>
): AssignmentResult<'SELL_AND_COVER'> {
  const { shares, deliveryCash } = delivery(input)
  assertPositiveContracts(input.leapsContracts, 'leapsContracts')
  const leapsShares = sharesFromContracts(input.leapsContracts)
  const leapsStrike = parseFinite(input.leapsStrike, 'leapsStrike')
  const salePrice = parseFinite(input.salePricePerShare, 'salePricePerShare')
  const sharePrice = parseFinite(input.sharePricePerShare, 'sharePricePerShare')
  const fees = parseFinite(input.leapsFees, 'leapsFees').plus(
    parseFinite(input.shareFees, 'shareFees')
  )
  const basisTotal = parseFinite(input.basisTotal, 'basisTotal')

  const saleProceeds = salePrice.times(leapsShares)
  const shareCost = sharePrice.times(shares)
  const settlementCash = saleProceeds.plus(deliveryCash).minus(shareCost).minus(fees)
  // What exercising would have been worth per share: the LEAPS' intrinsic at the share price.
  const exerciseParity = sharePrice.minus(leapsStrike)

  return {
    settlement: 'SELL_AND_COVER',
    saleProceeds: money4(saleProceeds),
    shareCost: money4(shareCost),
    deliveryCash: money4(deliveryCash),
    fees: money4(fees),
    ...realizedAgainstBasis(settlementCash, basisTotal),
    extrinsicCaptured: money4(salePrice.minus(exerciseParity).times(leapsShares))
  }
}

function settleCoverAndKeep(
  input: AssignmentInput<'COVER_AND_KEEP'>
): AssignmentResult<'COVER_AND_KEEP'> {
  const { shortStrike, shares, deliveryCash } = delivery(input)
  const sharePrice = parseFinite(input.sharePricePerShare, 'sharePricePerShare')
  const shareFees = parseFinite(input.shareFees, 'shareFees')

  const shareCost = sharePrice.times(shares)
  const coverPerShare = sharePrice.minus(shortStrike)

  return {
    settlement: 'COVER_AND_KEEP',
    shareCost: money4(shareCost),
    deliveryCash: money4(deliveryCash),
    coverCost: money4(shareCost.minus(deliveryCash)),
    coverPerShare: money4(coverPerShare),
    // netDirection reads a received − paid net; the cover is paid − received.
    coverDirection: netDirection(coverPerShare.negated()),
    contribution: {
      side: 'SHORT',
      cashPerShare: money4(coverPerShare),
      contracts: input.shortContracts,
      fees: money4(shareFees)
    }
  }
}

/**
 * Settles an assigned PMCC short by `input.settlement`: exercise the LEAPS to deliver, sell the
 * LEAPS and buy shares to deliver, or buy shares to deliver and keep the LEAPS. The closing
 * settlements realize their cash against the ledger basis; cover-and-keep returns the cover as a
 * short-side contribution for the ledger and the cycle net.
 */
export function settlePmccAssignment<I extends PmccAssignmentSettlementInput>(
  input: I
): AssignmentResult<I['settlement']>
export function settlePmccAssignment(
  input: PmccAssignmentSettlementInput
): PmccAssignmentSettlementResult {
  switch (input.settlement) {
    case 'EXERCISE':
      return settleExercise(input)
    case 'SELL_AND_COVER':
      return settleSellAndCover(input)
    case 'COVER_AND_KEEP':
      return settleCoverAndKeep(input)
  }
}
