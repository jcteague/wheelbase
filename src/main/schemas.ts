import { z } from 'zod'
import type { AlertStatus, AlertUrgency, RuleCode } from './core/alerts'
import {
  MANAGEMENT_WINDOW_MAX,
  MANAGEMENT_WINDOW_MIN,
  MANAGEMENT_WINDOW_RANGE_MESSAGE,
  PROFIT_TARGET_MAX,
  PROFIT_TARGET_MIN,
  PROFIT_TARGET_RANGE_MESSAGE
} from './core/alert-thresholds'
import {
  DEBIT_TO_WIDTH_MESSAGE,
  DELTA_RANGE_MESSAGE,
  DTE_MAX,
  DTE_MAX_MESSAGE,
  DTE_MIN,
  DTE_MIN_MESSAGE,
  IV_RANK_CEILING_MESSAGE,
  IV_RANK_MESSAGE,
  LONG_DTE_MAX,
  LONG_DTE_MAX_MESSAGE,
  OPEN_INTEREST_MESSAGE,
  PRICE_CEILING_MESSAGE,
  SPREAD_PERCENT_MESSAGE,
  isDebitToWidthInRange,
  isDeltaInRange,
  isIvRankCeilingInRange,
  isIvRankFloorInRange,
  isOpenInterestInRange,
  isPriceCeilingInRange,
  isSpreadPercentInRange
} from './core/screening-criteria'
import type {
  PmccAssignmentSettlementResult,
  PmccCloseSettlement,
  PmccLedgerResult,
  PmccLedgerWithStrike,
  PmccOpeningDebitResult
} from './core/costbasis'
import type { PmccRetiredCycle, PmccRetireOutcome } from './core/pmcc-cycle'
import type { PmccTimeline } from './core/pmcc-timeline'
import type { PmccListPhase } from './pmcc-phase'
import type { AppendPmccSnapshotResult, PmccOpenLegs } from './services/pmcc-ledger'
import type { IvRankPair } from './services/iv-rank-lookup'
export type { PmccOpenLegs }
import { LegAction, LegRole } from './core/types'
import type {
  InstrumentType,
  PmccClosedPhase,
  PmccOpenPhase,
  PmccPhase,
  PmccLegRole,
  PmccSettlementLegRole,
  StrategyPhase,
  StrategyType,
  WheelPhase,
  WheelStatus
} from './core/types'

// ---------------------------------------------------------------------------
// IPC input schema
// ---------------------------------------------------------------------------

const PositionIdSchema = z.string().uuid()

const IsoDateRegex = /^\d{4}-\d{2}-\d{2}$/
const IsoDateMessage = 'Must be a valid date (YYYY-MM-DD)'
const IsoDateSchema = z.string().regex(IsoDateRegex, IsoDateMessage)

export const CreatePositionPayloadSchema = z.object({
  ticker: z.string(),
  strike: z.number().positive(),
  expiration: z.string(),
  contracts: z.number().int().positive(),
  premiumPerContract: z.number().positive(),
  fillDate: z.string().optional(),
  accountId: z.string().optional(),
  thesis: z.string().optional(),
  notes: z.string().optional()
})

export type CreatePositionPayload = z.infer<typeof CreatePositionPayloadSchema>

// ---------------------------------------------------------------------------
// Return types
// ---------------------------------------------------------------------------

export interface PositionRecord {
  id: string
  ticker: string
  phase: WheelPhase
  status: WheelStatus
  strategyType: StrategyType
  openedDate: string
  closedDate: string | null
  accountId: string | null
  notes: string | null
  thesis: string | null
  tags: string[]
  profitTargetPercent: number | null
  managementWindowDteOverride: number | null
  createdAt: string
  updatedAt: string
}

export interface LegRecord {
  id: string
  positionId: string
  legRole: LegRole
  action: LegAction
  instrumentType: InstrumentType
  strike: string
  expiration: string
  contracts: number
  premiumPerContract: string
  fillPrice: string | null
  fillDate: string
  rollChainId: string | null
  fees: string
  createdAt: string
  updatedAt: string
}

export const PmccTriggerEvent = z.enum([
  'PMCC_OPEN',
  'PMCC_SHORT_OPEN',
  'PMCC_SHORT_EXPIRED',
  'PMCC_SHORT_CLOSED',
  'PMCC_SHORT_ROLL',
  'PMCC_LEAPS_ROLL',
  'PMCC_LEAPS_CLOSED',
  'PMCC_ASSIGNMENT_CLOSED',
  'PMCC_SHORT_ASSIGNED'
])
export type PmccTriggerEvent = z.infer<typeof PmccTriggerEvent>
/** The triggers that close a PMCC, written once as its terminal snapshot. */
export type PmccTerminalTriggerEvent = Extract<
  PmccTriggerEvent,
  'PMCC_LEAPS_CLOSED' | 'PMCC_ASSIGNMENT_CLOSED'
>

/** [US-111] How the trader settled an assigned PMCC short call. */
export const PmccAssignmentSettlement = z.enum(['EXERCISE', 'SELL_AND_COVER', 'COVER_AND_KEEP'])
export type PmccAssignmentSettlement = z.infer<typeof PmccAssignmentSettlement>

/** What a settlement does to the position: the phase, the snapshot trigger and the LEAPS leg. */
export interface PmccAssignmentOutcome {
  closes: boolean
  phase: PmccPhase
  triggerEvent: Extract<PmccTriggerEvent, 'PMCC_ASSIGNMENT_CLOSED' | 'PMCC_SHORT_ASSIGNED'>
  leapsRole: Extract<PmccSettlementLegRole, 'LEAPS_CLOSE' | 'LEAPS_EXERCISED'> | null
}

/** [US-111] The one place a settlement is paired with its outcome. */
export const PMCC_ASSIGNMENT_SETTLEMENT = {
  EXERCISE: {
    closes: true,
    phase: 'PMCC_CLOSED',
    triggerEvent: 'PMCC_ASSIGNMENT_CLOSED',
    leapsRole: 'LEAPS_EXERCISED'
  },
  SELL_AND_COVER: {
    closes: true,
    phase: 'PMCC_CLOSED',
    triggerEvent: 'PMCC_ASSIGNMENT_CLOSED',
    leapsRole: 'LEAPS_CLOSE'
  },
  COVER_AND_KEEP: {
    closes: false,
    phase: 'PMCC_OPEN',
    triggerEvent: 'PMCC_SHORT_ASSIGNED',
    leapsRole: null
  }
} as const satisfies Record<PmccAssignmentSettlement, PmccAssignmentOutcome>

type WheelTriggerEvent =
  | 'CSP_OPEN'
  | 'CSP_CLOSE'
  | 'CSP_EXPIRE'
  | 'CSP_ASSIGN'
  | 'CSP_ROLL'
  | 'CC_OPEN'
  | 'CC_ROLL'
  | 'CALL_AWAY'

export type TriggerEvent = WheelTriggerEvent | PmccTriggerEvent

export interface CostBasisSnapshotRecord {
  id: string
  positionId: string
  basisPerShare: string
  totalPremiumCollected: string
  finalPnl: string | null
  triggerEvent: TriggerEvent
  snapshotAt: string
  createdAt: string
}

export interface CreatePositionResult {
  position: PositionRecord & { strategyType: 'WHEEL'; phase: 'CSP_OPEN' }
  leg: LegRecord
  costBasisSnapshot: CostBasisSnapshotRecord
}

// ---------------------------------------------------------------------------
// Close CSP schemas
// ---------------------------------------------------------------------------

export const CloseCspPayloadSchema = z.object({
  positionId: PositionIdSchema,
  closePricePerContract: z.number().positive(),
  fillDate: z.string().optional()
})

export type CloseCspPayload = z.infer<typeof CloseCspPayloadSchema>

export interface CloseCspPositionResult {
  position: {
    id: string
    ticker: string
    phase: WheelPhase
    status: WheelStatus
    closedDate: string
  }
  leg: LegRecord
  costBasisSnapshot: CostBasisSnapshotRecord & { finalPnl: string }
}

export interface GetPositionResult {
  position: PositionRecord
  activeLeg: LegRecord | null
  costBasisSnapshot: CostBasisSnapshotRecord | null
  legs: LegRecord[]
  allSnapshots: CostBasisSnapshotRecord[]
  /** PMCC only: the entry debit in dollars, 4 dp, recomputed from the first opening legs.
   *  Null for a wheel, or a PMCC missing an opening leg or fill. */
  initialNetDebit: string | null
  /** PMCC only: the running cost-basis ledger recomputed from every leg; null for a wheel. */
  pmccLedger: PmccLedgerResult | null
  /** PMCC only: the open LEAPS and open short call; null for a wheel or a PMCC with no LEAPS. */
  pmccOpenLegs: PmccOpenLegs | null
  /** PMCC only: the latest fill date of a leg that retired a short call — the next sale's
   *  fill-date floor. Null for a wheel, or a PMCC whose short call was never retired. */
  pmccShortRetiredOn: string | null
}

export const GetPositionPayloadSchema = z.object({ positionId: PositionIdSchema })

/** What positions:get returns: the position as every service reads it, plus the PMCC timeline. */
export interface PositionDetailResult extends GetPositionResult {
  /** PMCC only: the two-track leg timeline folded from every leg as of the Eastern valuation
   *  date; null for a wheel or a PMCC with no LEAPS leg. */
  pmccTimeline: PmccTimeline | null
  /** [US-114] The underlying's freshness-assessed IV rank, or why there is none. Carried for
   *  every strategy; only the PMCC Roll Short Call sheet renders it. Display-only. */
  ivr: IvRankPair
  /** [US-114] The stored next earnings print on or after Eastern today, or null when the store
   *  has never seen the ticker, holds no date, or holds only a past one. Never fetched. */
  nextEarnings: string | null
}

/** One open PMCC leg on the list row: the LEAPS (`LONG`) or a short call (`SHORT`). */
export interface PmccLegSummary {
  legId: string
  side: 'LONG' | 'SHORT'
  strike: string
  expiration: string
  dte: number
  contracts: number
  /** The LEAPS debit or the short call's credit per share, 4 dp. */
  fillPerShare: string
}

/** Both figures come from one opening-debit calculation over the entry legs' fills and fees:
 *  `perShare` 4 dp, `total` dollars 4 dp — never per share × 100 × contracts, which drifts on
 *  the rounded per-share figure. */
export type PmccEntryDebit = { perShare: string; total: string }

export type PmccLongLegSummary = PmccLegSummary & { side: 'LONG' }
export type PmccShortLegSummary = PmccLegSummary & { side: 'SHORT' }

/**
 * `legs` is exactly one LEAPS first, then the open short calls by expiration — no SHORT entry
 * between short calls; the tuple makes an empty or short-first list unrepresentable. The ledger
 * figures are the running US-103 ledger, so the names cannot drift.
 */
export type PmccListSummary = {
  legs: [PmccLongLegSummary, ...PmccShortLegSummary[]]
  /** SHORT_CALL_OPEN legs to date; a roll's ROLL_TO stays in its cycle. */
  cycles: number
  /** The entry legs' net debit; null when an entry leg or fill is missing. */
  entryDebit: PmccEntryDebit | null
  openedAt: string
  /** The position's override, else the global default. */
  managementWindowDte: number
} & Pick<
  PmccLedgerResult,
  | 'basisPerShare'
  | 'basisTotal'
  | 'leapsCostPerShare'
  | 'shortCreditsPerShare'
  | 'shortCreditsTotal'
  | 'premiumRecoveredPercent'
>

export interface PositionListItemBase {
  id: string
  ticker: string
  status: WheelStatus
  premiumCollected: string
  effectiveCostBasis: string
  profitTargetPercent: number | null
  /** The stored next earnings date on or after today (ET); null when none is known. */
  nextEarnings: string | null
  /** [US-112] The underlying's freshness-assessed IV rank, or why there is none, joined once per
   *  ticker from the store. Carried on every item; only the PMCC card renders it until US-88.
   *  Display-only. */
  ivr: IvRankPair
}

export interface WheelListItem extends PositionListItemBase {
  strategyType: 'WHEEL'
  phase: StrategyPhase<'WHEEL'>
  pmcc: null
  strike: string | null
  expiration: string | null
  dte: number | null
  instrumentType: 'PUT' | 'CALL' | null
  contracts: number | null
  entryPremiumPerContract: string | null
}

/** Wheel-only fields are typed null so the calendar and option polling stay wheel-only. */
export interface PmccListItem extends PositionListItemBase {
  strategyType: 'PMCC'
  /** The stored phase as read: a phase this build does not know renders the neutral card. */
  phase: PmccListPhase
  pmcc: PmccListSummary
  strike: null
  expiration: null
  dte: null
  instrumentType: null
  contracts: null
  entryPremiumPerContract: null
}

export type PositionListItem = WheelListItem | PmccListItem

export const CollectIvrNowBatchSchema = z.object({
  successCount: z.number().int().min(0),
  errorCount: z.number().int().min(0),
  skippedCount: z.number().int().min(0),
  skippedReason: z.enum(['market_data_unavailable']).nullable()
})

export type CollectIvrNowBatch = z.infer<typeof CollectIvrNowBatchSchema>

// ---------------------------------------------------------------------------
// Expire CSP schemas
// ---------------------------------------------------------------------------

export const ExpireCspPayloadSchema = z.object({
  positionId: PositionIdSchema,
  expirationDateOverride: z.string().optional()
})

export type ExpireCspPayload = z.infer<typeof ExpireCspPayloadSchema>

export interface ExpireCspPositionResult {
  position: {
    id: string
    ticker: string
    phase: 'WHEEL_COMPLETE'
    status: 'CLOSED'
    closedDate: string
  }
  leg: LegRecord
  costBasisSnapshot: CostBasisSnapshotRecord & { finalPnl: string }
}

// ---------------------------------------------------------------------------
// Assign CSP schemas
// ---------------------------------------------------------------------------

export const AssignCspPayloadSchema = z.object({
  positionId: PositionIdSchema,
  assignmentDate: IsoDateSchema
})

export type AssignCspPayload = z.infer<typeof AssignCspPayloadSchema>

export interface AssignCspPositionResult {
  position: {
    id: string
    ticker: string
    phase: 'HOLDING_SHARES'
    status: 'ACTIVE'
    closedDate: null
  }
  leg: LegRecord
  costBasisSnapshot: CostBasisSnapshotRecord
  premiumWaterfall: Array<{ label: string; amount: string }>
}

// ---------------------------------------------------------------------------
// Open CC schemas
// ---------------------------------------------------------------------------

export const OpenCcPayloadSchema = z.object({
  positionId: PositionIdSchema,
  strike: z.number().positive(),
  expiration: z.string(),
  contracts: z.number().int().positive(),
  premiumPerContract: z.number().positive(),
  fillDate: z.string().optional()
})

export type OpenCcPayload = z.infer<typeof OpenCcPayloadSchema>

export interface OpenCcPositionResult {
  position: { id: string; ticker: string; phase: 'CC_OPEN'; status: 'ACTIVE'; closedDate: null }
  leg: LegRecord
  costBasisSnapshot: CostBasisSnapshotRecord
}

// ---------------------------------------------------------------------------
// Create PMCC schemas
// ---------------------------------------------------------------------------

// Numeric bounds (positive, integer, === 100, non-negative) are the openPmcc engine's, so Zod
// carries none of them — only shape and the required, per-leg-worded fill price.
const PmccLegPayloadSchema = z.object({
  underlying: z.string(),
  instrumentType: z.enum(['PUT', 'CALL']),
  deliverableShares: z.number(),
  strike: z.number(),
  expiration: IsoDateSchema,
  contracts: z.number(),
  fillPrice: z.number(),
  fillDate: IsoDateSchema,
  fees: z.number()
})

export const CreatePmccPositionPayloadSchema = z.object({
  // Redundant on a PMCC-only channel; kept so a later discriminatedUnion needs no wire change.
  strategy: z.literal('PMCC'),
  ticker: z.string(),
  long: PmccLegPayloadSchema.extend({
    fillPrice: z.number({ error: 'Enter the actual LEAPS fill price.' })
  }),
  short: PmccLegPayloadSchema.extend({
    fillPrice: z.number({ error: 'Enter the actual short-call fill price.' })
  }),
  accountId: z.string().optional(),
  thesis: z.string().optional(),
  notes: z.string().optional()
})

export type CreatePmccPositionPayload = z.infer<typeof CreatePmccPositionPayloadSchema>

export interface CreatePmccPositionResult {
  position: PositionRecord & {
    strategyType: 'PMCC'
    phase: 'PMCC_OPEN'
    status: 'ACTIVE'
    closedDate: null
  }
  longLeg: LegRecord & {
    legRole: 'LEAPS_OPEN'
    action: 'BUY'
    instrumentType: 'CALL'
    fillPrice: string
  }
  shortLeg: LegRecord & {
    legRole: 'SHORT_CALL_OPEN'
    action: 'SELL'
    instrumentType: 'CALL'
    fillPrice: string
  }
  costBasisSnapshot: CostBasisSnapshotRecord & { triggerEvent: 'PMCC_OPEN'; finalPnl: null }
  openingDebit: PmccOpeningDebitResult
  /** The new position's `positions:list` row, built by the list's own code (management window,
   *  earnings and ledger resolved as the list does); null when the list would omit it. */
  listItem: PmccListItem | null
}

// ---------------------------------------------------------------------------
// Record Call-Away schemas
// ---------------------------------------------------------------------------

export const RecordCallAwayPayloadSchema = z.object({
  positionId: PositionIdSchema
})

export type RecordCallAwayPayload = z.infer<typeof RecordCallAwayPayloadSchema>

export interface RecordCallAwayResult {
  position: {
    id: string
    ticker: string
    phase: 'WHEEL_COMPLETE'
    status: 'CLOSED'
    closedDate: string
  }
  leg: LegRecord
  costBasisSnapshot: CostBasisSnapshotRecord & { finalPnl: string }
  finalPnl: string
  cycleDays: number
  annualizedReturn: string
  basisPerShare: string
}

// ---------------------------------------------------------------------------
// Expire CC schemas
// ---------------------------------------------------------------------------

export const ExpireCcPayloadSchema = z.object({
  positionId: PositionIdSchema,
  expirationDateOverride: z.string().optional()
})

export type ExpireCcPayload = z.infer<typeof ExpireCcPayloadSchema>

export interface ExpireCcPositionResult {
  position: {
    id: string
    ticker: string
    phase: 'HOLDING_SHARES'
    status: 'ACTIVE'
    closedDate: null
  }
  leg: LegRecord
  costBasisSnapshot: CostBasisSnapshotRecord
  sharesHeld: number
}

// ---------------------------------------------------------------------------
// Close CC schemas
// ---------------------------------------------------------------------------

export const CloseCcPayloadSchema = z.object({
  positionId: PositionIdSchema,
  closePricePerContract: z.number().positive(),
  fillDate: z.string().optional()
})

export type CloseCcPayload = z.infer<typeof CloseCcPayloadSchema>

export interface CloseCcPositionResult {
  position: {
    id: string
    ticker: string
    phase: 'HOLDING_SHARES'
    status: 'ACTIVE'
    closedDate: null
  }
  leg: LegRecord & { fillPrice: string }
  ccLegPnl: string
}

// ---------------------------------------------------------------------------
// Roll schemas (shared base)
// ---------------------------------------------------------------------------

const RollPayloadBaseSchema = z.object({
  positionId: PositionIdSchema,
  costToClosePerContract: z.number().positive(),
  newPremiumPerContract: z.number().positive(),
  newExpiration: IsoDateSchema,
  newStrike: z.number().positive().optional(),
  fillDate: z.string().optional()
})

// `From`/`To` default to the short-side pair (buy-to-close, sell-to-open); a PMCC LEAPS roll
// inverts it (sell-to-close the long call, buy-to-open its replacement).
/** The linked ROLL_FROM / ROLL_TO legs every roll records, under one roll chain. */
export interface RollLegPair<From extends LegAction = 'BUY', To extends LegAction = 'SELL'> {
  rollFromLeg: LegRecord & { legRole: 'ROLL_FROM'; action: From }
  rollToLeg: LegRecord & { legRole: 'ROLL_TO'; action: To }
  rollChainId: string
}

export interface RollResultBase<
  Phase extends WheelPhase,
  From extends LegAction = 'BUY',
  To extends LegAction = 'SELL'
> extends RollLegPair<From, To> {
  position: {
    id: string
    ticker: string
    phase: Phase
    status: 'ACTIVE'
  }
  costBasisSnapshot: CostBasisSnapshotRecord
}

// ---------------------------------------------------------------------------
// Roll CSP schemas
// ---------------------------------------------------------------------------

export const RollCspPayloadSchema = RollPayloadBaseSchema

export type RollCspPayload = z.infer<typeof RollCspPayloadSchema>

export type RollCspResult = RollResultBase<'CSP_OPEN'>

// ---------------------------------------------------------------------------
// Roll CC schemas
// ---------------------------------------------------------------------------

// [US-127] The fill-date window compares ISO days as strings, so the fill date must be one.
export const RollCcPayloadSchema = RollPayloadBaseSchema.extend({
  fillDate: IsoDateSchema.optional()
})

export type RollCcPayload = z.infer<typeof RollCcPayloadSchema>

export type RollCcResult = RollResultBase<'CC_OPEN'>

// ---------------------------------------------------------------------------
// Roll PMCC LEAPS schemas
// ---------------------------------------------------------------------------

// Not derived from RollPayloadBaseSchema: a LEAPS roll sells the long call to close and buys the
// replacement, so the money fields are proceeds and a debit rather than a cost to close and a
// new premium. The fill date is ISO-checked like the PMCC short roll's, since it orders legs.
export const RollPmccLeapsPayloadSchema = z.object({
  positionId: PositionIdSchema,
  proceedsPerContract: z.number().positive(),
  replacementDebitPerContract: z.number().positive(),
  newExpiration: IsoDateSchema,
  newStrike: z.number().positive().optional(),
  fillDate: IsoDateSchema.optional()
})

export type RollPmccLeapsPayload = z.infer<typeof RollPmccLeapsPayloadSchema>

export interface RollPmccLeapsResult extends RollResultBase<'PMCC_OPEN', 'SELL', 'BUY'> {
  costBasisSnapshot: CostBasisSnapshotRecord & { triggerEvent: 'PMCC_LEAPS_ROLL'; finalPnl: null }
  /** A LEAPS is open after the roll, so the effective share cost is always known. */
  ledger: PmccLedgerWithStrike
  leapsRollNumber: number
}

// ---------------------------------------------------------------------------
// Roll PMCC short call schemas
// ---------------------------------------------------------------------------

// The PMCC fill date drives open-short replay order, so it is ISO-checked here; the wheel
// rolls keep the base schema's looser `fillDate` unchanged.
export const RollPmccShortCallPayloadSchema = RollPayloadBaseSchema.extend({
  fillDate: IsoDateSchema.optional()
})

export type RollPmccShortCallPayload = z.infer<typeof RollPmccShortCallPayloadSchema>

export interface RollPmccShortCallResult extends RollResultBase<'PMCC_OPEN'> {
  costBasisSnapshot: CostBasisSnapshotRecord & { triggerEvent: 'PMCC_SHORT_ROLL'; finalPnl: null }
  ledger: PmccLedgerResult
  shortCallRollNumber: number
}

// ---------------------------------------------------------------------------
// Sell PMCC short call schemas
// ---------------------------------------------------------------------------

// [US-115] The next short call against an open LEAPS. Only types and ISO dates are checked
// here; every range (contracts, strike, fill price, fees) is the engine's rule.
export const SellPmccShortPayloadSchema = z.object({
  positionId: PositionIdSchema,
  strike: z.number(),
  expiration: IsoDateSchema,
  /** 1..LEAPS contracts — the range is the engine's rule, not Zod's, so a bypass gets the domain message. */
  contracts: z.number(),
  /** Actual sale price per share. */
  fillPrice: z.number(),
  /** Defaults to the Eastern calendar day of the request. */
  fillDate: IsoDateSchema.optional(),
  /** Total fees for the sale. */
  fees: z.number().default(0)
})

export type SellPmccShortPayload = z.infer<typeof SellPmccShortPayloadSchema>

/** The leg just written (US-101's type), the snapshot and ledger from `appendPmccSnapshot`, and
 *  the cycle this short starts. The phase stays `PMCC_OPEN`. */
export type SellPmccShortResult = {
  position: Pick<PositionRecord, 'id' | 'ticker'> & { phase: 'PMCC_OPEN'; status: 'ACTIVE' }
  shortLeg: CreatePmccPositionResult['shortLeg']
  cycleNumber: number
} & AppendPmccSnapshotResult<'PMCC_SHORT_OPEN'>

// ---------------------------------------------------------------------------
// Retire PMCC short call schemas (US-119)
// ---------------------------------------------------------------------------

// [US-119] Retire the open short call: it expired worthless, or it was bought back early. Only
// types and ISO dates are checked here; every range (cost > 0, fees ≥ 0, the fill-date window)
// is the engine's rule, so a bypass still gets the domain message.

/** No date: an expiration is always recorded on the contract's own expiration day. */
export const ExpirePmccShortPayloadSchema = z.object({ positionId: PositionIdSchema })

export type ExpirePmccShortPayload = z.infer<typeof ExpirePmccShortPayloadSchema>

export const ClosePmccShortPayloadSchema = z.object({
  positionId: PositionIdSchema,
  /** Per-share buyback price. */
  costToClosePerContract: z.number(),
  /** Defaults to the service's Eastern `today`. */
  fillDate: IsoDateSchema.optional(),
  /** Total fees for the buyback; defaults to 0 in the service. */
  fees: z.number().optional()
})

export type ClosePmccShortPayload = z.infer<typeof ClosePmccShortPayloadSchema>

/** What each way of retiring the short records: the terminal leg's role and action, and the
 *  snapshot it appends. The one place the three are paired, so an expiry can never carry a BUY
 *  leg or a PMCC_SHORT_CLOSED snapshot. */
export const PMCC_SHORT_RETIREMENT = {
  EXPIRED: { legRole: 'SHORT_CALL_EXPIRED', action: 'EXPIRE', triggerEvent: 'PMCC_SHORT_EXPIRED' },
  CLOSED: { legRole: 'SHORT_CALL_CLOSE', action: 'BUY', triggerEvent: 'PMCC_SHORT_CLOSED' }
} as const satisfies Record<
  PmccRetireOutcome,
  { legRole: PmccLegRole; action: LegAction; triggerEvent: PmccTriggerEvent }
>

/** The role, action and snapshot trigger of one retirement outcome. */
export type PmccShortRetirementKind<O extends PmccRetireOutcome> = (typeof PMCC_SHORT_RETIREMENT)[O]

/** The terminal leg a retirement writes on the open short, typed by its outcome. Distributes over
 *  a union of outcomes, so each leg keeps its own outcome's role and action. */
export type PmccShortRetireLeg<O extends PmccRetireOutcome> = {
  [K in O]: LegRecord & Pick<PmccShortRetirementKind<K>, 'legRole' | 'action'>
}[O]

/** The terminal leg just written, the snapshot and ledger from `appendPmccSnapshot`, and what the
 *  retired cycle netted (null when no timeline cycle holds the short). The phase stays
 *  `PMCC_OPEN` with only the LEAPS open. */
type RetirePmccShortResult<O extends PmccRetireOutcome> = {
  position: Pick<PositionRecord, 'id'> & { phase: 'PMCC_OPEN' }
  leg: PmccShortRetireLeg<O>
  cycle: PmccRetiredCycle<O> | null
} & AppendPmccSnapshotResult<PmccShortRetirementKind<O>['triggerEvent']>

export type ExpirePmccShortResult = RetirePmccShortResult<'EXPIRED'>

export type ClosePmccShortResult = RetirePmccShortResult<'CLOSED'>

// ---------------------------------------------------------------------------
// Close PMCC schemas (US-120)
// ---------------------------------------------------------------------------

// [US-120] Close a LEAPS-only PMCC by selling its LEAPS. Money crosses IPC as numbers and is
// money4'd in the service; every range (sale > 0, fees ≥ 0, the fill-date window) is the engine's
// rule, so a bypass still gets the domain message (US-120 research.md ADR "Payload money as numbers").
export const ClosePmccPayloadSchema = z.object({
  positionId: PositionIdSchema,
  /** The sale's fill price per share. */
  salePricePerShare: z.number(),
  /** Defaults to the service's Eastern `today`. */
  fillDate: IsoDateSchema.optional(),
  /** Total fees for the sale; defaults to 0 in the service. */
  fees: z.number().optional()
})

export type ClosePmccPayload = z.infer<typeof ClosePmccPayloadSchema>

/** The closed position, the LEAPS_CLOSE leg just written, the terminal snapshot carrying the final
 *  P&L, the settlement, and the ledger the sale settled against (the sale leaves it unchanged). */
export type ClosePmccPositionResult = {
  position: Pick<PositionRecord, 'id' | 'ticker'> & {
    phase: PmccClosedPhase
    status: 'CLOSED'
    closedDate: string
  }
  leg: LegRecord & { legRole: PmccSettlementLegRole; action: 'SELL' }
  costBasisSnapshot: AppendPmccSnapshotResult<PmccTerminalTriggerEvent>['snapshot']
  settlement: PmccCloseSettlement
  ledger: PmccLedgerResult
}

// ---------------------------------------------------------------------------
// Assign PMCC short schemas (US-111)
// ---------------------------------------------------------------------------

// [US-111] Record how an assigned PMCC short call was settled. A discriminated union on
// `settlement`, so a sell-and-cover without a sale price fails at the boundary and each member
// carries only the fields its settlement reads. Money crosses as numbers and is money4'd in the
// service; every positivity, non-negativity and date rule is the engine's (`pmccAssignmentIssues`).
const assignPmccShortShared = {
  positionId: PositionIdSchema,
  /** Defaults to the earlier of the short's expiration and the service's Eastern `today`. */
  assignmentDate: IsoDateSchema.optional()
}

/** Defaults to the assignment date. */
const settlementDateField = IsoDateSchema.optional()

export const AssignPmccShortPayloadSchema = z.discriminatedUnion('settlement', [
  z.object({
    ...assignPmccShortShared,
    settlement: z.literal('EXERCISE'),
    /** On the LEAPS_EXERCISED leg; defaults to 0. */
    leapsFees: z.number().optional()
  }),
  z.object({
    ...assignPmccShortShared,
    settlement: z.literal('SELL_AND_COVER'),
    settlementDate: settlementDateField,
    /** The LEAPS sale's fill price per share. */
    salePricePerShare: z.number(),
    /** The share purchase's fill price per share. */
    sharePricePerShare: z.number(),
    /** On the LEAPS_CLOSE leg; defaults to 0. */
    leapsFees: z.number().optional(),
    /** On the ASSIGNMENT_COVER leg; defaults to 0. */
    shareFees: z.number().optional()
  }),
  z.object({
    ...assignPmccShortShared,
    settlement: z.literal('COVER_AND_KEEP'),
    settlementDate: settlementDateField,
    /** The share purchase's fill price per share. */
    sharePricePerShare: z.number(),
    /** Recorded on the SHORT_CALL_ASSIGNED leg, where it enters the basis; defaults to 0. */
    shareFees: z.number().optional()
  })
])

export type AssignPmccShortPayload = z.infer<typeof AssignPmccShortPayloadSchema>

type PmccClosingSettlement = Exclude<PmccAssignmentSettlement, 'COVER_AND_KEEP'>

/** What every settlement returns: the SHORT_CALL_ASSIGNED leg and the settlement's own legs. */
interface AssignPmccShortLegs {
  assignedLeg: LegRecord & { legRole: 'SHORT_CALL_ASSIGNED' }
  /** EXERCISE: [LEAPS_EXERCISED]; SELL_AND_COVER: [LEAPS_CLOSE, ASSIGNMENT_COVER];
   *  COVER_AND_KEEP: [ASSIGNMENT_COVER]. */
  settlementLegs: Array<LegRecord & { legRole: PmccSettlementLegRole }>
}

/** A closing settlement: the position closed, the terminal snapshot carrying the final P&L, and
 *  the ledger it settled against (unchanged by the assignment). One member per settlement, so
 *  narrowing `settlement` narrows `figures` with it. */
type AssignPmccShortClosedResult = {
  [S in PmccClosingSettlement]: AssignPmccShortLegs & {
    settlement: S
    position: Pick<PositionRecord, 'id' | 'ticker'> & {
      phase: PmccClosedPhase
      status: 'CLOSED'
      closedDate: string
    }
    costBasisSnapshot: AppendPmccSnapshotResult<'PMCC_ASSIGNMENT_CLOSED'>['snapshot']
    figures: Extract<PmccAssignmentSettlementResult, { settlement: S }>
    ledger: PmccLedgerResult
  }
}[PmccClosingSettlement]

/** Cover and keep: the position still open with no short, the snapshot after the cover, and the
 *  ledger before and after it. */
type AssignPmccShortKeptResult = AssignPmccShortLegs & {
  settlement: 'COVER_AND_KEEP'
  position: Pick<PositionRecord, 'id' | 'ticker'> & {
    phase: PmccOpenPhase
    status: 'ACTIVE'
    closedDate: null
  }
  costBasisSnapshot: AppendPmccSnapshotResult<'PMCC_SHORT_ASSIGNED'>['snapshot']
  figures: Extract<PmccAssignmentSettlementResult, { settlement: 'COVER_AND_KEEP' }>
  ledgerBefore: PmccLedgerResult
  ledger: PmccLedgerResult
}

export type AssignPmccShortPositionResult = AssignPmccShortClosedResult | AssignPmccShortKeptResult

// ---------------------------------------------------------------------------
// Market data schemas
// ---------------------------------------------------------------------------

const MAX_TICKER_LENGTH = 10
const MAX_TICKERS_PER_REQUEST = 50

const TickerListSchema = z
  .array(z.string().min(1).max(MAX_TICKER_LENGTH))
  .max(MAX_TICKERS_PER_REQUEST)

export const GetStockQuotesPayloadSchema = z.object({
  tickers: TickerListSchema
})
export type GetStockQuotesPayload = z.infer<typeof GetStockQuotesPayloadSchema>

// [US-119] The underlying's official close on one past session (the short call's expiration),
// for the expiration sheet's assignment advisory.
export const GetStockClosePayloadSchema = z.object({
  ticker: z.string().min(1).max(MAX_TICKER_LENGTH),
  date: IsoDateSchema
})
export type GetStockClosePayload = z.infer<typeof GetStockClosePayloadSchema>

/** 4-dp close, e.g. '114.3000'; null when there is no bar or the provider is unavailable. */
export type StockCloseResult = { close: string | null }

export const SetStockQuoteTickersPayloadSchema = GetStockQuotesPayloadSchema
export type SetStockQuoteTickersPayload = z.infer<typeof SetStockQuoteTickersPayloadSchema>

export const GetOptionSnapshotsPayloadSchema = z.object({
  symbols: z.array(z.string().min(1).max(25)).max(50)
})
export type GetOptionSnapshotsPayload = z.infer<typeof GetOptionSnapshotsPayloadSchema>

export const GetOptionSnapshotPayloadSchema = z.object({
  underlying: z.string().min(1),
  contract: z.string().regex(/^[A-Z]{1,6}\d{6}[CP]\d{8}$/)
})
export type GetOptionSnapshotPayload = z.infer<typeof GetOptionSnapshotPayloadSchema>

export const GetOptionChainPayloadSchema = z.object({
  underlying: z.string().min(1),
  expirationFrom: z.string().date().optional(),
  expirationTo: z.string().date().optional(),
  type: z.enum(['put', 'call']).optional(),
  strikeFrom: z.string().optional(),
  strikeTo: z.string().optional(),
  limit: z.number().int().min(1).max(250).optional(),
  cursor: z.string().optional()
})
export type GetOptionChainPayload = z.infer<typeof GetOptionChainPayloadSchema>

export const GetBrokerActivitiesPayloadSchema = z.object({
  type: z.string().min(1),
  since: z.string().datetime().optional()
})
export type GetBrokerActivitiesPayload = z.infer<typeof GetBrokerActivitiesPayloadSchema>

// ---------------------------------------------------------------------------
// Settings schemas
// ---------------------------------------------------------------------------

export const BrokerEnvironmentSchema = z.enum(['paper', 'live'])

const NonEmptyTrimmedStringSchema = z.string().trim().min(1, 'Required')

export const SaveAlpacaCredentialsPayloadSchema = z.object({
  environment: BrokerEnvironmentSchema,
  keyId: NonEmptyTrimmedStringSchema,
  secret: NonEmptyTrimmedStringSchema
})
export type SaveAlpacaCredentialsPayload = z.infer<typeof SaveAlpacaCredentialsPayloadSchema>

export const RemoveAlpacaCredentialsPayloadSchema = z.object({
  environment: BrokerEnvironmentSchema
})
export type RemoveAlpacaCredentialsPayload = z.infer<typeof RemoveAlpacaCredentialsPayloadSchema>

export const SetActiveBrokerEnvironmentPayloadSchema = z.object({
  environment: BrokerEnvironmentSchema
})
export type SetActiveBrokerEnvironmentPayload = z.infer<
  typeof SetActiveBrokerEnvironmentPayloadSchema
>

export const TestStoredAlpacaConnectionPayloadSchema = z.object({
  environment: BrokerEnvironmentSchema
})
export type TestStoredAlpacaConnectionPayload = z.infer<
  typeof TestStoredAlpacaConnectionPayloadSchema
>

export const SaveAlertDefaultsPayloadSchema = z.object({
  profitTargetPercent: z
    .number()
    .int()
    .min(PROFIT_TARGET_MIN, PROFIT_TARGET_RANGE_MESSAGE)
    .max(PROFIT_TARGET_MAX, PROFIT_TARGET_RANGE_MESSAGE),
  managementWindowDte: z
    .number()
    .int()
    .min(MANAGEMENT_WINDOW_MIN, MANAGEMENT_WINDOW_RANGE_MESSAGE)
    .max(MANAGEMENT_WINDOW_MAX, MANAGEMENT_WINDOW_RANGE_MESSAGE)
})
export type SaveAlertDefaultsPayload = z.infer<typeof SaveAlertDefaultsPayloadSchema>

export const SaveAlertOverridesPayloadSchema = z.object({
  positionId: z.string().min(1),
  profitTargetPercent: z
    .number()
    .int()
    .min(PROFIT_TARGET_MIN, PROFIT_TARGET_RANGE_MESSAGE)
    .max(PROFIT_TARGET_MAX, PROFIT_TARGET_RANGE_MESSAGE)
    .nullable(),
  managementWindowDte: z
    .number()
    .int()
    .min(MANAGEMENT_WINDOW_MIN, MANAGEMENT_WINDOW_RANGE_MESSAGE)
    .max(MANAGEMENT_WINDOW_MAX, MANAGEMENT_WINDOW_RANGE_MESSAGE)
    .nullable()
})
export type SaveAlertOverridesPayload = z.infer<typeof SaveAlertOverridesPayloadSchema>

export const TestConnectionPayloadSchema = z.object({
  vendor: z.literal('alpaca'),
  environment: BrokerEnvironmentSchema,
  keyId: NonEmptyTrimmedStringSchema,
  secret: NonEmptyTrimmedStringSchema
})
export type TestConnectionPayload = z.infer<typeof TestConnectionPayloadSchema>

// ---------------------------------------------------------------------------
// Assignments schemas
// ---------------------------------------------------------------------------

export const ConfirmAssignmentPayloadSchema = z.object({
  pendingAssignmentId: z.number().int().positive()
})
export type ConfirmAssignmentPayload = z.infer<typeof ConfirmAssignmentPayloadSchema>

export const DismissAssignmentPayloadSchema = z.object({
  pendingAssignmentId: z.number().int().positive()
})
export type DismissAssignmentPayload = z.infer<typeof DismissAssignmentPayloadSchema>

// ---------------------------------------------------------------------------
// Watchlist
// ---------------------------------------------------------------------------

const WatchlistTickerSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{1,5}$/, 'Enter a valid ticker symbol')

// [US-69] The editable half of an entry, shared by add and update so the two writes
// cannot drift apart on a bound. Only the ticker differs between them in intent — on
// add it names a new row, on update it is the immutable key of an existing one.
const WatchlistEntryFieldsSchema = z.object({
  notes: z.string().trim().max(500, 'Note must be 500 characters or fewer').nullable().optional(),
  ownBelowPrice: z.number().positive().nullable().optional(),
  ivrTrigger: z.number().int().min(0).max(100).nullable().optional(),
  postEarningsOnly: z.boolean().optional().default(false),
  coreHolding: z.boolean().optional().default(false)
})

// Add and update take the same payload — the editable fields keyed by the ticker — so
// they parse through one schema rather than two that have to be kept identical. The
// ticker names a new row on add and keys an existing one on update; the shape is the same
// either way, and `toStoredFields` normalises `undefined`, `null` and `''` alike.
export const WatchlistEntryPayloadSchema = WatchlistEntryFieldsSchema.extend({
  ticker: WatchlistTickerSchema
})
export type WatchlistEntryPayload = z.infer<typeof WatchlistEntryPayloadSchema>

export const WatchlistRemovePayloadSchema = z.object({
  ticker: WatchlistTickerSchema
})
export type WatchlistRemovePayload = z.infer<typeof WatchlistRemovePayloadSchema>

export interface WatchlistEntryRecord {
  ticker: string
  notes: string | null
  ownBelowPrice: string | null
  ivrTrigger: number | null
  postEarningsOnly: boolean
  coreHolding: boolean
  addedAt: string
}

// ---------------------------------------------------------------------------
// Screening criteria (US-67)
// ---------------------------------------------------------------------------

// Per-field bounds only. The two cross-field rules (delta band, DTE band) are
// deliberately left to `saveScreeningCriteria`, which raises them as
// `ValidationError('deltaMax' | 'dteMax', 'inverted_band', ...)` — Zod restricts
// `ctx.addIssue` to its own issue codes, so a superRefine here could only ever
// reach the renderer as `code: 'custom'`.
export const SaveScreeningCriteriaPayloadSchema = z.object({
  deltaMin: z.string().refine(isDeltaInRange, DELTA_RANGE_MESSAGE),
  deltaMax: z.string().refine(isDeltaInRange, DELTA_RANGE_MESSAGE),
  // Split into `.min`/`.max` rather than one `isDteInRange` refine so each end of
  // the window reports its own half of the range: a `dteMin` of 400 is "at most
  // 365", not "at least 1". Matches `dteMessage` in services/screening-criteria.ts.
  dteMin: z.number().int().min(DTE_MIN, DTE_MIN_MESSAGE).max(DTE_MAX, DTE_MAX_MESSAGE),
  dteMax: z.number().int().min(DTE_MIN, DTE_MIN_MESSAGE).max(DTE_MAX, DTE_MAX_MESSAGE),
  minOpenInterest: z.number().int().refine(isOpenInterestInRange, OPEN_INTEREST_MESSAGE),
  maxSpreadPercent: z.string().refine(isSpreadPercentInRange, SPREAD_PERCENT_MESSAGE),
  // `.nullable()` wraps the refined string, so a disabled (null) ceiling or floor
  // skips the bound instead of guarding for it inside the predicate.
  maxUnderlyingPrice: z.string().refine(isPriceCeilingInRange, PRICE_CEILING_MESSAGE).nullable(),
  minIvRank: z.string().refine(isIvRankFloorInRange, IV_RANK_MESSAGE).nullable(),
  earningsHandling: z.enum(['exclude', 'flag'])
})
export type SaveScreeningCriteriaPayload = z.infer<typeof SaveScreeningCriteriaPayloadSchema>

// ---------------------------------------------------------------------------
// PMCC screening criteria (US-110)
// ---------------------------------------------------------------------------

// Same split as the wheel schema above: per-field bounds here, the six cross-field
// rules (inverted bands, overlapping DTE windows) in `savePmccScreeningCriteria` so
// they reach the renderer with their own codes. Like the wheel schema this is a
// plain (stripping) `z.object`, so a stray `maxSpreadAbsolute` is dropped, not
// rejected — the service supplies that field itself.
export const SavePmccScreeningCriteriaPayloadSchema = z.object({
  longDeltaMin: z.string().refine(isDeltaInRange, DELTA_RANGE_MESSAGE),
  longDeltaMax: z.string().refine(isDeltaInRange, DELTA_RANGE_MESSAGE),
  longDteMin: z
    .number()
    .int()
    .min(DTE_MIN, DTE_MIN_MESSAGE)
    .max(LONG_DTE_MAX, LONG_DTE_MAX_MESSAGE),
  longDteMax: z
    .number()
    .int()
    .min(DTE_MIN, DTE_MIN_MESSAGE)
    .max(LONG_DTE_MAX, LONG_DTE_MAX_MESSAGE),
  shortDeltaMin: z.string().refine(isDeltaInRange, DELTA_RANGE_MESSAGE),
  shortDeltaMax: z.string().refine(isDeltaInRange, DELTA_RANGE_MESSAGE),
  shortDteMin: z.number().int().min(DTE_MIN, DTE_MIN_MESSAGE).max(DTE_MAX, DTE_MAX_MESSAGE),
  shortDteMax: z.number().int().min(DTE_MIN, DTE_MIN_MESSAGE).max(DTE_MAX, DTE_MAX_MESSAGE),
  maxDebitToWidthPercent: z.string().refine(isDebitToWidthInRange, DEBIT_TO_WIDTH_MESSAGE),
  minOpenInterest: z.number().int().refine(isOpenInterestInRange, OPEN_INTEREST_MESSAGE),
  maxSpreadPercent: z.string().refine(isSpreadPercentInRange, SPREAD_PERCENT_MESSAGE),
  minIvRank: z.string().refine(isIvRankFloorInRange, IV_RANK_MESSAGE).nullable(),
  maxIvRank: z.string().refine(isIvRankCeilingInRange, IV_RANK_CEILING_MESSAGE).nullable(),
  earningsHandling: z.enum(['exclude', 'flag'])
})
export type SavePmccScreeningCriteriaPayload = z.infer<
  typeof SavePmccScreeningCriteriaPayloadSchema
>

// ---------------------------------------------------------------------------
// Alerts (US-50)
// ---------------------------------------------------------------------------

export type { AlertUrgency, AlertStatus } from './core/alerts'

export interface AlertRecord {
  id: string
  positionId: string
  ruleCode: string
  urgency: AlertUrgency
  summary: string
  quickAction: string
  status: AlertStatus
  triggeredAt: string
  lastEvaluatedAt: string
  resolvedAt: string | null
  dismissedAt: string | null
  createdAt: string
  updatedAt: string
}

export const DismissAlertPayloadSchema = z.object({
  alertId: z.string().min(1)
})
export type DismissAlertPayload = z.infer<typeof DismissAlertPayloadSchema>

// Narrows AlertRecord for the alerts:dismiss success response: a dismiss
// always leaves the row in 'dismissed' status with a real dismissedAt
// timestamp, unlike the general AlertRecord where both are broader.
export interface DismissedAlertRecord extends Omit<AlertRecord, 'status' | 'dismissedAt'> {
  status: 'dismissed'
  dismissedAt: string
}

// Enriched, sorted view-model for the dashboard management queue (US-51).
// One row per open alert, joined to its position's ticker and phase.
export interface ManagementQueueItem {
  alertId: string
  positionId: string
  ticker: string
  phase: WheelPhase
  ruleCode: RuleCode
  urgency: AlertUrgency
  summary: string
  quickAction: string
  triggeredAt: string
}

// Returned by the evaluation job for logging + tests.
export interface EvaluateAlertsResult {
  createdCount: number
  updatedCount: number
  resolvedCount: number
  skippedRuleCount: number
}

// ---------------------------------------------------------------------------
// Dev-only test seam schemas (NODE_ENV === 'test')
// ---------------------------------------------------------------------------

// [US-103] One leg row for `_test:pmcc-record-leg-event`. Contract:
// plans/us-103/contracts/test-pmcc-record-leg-event.md.
const TestLegRowSchema = z.object({
  legRole: LegRole,
  action: LegAction,
  strike: z.string(),
  expiration: IsoDateSchema,
  contracts: z.number().int().positive(),
  premiumPerContract: z.string(),
  fillDate: IsoDateSchema,
  fees: z.string().default('0.0000'),
  rollChainId: z.string().nullable().default(null)
})

export const TestPmccLegEventPayloadSchema = z.object({
  positionId: PositionIdSchema,
  triggerEvent: PmccTriggerEvent,
  eventDate: IsoDateSchema,
  legs: z.array(TestLegRowSchema)
})
export type TestPmccLegEventPayload = z.infer<typeof TestPmccLegEventPayloadSchema>
export type TestPmccLegEventPayloadInput = z.input<typeof TestPmccLegEventPayloadSchema>

// [US-109] `_test:pmcc-seed-position`: one PMCC position and its legs, inserted exactly as given.
// Contract: plans/us-109/contracts/test-pmcc-seed-position.md.
export const TestPmccSeedPositionPayloadSchema = z.object({
  ticker: z.string().min(1),
  /** Sets status CLOSED and closed_date; omitted leaves the position ACTIVE. */
  closedDate: IsoDateSchema.nullable().default(null),
  /** Inserted in array order; created_at increases by one millisecond per leg. */
  legs: z.array(TestLegRowSchema).min(1)
})
export type TestPmccSeedPositionPayload = z.infer<typeof TestPmccSeedPositionPayloadSchema>
export type TestPmccSeedPositionPayloadInput = z.input<typeof TestPmccSeedPositionPayloadSchema>
