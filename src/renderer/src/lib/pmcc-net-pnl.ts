// A PMCC's Net P&L: every open leg marked at its mid, netted against the cost basis [US-108].
// Shared by the PMCC card and the detail cockpit's Net P&L line [US-118].

import Decimal from 'decimal.js'
import type { OptionSnapshot } from '../api/market-data'
import { isNumeric } from '../../../main/core/alerts'
import { computePmccUnrealizedPnl } from '../../../main/core/costbasis'
import { fmtPct1 } from './format'
import { signedMoneyGrouped } from './money-format'
import { isWideSpread } from './option-display'
import { isContractCount } from './pmcc-card-legs'
import type { PnlTone } from './wheel-card-display'

/** What the card and the cockpit say in place of a Net P&L when an open leg has no mark. */
export const PNL_NO_MARK = 'unavailable — a leg has no mark'

/** One open leg: its contract count and its usable snapshot, or `null` when it has no mark. */
export type PmccNetPnlLeg = { contracts: number; snapshot: OptionSnapshot | null }

/** The LEAPS is its own field, so the fold always has its LONG leg and the ⚠ has one source. */
export interface PmccNetPnlInput {
  leaps: PmccNetPnlLeg
  shorts: readonly PmccNetPnlLeg[]
  basisTotal: string
}

/** `wide`: the LEAPS spread is wide, so the figure carries the ⚠. Only a valued P&L has one. */
export type ValuedPmccPnl = { amount: string; tone: PnlTone; percentLine: string; wide: boolean }

export type PmccNetPnl = ({ kind: 'valued' } & ValuedPmccPnl) | { kind: 'unavailable' }

type MarkedLeg = { side: 'LONG' | 'SHORT'; mid: string; contracts: number }

/** Signed by the P&L's tone, not the rounded figure, so a tiny loss reads `−0.0%`, never `+0.0%`. */
function signedPercent(percent: string, tone: PnlTone): string {
  return `${tone === 'loss' ? '−' : '+'}${fmtPct1(new Decimal(percent).abs().toString())}`
}

/** The leg as the fold reads it, or nothing when it has no mark or no whole contract. */
function markedLeg(side: MarkedLeg['side'], { contracts, snapshot }: PmccNetPnlLeg): MarkedLeg[] {
  return snapshot === null || !isContractCount(contracts)
    ? []
    : [{ side, mid: snapshot.mid, contracts }]
}

/** `computePmccUnrealizedPnl` throws on a bad mid, count or basis, so every leg is checked first. */
export function derivePmccNetPnl({ leaps, shorts, basisTotal }: PmccNetPnlInput): PmccNetPnl {
  const legs = [
    ...markedLeg('LONG', leaps),
    ...shorts.flatMap((short) => markedLeg('SHORT', short))
  ]
  if (legs.length < 1 + shorts.length || !isNumeric(basisTotal)) return { kind: 'unavailable' }
  const { pnl, pnlPercentOfBasis } = computePmccUnrealizedPnl({ legs, basisTotal })
  const tone: PnlTone = new Decimal(pnl).gte(0) ? 'gain' : 'loss'
  return {
    kind: 'valued',
    amount: signedMoneyGrouped(pnl),
    tone,
    percentLine:
      pnlPercentOfBasis === null
        ? 'basis not positive'
        : `${signedPercent(pnlPercentOfBasis, tone)} of basis`,
    wide: leaps.snapshot !== null && isWideSpread(leaps.snapshot)
  }
}
