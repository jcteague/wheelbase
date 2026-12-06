import type { LaneVerdict, PmccLaneStatus } from '../../../../main/core/pmcc-cockpit'
import { LANE_TONE } from './pmcc-cockpit-tones'

type PmccLaneProps = {
  /** The lane's accessible name: `Short call lane` or `LEAPS lane`. */
  name: string
  title: string
  facts: string
  /** `null` on a neutral hero: the status is a muted dash. */
  verdict: LaneVerdict<PmccLaneStatus> | null
}

/** One lane of the PMCC hero [US-118]: title, facts, status pill and one-sentence reason. */
export function PmccLane({ name, title, facts, verdict }: PmccLaneProps): React.JSX.Element {
  const tone = verdict?.tone ?? 'muted'
  const classes = LANE_TONE[tone]
  return (
    <div
      role="region"
      aria-label={name}
      className={`flex flex-col gap-2.5 rounded-lg border p-4 ${classes.frame}`}
    >
      <span className="font-wb-mono text-[10px] font-semibold tracking-[0.12em] text-wb-text-muted">
        {title}
      </span>
      <span className="font-wb-mono text-sm text-wb-text-primary">{facts}</span>
      <span
        data-testid="lane-status"
        data-tone={tone}
        className={`self-start rounded-full border px-3 py-1 font-sans text-sm font-bold tracking-[0.08em] ${classes.text} ${classes.pill}`}
      >
        {verdict?.status ?? '—'}
      </span>
      <span data-testid="lane-reason" className="font-sans text-sm text-wb-text-muted">
        {verdict?.reason ?? ''}
      </span>
    </div>
  )
}
