// What a PMCC's detail cockpit shows [US-118]: the SHORT CALL and LEAPS lanes, the Net P&L line
// and the guardrails strip, folded from positions:get (recomputed ledger, open legs, timeline,
// terminal snapshot) plus the stock price and one snapshot per open leg. Every status, threshold
// and figure comes from its engine; this module only joins them and formats the facts. Pure: the
// lane alert (US-123) can reuse the same engines.

import Decimal from 'decimal.js'
import type { OptionSnapshot } from '../api/market-data'
import { resolveManagementWindowDte } from '../../../main/core/alerts'
import { daysBetween } from '../../../main/core/dte'
import {
  CLOSED_LANE,
  currentUncoveredDays,
  leapsLaneStatus,
  shortLaneStatus,
  worseTone,
  type LaneTone,
  type LaneVerdict,
  type PmccLaneStatus
} from '../../../main/core/pmcc-cockpit'
import { findOpenCycle } from '../../../main/core/pmcc-cycle'
import type { PmccTimeline } from '../../../main/core/pmcc-timeline'
import { resolveProfitTarget } from '../../../main/core/profit-target'
import { isKnownPmccPhase } from '../../../main/pmcc-phase'
import { fmtMoneyGrouped, minusMoneyGrouped, signedMoneyGrouped } from '../../../shared/money-text'
import { PHASE_LABEL } from './phase'
import { formatDelta, leapsDelta } from './pmcc-card-legs'
import {
  pmccGuardrails,
  type CockpitLedger,
  type CockpitLeg,
  type GuardrailCell,
  type GuardrailFigures
} from './pmcc-guardrails'
import { PNL_NO_MARK, derivePmccNetPnl } from './pmcc-net-pnl'
import type { PnlTone } from './wheel-card-display'

export type { CockpitLedger, CockpitLeg, GuardrailCell } from './pmcc-guardrails'

export interface PmccCockpitInput {
  /** `position.phase`: free text, so a later story's phase reaches the page as neutral. */
  phase: string
  ledger: CockpitLedger | null
  openLegs: { long: CockpitLeg; short: CockpitLeg | null } | null
  timeline: PmccTimeline | null
  /** The terminal snapshot's final P&L: `allSnapshots.findLast(finalPnl !== null)`. */
  terminalFinalPnl: string | null
  /** The stock price. */
  price: string | null
  /** Each open leg's usable snapshot (`pmccLegSnapshots`). */
  snapshots: { leaps: OptionSnapshot | null; short: OptionSnapshot | null }
  /** The position's own alert overrides and, once loaded, the app's defaults. */
  thresholds: {
    overrides: { profitTargetPercent: number | null; managementWindowDteOverride: number | null }
    defaults?: { profitTargetPercent: number; managementWindowDte: number }
  }
}

export type LaneView = {
  title: string
  facts: string
  verdict: LaneVerdict<PmccLaneStatus>
}

const DASH = '—'

export type NetPnlView =
  | { kind: 'valued'; amount: string; tone: PnlTone; percentLine: string; wide: boolean }
  | { kind: 'unavailable'; amount: typeof DASH; percentLine: typeof PNL_NO_MARK }
  /** `amount` is `—` (and `tone` null) only when the terminal snapshot carries no final P&L. */
  | { kind: 'final'; label: 'Final P&L'; amount: string; tone: PnlTone | null }

type FinalPnlView = Extract<NetPnlView, { kind: 'final' }>

export type PmccCockpitModel =
  | {
      kind: 'open'
      short: LaneView
      leaps: LaneView
      heroTone: LaneTone
      pnl: NetPnlView
      guardrails: GuardrailCell[]
    }
  | {
      kind: 'closed'
      short: LaneView
      leaps: LaneView
      pnl: FinalPnlView
      guardrails: GuardrailCell[]
    }
  | { kind: 'neutral'; phaseLabel: string; guardrails: GuardrailCell[] }

/** An open cockpit's inputs, with the legs, ledger and timeline known to be present. */
type OpenContext = Omit<PmccCockpitInput, 'ledger' | 'openLegs' | 'timeline'> & {
  ledger: CockpitLedger
  long: CockpitLeg
  short: CockpitLeg | null
  timeline: PmccTimeline
}

function shortLane(ctx: OpenContext): LaneView {
  const { short, timeline } = ctx
  if (short === null) {
    return {
      title: 'SHORT CALL',
      facts: 'no short call open',
      verdict: shortLaneStatus({ kind: 'NONE', uncoveredDays: currentUncoveredDays(timeline) })
    }
  }
  const dte = daysBetween(timeline.valuationDate, short.expiration)
  const cycle = findOpenCycle(timeline, short)
  const cycleLabel = cycle === null ? null : `Cycle ${cycle.number}`
  const terms = `${fmtMoneyGrouped(short.strike)} · ${dte < 0 ? 'expired' : `${dte}d`}`
  const { overrides, defaults } = ctx.thresholds
  return {
    title: cycleLabel === null ? 'SHORT CALL' : `SHORT CALL · ${cycleLabel}`,
    facts: cycleLabel === null ? terms : `${cycleLabel} · ${terms}`,
    verdict: shortLaneStatus({
      kind: 'OPEN',
      short: {
        strike: short.strike,
        expiration: short.expiration,
        dte,
        entryPremium: short.premiumPerContract,
        contracts: short.contracts,
        mid: ctx.snapshots.short?.mid ?? null
      },
      price: ctx.price,
      leapsStrike: ctx.long.strike,
      basisPerShare: ctx.ledger.basisPerShare,
      profitTargetPercent: resolveProfitTarget(
        overrides.profitTargetPercent,
        defaults?.profitTargetPercent
      ),
      managementWindowDte: resolveManagementWindowDte(
        overrides.managementWindowDteOverride,
        defaults?.managementWindowDte
      )
    })
  }
}

function leapsLane({ long, timeline, snapshots, price }: OpenContext): LaneView {
  const dte = daysBetween(timeline.valuationDate, long.expiration)
  const delta = leapsDelta(snapshots.leaps)
  return {
    title: 'LEAPS',
    facts: `${fmtMoneyGrouped(long.strike)} · ${dte}d · Δ ${delta === null ? DASH : formatDelta(delta)}`,
    verdict: leapsLaneStatus({ strike: long.strike, dte, delta, price })
  }
}

/** US-108's Net P&L fold, its line extended with the cost basis per share. */
function netPnl({ long, short, snapshots, ledger }: OpenContext): NetPnlView {
  const pnl = derivePmccNetPnl({
    leaps: { contracts: long.contracts, snapshot: snapshots.leaps },
    shorts: short === null ? [] : [{ contracts: short.contracts, snapshot: snapshots.short }],
    basisTotal: ledger.basisTotal
  })
  if (pnl.kind === 'unavailable')
    return { kind: 'unavailable', amount: DASH, percentLine: PNL_NO_MARK }
  return {
    ...pnl,
    percentLine: `${pnl.percentLine} · cost basis ${minusMoneyGrouped(ledger.basisPerShare)} / share`
  }
}

function openCockpit(ctx: OpenContext, figures: GuardrailFigures): PmccCockpitModel {
  const short = shortLane(ctx)
  const leaps = leapsLane(ctx)
  return {
    kind: 'open',
    short,
    leaps,
    heroTone: worseTone(short.verdict.tone, leaps.verdict.tone),
    pnl: netPnl(ctx),
    guardrails: pmccGuardrails(figures, { kind: 'open', short: ctx.short })
  }
}

function finalPnl(terminalFinalPnl: string | null): FinalPnlView {
  const base = { kind: 'final', label: 'Final P&L' } as const
  if (terminalFinalPnl === null) return { ...base, amount: DASH, tone: null }
  return {
    ...base,
    amount: signedMoneyGrouped(terminalFinalPnl),
    tone: new Decimal(terminalFinalPnl).gte(0) ? 'gain' : 'loss'
  }
}

/** A closed PMCC reads its terminal snapshot and frozen ledger, never a live mark. */
function closedCockpit(
  terminalFinalPnl: string | null,
  figures: GuardrailFigures
): PmccCockpitModel {
  return {
    kind: 'closed',
    short: { title: 'SHORT CALL', facts: 'position closed', verdict: CLOSED_LANE },
    leaps: {
      title: 'LEAPS',
      facts: `${fmtMoneyGrouped(figures.leaps.strike)} · closed`,
      verdict: CLOSED_LANE
    },
    pnl: finalPnl(terminalFinalPnl),
    guardrails: pmccGuardrails(figures, { kind: 'closed' })
  }
}

/** A known phase reads its app label; a phase this build does not know keeps its raw string. */
function neutralCockpit(phase: string, figures: GuardrailFigures | null): PmccCockpitModel {
  return {
    kind: 'neutral',
    phaseLabel: isKnownPmccPhase(phase) ? PHASE_LABEL[phase] : phase,
    guardrails: pmccGuardrails(figures, { kind: 'neutral' })
  }
}

/**
 * The cockpit for a PMCC's detail page: open or closed for a known phase, neutral for a phase
 * this build does not know (US-111's later phases reach the page as their raw label) or a PMCC
 * with no LEAPS leg to read.
 */
export function derivePmccCockpit(input: PmccCockpitInput): PmccCockpitModel {
  const { phase, ledger, openLegs, timeline } = input
  if (ledger === null || openLegs === null || timeline === null) return neutralCockpit(phase, null)
  const figures: GuardrailFigures = { ledger, leaps: openLegs.long, summary: timeline.summary }
  if (!isKnownPmccPhase(phase)) return neutralCockpit(phase, figures)
  if (phase === 'PMCC_CLOSED') return closedCockpit(input.terminalFinalPnl, figures)
  return openCockpit(
    { ...input, ledger, long: openLegs.long, short: openLegs.short, timeline },
    figures
  )
}
