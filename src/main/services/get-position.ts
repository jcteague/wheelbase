import Database from 'better-sqlite3'
import type {
  CostBasisSnapshotRecord,
  GetPositionResult,
  LegRecord,
  PositionDetailResult,
  PositionRecord
} from '../schemas'
import type {
  LegAction,
  LegRole,
  InstrumentType,
  StrategyType,
  WheelPhase,
  WheelStatus
} from '../core/types'
import { activeLegSubquery } from './active-leg-sql'
import { latestSnapshotSubquery, SNAPSHOT_HISTORY_ORDER } from './snapshot-order-sql'
import { readLegs } from './leg-rows'
import { pmccEntryDebit } from './pmcc-opening-legs'
import { lastShortRetiredOn, pmccLedgerFromLegs, pmccOpenLegs } from './pmcc-ledger'
import { pmccTimelineFromLegs } from './pmcc-timeline'
import type { PmccTimeline } from '../core/pmcc-timeline'
import { readStoredLastEarnings, readStoredNextEarnings } from './earnings-dates'
import { lookupOf, readIvRankLookup } from './iv-rank-lookup'
import type { IvRunState } from './iv-run-state'
import { etDateOf } from '../core/trading-calendar'
import { readTradingCalendar } from './trading-calendar-store'
import { ValidationError } from '../core/lifecycle'
import { logger } from '../logger'

interface PositionRow {
  id: string
  ticker: string
  phase: WheelPhase
  status: WheelStatus
  strategy_type: StrategyType
  opened_date: string
  closed_date: string | null
  account_id: string | null
  notes: string | null
  thesis: string | null
  tags: string
  profit_target_percent: number | null
  management_window_dte_override: number | null
  created_at: string
  updated_at: string
  // leg columns (nullable if no active leg)
  leg_id: string | null
  leg_role: LegRole | null
  action: LegAction | null
  instrument_type: InstrumentType | null
  strike: string | null
  expiration: string | null
  contracts: number | null
  premium_per_contract: string | null
  fill_price: string | null
  fill_date: string | null
  fees: string | null
  leg_created_at: string | null
  leg_updated_at: string | null
  // snapshot columns (nullable)
  snapshot_id: string | null
  basis_per_share: string | null
  total_premium_collected: string | null
  final_pnl: string | null
  trigger_event: string | null
  snapshot_at: string | null
  snapshot_created_at: string | null
}

function mapSnapshotRow(r: SnapshotRow): CostBasisSnapshotRecord {
  return {
    id: r.id,
    positionId: r.position_id,
    basisPerShare: r.basis_per_share,
    totalPremiumCollected: r.total_premium_collected,
    finalPnl: r.final_pnl,
    triggerEvent: r.trigger_event as CostBasisSnapshotRecord['triggerEvent'],
    snapshotAt: r.snapshot_at,
    createdAt: r.created_at
  }
}

function mapActiveLeg(row: PositionRow): LegRecord | null {
  if (!row.leg_id) {
    return null
  }

  return {
    id: row.leg_id,
    positionId: row.id,
    legRole: row.leg_role!,
    action: row.action!,
    instrumentType: row.instrument_type!,
    strike: row.strike!,
    expiration: row.expiration!,
    contracts: row.contracts!,
    premiumPerContract: row.premium_per_contract!,
    fillPrice: row.fill_price,
    fillDate: row.fill_date!,
    rollChainId: null,
    fees: row.fees!,
    createdAt: row.leg_created_at!,
    updatedAt: row.leg_updated_at!
  }
}

function mapLatestSnapshot(row: PositionRow): CostBasisSnapshotRecord | null {
  if (!row.snapshot_id) {
    return null
  }

  return {
    id: row.snapshot_id,
    positionId: row.id,
    basisPerShare: row.basis_per_share!,
    totalPremiumCollected: row.total_premium_collected!,
    finalPnl: row.final_pnl ?? null,
    triggerEvent: row.trigger_event as CostBasisSnapshotRecord['triggerEvent'],
    snapshotAt: row.snapshot_at!,
    createdAt: row.snapshot_created_at!
  }
}

type PmccFields = Pick<
  GetPositionResult,
  'initialNetDebit' | 'pmccLedger' | 'pmccOpenLegs' | 'pmccShortRetiredOn'
>

const NO_PMCC_FIELDS: PmccFields = {
  initialNetDebit: null,
  pmccLedger: null,
  pmccOpenLegs: null,
  pmccShortRetiredOn: null
}

/** The fields only a PMCC carries, each derived from its legs; all null for a wheel. */
function pmccFields(position: PositionRecord, legs: LegRecord[]): PmccFields {
  if (position.strategyType !== 'PMCC') return NO_PMCC_FIELDS
  return {
    initialNetDebit: pmccEntryDebit(legs)?.total ?? null,
    pmccLedger: pmccLedgerFromLegs(legs),
    pmccOpenLegs: pmccOpenLegs(legs),
    pmccShortRetiredOn: lastShortRetiredOn(legs)
  }
}

const GET_ALL_SNAPSHOTS_QUERY = `
  SELECT
    id, position_id, basis_per_share, total_premium_collected, final_pnl, trigger_event, snapshot_at, created_at
  FROM cost_basis_snapshots
  WHERE position_id = ?
  ${SNAPSHOT_HISTORY_ORDER}
`

interface SnapshotRow {
  id: string
  position_id: string
  basis_per_share: string
  total_premium_collected: string
  final_pnl: string | null
  trigger_event: string
  snapshot_at: string
  created_at: string
}

const GET_QUERY = `
  SELECT
    p.id, p.ticker, p.phase, p.status,
    p.strategy_type, p.opened_date, p.closed_date,
    p.account_id, p.notes, p.thesis, p.tags,
    p.profit_target_percent, p.management_window_dte_override,
    p.created_at, p.updated_at,
    l.id           AS leg_id,
    l.leg_role,
    l.action,
    l.instrument_type,
    l.strike,
    l.expiration,
    l.contracts,
    l.premium_per_contract,
    l.fill_price,
    l.fill_date,
    l.fees,
    l.created_at   AS leg_created_at,
    l.updated_at   AS leg_updated_at,
    cbs.id         AS snapshot_id,
    cbs.basis_per_share,
    cbs.total_premium_collected,
    cbs.final_pnl,
    cbs.trigger_event,
    cbs.snapshot_at,
    cbs.created_at AS snapshot_created_at
  FROM positions p
  LEFT JOIN legs l ON l.id = (
    ${activeLegSubquery()}
  )
  LEFT JOIN cost_basis_snapshots cbs ON cbs.id = (
    ${latestSnapshotSubquery()}
  )
  WHERE p.id = ?
`

/** One position with its legs, snapshots and PMCC ledger fields; null when there is none. */
export function getPosition(db: Database.Database, positionId: string): GetPositionResult | null {
  logger.debug({ positionId }, 'get_position_query_start')

  const row = db.prepare(GET_QUERY).get(positionId) as PositionRow | undefined

  if (!row) return null

  const legs = readLegs(db, positionId)
  const snapshotRows = db.prepare(GET_ALL_SNAPSHOTS_QUERY).all(positionId) as SnapshotRow[]

  const position: PositionRecord = {
    id: row.id,
    ticker: row.ticker,
    phase: row.phase,
    status: row.status,
    strategyType: row.strategy_type,
    openedDate: row.opened_date,
    closedDate: row.closed_date ?? null,
    accountId: row.account_id ?? null,
    notes: row.notes ?? null,
    thesis: row.thesis ?? null,
    tags: JSON.parse(row.tags ?? '[]') as string[],
    profitTargetPercent: row.profit_target_percent ?? null,
    managementWindowDteOverride: row.management_window_dte_override ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }

  const activeLeg = mapActiveLeg(row)
  const costBasisSnapshot = mapLatestSnapshot(row)

  const allSnapshots: CostBasisSnapshotRecord[] = snapshotRows.map(mapSnapshotRow)

  logger.info({ positionId }, 'position_fetched')

  return {
    position,
    activeLeg,
    costBasisSnapshot,
    legs,
    allSnapshots,
    ...pmccFields(position, legs)
  }
}

/** The PMCC timeline as of `valuationDate`; null for a wheel. */
function timelineOf(
  { position, legs }: GetPositionResult,
  valuationDate: string
): PmccTimeline | null {
  return position.strategyType === 'PMCC'
    ? pmccTimelineFromLegs(legs, { valuationDate, closedDate: position.closedDate })
    : null
}

function getPositionOrThrow(db: Database.Database, positionId: string): GetPositionResult {
  const detail = getPosition(db, positionId)
  if (!detail) throw new ValidationError('__root__', 'not_found', 'Position not found')
  return detail
}

/** One position's PMCC timeline as of `valuationDate` (null for a wheel), for the write
 *  paths that net a cycle — they need the fold but not the IV context. Throws not_found
 *  for an unknown id. */
export function getPmccTimeline(
  db: Database.Database,
  positionId: string,
  valuationDate: string
): PmccTimeline | null {
  return timelineOf(getPositionOrThrow(db, positionId), valuationDate)
}

export type PositionDetailOptions = {
  /** The Eastern day of the injected clock: the timeline's valuation date. */
  valuationDate: string
  /** [US-114] The injected clock's instant: IVR age and the earnings store's "today". */
  now: Date
  /** [US-114] The app's shared run state, so an absence reads the same as on the bench. */
  runState: IvRunState
}

type IvContext = Pick<PositionDetailResult, 'ivr' | 'nextEarnings'>

/**
 * [US-114] The underlying's IV rank pair and stored next print, from the store only. No
 * outer catch: each read degrades to "unknown" and logs its own WARN.
 */
function readIvContext(
  db: Database.Database,
  { positionId, ticker }: { positionId: string; ticker: string },
  { now, runState }: Omit<PositionDetailOptions, 'valuationDate'>
): IvContext {
  const ivr = lookupOf(
    readIvRankLookup(db, [ticker], {
      now,
      calendar: readTradingCalendar(db, now),
      lastEarnings: readStoredLastEarnings(db, [ticker], now),
      runState
    }),
    ticker
  )
  logger.debug(
    {
      positionId,
      ticker,
      state: ivr.ivRank?.state ?? null,
      absence: ivr.ivRankAbsence?.reason ?? null
    },
    'position_ivr_joined'
  )

  const nextEarnings = readStoredNextEarnings(db, [ticker], etDateOf(now)).get(ticker) ?? null
  logger.debug({ positionId, ticker, nextEarnings }, 'position_next_earnings_store_read')

  return { ivr, nextEarnings }
}

/**
 * The positions:get read: the position plus, for a PMCC, its leg timeline as of
 * `valuationDate`, and the underlying's IV context. Only this read folds the timeline and
 * pays for IVR; the services that write share `getPosition`. Throws not_found for an
 * unknown id.
 */
export function getPositionDetail(
  db: Database.Database,
  positionId: string,
  { valuationDate, now, runState }: PositionDetailOptions
): PositionDetailResult {
  logger.debug({ positionId, valuationDate }, 'get_position_detail_start')
  const detail = getPositionOrThrow(db, positionId)
  return {
    ...detail,
    pmccTimeline: timelineOf(detail, valuationDate),
    ...readIvContext(db, { positionId, ticker: detail.position.ticker }, { now, runState })
  }
}
