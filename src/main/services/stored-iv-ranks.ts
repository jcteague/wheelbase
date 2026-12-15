// [US-112] The store-only IV-rank read the position surfaces share: the list (every row) and the
// detail (US-114's roll sheet). Calendar and last print come from the store, never a provider,
// so a dashboard render never waits on the network. The screener and the watchlist read live
// earnings knowledge instead and keep their own assembly.
import type Database from 'better-sqlite3'
import { readStoredLastEarnings } from './earnings-dates'
import { readIvRankLookup, type IvRankLookupOptions, type IvRankPair } from './iv-rank-lookup'
import { readTradingCalendar } from './trading-calendar-store'

/** The clock and run state a store-only IV-rank read needs. Derived from the lookup's options,
 *  so no caller can hand the lookup a differently shaped clock. */
export type StoredIvRankRead = Pick<IvRankLookupOptions, 'now' | 'runState'>

/** Each ticker's IV-rank pair as of `read.now`. Every store read degrades on its own and logs
 *  its own WARN, so there is no outer catch: a failure leaves the tickers `not_collected`. */
export function readStoredIvRanks(
  db: Database.Database,
  tickers: string[],
  read: StoredIvRankRead
): Map<string, IvRankPair> {
  return readIvRankLookup(db, tickers, {
    ...read,
    calendar: readTradingCalendar(db, read.now),
    lastEarnings: readStoredLastEarnings(db, tickers, read.now)
  })
}
