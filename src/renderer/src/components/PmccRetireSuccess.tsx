// [US-119] The retire sheets' success view: the recorded outcome as a badge, what the cycle
// netted, and the next step — `Sell the next short call →` (primary) or `Done`.
//
// Props (shared by PmccExpirationSheet and ClosePmccShortEarlySheet):
// - `eyebrow` — the sheet's eyebrow, `RECORD EXPIRATION` or `CLOSE SHORT EARLY`.
// - `title` — the retired contract, `retireTitle(ticker, openShort)`.
// - `outcome` — `EXPIRED` (`Expired worthless`) or `CLOSED` (`Closed early`).
// - `netLine` — the retired cycle's net line (`expiredCycleNetLine` / `closedCycleNetLine`);
//   `null` when the service returned no cycle, which reads `—`.
// - `onSellNextShort` — the primary action: close this sheet and open Sell Short Call.
// - `onClose` — `Done`, and the header's close button.
import type { PmccRetireOutcome } from '../../../main/core/pmcc-cycle'
import { outcomeLabel } from '../lib/pmcc-timeline-rows'
import { OUTCOME_TONE } from './position-cockpit/pmcc-timeline-tones'
import { Badge } from './ui/Badge'
import { FormButton } from './ui/FormButton'
import { SectionCard } from './ui/SectionCard'
import { SheetBody, SheetFooter, SheetHeader } from './ui/Sheet'

export type PmccRetireSuccessProps = {
  eyebrow: string
  title: string
  outcome: PmccRetireOutcome
  netLine: string | null
  onSellNextShort: () => void
  onClose: () => void
}

export function PmccRetireSuccess({
  eyebrow,
  title,
  outcome,
  netLine,
  onSellNextShort,
  onClose
}: PmccRetireSuccessProps): React.JSX.Element {
  const tone = OUTCOME_TONE[outcome]
  return (
    <>
      <SheetHeader eyebrow={eyebrow} title={title} onClose={onClose} />
      <SheetBody>
        <SectionCard header="Recorded" headerVariant="emphasized">
          <div
            role="group"
            aria-label="Recorded"
            className="flex flex-col items-start gap-2 px-4 py-3"
          >
            <Badge color={tone.badge} className={tone.text}>
              {outcomeLabel(outcome)}
            </Badge>
            <span className="text-[0.85rem] font-semibold text-wb-text-primary">
              {netLine ?? '—'}
            </span>
          </div>
        </SectionCard>
      </SheetBody>
      <SheetFooter>
        <FormButton label="Sell the next short call →" type="button" onClick={onSellNextShort} />
        <FormButton label="Done" variant="secondary" onClick={onClose} />
      </SheetFooter>
    </>
  )
}
