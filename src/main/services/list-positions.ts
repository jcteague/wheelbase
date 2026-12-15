// Service layer — list positions query + mapping.
// No Electron or broker imports here.

import Database from 'better-sqlite3'
import { money4 } from '../../shared/decimal-text'
import { computeDte } from '../core/dte'
import { etDateOf } from '../core/trading-calendar'
import { sortPositionsByDte } from '../core/position-order'
import { isOptionInstrument } from '../core/types'
import type { InstrumentType, StrategyPhase, WheelStatus } from '../core/types'
import { logger } from '../logger'
import { toPmccListPhase } from '../pmcc-phase'
import type {
  PmccListItem,
  PmccListSummary,
  PositionListItem,
  PositionListItemBase,
  WheelListItem
} from '../schemas'
import { activeLegSubquery } from './active-leg-sql'
import { latestSnapshotSubquery } from './snapshot-order-sql'
import { readStoredNextEarnings } from './earnings-dates'
import { lookupOf, type IvRankPair } from './iv-rank-lookup'
import { readPmccSummaries } from './list-positions-pmcc'
import { readStoredIvRanks, type StoredIvRankRead } from './stored-iv-ranks'

/** [US-112] The clock and run state the list's IV-rank join reads. */
export type ListIvrRead = StoredIvRankRead

/** What the list joins onto every row by its underlying. */
type TickerContext = { nextEarnings: string | null; ivr: IvRankPair }

// ---------------------------------------------------------------------------
// Internal DB row type
// ---------------------------------------------------------------------------

interface PositionRowBase {
  id: string
  ticker: string
  status: WheelStatus
  strike: string | null
  expiration: string | null
  instrument_type: InstrumentType | null
  contracts: number | null
  premium_per_contract: string | null
  basis_per_share: string | null
  total_premium_collected: string | null
  profit_target_percent: number | null
  opened_date: string
  management_window_dte_override: number | null
}

type WheelPositionRow = PositionRowBase & {
  strategy_type: 'WHEEL'
  phase: StrategyPhase<'WHEEL'>
}
// `phase` is free TEXT: a PMCC phase from a later story is read as data, not trusted as known.
type PmccPositionRow = PositionRowBase & { strategy_type: 'PMCC'; phase: string }
// The strategy fixes which phases a row can hold, so a strategy_type check narrows the phase.
type PositionRow = WheelPositionRow | PmccPositionRow

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const LIST_QUERY = `
  SELECT
    p.id, p.ticker, p.strategy_type, p.phase, p.status,
    p.profit_target_percent, p.opened_date, p.management_window_dte_override,
    l.strike, l.expiration,
    l.instrument_type, l.contracts, l.premium_per_contract,
    cbs.basis_per_share, cbs.total_premium_collected
  FROM positions p
  LEFT JOIN legs l ON l.id = (
    ${activeLegSubquery()}
  )
  LEFT JOIN cost_basis_snapshots cbs ON cbs.id = (
    ${latestSnapshotSubquery()}
  )
`

function toListItemBase(
  row: PositionRow,
  { nextEarnings, ivr }: TickerContext
): PositionListItemBase {
  return {
    id: row.id,
    ticker: row.ticker,
    status: row.status,
    premiumCollected: money4(row.total_premium_collected ?? '0'),
    effectiveCostBasis: money4(row.basis_per_share ?? '0'),
    profitTargetPercent: row.profit_target_percent,
    nextEarnings,
    ivr
  }
}

function toWheelItem(row: WheelPositionRow, context: TickerContext, today: string): WheelListItem {
  return {
    ...toListItemBase(row, context),
    strategyType: 'WHEEL',
    phase: row.phase,
    pmcc: null,
    strike: row.strike ? money4(row.strike) : null,
    expiration: row.expiration ?? null,
    dte: computeDte(row.expiration ?? null, today),
    instrumentType: isOptionInstrument(row.instrument_type) ? row.instrument_type : null,
    contracts: row.contracts ?? null,
    entryPremiumPerContract: row.premium_per_contract ? money4(row.premium_per_contract) : null
  }
}

function toPmccItem(
  row: PmccPositionRow,
  summary: PmccListSummary,
  context: TickerContext
): PmccListItem {
  return {
    ...toListItemBase(row, context),
    strategyType: 'PMCC',
    phase: toPmccListPhase(row.phase),
    pmcc: summary,
    strike: null,
    expiration: null,
    dte: null,
    instrumentType: null,
    contracts: null,
    entryPremiumPerContract: null
  }
}

// ---------------------------------------------------------------------------
// listPositions
// ---------------------------------------------------------------------------

/** The list rows for `rows`, unordered, with DTE counted from the Eastern day of `read.now`;
 *  a PMCC whose summary is incomplete is omitted. */
function toListItems(
  db: Database.Database,
  rows: PositionRow[],
  read: ListIvrRead
): PositionListItem[] {
  const today = etDateOf(read.now)
  const tickers = rows.map((row) => row.ticker)
  const pmccSummaries = readPmccSummaries(
    db,
    rows.filter((row): row is PmccPositionRow => row.strategy_type === 'PMCC'),
    today
  )
  const earnings = readStoredNextEarnings(db, tickers, today)
  logger.debug({ count: earnings.size }, 'list_positions_earnings_joined')
  const ivRanks = readStoredIvRanks(db, tickers, read)
  logger.debug(
    {
      tickers: ivRanks.size,
      withReading: [...ivRanks.values()].filter((pair) => pair.ivRank !== null).length
    },
    'list_positions_ivr_joined'
  )

  return rows.flatMap((row): PositionListItem[] => {
    const context: TickerContext = {
      nextEarnings: earnings.get(row.ticker) ?? null,
      ivr: lookupOf(ivRanks, row.ticker)
    }
    if (row.strategy_type !== 'PMCC') return [toWheelItem(row, context, today)]
    const summary = pmccSummaries.get(row.id)
    if (summary) return [toPmccItem(row, summary, context)]
    logger.warn({ positionId: row.id }, 'pmcc_list_summary_incomplete')
    return []
  })
}

/** Every position as a list row; DTE counts from the Eastern day of `read.now` (the injected
 *  clock), and every row carries its underlying's IV rank as of that instant (US-112). */
export function listPositions(db: Database.Database, read: ListIvrRead): PositionListItem[] {
  logger.debug({ today: etDateOf(read.now) }, 'list_positions_query_start')

  const rows = db.prepare<[], PositionRow>(LIST_QUERY).all()

  logger.debug({ count: rows.length }, 'list_positions_query_complete')

  const ordered = sortPositionsByDte(toListItems(db, rows, read))

  logger.info({ count: ordered.length }, 'positions_listed')
  return ordered
}

/** The PMCC row `listPositions` returns for one position; null for a wheel, or when the list omits or lacks it. */
export function readPmccListItem(
  db: Database.Database,
  positionId: string,
  read: ListIvrRead
): PmccListItem | null {
  const rows = db.prepare<[string], PositionRow>(`${LIST_QUERY} WHERE p.id = ?`).all(positionId)
  const [item = null] = toListItems(db, rows, read)
  const pmcc = item?.strategyType === 'PMCC' ? item : null
  logger.debug({ positionId, found: pmcc !== null }, 'pmcc_list_item_read')
  return pmcc
}
