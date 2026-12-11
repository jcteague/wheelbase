/**
 * The computer time zones the date readers are proven against: three behind UTC, UTC itself and
 * two ahead (London and Tokyo). The Vitest zone projects, the zone sentinel tests and the e2e
 * zone outline all derive from this one list.
 */
export const HOST_ZONES = [
  'America/Los_Angeles',
  'America/Chicago',
  'Europe/London',
  'Asia/Tokyo',
  'UTC'
] as const

export type HostZone = (typeof HOST_ZONES)[number]
