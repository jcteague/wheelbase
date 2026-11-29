// The PMCC sheets of the position detail page: Roll Short Call [US-104], Roll LEAPS [US-105],
// Sell Short Call [US-115] and the two retire sheets [US-119], with the roll confirmation banner.
// They share the page's one sheet slot, so opening one closes any other.
import { useState } from 'react'
import { findOpenCycle, type PmccUnendedCycle } from '../../../main/core/pmcc-cycle'
import type {
  LegDetail,
  PositionDetail,
  RollPmccLeapsResponse,
  RollPmccShortCallResponse
} from '../api/positions'
import { pmccLeapsLedger, type PmccLeapsLedger } from '../lib/pmcc-roll'
import type { PmccRecordedRoll } from '../lib/pmcc-roll-recorded'

type PmccSheet = 'pmccShort' | 'pmccLeaps' | 'pmccSellShort' | 'pmccExpire' | 'pmccClose'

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

export function usePmccSheets(
  data: PositionDetail | undefined,
  sheet: SheetSlot,
  setSheet: (sheet: SheetSlot) => void
): PmccSheetsResult {
  const [pmccRollRecorded, setPmccRollRecorded] = useState<PmccRecordedRoll | null>(null)
  const [pmccSellShortRecorded, setPmccSellShortRecorded] = useState(false)
  const [retireCtx, setRetireCtx] = useState<PmccRetireContext | null>(null)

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
    handleSellNextPmccShort: () => openSheet('pmccSellShort')
  }
}
