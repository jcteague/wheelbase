import { usePmccPromoteBanner } from '../hooks/usePmccPromoteBanner'
import type { PmccLeg } from '../lib/pmcc-entry-steps'
import { pmccPromoteBannerMessage, type PmccPromotedCandidate } from '../lib/pmcc-promote'
import { PromotedQuoteNotice } from './PromotedQuoteNotice'
import { PromoteProvenance } from './PromoteProvenance'

type PmccPromotedChromeProps = {
  promoted: PmccPromotedCandidate
  /** Each leg's fill field, so an edit is announced as it is typed. */
  fills: Record<PmccLeg, string>
  /** Whether each leg still holds its promoted contract. */
  stillPromoted: Record<PmccLeg, boolean>
}

/**
 * [US-122] The header the PMCC entry form grows when a diagonal was promoted from the PMCC
 * lens: US-68's provenance strip, named PMCC, then the one banner slot. A component rather than
 * a branch in `PmccEntryForm` so the market-data hooks mount only when something was promoted.
 */
export function PmccPromotedChrome({
  promoted,
  fills,
  stillPromoted
}: PmccPromotedChromeProps): React.JSX.Element {
  const { banner, quotedAt } = usePmccPromoteBanner(promoted, fills, stillPromoted)

  return (
    <div className="flex flex-col gap-4">
      <PromoteProvenance quotedAt={quotedAt} strategy="PMCC" />
      <PromotedQuoteNotice kind={banner.kind} message={pmccPromoteBannerMessage(banner)} />
    </div>
  )
}
