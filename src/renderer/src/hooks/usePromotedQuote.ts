import { useQuery, type UseQueryResult } from '@tanstack/react-query'
import { buildOccSymbol } from '../../../shared/option-symbol'
import { getOptionSnapshots, type OptionSnapshotsResult } from '../api/market-data'
import type {
  PromotedCandidate,
  PromotedLegQuote,
  PromotedQuote,
  PromotedSnapshots
} from '../lib/promote'
import { marketDataQueryKeys } from './marketDataQueryKeys'

/**
 * The promoted contract's OCC symbol, or `null` when there is nothing to quote.
 * A promoted payload that cannot build a symbol disables the query rather than
 * crashing the form — the banner then reads as a plain pending state.
 */
function promotedOccSymbol(promoted: PromotedCandidate | undefined): string | null {
  if (!promoted) return null
  try {
    return buildOccSymbol({
      ticker: promoted.ticker,
      expiration: promoted.expiration,
      strike: promoted.strike,
      instrumentType: 'PUT'
    })
  } catch {
    return null
  }
}

/**
 * The one-shot fresh quote the promoted new-wheel form reconciles against.
 *
 * Deliberately not `useOptionSnapshots`: this is a point-in-time confirmation on
 * form open, not a live ticker — a 60s poll would keep flipping the banner while
 * the trader types. Every failure mode (rejected query, provider outage, a symbol
 * the provider doesn't know) collapses to `'failed'`, so the form degrades to the
 * screener snapshot instead of blocking (the boundary-I/O rule from the
 * alert-evaluation-failure-isolation ADR).
 */
export function usePromotedQuote(promoted: PromotedCandidate | undefined): {
  quote: PromotedQuote
} {
  const symbol = promotedOccSymbol(promoted)
  const query = useOneShotSnapshots(
    marketDataQueryKeys.promotedQuote(symbol ?? ''),
    symbol === null ? [] : [symbol]
  )
  return { quote: toPromotedQuote(query.isError, query.data, promoted, symbol) }
}

/**
 * [US-122] The one-shot fresh quotes for a promoted PMCC diagonal, one entry per OCC symbol.
 *
 * One request for both legs, so an outage is one outcome for the whole handoff: a rejected call
 * or a provider reporting quotes unavailable fails every leg. A provider that answered without
 * a leg's symbol no longer lists that contract, which is `'missing'` for that leg alone.
 */
export function usePromotedSnapshots(symbols: readonly string[]): PromotedSnapshots {
  const query = useOneShotSnapshots(marketDataQueryKeys.promotedQuotes(symbols), symbols)
  const legQuote = (symbol: string): PromotedLegQuote => {
    if (query.isError) return 'failed'
    if (!query.data) return 'pending'
    if (query.data.unavailable) return 'failed'
    const snapshot = query.data.snapshots[symbol]
    return snapshot ? { mark: snapshot.mid, timestamp: snapshot.timestamp } : 'missing'
  }
  return Object.fromEntries(symbols.map((symbol) => [symbol, legQuote(symbol)]))
}

/**
 * The point-in-time confirmation a promoted form reconciles against — deliberately not
 * `useOptionSnapshots`: a 60s poll would keep flipping the banner while the trader types.
 * Disabled for an empty symbol list.
 */
function useOneShotSnapshots(
  queryKey: readonly unknown[],
  symbols: readonly string[]
): UseQueryResult<OptionSnapshotsResult, Error> {
  return useQuery<OptionSnapshotsResult, Error>({
    queryKey,
    queryFn: () => getOptionSnapshots([...symbols]),
    enabled: symbols.length > 0,
    staleTime: Infinity,
    // Dropped as soon as the form unmounts. `staleTime: Infinity` alone would let a
    // second promote of the same contract resolve instantly from cache, showing the
    // *previous* visit's mark and timestamp as though they were the fresh quote —
    // the exact staleness this reconciliation exists to catch.
    gcTime: 0,
    retry: false,
    refetchInterval: false,
    refetchOnWindowFocus: false
  })
}

function toPromotedQuote(
  isError: boolean,
  data: OptionSnapshotsResult | undefined,
  promoted: PromotedCandidate | undefined,
  symbol: string | null
): PromotedQuote {
  if (!promoted) return 'pending'
  // A promoted candidate whose symbol won't build is a quote the form cannot get —
  // the same outcome as an outage, and the trader is owed the same explanation.
  if (isError || symbol === null) return 'failed'
  if (!data) return 'pending'
  const snapshot = data.snapshots[symbol]
  if (data.unavailable || !snapshot) return 'failed'
  return { mark: snapshot.mid, timestamp: snapshot.timestamp }
}
