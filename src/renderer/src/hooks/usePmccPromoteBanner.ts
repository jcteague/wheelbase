import {
  derivePmccPromoteBanner,
  pmccProvenanceInstant,
  type PmccBannerLeg,
  promotedContractId,
  type PmccPromoteBanner,
  type PmccPromotedCandidate
} from '../lib/pmcc-promote'
import type { PmccLeg } from '../lib/pmcc-entry-steps'
import { useMarketStatusDisplay } from './useMarketStatusDisplay'
import { usePromotedSnapshots } from './usePromotedQuote'

export type PmccPromoteBannerState = {
  banner: PmccPromoteBanner
  /** The provenance strip's instant: the freshest still-promoted quote, else the screener's. */
  quotedAt: string
}

/**
 * [US-122] The promoted PMCC form's reconciliation with a one-shot re-quote of both legs.
 * Mounted only from `PmccPromotedChrome`, so the plain form never starts the market-status poll.
 */
export function usePmccPromoteBanner(
  promoted: PmccPromotedCandidate,
  fills: Record<PmccLeg, string>,
  stillPromoted: Record<PmccLeg, boolean>
): PmccPromoteBannerState {
  const symbols = {
    long: promotedContractId(promoted, 'long'),
    short: promotedContractId(promoted, 'short')
  }
  const snapshots = usePromotedSnapshots([symbols.long, symbols.short])
  const { display: marketDisplay } = useMarketStatusDisplay()

  const leg = (role: PmccLeg): PmccBannerLeg => ({
    promoted: promoted[role],
    fresh: snapshots[symbols[role]],
    currentFill: fills[role],
    stillPromoted: stillPromoted[role]
  })
  const input = {
    ticker: promoted.ticker,
    legs: { long: leg('long'), short: leg('short') },
    marketDisplay,
    promotedQuotedAt: promoted.quotedAt
  }
  return { banner: derivePmccPromoteBanner(input), quotedAt: pmccProvenanceInstant(input) }
}
