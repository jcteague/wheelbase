// The four guardrail cells under the PMCC cockpit's hero [US-118]: effective share cost,
// coverage, premium recovered and cycles. Every figure comes from the recomputed ledger, the
// open legs' terms or the timeline's summary — never a quote — so the strip renders unchanged
// when no mark arrives. A closed or neutral cockpit freezes the cells and drops the live
// comparisons.

import Decimal from 'decimal.js'
import type { LegDetail, PmccLedgerResult } from '../api/positions'
import { daysBetween } from '../../../main/core/dte'
import { dayCount } from '../../../main/core/pmcc-cockpit'
import {
  isShortBelowBreakeven,
  pmccBreakeven,
  pmccMaxIfCalled,
  premiumRecoveredFraction
} from '../../../main/core/pmcc-card'
import type { PmccTimelineSummary } from '../../../main/core/pmcc-timeline'
import { fmtMoneyGrouped, minusMoneyGrouped, signedMoneyGrouped } from '../../../shared/money-text'
import { fmtPct1 } from './format'

/** The terms of an open PMCC leg the cockpit reads. */
export type CockpitLeg = Pick<
  LegDetail,
  'strike' | 'expiration' | 'contracts' | 'premiumPerContract'
>

/** The recomputed ledger's figures the cockpit reads (US-126: never `costBasisSnapshot`). */
export type CockpitLedger = Pick<
  PmccLedgerResult,
  | 'basisPerShare'
  | 'basisTotal'
  | 'leapsCostPerShare'
  | 'shortCreditsPerShare'
  | 'premiumRecoveredPercent'
>

export type GuardrailCell = {
  label: 'EFFECTIVE SHARE COST' | 'COVERAGE' | 'PREMIUM RECOVERED' | 'CYCLES'
  value: string
  sub: string
  tone: 'green' | 'red' | 'gold' | 'muted' | 'default'
  meter?: { fraction: number; tone: 'green' | 'gold' }
}

/** What every cell reads: the ledger, the LEAPS held (or last held) and the timeline summary. */
export interface GuardrailFigures {
  ledger: CockpitLedger
  leaps: CockpitLeg
  summary: PmccTimelineSummary
}

/** Only an open cockpit compares against the short call; closed and neutral freeze the cells. */
export type GuardrailMode =
  | { kind: 'open'; short: CockpitLeg | null }
  | { kind: 'closed' }
  | { kind: 'neutral' }

const DASH = '—'
const NO_LIVE = 'no live comparison'

/** With no ledger, legs or timeline to read, every cell is dashed. */
const DASHED_GUARDRAILS: GuardrailCell[] = [
  { label: 'EFFECTIVE SHARE COST', value: DASH, sub: NO_LIVE, tone: 'muted' },
  { label: 'COVERAGE', value: DASH, sub: NO_LIVE, tone: 'muted' },
  { label: 'PREMIUM RECOVERED', value: DASH, sub: DASH, tone: 'muted' },
  { label: 'CYCLES', value: DASH, sub: DASH, tone: 'muted' }
]

const ESC_SUFFIX: Record<GuardrailMode['kind'], string> = {
  open: 'no short call open',
  closed: 'at close',
  neutral: NO_LIVE
}

function effectiveShareCost(
  { ledger, leaps }: GuardrailFigures,
  mode: GuardrailMode
): GuardrailCell {
  const breakeven = pmccBreakeven(leaps.strike, ledger.basisPerShare)
  const cell = { label: 'EFFECTIVE SHARE COST', value: fmtMoneyGrouped(breakeven) } as const
  if (mode.kind === 'open' && mode.short !== null) {
    const { short } = mode
    const below = isShortBelowBreakeven({
      shortStrike: short.strike,
      leapsStrike: leaps.strike,
      basisPerShare: ledger.basisPerShare
    })
    const lockIn = pmccMaxIfCalled({
      shortStrike: short.strike,
      leapsStrike: leaps.strike,
      basisPerShare: ledger.basisPerShare,
      shortContracts: short.contracts
    })
    const gap = signedMoneyGrouped(new Decimal(short.strike).minus(breakeven).toString())
    return {
      ...cell,
      sub: `short ${fmtMoneyGrouped(short.strike)} is ${gap} ${below ? 'below' : 'above'} · call-away locks in ${signedMoneyGrouped(lockIn)}`,
      tone: below ? 'red' : 'green'
    }
  }
  return {
    ...cell,
    sub: `${fmtMoneyGrouped(leaps.strike)} strike + ${minusMoneyGrouped(ledger.basisPerShare)} basis · ${ESC_SUFFIX[mode.kind]}`,
    tone: mode.kind === 'open' ? 'default' : 'muted'
  }
}

/** Days from the short's expiration to the LEAPS's: negative when the short outlasts it. */
function coverage({ leaps }: GuardrailFigures, mode: GuardrailMode): GuardrailCell {
  const label = 'COVERAGE'
  if (mode.kind === 'closed') return { label, value: DASH, sub: 'position closed', tone: 'muted' }
  if (mode.kind === 'neutral') return { label, value: DASH, sub: NO_LIVE, tone: 'muted' }
  if (mode.short === null) {
    return {
      label,
      value: DASH,
      sub: `LEAPS ${leaps.expiration} · nothing to cover`,
      tone: 'default'
    }
  }
  const slack = daysBetween(mode.short.expiration, leaps.expiration)
  return slack < 0
    ? {
        label,
        value: `−${dayCount(-slack)}`,
        sub: 'short outlasts the LEAPS · US-102 rejects new legs in this shape',
        tone: 'red'
      }
    : {
        label,
        value: `${dayCount(slack)} slack`,
        sub: `short ${mode.short.expiration} · LEAPS ${leaps.expiration}`,
        tone: 'green'
      }
}

function premiumRecovered({ ledger }: GuardrailFigures, mode: GuardrailMode): GuardrailCell {
  const percent = ledger.premiumRecoveredPercent
  const fraction = premiumRecoveredFraction(percent)
  const cell = {
    label: 'PREMIUM RECOVERED',
    sub: `${fmtMoneyGrouped(ledger.shortCreditsPerShare)} of ${fmtMoneyGrouped(ledger.leapsCostPerShare)}`
  } as const
  const live = mode.kind === 'open'
  if (percent === null || fraction === null) {
    return { ...cell, value: DASH, tone: live ? 'default' : 'muted' }
  }
  const paidFor = new Decimal(percent).gte(100)
  return {
    ...cell,
    value: fmtPct1(percent),
    tone: !live ? 'muted' : paidFor ? 'gold' : 'default',
    meter: { fraction, tone: paidFor ? 'gold' : 'green' }
  }
}

function cycles({ summary }: GuardrailFigures): GuardrailCell {
  const uncovered = `${summary.uncoveredDays}d uncovered`
  return {
    label: 'CYCLES',
    value: `${summary.cycleCount} · ${summary.closedCount} closed · ${summary.open?.count ?? 0} open`,
    sub:
      summary.average === null
        ? `no closed cycle yet · ${uncovered}`
        : `${signedMoneyGrouped(summary.average.perShare)} avg net · ${uncovered}`,
    tone: 'default'
  }
}

/** The four cells, in strip order; dashed when there is nothing to read. */
export function pmccGuardrails(
  figures: GuardrailFigures | null,
  mode: GuardrailMode
): GuardrailCell[] {
  if (figures === null) return DASHED_GUARDRAILS
  return [
    effectiveShareCost(figures, mode),
    coverage(figures, mode),
    premiumRecovered(figures, mode),
    cycles(figures)
  ]
}
