// The detail page's option snapshots for a PMCC [US-118]: one CALL per open leg to quote, and the
// quotes joined back to the LEAPS and the short. A wheel keeps its one active leg.

import type { OptionSnapshot, OptionSnapshotsBySymbol } from '../api/market-data'
import type { LegDetail, PositionDetail } from '../api/positions'
import { occSymbolForLeg, type OccLegInput } from '../../../shared/option-symbol'
import { usableSnapshot } from './option-mark'
import { pmccCallLeg } from './snapshot-legs'

export type PmccSnapshotDetail = Pick<PositionDetail, 'position' | 'pmccOpenLegs'>

export type PmccLegSnapshots = { leaps: OptionSnapshot | null; short: OptionSnapshot | null }

/**
 * The legs to quote: the LEAPS, then the short when one is open. Only an open PMCC has live legs —
 * a closed one's last LEAPS leg is the one it sold, and a wheel has none.
 */
export function pmccSnapshotLegs({ position, pmccOpenLegs }: PmccSnapshotDetail): OccLegInput[] {
  if (position.phase !== 'PMCC_OPEN' || pmccOpenLegs === null) return []
  const { long, short } = pmccOpenLegs
  return [long, ...(short === null ? [] : [short])].map((leg) => pmccCallLeg(position.ticker, leg))
}

function legSnapshot(
  ticker: string,
  leg: LegDetail | null,
  bySymbol: OptionSnapshotsBySymbol | undefined
): OptionSnapshot | null {
  const symbol = leg === null ? null : occSymbolForLeg(pmccCallLeg(ticker, leg))
  return usableSnapshot(symbol === null ? undefined : bySymbol?.[symbol])
}

/** Each open leg's snapshot by its OCC call symbol, kept only when it is usable. */
export function pmccLegSnapshots(
  { position, pmccOpenLegs }: PmccSnapshotDetail,
  bySymbol: OptionSnapshotsBySymbol | undefined
): PmccLegSnapshots {
  return {
    leaps: legSnapshot(position.ticker, pmccOpenLegs?.long ?? null, bySymbol),
    short: legSnapshot(position.ticker, pmccOpenLegs?.short ?? null, bySymbol)
  }
}
