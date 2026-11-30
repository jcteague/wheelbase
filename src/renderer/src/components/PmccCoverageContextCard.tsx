// [US-119] The retire sheets' `Coverage · stays open` card: the LEAPS that keeps covering the
// position once the short call is retired — strike, expiration and DTE, read-only.
//
// Props (shared by PmccExpirationSheet and ClosePmccShortEarlySheet):
// - `leaps` — the open LEAPS leg; only `strike` and `expiration` are read.
// - `today` — the sheet's Eastern valuation day (`yyyy-MM-dd`) the DTE is counted from.
import { daysBetween } from '../../../main/core/dte'
import type { LegDetail } from '../api/positions'
import { leapsContextLine } from '../lib/pmcc-retire-copy'
import { SectionCard } from './ui/SectionCard'

const HEADER = 'Coverage · stays open'

export type PmccCoverageContextCardProps = {
  leaps: Pick<LegDetail, 'strike' | 'expiration'>
  today: string
}

export function PmccCoverageContextCard({
  leaps,
  today
}: PmccCoverageContextCardProps): React.JSX.Element {
  return (
    <SectionCard header={HEADER}>
      <div
        role="group"
        aria-label={HEADER}
        className="px-4 py-3 text-[0.8rem] text-wb-text-primary"
      >
        {leapsContextLine(leaps, daysBetween(today, leaps.expiration))}
      </div>
    </SectionCard>
  )
}
