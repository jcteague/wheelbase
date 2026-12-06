// [US-111] The Record Assignment sheet's emphasized Result card, as the mockup's `AssignmentSheet`:
// a closing settlement's cash line and realized P&L reconciled to the cost basis, with the forfeit
// and below-cost notes; cover and keep's cash line, the cycle net and the basis after. Unpriced, a
// placeholder.
import type { AssignmentResultView, AssignmentTone } from '../lib/pmcc-assignment-view'
import { SectionCard } from './ui/SectionCard'

const TONE_CLASS = {
  gain: 'text-wb-green',
  loss: 'text-wb-red',
  even: 'text-wb-text-secondary'
} as const satisfies Record<AssignmentTone, string>

const CASH_LINE_CLASS = 'text-[0.75rem] leading-relaxed text-wb-text-secondary'
const NOTE_CLASS = 'text-[11px] leading-relaxed'

function ResultLines({ view }: { view: NonNullable<AssignmentResultView> }): React.JSX.Element {
  if (view.kind === 'COVER') {
    return (
      <>
        <div data-testid="pmcc-assignment-cash-line" className={CASH_LINE_CLASS}>
          {view.cashLine}
        </div>
        <div
          data-testid="pmcc-assignment-cycle-net"
          className={`text-sm font-semibold ${TONE_CLASS[view.cycleNetTone]}`}
        >
          {view.cycleNetLine}
        </div>
        <div
          data-testid="pmcc-assignment-basis-after"
          className="text-[0.75rem] text-wb-text-primary"
        >
          {view.basisAfterLine}
        </div>
      </>
    )
  }
  return (
    <>
      <div data-testid="pmcc-assignment-cash-line" className={CASH_LINE_CLASS}>
        {view.cashLine}
      </div>
      <div
        data-testid="pmcc-assignment-realized"
        className={`border-t border-wb-border pt-2 text-sm font-semibold ${TONE_CLASS[view.realizedTone]}`}
      >
        {view.realizedLine}
      </div>
      {view.forfeitNote === null ? null : (
        <div className={`${NOTE_CLASS} text-wb-gold`}>{view.forfeitNote}</div>
      )}
      {view.belowCostNote === null ? null : (
        <div className={`${NOTE_CLASS} text-wb-red`}>{view.belowCostNote}</div>
      )}
    </>
  )
}

export function RecordPmccAssignmentResultCard({
  view
}: {
  /** `assignmentResultView(…)`; `null` while a price the settlement reads is missing. */
  view: AssignmentResultView
}): React.JSX.Element {
  return (
    <SectionCard header="Result" headerVariant="emphasized">
      <div role="group" aria-label="Result" className="flex flex-col gap-1.5 p-4">
        {view === null ? (
          <div className="py-2 text-center text-xs text-wb-text-muted">
            Enter the prices to preview the result.
          </div>
        ) : (
          <ResultLines view={view} />
        )}
      </div>
    </SectionCard>
  )
}
