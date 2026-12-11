// Pure DTE (days-to-expiration) calculation shared across services, the alert engine and the
// renderer. No DB or broker imports, and no clock: callers pass the market's `today`.

import { differenceInCalendarDays, parseISO } from 'date-fns'
import { isIsoDay } from './trading-calendar'

/**
 * Civil days from `today` to `expiration`, both `YYYY-MM-DD` days — 0 on expiration day.
 * Callers holding an instant pass its Eastern day (`etDateOf(now)`), so the count never depends
 * on the computer's time zone. Returns `null` when `expiration` is absent or not an ISO day —
 * never NaN, which would bypass both a rule's missing-data guard and its predicate downstream.
 */
export function computeDte(expiration: string | null, today: string): number | null {
  // Stryker disable next-line ConditionalExpression: equivalent — isIsoDay(null) is false at runtime; the null check only narrows the type
  if (expiration === null || !isIsoDay(expiration)) return null
  return daysBetween(today, expiration)
}

/** Whole calendar days from `from` to `to`, both `YYYY-MM-DD` dates. */
export function daysBetween(from: string, to: string): number {
  return differenceInCalendarDays(parseISO(to), parseISO(from))
}
