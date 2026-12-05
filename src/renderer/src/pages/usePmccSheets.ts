// The PMCC sheets of the position detail page: Roll Short Call [US-104], Roll LEAPS [US-105],
// Sell Short Call [US-115], the two retire sheets [US-119], Close Position [US-120] and Record
// Assignment [US-111], with the roll confirmation banner.
// They share the page's one sheet slot, so opening one closes any other.
import { useState } from 'react'
import { findOpenCycle, type PmccUnendedCycle } from '../../../main/core/pmcc-cycle'
import { latestFillDate } from '../../../main/core/pmcc-rules'
import type {
  LegDetail,
  PmccLedgerResult,
  PositionDetail,
  RollPmccLeapsResponse,
  RollPmccShortCallResponse
} from '../api/positions'
import type { PmccAssignmentContext } from '../lib/pmcc-assignment-view'
import { pmccLeapsLedger, type PmccLeapsLedger } from '../lib/pmcc-roll'
import type { PmccRecordedRoll } from '../lib/pmcc-roll-recorded'

type PmccSheet =
  | 'pmccShort'
  | 'pmccLeaps'
  | 'pmccSellShort'
  | 'pmccExpire'
  | 'pmccClose'
  | 'pmccClosePosition'
  | 'pmccAssign'

/** The page's one sheet slot: the wheel's roll sheets and every PMCC sheet. */
export type SheetSlot = 'csp' | 'cc' | PmccSheet | null

/** What the Record Expiration and Close Short Early sheets open on. */
export type PmccRetireContext = {
  openShort: LegDetail
  leaps: LegDetail
  ledger: PmccLeapsLedger
  /** The timeline's cycle holding `openShort` (`findOpenCycle`); null when none does. */
  cycle: PmccUnendedCycle | null
  /** The Eastern valuation day (`pmccTimeline.valuationDate`). */
  today: string
}

/** [US-120] What the Close Position sheet opens on: the held LEAPS and what its sale settles
 *  against. Captured at open, so the success view outlives the close's refetch. */
export type PmccClosePositionContext = {
  leaps: LegDetail
  ledger: PmccLedgerResult
  timeline: NonNullable<PositionDetail['pmccTimeline']>
  /** `pmccShortRetiredOn`: with the LEAPS fill, the sale's fill-date floor. */
  previousShortRetiredOn: string | null
  /** The Eastern valuation day (`pmccTimeline.valuationDate`). */
  today: string
}

/** Which retire sheet is open. */
export type PmccRetireSheet = 'expire' | 'close' | null

export type PmccSheetsResult = {
  rollPmccShortOpen: boolean
  handleRollPmccShort: () => void
  handleCloseRollPmccShort: () => void
  rollPmccLeapsOpen: boolean
  handleRollPmccLeaps: () => void
  handleCloseRollPmccLeaps: () => void
  pmccSellShortOpen: boolean
  handleSellPmccShort: () => void
  handleCloseSellPmccShort: () => void
  /** The open sell sheet has recorded its sale and shows its success view until closed. */
  pmccSellShortRecorded: boolean
  handlePmccShortSold: () => void
  /** One banner slot, so a short-call and a LEAPS roll confirmation can never show at once. */
  pmccRollRecorded: PmccRecordedRoll | null
  handlePmccShortRollRecorded: (response: RollPmccShortCallResponse) => void
  handlePmccLeapsRollRecorded: (response: RollPmccLeapsResponse) => void
  pmccRetireSheet: PmccRetireSheet
  /** The context the open retire sheet was opened with; it outlives the short it retires. */
  pmccRetireContext: PmccRetireContext | null
  handleRecordPmccExpiration: () => void
  handleClosePmccShortEarly: () => void
  handleClosePmccRetire: () => void
  /** The retire success view's `Sell the next short call →`. */
  handleSellNextPmccShort: () => void
  /** [US-120] The context the open Close Position sheet was opened with; null when it is shut. */
  closePmccContext: PmccClosePositionContext | null
  handleClosePmcc: () => void
  handleCloseClosePmcc: () => void
  /** [US-111] The context the open Record Assignment sheet was opened with; null when it is shut. */
  pmccAssignContext: PmccAssignmentContext | null
  handleRecordPmccAssignment: () => void
  handleClosePmccAssign: () => void
}

/** [US-120] An open PMCC holding only its LEAPS, with what the Close Position sheet needs; null
 *  otherwise. */
export function pmccClosePositionContext(
  data: PositionDetail | undefined
): PmccClosePositionContext | null {
  const legs = data?.pmccOpenLegs
  const ledger = data?.pmccLedger
  const timeline = data?.pmccTimeline
  if (data?.position.phase !== 'PMCC_OPEN' || !legs || legs.short || !ledger || !timeline) {
    return null
  }
  return {
    leaps: legs.long,
    ledger,
    timeline,
    previousShortRetiredOn: data.pmccShortRetiredOn,
    today: timeline.valuationDate
  }
}

/** The open PMCC's short to retire, with what the retire sheets need; null when there is none. */
export function pmccRetireContext(data: PositionDetail | undefined): PmccRetireContext | null {
  const legs = data?.pmccOpenLegs
  const ledger = pmccLeapsLedger(data?.pmccLedger ?? null)
  const timeline = data?.pmccTimeline
  if (data?.position.phase !== 'PMCC_OPEN' || !legs?.short || !ledger || !timeline) return null
  return {
    openShort: legs.short,
    leaps: legs.long,
    ledger,
    cycle: findOpenCycle(timeline, legs.short),
    today: timeline.valuationDate
  }
}

/** [US-111] An open PMCC's short call to record as assigned, with what the Record Assignment sheet
 *  needs; null when no short is open. */
export function pmccAssignmentContext(
  data: PositionDetail | undefined
): PmccAssignmentContext | null {
  const legs = data?.pmccOpenLegs
  const ledger = data?.pmccLedger
  const effectiveShareCost = ledger?.effectiveShareCost
  const timeline = data?.pmccTimeline
  if (data?.position.phase !== 'PMCC_OPEN' || !legs?.short || !timeline) return null
  if (!ledger || effectiveShareCost == null) return null
  const { short, long } = legs
  const cycle = findOpenCycle(timeline, short)
  return {
    positionId: data.position.id,
    ticker: data.position.ticker,
    openShort: {
      strike: short.strike,
      expiration: short.expiration,
      fillDate: short.fillDate,
      contracts: short.contracts,
      pricePerShare: short.premiumPerContract
    },
    leaps: { strike: long.strike, expiration: long.expiration, contracts: long.contracts },
    ledger: { ...ledger, effectiveShareCost },
    openCycle: cycle && {
      number: cycle.number,
      openedOn: cycle.openedOn,
      netPerShare: cycle.netPerShare,
      netTotal: cycle.netTotal
    },
    lastTradeDate: latestFillDate(data.legs),
    today: timeline.valuationDate
  }
}

export function usePmccSheets(
  data: PositionDetail | undefined,
  sheet: SheetSlot,
  setSheet: (sheet: SheetSlot) => void
): PmccSheetsResult {
  const [pmccRollRecorded, setPmccRollRecorded] = useState<PmccRecordedRoll | null>(null)
  const [pmccSellShortRecorded, setPmccSellShortRecorded] = useState(false)
  const [retireCtx, setRetireCtx] = useState<PmccRetireContext | null>(null)
  const [closeCtx, setCloseCtx] = useState<PmccClosePositionContext | null>(null)
  const [assignCtx, setAssignCtx] = useState<PmccAssignmentContext | null>(null)

  const closeSheet = (): void => {
    setSheet(null)
    setPmccSellShortRecorded(false)
  }
  // A new PMCC roll, sale or retirement replaces the last roll's confirmation; each opening
  // starts afresh.
  const openSheet = (next: PmccSheet): void => {
    setPmccRollRecorded(null)
    setPmccSellShortRecorded(false)
    setSheet(next)
  }
  // A retire sheet keeps the context it opened with, so its success view stays up once the
  // refetched position no longer holds the short it retired.
  const openRetireSheet = (next: 'pmccExpire' | 'pmccClose'): void => {
    const ctx = pmccRetireContext(data)
    if (!ctx) return
    setRetireCtx(ctx)
    openSheet(next)
  }
  // Like a retire sheet, Close Position keeps its context: its success view stays up once the
  // refetched position is closed.
  const openClosePosition = (): void => {
    const ctx = pmccClosePositionContext(data)
    if (!ctx) return
    setCloseCtx(ctx)
    openSheet('pmccClosePosition')
  }
  // Record Assignment keeps its context too: its success view outlives the refetch that closes
  // the position or leaves it holding only the LEAPS.
  const openAssign = (): void => {
    const ctx = pmccAssignmentContext(data)
    if (!ctx) return
    setAssignCtx(ctx)
    openSheet('pmccAssign')
  }
  const recordPmccRoll = (recorded: PmccRecordedRoll): void => {
    setPmccRollRecorded(recorded)
    setSheet(null)
  }
  const pmccRetireSheet: PmccRetireSheet =
    sheet === 'pmccExpire' ? 'expire' : sheet === 'pmccClose' ? 'close' : null

  return {
    rollPmccShortOpen: sheet === 'pmccShort',
    handleRollPmccShort: () => openSheet('pmccShort'),
    handleCloseRollPmccShort: closeSheet,
    rollPmccLeapsOpen: sheet === 'pmccLeaps',
    handleRollPmccLeaps: () => openSheet('pmccLeaps'),
    handleCloseRollPmccLeaps: closeSheet,
    pmccSellShortOpen: sheet === 'pmccSellShort',
    handleSellPmccShort: () => openSheet('pmccSellShort'),
    handleCloseSellPmccShort: closeSheet,
    pmccSellShortRecorded,
    handlePmccShortSold: () => setPmccSellShortRecorded(true),
    pmccRollRecorded,
    handlePmccShortRollRecorded: (result) => recordPmccRoll({ kind: 'short', result }),
    handlePmccLeapsRollRecorded: (result) => recordPmccRoll({ kind: 'leaps', result }),
    pmccRetireSheet,
    pmccRetireContext: pmccRetireSheet ? retireCtx : null,
    handleRecordPmccExpiration: () => openRetireSheet('pmccExpire'),
    handleClosePmccShortEarly: () => openRetireSheet('pmccClose'),
    handleClosePmccRetire: closeSheet,
    handleSellNextPmccShort: () => openSheet('pmccSellShort'),
    closePmccContext: sheet === 'pmccClosePosition' ? closeCtx : null,
    handleClosePmcc: openClosePosition,
    handleCloseClosePmcc: closeSheet,
    pmccAssignContext: sheet === 'pmccAssign' ? assignCtx : null,
    handleRecordPmccAssignment: openAssign,
    handleClosePmccAssign: closeSheet
  }
}
