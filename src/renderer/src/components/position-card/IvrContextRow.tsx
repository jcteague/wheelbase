// [US-112] Tier 2's IV row: what the underlying's IV rank means for the short call sold and for
// the LEAPS bought, side by side. Its own list, so US-108's seven detail cells stay seven.
import { CONTEXT_TONE_CLASS, type ContextReading } from '../../lib/ivr-context'
import type { PmccIvrContext } from '../../lib/pmcc-card-display'
import { Tier2CellBox } from './Tier2CellBox'

function ContextCell({
  label,
  testId,
  reading
}: {
  label: string
  testId: string
  reading: ContextReading
}): React.JSX.Element {
  return (
    <Tier2CellBox
      label={label}
      value={reading.status}
      note={reading.text}
      valueClassName={`font-semibold tracking-[0.06em] ${CONTEXT_TONE_CLASS[reading.tone]}`}
      testId={testId}
      data={{ 'data-status': reading.status, 'data-tone': reading.tone }}
    />
  )
}

export function IvrContextRow({ context }: { context: PmccIvrContext }): React.JSX.Element {
  return (
    <div
      role="list"
      aria-label="IV context"
      className="grid grid-cols-[repeat(2,minmax(0,1fr))] gap-px border-t border-wb-border bg-wb-border"
    >
      <ContextCell
        label="Short-call IV context"
        testId="pmcc-ivr-context-short"
        reading={context.short}
      />
      <ContextCell
        label="LEAPS IV context"
        testId="pmcc-ivr-context-leaps"
        reading={context.leaps}
      />
    </div>
  )
}
