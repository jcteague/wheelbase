// [US-129] One PMCC leg's market data, lifted out of `PmccLegSection` (US-101 / US-115): the
// ticker debounce, the underlying price, the polled call chain and the held selected quote. The
// entry form calls it once per leg, so a leg's chain and held quote outlive its pick step.
import { useState } from 'react'
import type { OptionChainQuote } from '../api/market-data'
import { withinLeapsBounds, type LegPreset, type ShortCallChainBounds } from '../lib/pmcc-entry'
import { useCallChain, type UseCallChainResult } from './useCallChain'
import { useDebouncedValue } from './useDebouncedValue'
import { useUnderlyingPrice } from './useUnderlyingPrice'

/** How long the ticker must stop changing before its chain and price are requested. */
export const TICKER_SETTLE_MS = 300

export type UsePmccLegChainInput = {
  ticker: string
  /** The leg's picked contract, if any. */
  contractId?: string
  preset: LegPreset
  /** [US-115] The live LEAPS a short call's chain, and its held quote, must sit inside. */
  bounds?: ShortCallChainBounds
  /** `false` while the sheet shows the other strategy: no requests, no polling. */
  active?: boolean
}

export type UsePmccLegChainResult = {
  /** The chain the picker lists: the polled page, plus the held quote when the page dropped it. */
  chain: UseCallChainResult
  /** The picked contract's quote, live or last seen; `undefined` with no pick. */
  quote: OptionChainQuote | undefined
}

export function usePmccLegChain({
  ticker,
  contractId,
  preset,
  bounds,
  active = true
}: UsePmccLegChainInput): UsePmccLegChainResult {
  // Typing A, AA, AAP, AAPL must not request four chains: market data waits for the ticker
  // to settle, and reads as no ticker meanwhile so the previous ticker's contracts go too.
  const settledTicker = useDebouncedValue(ticker, TICKER_SETTLE_MS)
  const marketTicker = settledTicker === ticker ? ticker : ''
  const underlyingPrice = useUnderlyingPrice(marketTicker, { enabled: active })
  const polled = useCallChain({
    ticker: marketTicker,
    preset,
    underlyingPrice,
    selectedContractId: contractId,
    bounds,
    enabled: active
  })

  const selected = Boolean(contractId)
  const found = selected ? polled.contracts.find((q) => q.contractId === contractId) : undefined
  // A refetch that no longer carries the selected contract (a new strike bound, a page
  // that shifted) must not drop the selection: hold its last-seen quote, so the picker
  // still lists it and its age still reads as stale. A contract the LEAPS bounds now
  // exclude is not held: the bounds dropped it, not the page.
  const [lastSeen, setLastSeen] = useState(found)
  if (found && found !== lastSeen) setLastSeen(found)
  const held =
    selected &&
    lastSeen &&
    lastSeen.contractId === contractId &&
    (bounds === undefined || withinLeapsBounds(lastSeen, bounds))
      ? lastSeen
      : undefined
  const quote = found ?? held
  const chain = quote && !found ? { ...polled, contracts: [...polled.contracts, quote] } : polled
  return { chain, quote }
}
