// [US-128] The renderer's one clock. Every renderer reader of "now" or "today" — form defaults,
// DTE, the calendar, the call-chain window, the date picker — goes through here, so an e2e run's
// pinned clock (WHEELBASE_FAKE_NOW) reaches the renderer exactly as it reaches the main process.
import { parseISO } from 'date-fns'
import { newYorkToday } from './dates'

/** The current instant: the main process's fake clock when the preload exposes it (e2e runs
 *  only), else the system clock. `window.api` is absent in renderer unit tests that stub none. */
export function appNow(): Date {
  const testClockNow = window.api?.testClockNow
  return testClockNow ? new Date(testClockNow()) : new Date()
}

/** The market's calendar day (America/New_York) of `appNow()`, as YYYY-MM-DD. */
export function marketToday(): string {
  return newYorkToday(appNow())
}

/** `marketToday()` as local midnight of that day, for calendar arithmetic. */
export function marketTodayDate(): Date {
  return parseISO(marketToday())
}
