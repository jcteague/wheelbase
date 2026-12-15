// [US-113] The PMCC entry form's IV term structure: the short call's IV against the LEAPS's,
// the spread and ratio, and one SHAPE · STATUS read in US-114's tones. Read-only — nothing
// here feeds validation, the cash flows or the recorded payload.
import {
  legIvText,
  legQuotedText,
  readTermStructure,
  type TermStructureInput
} from '../../lib/iv-term-structure'
import { CONTEXT_TONE_CLASS } from '../../lib/ivr-context'
import { EYEBROW } from '../position-card/styles'
import { PANEL, PANEL_HEADING } from '../ui/panel'

type IvTermStructureBlockProps = TermStructureInput

type FigureProps = { caption: string; value: string; figureClass: string; note?: string | null }

function Figure({ caption, value, figureClass, note }: FigureProps): React.JSX.Element {
  return (
    <div className="flex flex-col gap-[3px]">
      <span className={EYEBROW}>{caption}</span>
      <span className={`font-wb-mono text-sm font-bold ${figureClass}`}>{value}</span>
      {note ? <span className="font-wb-mono text-[0.62rem] text-wb-text-muted">{note}</span> : null}
    </div>
  )
}

export function IvTermStructureBlock({
  short,
  leaps,
  quoteState
}: IvTermStructureBlockProps): React.JSX.Element {
  const reading = readTermStructure({ short, leaps, quoteState })
  const isRead = reading.kind === 'read'
  const figureClass = isRead ? 'text-wb-text-primary' : 'text-wb-text-muted'

  return (
    <section aria-label="IV term structure" className={PANEL}>
      <div className={PANEL_HEADING}>IV term structure</div>
      <div
        data-testid="pmcc-iv-term-structure"
        data-status={reading.status}
        data-tone={reading.tone}
        data-shape={isRead ? reading.shape : undefined}
        className="flex flex-col gap-3"
      >
        <span className="font-wb-mono text-[0.68rem] text-wb-text-muted">
          short-call IV vs LEAPS IV, the contracts you selected
        </span>
        <div className="grid grid-cols-2 gap-3">
          <Figure
            caption="Short-call IV"
            value={legIvText(short)}
            figureClass={figureClass}
            note={legQuotedText(short)}
          />
          <Figure
            caption="LEAPS IV"
            value={legIvText(leaps)}
            figureClass={figureClass}
            note={legQuotedText(leaps)}
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Figure
            caption="Spread"
            value={isRead ? reading.spread : '—'}
            figureClass={figureClass}
          />
          <Figure caption="Ratio" value={isRead ? reading.ratio : '—'} figureClass={figureClass} />
        </div>
        <div className="flex flex-col gap-1 border-t border-wb-border-subtle pt-3">
          <span
            className={`font-wb-mono text-xs font-bold tracking-[0.06em] ${CONTEXT_TONE_CLASS[reading.tone]}`}
          >
            {isRead ? `${reading.shape} · ${reading.status}` : reading.status}
          </span>
          <span
            className={`text-[11px] leading-relaxed ${isRead ? 'text-wb-text-secondary' : 'text-wb-text-muted'}`}
          >
            {reading.text}
          </span>
        </div>
      </div>
    </section>
  )
}
