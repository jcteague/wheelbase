// [US-119] The underlying's close on the short call's expiration day, for the expiration sheet's
// assignment advisory. A past session's close never changes, so it is read once; `null` when the
// provider had none or the lookup failed (`getStockClose`).
import { useQuery, type UseQueryResult } from '@tanstack/react-query'
import { getStockClose } from '../api/market-data'
import { marketDataQueryKeys } from './marketDataQueryKeys'

export function useStockClose(
  ticker: string,
  date: string,
  { enabled }: { enabled: boolean }
): UseQueryResult<string | null> {
  return useQuery({
    queryKey: marketDataQueryKeys.stockClose(ticker, date),
    queryFn: () => getStockClose(ticker, date),
    enabled,
    staleTime: Infinity
  })
}
