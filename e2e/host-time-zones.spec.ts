// [US-128] One clock for "today" and DTE (Linear OPT-33): dates do not depend on the computer's
// time zone. Each launch sets `TZ` and the app clock (`WHEELBASE_FAKE_NOW`) and first proves the
// zone took in both processes. 20:30 ET on 2027-07-16 is already the 17th in UTC, London and
// Tokyo; 00:30 ET on the 17th is still the 16th in Chicago and Los Angeles.
import { afterEach, describe, expect, it } from 'vitest'
import { HOST_ZONES } from '../src/shared/host-zones'
import {
  disposeClockApp,
  expectCardDte,
  expectCockpitDte,
  launchAt,
  openCcFillDate,
  seedBackground,
  submitCcDated
} from './host-clock-helpers'
import { LEAPS_ONLY, seedPmcc } from './pmcc-timeline-helpers'

/** 20:30 in New York on 2027-07-16. */
const EVENING = '2027-07-17T00:30:00.000Z'
/** 00:30 in New York on 2027-07-17. */
const AFTER_MIDNIGHT = '2027-07-17T04:30:00.000Z'

/** A $185 covered call on the AAPL shares, fill date left to the app. */
const AAPL_CALL = { strike: 185, expiration: '2027-08-20', contracts: 1, premiumPerContract: 2.3 }
/** A $110 short call on the LEAPS-only PMCC, fill date left to the app. */
const PMCC_SHORT = { strike: 110, expiration: '2027-08-20', contracts: 1, fillPrice: 1.5, fees: 0 }

afterEach(disposeClockApp)

describe('US-128: one clock for today and DTE, in any host time zone', () => {
  it('The cockpit and the card agree on DTE in the evening', async () => {
    const { page } = await launchAt({ zone: 'America/Chicago', now: EVENING })
    const { tslaId } = await seedBackground(page)

    await expectCardDte(page, 7)
    await expectCockpitDte(page, tslaId, 7)
  })

  it('Wheel and PMCC actions agree on today', async () => {
    const { page } = await launchAt({ zone: 'America/Chicago', now: AFTER_MIDNIGHT })
    const { aaplId } = await seedBackground(page)
    const pmccId = await seedPmcc(page, LEAPS_ONLY)

    // Both actions are sent with the fill date omitted, so the app supplies today.
    const recorded = await page.evaluate(
      async ({ aapl, pmcc, call, short: shortCall }) => {
        const cc = await window.api.openCoveredCall({ positionId: aapl, ...call })
        const short = await window.api.sellPmccShort({ positionId: pmcc, ...shortCall })
        if (!cc.ok || !short.ok) throw new Error(JSON.stringify({ cc, short }))
        return [cc.leg.fillDate, short.shortLeg.fillDate]
      },
      { aapl: aaplId, pmcc: pmccId, call: AAPL_CALL, short: PMCC_SHORT }
    )

    expect(recorded).toEqual(['2027-07-17', '2027-07-17'])
  })

  describe("Dates do not depend on the computer's time zone", () => {
    const rows = HOST_ZONES.flatMap((zone) => [
      { zone, instant: EVENING, today: '2027-07-16', tomorrow: '2027-07-17', dte: 7 },
      { zone, instant: AFTER_MIDNIGHT, today: '2027-07-17', tomorrow: '2027-07-18', dte: 6 }
    ])

    it.each(rows)('$zone at $instant', async ({ zone, instant, today, tomorrow, dte }) => {
      const { page } = await launchAt({ zone, now: instant })
      const { tslaId, aaplId } = await seedBackground(page)

      await expectCardDte(page, dte)
      await expectCockpitDte(page, tslaId, dte)
      expect(await openCcFillDate(page, aaplId)).toBe(today)
      await submitCcDated(page, tomorrow)
      await page.getByText('Fill date cannot be in the future', { exact: true }).waitFor()
    })
  })

  it('Daytime behaviour is unchanged', async () => {
    const { page } = await launchAt({ zone: 'America/Chicago', now: '2027-07-14T17:00:00.000Z' })
    const { aaplId } = await seedBackground(page)

    await expectCardDte(page, 9)
    expect(await openCcFillDate(page, aaplId)).toBe('2027-07-14')
  })
})
