// [US-119] The Record Expiration sheet's two cycle cards: `This cycle · N` (the contract that
// expires; on a rolled cycle the roll's sale plus a one-line summary — research.md ADR "Rolled and
// losing cycles in the retire sheets") and the emphasized Net card.
import type { PmccRetiredCycle, PmccUnendedCycle } from '../../../main/core/pmcc-cycle'
import {
  expiredCreditLine,
  expiredCycleNetLine,
  rolledCycleLine,
  shortSoldLine
} from '../lib/pmcc-retire-copy'
import { signedNetTone } from './position-cockpit/pmcc-timeline-tones'
import { SectionCard } from './ui/SectionCard'

export function ExpiringCycleCard({ cycle }: { cycle: PmccUnendedCycle }): React.JSX.Element {
  const header = `This cycle · ${cycle.number}`
  const rolled = rolledCycleLine(cycle)
  return (
    <SectionCard header={header}>
      <div role="group" aria-label={header} className="flex flex-col gap-1 px-4 py-3">
        <span className="text-[0.8rem] text-wb-text-primary">{shortSoldLine(cycle)}</span>
        {rolled && <span className="text-[0.75rem] text-wb-text-secondary">{rolled}</span>}
      </div>
    </SectionCard>
  )
}

/** What the cycle nets once it expires worthless; `—` when no cycle holds the short. */
export function ExpirationNetCard({
  retired
}: {
  retired: PmccRetiredCycle | null
}): React.JSX.Element {
  return (
    <SectionCard header="Net" headerVariant="emphasized">
      <div role="group" aria-label="Net" className="flex flex-col gap-1.5 px-4 py-3">
        {retired ? (
          <>
            <span className={`text-[0.85rem] font-semibold ${signedNetTone(retired.netTotal)}`}>
              {expiredCycleNetLine(retired)}
            </span>
            <span className="text-[0.75rem] text-wb-text-secondary">
              {expiredCreditLine(retired)}
            </span>
          </>
        ) : (
          <span className="text-wb-text-muted">—</span>
        )}
      </div>
    </SectionCard>
  )
}
