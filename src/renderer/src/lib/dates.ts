/** The market calendar day (America/New_York) of `now`, as YYYY-MM-DD. The app's "today" is
 *  `marketToday()` in `app-clock.ts`, which supplies the app clock's `now`. */
export function newYorkToday(now: Date): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    })
      .formatToParts(now)
      .map(({ type, value }) => [type, value])
  )
  return `${parts.year}-${parts.month}-${parts.day}`
}
