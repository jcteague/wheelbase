// [US-126][US-127] An AAPL wheel seeded to an open covered call, and its covered-call rolls,
// through `window.api` — shared by the backdated-leg spec and the roll fill-date spec.
import type { Page } from 'playwright'

/** The days the AAPL wheel's put and covered call were filled and expire. */
export type AaplWheelDates = {
  putFill: string
  putExpiration: string
  assigned: string
  callFill: string
  callExpiration: string
}

/**
 * AAPL $180 put at $3.50, assigned (basis $176.50), then the $182 call at $2.30 (basis $174.20).
 * Returns the position id.
 */
export async function seedAaplCcOpen(page: Page, dates: AaplWheelDates): Promise<string> {
  return page.evaluate(async ({ putFill, putExpiration, assigned, callFill, callExpiration }) => {
    const created = await window.api.createPosition({
      ticker: 'AAPL',
      strike: 180,
      expiration: putExpiration,
      contracts: 1,
      premiumPerContract: 3.5,
      fillDate: putFill
    })
    if (!created.ok) throw new Error(`createPosition failed: ${JSON.stringify(created)}`)
    const positionId = created.position.id
    const assignedResult = await window.api.assignPosition({
      positionId,
      assignmentDate: assigned
    })
    if (!assignedResult.ok) throw new Error(`assignPosition failed`)
    const cc = await window.api.openCoveredCall({
      positionId,
      strike: 182,
      expiration: callExpiration,
      contracts: 1,
      premiumPerContract: 2.3,
      fillDate: callFill
    })
    if (!cc.ok) throw new Error(`openCoveredCall failed: ${JSON.stringify(cc)}`)
    return positionId
  }, dates)
}

export type RollCcPayload = Parameters<typeof window.api.rollCc>[0]
export type RollCcEnvelope = Awaited<ReturnType<typeof window.api.rollCc>>

/** Rolls the open covered call; returns the IPC envelope, refused or not. */
export async function rollCcViaApi(page: Page, payload: RollCcPayload): Promise<RollCcEnvelope> {
  return page.evaluate((rollPayload) => window.api.rollCc(rollPayload), payload)
}

export async function openWheelDetail(page: Page, positionId: string): Promise<void> {
  await page.evaluate((id) => {
    location.hash = `#/positions/${id}`
  }, positionId)
  await page.waitForSelector('[data-testid="position-detail"]')
}
