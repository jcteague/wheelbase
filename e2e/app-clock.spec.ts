// [US-128] One clock for "today" and DTE (Linear OPT-33): the app's clock reaches every reader of
// today, and the e2e suite runs on the pinned E2E_NOW (noon Eastern on 2027-07-14) whatever day
// it runs. The lint rule in eslint.config.mjs (no argument-less `new Date()` / `Date.now()` in
// e2e/) is the durable half of the second scenario.
import { afterEach, describe, expect, it } from 'vitest'
import { E2E_NOW, e2eDate } from './dates'
import {
  disposeClockApp,
  expectCardDte,
  launchAt,
  openCcFillDate,
  seedBackground
} from './host-clock-helpers'
import { openPosition } from './helpers'
import { LEAPS_ONLY, seedPmcc } from './pmcc-timeline-helpers'

afterEach(disposeClockApp)

describe('US-128: the app clock', () => {
  it("The app's clock reaches every reader of today", async () => {
    const { page } = await launchAt()
    const { aaplId } = await seedBackground(page)

    expect(await openCcFillDate(page, aaplId)).toBe('2027-07-14')
    await expectCardDte(page, 9)

    // A new wheel entered with its fill date left blank records the app's today.
    await openPosition(page, {
      ticker: 'MSFT',
      strike: '400',
      contracts: '1',
      premium: '4.80',
      year: 2027,
      month: 8,
      day: 20
    })
    const fillDate = await page.evaluate(async () => {
      const list = await window.api.listPositions()
      const msft = list.find((position) => position.ticker === 'MSFT')
      if (!msft) throw new Error('MSFT was not recorded')
      const detail = await window.api.getPosition(msft.id)
      if (!detail.ok) throw new Error(JSON.stringify(detail))
      return detail.legs[0].fillDate
    })
    expect(fillDate).toBe('2027-07-14')
  })

  it('The e2e suite does not depend on when it runs', async () => {
    expect(process.env.WHEELBASE_FAKE_NOW).toBe(E2E_NOW)
    expect([e2eDate(0), e2eDate(9)]).toEqual(['2027-07-14', '2027-07-23'])

    const { page } = await launchAt()
    const pmccId = await seedPmcc(page, LEAPS_ONLY)
    const valuationDate = await page.evaluate(async (id) => {
      const detail = await window.api.getPosition(id)
      if (!detail.ok) throw new Error(JSON.stringify(detail))
      return detail.pmccTimeline?.valuationDate
    }, pmccId)
    expect(valuationDate).toBe('2027-07-14')
  })
})
