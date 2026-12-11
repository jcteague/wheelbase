import { addDays, format, parseISO } from 'date-fns'

/**
 * [US-128] The instant every e2e launch runs at: noon Eastern on a Wednesday. `setup.ts` puts it
 * in `WHEELBASE_FAKE_NOW`, which reaches the main process's clock and — through the preload's
 * `testClockNow` — the renderer's, so no spec depends on the day the suite runs.
 */
export const E2E_NOW = '2027-07-14T16:00:00.000Z'

/** The market's calendar day (New York) of E2E_NOW. */
export const E2E_TODAY = '2027-07-14'

/** The calendar day `offsetDays` after E2E_TODAY (before it when negative), as YYYY-MM-DD. */
export function e2eDate(offsetDays: number): string {
  return format(addDays(parseISO(E2E_TODAY), offsetDays), 'yyyy-MM-dd')
}
