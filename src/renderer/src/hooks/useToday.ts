import { useEffect, useState } from 'react'
import { addDays, format } from 'date-fns'
import { etInstantAt } from '../../../main/core/trading-calendar'
import { appNow, marketTodayDate } from '../lib/app-clock'

/**
 * The market's current calendar day (America/New_York, from the app clock), as local midnight of
 * that day. Reference-stable within a day (safe as a `useMemo`/`useEffect` dependency) but rolls
 * over on its own at New York's midnight, so a long-running session doesn't need a remount.
 */
export function useToday(): Date {
  const [today, setToday] = useState(marketTodayDate)

  useEffect(() => {
    const nextDay = format(addDays(today, 1), 'yyyy-MM-dd')
    const nextMidnight = etInstantAt(nextDay, '00:00')
    const msUntilMidnight =
      nextMidnight === null ? 0 : new Date(nextMidnight).getTime() - appNow().getTime()
    const timer = setTimeout(() => setToday(marketTodayDate()), Math.max(msUntilMidnight, 0))
    return () => clearTimeout(timer)
  }, [today])

  return today
}
