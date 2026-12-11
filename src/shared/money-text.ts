// Grouped money text with the app's U+2212 minus. Shared so core engines (the PMCC cockpit lane
// reasons [US-118]) and the renderer (the PMCC card [US-108], the leg timeline [US-109]) format
// money one way. [US-129] adds the short strike label the PMCC step tabs read.
import Decimal from 'decimal.js'

const GROUPED_MONEY = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
})

/** Money with thousands separators: `2300.0000` → `$2,300.00`, `-5` → `-$5.00`. */
export function fmtMoneyGrouped(value: string): string {
  return GROUPED_MONEY.format(
    new Decimal(value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber()
  )
}

/** `fmtMoneyGrouped` signed `+` or U+2212 `−` (the app's minus): `+$1,215.00`, `−$500.00`. */
export function signedMoneyGrouped(value: string): string {
  const amount = new Decimal(value)
  return `${amount.gte(0) ? '+' : '−'}${fmtMoneyGrouped(amount.abs().toString())}`
}

/** `fmtMoneyGrouped` with no `+`, but a negative reads with the U+2212 `−`: `$1.00`, `−$0.61`. */
export function minusMoneyGrouped(value: string): string {
  const amount = new Decimal(value)
  return `${amount.lt(0) ? '−' : ''}${fmtMoneyGrouped(amount.abs().toString())}`
}

const WHOLE_DOLLARS = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0
})

/** A strike as a short label: whole dollars drop the cents (`90.0000` → `$90`), anything else
 *  reads as `fmtMoneyGrouped` (`107.5` → `$107.50`). Rounds half up to the cent first. */
export function fmtStrikeShort(value: string): string {
  const cents = new Decimal(value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
  return cents.isInteger()
    ? WHOLE_DOLLARS.format(cents.toNumber())
    : fmtMoneyGrouped(cents.toString())
}
