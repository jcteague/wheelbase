// Grouped money text with the app's U+2212 minus. Shared so core engines (the PMCC cockpit lane
// reasons [US-118]) and the renderer (the PMCC card [US-108], the leg timeline [US-109]) format
// money one way.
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
