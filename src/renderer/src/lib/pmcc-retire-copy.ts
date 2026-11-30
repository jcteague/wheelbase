// [US-119] The Record Expiration and Close Short Early sheets' lines of copy
// (plans/us-119/data-model.md § 7), so the components hold no literals but labels. Signs use the
// app's U+2212 minus; the `% of …` label follows research.md ADR "Rolled and losing cycles in the
// retire sheets".
import type { PmccRetiredCycle, PmccUnendedCycle } from '../../../main/core/pmcc-cycle'
import type { ContractRef, PmccCycleCommon } from '../../../main/core/pmcc-timeline'
import type { LegDetail } from '../api/positions'
import { fmtCount, fmtMoney, fmtPct, fmtPct1 } from './format'
import { minusMoneyGrouped, signedMoneyGrouped } from './money-format'
import { signedPerShareAndTotal } from './pmcc-timeline-display'

export const LOSING_CYCLE_NOTE = 'Buying back above the credit collected — this cycle nets a loss'

/** `XYZ $112.00 call · 2027-07-16`. */
export function retireTitle(ticker: string, short: ContractRef): string {
  return `${ticker} ${fmtMoney(short.strike)} call · ${short.expiration}`
}

/** What `% of …` measures: the AC's `max` on an unrolled cycle, its net credit on a rolled one. */
function percentLabel(rollCount: number): string {
  return rollCount === 0 ? 'of max' : 'of cycle net credit'
}

/** ` · 100% of max` (whole percent), or nothing when the cycle has no percentage. */
function expiredPercent({ percentOfMax, rollCount }: PmccRetiredCycle): string {
  return percentOfMax === null
    ? ''
    : ` · ${fmtPct(Number(percentOfMax))} ${percentLabel(rollCount)}`
}

/** ` · 75.0% of max captured`, or nothing when the cycle has no percentage (a loss). */
function capturedPercent({ percentOfMax, rollCount }: PmccRetiredCycle): string {
  return percentOfMax === null
    ? ''
    : ` · ${fmtPct1(percentOfMax)} ${percentLabel(rollCount)} captured`
}

/** The close-early Net card: `Cycle net +$1.65 / share · 75.0% of max captured`; a loss in dollars too. */
export function previewNetLine(cycle: PmccRetiredCycle): string {
  if (cycle.percentOfMax === null)
    return `Cycle net ${signedPerShareAndTotal(cycle.netPerShare, cycle.netTotal)}`
  return `Cycle net ${signedMoneyGrouped(cycle.netPerShare)} / share${capturedPercent(cycle)}`
}

/** `Cycle 8 net +$2.40 / share (+$240.00) · 100% of max`. */
export function expiredCycleNetLine(cycle: PmccRetiredCycle): string {
  const net = signedPerShareAndTotal(cycle.netPerShare, cycle.netTotal)
  return `Cycle ${cycle.number} net ${net}${expiredPercent(cycle)}`
}

/** The expiration Net card's last line: `Credit $240.00 moves from open to realized · basis unchanged`. */
export function expiredCreditLine({ netTotal }: Pick<PmccRetiredCycle, 'netTotal'>): string {
  return `Credit ${minusMoneyGrouped(netTotal)} moves from open to realized · basis unchanged`
}

/** `+$1.65 / share (+$165.00) · 75.0% of max captured · 18 days held`. */
export function closedCycleNetLine(cycle: PmccRetiredCycle): string {
  const net = signedPerShareAndTotal(cycle.netPerShare, cycle.netTotal)
  const held = `${fmtCount(cycle.daysHeld, 'day')} held`
  return `${net}${capturedPercent(cycle)} · ${held}`
}

/** `Cost basis after: $16.90 / share (from $16.35)`. */
export function basisAfterLine(after: string, before: string): string {
  return `Cost basis after: ${minusMoneyGrouped(after)} / share (from ${minusMoneyGrouped(before)})`
}

/** `Effective share cost after: $96.90 (from $96.35)`. */
export function effectiveAfterLine(after: string, before: string): string {
  return `Effective share cost after: ${minusMoneyGrouped(after)} (from ${minusMoneyGrouped(before)})`
}

/** The price the cycle's current contract was sold at: the last roll's sale, else the opening. */
function currentSalePrice({ rows, opening }: Pick<PmccCycleCommon, 'rows' | 'opening'>): string {
  const lastRoll = rows.filter((row) => row.kind === 'ROLL').at(-1)
  return (lastRoll?.to ?? opening).pricePerShare
}

/**
 * The contract being retired: `$112.00 · 2027-07-16 · sold at $2.40 · 24 days held`. A rolled
 * cycle shows the roll's sale and leaves its days to `rolledCycleLine`.
 */
export function shortSoldLine(cycle: PmccUnendedCycle): string {
  const { strike, expiration } = cycle.current
  const sold = `${fmtMoney(strike)} · ${expiration} · sold at ${fmtMoney(currentSalePrice(cycle))}`
  if (cycle.rollCount > 0) return sold
  const days = cycle.status === 'OPEN' ? cycle.daysSoFar : cycle.daysHeld
  return `${sold} · ${fmtCount(days, 'day')} held`
}

/** `opened 2026-10-23 · rolled 1× · cycle net +$1.20 / share`; null for an unrolled cycle. */
export function rolledCycleLine(
  cycle: Pick<PmccCycleCommon, 'openedOn' | 'rollCount' | 'netPerShare'>
): string | null {
  if (cycle.rollCount === 0) return null
  return `opened ${cycle.openedOn} · rolled ${cycle.rollCount}× · cycle net ${signedMoneyGrouped(cycle.netPerShare)} / share`
}

/** The Coverage card: `$85.00 · 2028-01-21 · 186 DTE`. */
export function leapsContextLine(
  leaps: Pick<LegDetail, 'strike' | 'expiration'>,
  dte: number
): string {
  return `${fmtMoney(leaps.strike)} · ${leaps.expiration} · ${dte} DTE`
}
