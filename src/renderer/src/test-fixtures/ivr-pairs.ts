// [US-114] IV-rank pairs for renderer tests: the story Background's XYZ reading, observed at
// the 2026-11-05 close, in any state and age, plus the empty pair a detail fixture carries
// when its test is not about IV.
import type { IvRank, IvRankPair } from '../api/ivr'

export function ivrReading(
  value: string | null,
  state: IvRank['state'] = 'fresh',
  ageTradingDays = 1
): IvRankPair {
  return {
    ivRank: {
      value,
      percentile: '71',
      low: '0.1800',
      high: '0.4500',
      observedAt: '2026-11-05T21:00:00.000Z',
      ageTradingDays,
      state
    },
    ivRankAbsence: null
  }
}

export const NO_IVR: IvRankPair = { ivRank: null, ivRankAbsence: { reason: 'not_collected' } }

/** The `positions:get` IV fields for a detail fixture whose test is not about IV. */
export const NO_IV_CONTEXT: { ivr: IvRankPair; nextEarnings: string | null } = {
  ivr: NO_IVR,
  nextEarnings: null
}
