// Profit target resolution.
// Pure engine — no database or broker imports allowed here.

import type Decimal from 'decimal.js'

export const DEFAULT_PROFIT_TARGET_PERCENT = 50

export function resolveProfitTarget(
  override: number | null,
  defaultPercent: number = DEFAULT_PROFIT_TARGET_PERCENT
): number {
  return override === null ? defaultPercent : override
}

/**
 * True when the captured percent of max profit is at or past the target. The one comparison the
 * PROFIT_TARGET alert (US-54), the PMCC card (US-108) and the PMCC cockpit (US-118) share.
 */
export function isProfitTargetReached(captured: Decimal, targetPercent: number): boolean {
  return captured.gte(targetPercent)
}
