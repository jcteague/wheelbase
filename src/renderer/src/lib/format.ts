import Decimal from 'decimal.js'
import { isIsoDay } from '../../../main/core/trading-calendar'
import { daysBetween } from '../../../main/core/dte'
import { marketToday } from './app-clock'

export function fmtMoney(value: string): string {
  const amount = parseFloat(value)
  return amount < 0 ? `-$${Math.abs(amount).toFixed(2)}` : `$${amount.toFixed(2)}`
}

export function formatSignedMoney(value: string): string {
  const formatted = fmtMoney(value)
  return new Decimal(value).gte(0) ? `+${formatted}` : formatted
}

/** A count with its noun, plural unless exactly one: `1 day`, `0 days`, `7 days`. */
export function fmtCount(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? '' : 's'}`
}

export function fmtPct(value: number): string {
  return `${Math.round(value)}%`
}

export function fmtPct1(value: string): string {
  return `${new Decimal(value).toFixed(1, Decimal.ROUND_HALF_UP)}%`
}

export function fmtDate(value: string): string {
  const [year, month, day] = value.split('-').map(Number)
  return new Date(year, month - 1, day).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric'
  })
}

/**
 * A finite number, or `null` for absent, empty, or unparseable input. Never `NaN`.
 *
 * The figures on the position cockpit cross the IPC as decimal strings and any of them may
 * be absent. `parseFloat` reads absence as `NaN`, which passes a `!= null` guard and renders
 * as "NaN%"; `parseFloat(x) || null` avoids that but also nulls a legitimate `0`, and zero is
 * a valid delta. This guards both.
 */
export function parseFinite(value: string | null | undefined): number | null {
  if (value == null || value === '') return null
  const parsed = parseFloat(value)
  return Number.isFinite(parsed) ? parsed : null
}

export function pnlColor(value: string): string {
  return parseFloat(value) >= 0 ? 'var(--wb-green)' : 'var(--wb-red)'
}

export function pnlClass(value: string): string {
  return parseFloat(value) >= 0 ? 'text-wb-green' : 'text-wb-red'
}

/** Days from the market's `today` (default: the app clock's New York day) to a stored
 *  expiration — the same count the main process puts on every list row. */
export function computeDte(expiration: string, today: string = marketToday()): number {
  return daysBetween(today, expiration)
}

/**
 * Days to expiration for a date the trader is still typing, or `null` while that date is not a
 * real calendar day: `computeDte` reads free text as `NaN`, so anything driven by a live form
 * input goes through this guard instead.
 */
export function computeDteFromInput(
  expiration: string | undefined,
  today: string = marketToday()
): number | null {
  return expiration !== undefined && isIsoDay(expiration) ? computeDte(expiration, today) : null
}

// [US-118] Moved to `src/shared/money-text.ts` so core engines can use it.
export { fmtMoneyGrouped } from '../../../shared/money-text'
