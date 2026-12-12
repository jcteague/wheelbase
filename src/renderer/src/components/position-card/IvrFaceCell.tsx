// [US-112] The PMCC card face's IV-rank cell, between the header's tags and the price: the
// bench's `IvrCell` (numeral, freshness ring, tooltip) and one word from the short-call
// reading — whether this cycle's premium is rich is the weekly question, so it earns the face.
import type { IvRankPair } from '../../api/ivr'
import { CONTEXT_TONE_CLASS, type ContextReading } from '../../lib/ivr-context'
import { IvrCell } from '../IvrCell'
import { EYEBROW } from './styles'

type IvrFaceCellProps = {
  ivr: IvRankPair
  /** The short-call reading; null on a closed card, which shows a dash and no word. */
  reading: ContextReading | null
}

export function IvrFaceCell({ ivr, reading }: IvrFaceCellProps): React.JSX.Element {
  return (
    <div
      role="group"
      aria-label="IV rank"
      data-testid="pmcc-ivr-face"
      data-zone={reading?.kind === 'read' ? reading.zone : 'none'}
      className="flex flex-col items-end gap-[2px] font-wb-mono"
    >
      <span className={EYEBROW}>IVR</span>
      {reading === null ? (
        <span className="text-xs text-wb-text-muted">—</span>
      ) : (
        <>
          <span className="text-xs font-semibold tabular-nums">
            <IvrCell ivr={ivr} />
          </span>
          <span className={`text-[10px] ${CONTEXT_TONE_CLASS[reading.tone]}`}>
            {reading.kind === 'read' ? reading.zone : reading.title}
          </span>
        </>
      )}
    </div>
  )
}
