// [US-129] OPT-34's Background chain as `OptionChainQuote` literals: today 2026-12-05, XYZ last
// traded at $104.20 (data-model § 6). The LEAPS band keeps Jun 18 '27 $90 and Sep 17 '27 $85 /
// $90 / $95; the short band keeps Jan 15 '27 $110 / $112.50.
import type { OptionChainQuote } from '../api/market-data'

export const STEPS_TODAY = '2026-12-05'

/** Liquidity no test reads: every row carries the same open interest and volume. */
const OPEN_INTEREST = 100
const VOLUME = 10

function call(
  contractId: string,
  strike: string,
  expiration: string,
  delta: string,
  [bid, ask, mid]: [string, string, string]
): OptionChainQuote {
  return {
    contractId,
    strike,
    expiration,
    contractType: 'call',
    bid,
    ask,
    mid,
    lastTrade: mid,
    openInterest: OPEN_INTEREST,
    volume: VOLUME,
    greeks: { delta, gamma: '0.0100', theta: '-0.0200', vega: '0.3000' },
    timestamp: '2026-12-05T14:42:00Z'
  }
}

export const JUN_90 = call('XYZ270618C00090000', '90.0000', '2027-06-18', '0.8000', [
  '18.90',
  '19.50',
  '19.20'
])
export const SEP_85 = call('XYZ270917C00085000', '85.0000', '2027-09-17', '0.8300', [
  '24.45',
  '25.15',
  '24.80'
])
export const SEP_90 = call('XYZ270917C00090000', '90.0000', '2027-09-17', '0.7800', [
  '21.00',
  '21.60',
  '21.30'
])
export const SEP_95 = call('XYZ270917C00095000', '95.0000', '2027-09-17', '0.7200', [
  '17.90',
  '18.40',
  '18.15'
])
export const SEP_100 = call('XYZ270917C00100000', '100.0000', '2027-09-17', '0.6500', [
  '15.10',
  '15.60',
  '15.35'
])
export const JAN_107_50 = call('XYZ270115C00107500', '107.5000', '2027-01-15', '0.4200', [
  '3.20',
  '3.30',
  '3.25'
])
export const JAN_110 = call('XYZ270115C00110000', '110.0000', '2027-01-15', '0.3400', [
  '2.35',
  '2.45',
  '2.40'
])
export const JAN_112_50 = call('XYZ270115C00112500', '112.5000', '2027-01-15', '0.2700', [
  '1.70',
  '1.80',
  '1.75'
])
export const JAN_115 = call('XYZ270115C00115000', '115.0000', '2027-01-15', '0.2000', [
  '1.15',
  '1.25',
  '1.20'
])

/** Every row of the Background table, in its order. */
export const STEPS_CHAIN: OptionChainQuote[] = [
  JUN_90,
  SEP_85,
  SEP_90,
  SEP_95,
  SEP_100,
  JAN_107_50,
  JAN_110,
  JAN_112_50,
  JAN_115
]

/** The LEAPS ladder's in-band rows (Δ 0.70–0.85), as `filterCallChain` returns them. */
export const LEAPS_LADDER: OptionChainQuote[] = [JUN_90, SEP_85, SEP_90, SEP_95]

/** The short ladder's in-band rows (Δ 0.25–0.35). */
export const SHORT_LADDER: OptionChainQuote[] = [JAN_110, JAN_112_50]
