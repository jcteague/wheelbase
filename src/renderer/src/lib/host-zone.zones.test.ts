import { describe, expect, it } from 'vitest'
import { HOST_ZONES, type HostZone } from '../../../shared/host-zones'

// The July (daylight-saving) offset of each host zone, in getTimezoneOffset minutes.
const JULY_OFFSET: Record<HostZone, number> = {
  'America/Los_Angeles': 420,
  'America/Chicago': 300,
  'Europe/London': -60,
  'Asia/Tokyo': -540,
  UTC: 0
}

describe('host zone sentinel (renderer)', () => {
  it('runs under a TZ from HOST_ZONES that the runtime actually applied', () => {
    const zone = process.env.TZ
    expect(HOST_ZONES).toContain(zone)
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(zone)
  })

  it("has the zone's July offset", () => {
    const zone = process.env.TZ as HostZone
    expect(new Date(2027, 6, 17).getTimezoneOffset()).toBe(JULY_OFFSET[zone])
  })
})
