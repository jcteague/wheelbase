import { addDays, format } from 'date-fns'

/** The "now" boundary for services that must agree on one instant (and for tests to pin it). */
export type Clock = {
  now(): Date
}

/** The Eastern market day a service judges fill dates by, injected by its IPC handler. */
export type ServiceToday = { readonly today: string }

/** Returns today's date as YYYY-MM-DD in the local timezone. */
export function localToday(): string {
  return format(new Date(), 'yyyy-MM-dd')
}

/** Returns a date offset from today as YYYY-MM-DD in the local timezone. */
export function localDate(offsetDays: number): string {
  return format(addDays(new Date(), offsetDays), 'yyyy-MM-dd')
}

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
