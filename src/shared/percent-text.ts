// Percent text with the app's U+2212 minus. Shared so the PMCC cockpit lane reasons [US-118]
// (core) and the PMCC card's short-call cue [US-108] (renderer) round and sign a percent one way.
import Decimal from 'decimal.js'

/**
 * A percent at 1 dp, half up, with the U+2212 minus: `89.7%`, `−84.6%`. Signed by the rounded
 * figure, so a small negative that rounds to zero reads `0.0%`, never `−0.0%`.
 */
export function minusPct1(value: Decimal.Value): string {
  const rounded = new Decimal(value).toDecimalPlaces(1, Decimal.ROUND_HALF_UP)
  return `${rounded.lt(0) ? '−' : ''}${rounded.abs().toFixed(1)}%`
}
