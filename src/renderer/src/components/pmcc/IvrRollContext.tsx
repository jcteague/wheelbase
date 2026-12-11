// [US-114] The underlying's IV rank as decision context inside a short-call roll sheet: the
// bench's `IvrCell`, the zone word, and one status-plus-sentence from the shared short-call
// registry. Read-only — nothing here feeds the roll's preview, validation or payload.
// Takes no PMCC-only prop, so the wheel covered-call roll (US-89) can mount it as is.
import type { IvRankPair } from '../../api/ivr'
import { isIsoDay } from '../../../../main/core/trading-calendar'
import { CONTEXT_TONE_CLASS, earningsInsideWindow, shortCallContext } from '../../lib/ivr-context'
import { IvrCell } from '../IvrCell'
import { EYEBROW } from '../position-card/styles'
import { SectionCard } from '../ui/SectionCard'

type IvrRollContextProps = {
  ivr: IvRankPair
  nextEarnings: string | null
  /** The open short call's expiration. */
  currentExpiration: string
  /** The form's live replacement expiration — may be empty or partial while typing. */
  replacementExpiration: string
}

export function IvrRollContext({
  ivr,
  nextEarnings,
  currentExpiration,
  replacementExpiration
}: IvrRollContextProps): React.JSX.Element {
  // The window being sold: the replacement once it parses, otherwise the current short's.
  const judgedAgainst = isIsoDay(replacementExpiration) ? replacementExpiration : currentExpiration
  const context = shortCallContext({
    ivr,
    hasShortCall: true,
    earningsBeforeShortExpiry: earningsInsideWindow(nextEarnings, judgedAgainst),
    nextEarnings
  })
  const toneClass = CONTEXT_TONE_CLASS[context.tone]

  return (
    <SectionCard header="IV context" aria-label="IV context">
      <div
        data-testid="pmcc-roll-ivr-context"
        data-status={context.status}
        data-tone={context.tone}
        data-ivr-state={ivr.ivRank?.state ?? 'empty'}
        className="grid grid-cols-[96px_1fr] gap-4 px-4 py-3"
      >
        <div className="flex flex-col gap-1">
          <span className={EYEBROW}>IVR</span>
          <span className="text-base font-semibold">
            <IvrCell ivr={ivr} />
          </span>
          <span className={`text-[11px] ${toneClass}`}>
            {context.kind === 'read' ? context.zone : context.title}
          </span>
        </div>
        <div className="flex flex-col gap-1">
          <span className={`text-xs font-bold tracking-[0.08em] ${toneClass}`}>
            {context.status}
          </span>
          <span className="text-[11px] leading-relaxed text-wb-text-secondary">{context.text}</span>
        </div>
      </div>
    </SectionCard>
  )
}
