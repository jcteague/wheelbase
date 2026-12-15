// What a PMCC card shows, derived per render from the list item, one option snapshot per
// open leg and the stock quote [US-108]. The card composes these strings; every decision and
// figure lives here.

import Decimal from 'decimal.js'
import type { OptionSnapshotsBySymbol, StockQuote } from '../api/market-data'
import type { PmccLegSummary, PmccListItem, PmccListSummary } from '../api/positions'
import { computeDte } from '../../../main/core/dte'
import {
  evaluatePmccSignals,
  premiumRecoveredFraction,
  type PmccSignals
} from '../../../main/core/pmcc-card'
import { pmccNextDecisionDte } from '../../../main/core/position-order'
import { isKnownPmccPhase } from '../../../main/pmcc-phase'
import { resolveProfitTarget } from '../../../main/core/profit-target'
import { fmtMoney, fmtMoneyGrouped, fmtPct1 } from './format'
import {
  dashedLeg,
  leapsDelta,
  openLeg,
  quoteLeg,
  sumContracts,
  type DashedLeg,
  type LegQuote,
  type OpenLeg
} from './pmcc-card-legs'
import { minusMoneyGrouped } from './money-format'
import { marketToday } from './app-clock'
import {
  PNL_NO_MARK,
  derivePmccNetPnl,
  type PmccNetPnlLeg,
  type ValuedPmccPnl
} from './pmcc-net-pnl'
import { pmccTier2Cells, type Tier2Cell } from './pmcc-card-tier2'
import { pmccCoverageLabel } from './pmcc-coverage'
import { leapsContext, shortCallContext, type ContextReading } from './ivr-context'

export type {
  DashedLeg,
  LeapsTrailing,
  OpenLeapsLeg,
  OpenLeg,
  OpenShortLeg,
  ShortTrailing
} from './pmcc-card-legs'
export type { Tier2Cell } from './pmcc-card-tier2'
export type { ValuedPmccPnl } from './pmcc-net-pnl'

/** [US-112] The underlying's IV rank read for each leg: the short call sold, the LEAPS bought. */
export type PmccIvrContext = { short: ContextReading; leaps: ContextReading }

export type PmccBasis = { total: string; sub: string; paidFor: boolean }

export type PmccCredits = {
  total: string
  sub: string
  meterFraction: number | null
  meterGold: boolean
}

export type ClosedPmccDisplay = {
  kind: 'closed'
  price: null
  priceSubline: 'closed'
  state: 'Closed'
  coverage: string
  legs: DashedLeg[]
  pnl: 'closed — no live marks'
  basis: PmccBasis
  credits: PmccCredits
}

/** A PMCC phase this card does not know: its raw label, dashed live figures, no signals. */
export type NeutralPmccDisplay = {
  kind: 'neutral'
  stateLabel: string
  price: null
  priceSubline: '—'
  coverage: string
  legs: DashedLeg[]
  pnl: '—'
  basis: PmccBasis
  credits: PmccCredits
}

export type OpenPmccDisplay = {
  kind: 'open'
  price: string | null
  priceSubline: string
  state: string
  coverage: string
  legs: OpenLeg[]
  pnl: ValuedPmccPnl | typeof PNL_NO_MARK
  basis: PmccBasis
  credits: PmccCredits
  signals: PmccSignals
  tier2: Tier2Cell[]
  ivrContext: PmccIvrContext
}

/** One card state per variant: a closed or neutral card cannot carry signals or tier 2. */
export type PmccCardDisplay = ClosedPmccDisplay | NeutralPmccDisplay | OpenPmccDisplay

export interface PmccCardDisplayOptions {
  closed: boolean
  profitTargetDefault?: number
  /** The market day (YYYY-MM-DD) for days-to-earnings and days since opening; defaults to
   *  the app clock's `marketToday()`. */
  today?: string
}

const DASH = '—'

/** The share count the LEAPS controls; partial coverage is stated on the state line. */
function coverage(legs: readonly PmccLegSummary[]): string {
  return `${sumContracts(legs, 'LONG')} × 100 sh`
}

function stateLabel(legs: readonly PmccLegSummary[]): string {
  return pmccCoverageLabel({
    leapsContracts: sumContracts(legs, 'LONG'),
    shortContracts: legs.filter((leg) => leg.side === 'SHORT').map((leg) => leg.contracts)
  })
}

function deriveBasis({ basisTotal, basisPerShare }: PmccListSummary): PmccBasis {
  const total = new Decimal(basisTotal)
  const paidFor = total.lte(0)
  return {
    // Credits past the LEAPS cost read below zero, with the app's U+2212 `−`.
    total: minusMoneyGrouped(basisTotal),
    sub: paidFor ? 'LEAPS paid for' : `${fmtMoney(basisPerShare)} / share`,
    paidFor
  }
}

function deriveCredits({
  shortCreditsTotal,
  premiumRecoveredPercent: percent
}: PmccListSummary): PmccCredits {
  return {
    total: fmtMoneyGrouped(shortCreditsTotal),
    sub: percent === null ? DASH : `${fmtPct1(percent)} of LEAPS cost recovered`,
    meterFraction: premiumRecoveredFraction(percent),
    meterGold: percent !== null && new Decimal(percent).gte(100)
  }
}

function netPnlLeg({ leg, snapshot }: LegQuote): PmccNetPnlLeg {
  return { contracts: leg.contracts, snapshot }
}

/** The card's P&L field: the shared fold's figures, or the no-mark line. */
function derivePnl(
  pmcc: PmccListSummary,
  [leaps, ...shorts]: readonly [LegQuote, ...LegQuote[]]
): OpenPmccDisplay['pnl'] {
  const pnl = derivePmccNetPnl({
    leaps: netPnlLeg(leaps),
    shorts: shorts.map(netPnlLeg),
    basisTotal: pmcc.basisTotal
  })
  if (pnl.kind === 'unavailable') return PNL_NO_MARK
  const { amount, tone, percentLine, wide } = pnl
  return { amount, tone, percentLine, wide }
}

/** The two IV readings, from the ⚑ and ◆ this card's signals already raised, so the qualifier
 *  and the glyph can never disagree. */
function deriveIvrContext(
  item: PmccListItem,
  hasShortCall: boolean,
  { actions, awareness }: PmccSignals
): PmccIvrContext {
  return {
    short: shortCallContext({
      ivr: item.ivr,
      hasShortCall,
      earningsBeforeShortExpiry: awareness.some((tag) => tag.glyph === '⚑'),
      nextEarnings: item.nextEarnings
    }),
    leaps: leapsContext({
      ivr: item.ivr,
      leapsInRollWindow: actions.some((action) => action.statusWord === 'ROLL WINDOW')
    })
  }
}

function deriveOpen(
  item: PmccListItem,
  snapshots: OptionSnapshotsBySymbol | undefined,
  price: string | null,
  { profitTargetDefault, today }: { profitTargetDefault: number | undefined; today: string }
): OpenPmccDisplay {
  const { pmcc } = item
  const [leapsLeg, ...shortLegs] = pmcc.legs
  const leaps = quoteLeg(item, leapsLeg, snapshots)
  const shortQuotes = shortLegs.map((leg) => quoteLeg(item, leg, snapshots))
  const quotes: [LegQuote, ...LegQuote[]] = [leaps, ...shortQuotes]
  const shorts = [...shortQuotes].sort((a, b) => a.leg.dte - b.leg.dte)
  const signals = evaluatePmccSignals({
    leaps: {
      strike: leaps.leg.strike,
      dte: leaps.leg.dte,
      delta: leapsDelta(leaps.snapshot),
      spread: leaps.snapshot
    },
    shorts: shorts.map(({ leg }) => leg),
    price,
    basisPerShare: pmcc.basisPerShare,
    managementWindowDte: pmcc.managementWindowDte,
    daysToEarnings: computeDte(item.nextEarnings, today)
  })
  const targetPercent = resolveProfitTarget(item.profitTargetPercent, profitTargetDefault)

  return {
    kind: 'open',
    price,
    priceSubline: `${pmccNextDecisionDte(pmcc.legs)}d to next decision`,
    state: stateLabel(pmcc.legs),
    coverage: coverage(pmcc.legs),
    legs: quotes.map((quote) => openLeg(quote, signals.actions, targetPercent)),
    pnl: derivePnl(pmcc, quotes),
    basis: deriveBasis(pmcc),
    credits: deriveCredits(pmcc),
    signals,
    tier2: pmccTier2Cells({ pmcc, leaps, nearestShort: shorts[0], price, today }),
    ivrContext: deriveIvrContext(item, shortLegs.length > 0, signals)
  }
}

export function derivePmccCardDisplay(
  item: PmccListItem,
  snapshotsBySymbol: OptionSnapshotsBySymbol | undefined,
  quote: StockQuote | undefined,
  { closed, profitTargetDefault, today = marketToday() }: PmccCardDisplayOptions
): PmccCardDisplay {
  const { pmcc } = item
  const ledger = {
    coverage: coverage(pmcc.legs),
    legs: pmcc.legs.map(dashedLeg),
    basis: deriveBasis(pmcc),
    credits: deriveCredits(pmcc)
  }
  // PMCC_CLOSED is a known phase, so the phase itself keeps a closed PMCC off the live branch.
  if (closed || item.phase === 'PMCC_CLOSED') {
    return {
      kind: 'closed',
      price: null,
      priceSubline: 'closed',
      state: 'Closed',
      pnl: 'closed — no live marks',
      ...ledger
    }
  }
  if (!isKnownPmccPhase(item.phase)) {
    return {
      kind: 'neutral',
      stateLabel: item.phase,
      price: null,
      priceSubline: DASH,
      pnl: DASH,
      ...ledger
    }
  }
  return deriveOpen(item, snapshotsBySymbol, quote?.price ?? null, { profitTargetDefault, today })
}
