import { format } from 'date-fns'

/** The "now" boundary for services that must agree on one instant (and for tests to pin it). */
export type Clock = {
  now(): Date
}

/**
 * The market's calendar day (`YYYY-MM-DD`, America/New_York) a service judges dates by: the
 * default for a blank fill date and the bound for "cannot be in the future". Handlers pass
 * `easternToday()` — the Eastern day of the injected clock — so no service reads the computer's
 * clock or time zone.
 */
export type ServiceToday = { readonly today: string }

/** A service's `today`, plus the ISO instant stamped on the rows it writes (defaults to the
 *  system clock: `created_at` instants are recording times, not market days). */
export type ServiceClock = ServiceToday & { readonly now?: string }

/**
 * Builds a snapshot_at timestamp whose date portion is the given business-event date written
 * literally (so history can order by trade date and deriveRunningBasis can pair it with its leg).
 * The time portion is the wall-clock time of recording and orders nothing: the current snapshot
 * is the most recently recorded row, and same-day history is in recording order
 * (services/snapshot-order-sql.ts).
 */
export function makeSnapshotAt(eventDate: string): string {
  const time = format(new Date(), "'T'HH:mm:ss.SSS'Z'")
  return `${eventDate}${time}`
}
