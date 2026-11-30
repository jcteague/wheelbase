// [US-119] The Close Short Early sheet's Net card: `—` until the draft is decided, then what the
// cycle nets (green, or red with the losing-cycle note), the cost basis after and the effective
// share cost after, each from → to.
import type { PmccCloseEarlyPreview } from '../lib/pmcc-retire'
import {
  basisAfterLine,
  effectiveAfterLine,
  LOSING_CYCLE_NOTE,
  previewNetLine
} from '../lib/pmcc-retire-copy'
import { AlertBox } from './ui/AlertBox'
import { SectionCard } from './ui/SectionCard'

type PmccRetireNetCardProps = {
  /** `null` while the draft is undecided or no open cycle holds the short. */
  preview: PmccCloseEarlyPreview | null
}

export function PmccRetireNetCard({ preview }: PmccRetireNetCardProps): React.JSX.Element {
  return (
    <>
      <SectionCard header="Net" headerVariant="emphasized">
        <div
          role="group"
          aria-label="Net"
          className="flex flex-col gap-1.5 px-4 py-3 font-wb-mono text-[0.8rem] text-wb-text-secondary"
        >
          {preview === null ? (
            <span className="text-wb-text-muted">—</span>
          ) : (
            <>
              <span
                className={`text-base font-semibold ${preview.losing ? 'text-wb-red' : 'text-wb-green'}`}
              >
                {previewNetLine(preview.cycle)}
              </span>
              <span className="text-wb-text-primary">
                {basisAfterLine(preview.basisAfter, preview.basisBefore)}
              </span>
              <span>{effectiveAfterLine(preview.effectiveAfter, preview.effectiveBefore)}</span>
            </>
          )}
        </div>
      </SectionCard>
      {preview?.losing ? (
        <AlertBox variant="warning" role="status">
          {LOSING_CYCLE_NOTE}
        </AlertBox>
      ) : null}
    </>
  )
}
