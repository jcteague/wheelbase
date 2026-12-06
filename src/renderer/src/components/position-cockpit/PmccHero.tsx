import type { LaneTone } from '../../../../main/core/pmcc-cockpit'
import type { LaneView, PmccCockpitModel } from '../../lib/pmcc-cockpit-display'
import type { PnlTone } from '../../lib/wheel-card-display'
import { WidePnlMark } from '../position-card/PnlFigure'
import { PmccLane } from './PmccLane'
import { LANE_TONE } from './pmcc-cockpit-tones'

type PmccHeroProps = {
  ticker: string
  model: PmccCockpitModel
}

/** The P&L row as the hero draws it, whichever kind of cockpit it is. */
type PnlRow = {
  label: 'Net P&L' | 'Final P&L'
  amount: string
  tone: PnlTone | null
  line: string | null
  wide: boolean
}

const PNL_TONE: Record<PnlTone, string> = { gain: 'text-wb-green', loss: 'text-wb-red' }

function pnlRow(model: PmccCockpitModel): PnlRow {
  if (model.kind === 'neutral') {
    return { label: 'Net P&L', amount: '—', tone: null, line: null, wide: false }
  }
  const { pnl } = model
  switch (pnl.kind) {
    case 'valued':
      return {
        label: 'Net P&L',
        amount: pnl.amount,
        tone: pnl.tone,
        line: pnl.percentLine,
        wide: pnl.wide
      }
    case 'unavailable':
      return {
        label: 'Net P&L',
        amount: pnl.amount,
        tone: null,
        line: pnl.percentLine,
        wide: false
      }
    case 'final':
      return { label: pnl.label, amount: pnl.amount, tone: pnl.tone, line: null, wide: false }
  }
}

function lanes(model: PmccCockpitModel): { short: LaneView | null; leaps: LaneView | null } {
  return model.kind === 'neutral'
    ? { short: null, leaps: null }
    : { short: model.short, leaps: model.leaps }
}

/**
 * The PMCC detail hero [US-118]: the ticker and PMCC pill, the SHORT CALL and LEAPS lanes side
 * by side, and the Net P&L line — tinted by the worse lane. It replaces the wheel's verdict
 * block, P&L summary, risk snapshot and context strip on a PMCC.
 */
export function PmccHero({ ticker, model }: PmccHeroProps): React.JSX.Element {
  const tone: LaneTone = model.kind === 'open' ? model.heroTone : 'muted'
  const { short, leaps } = lanes(model)
  const pnl = pnlRow(model)
  return (
    <div
      role="region"
      aria-label="PMCC status"
      data-tone={tone}
      className={`flex flex-col gap-4 rounded-xl border bg-linear-to-b to-wb-bg-surface p-[22px] ${LANE_TONE[tone].hero}`}
    >
      <div className="flex flex-wrap items-center gap-3.5">
        <span className="font-sans text-[26px] font-bold tracking-[0.02em] text-wb-text-primary">
          {ticker}
        </span>
        <span className="rounded-full border border-wb-teal/40 bg-wb-teal/20 px-2.5 py-0.5 font-sans text-xs font-bold tracking-[0.08em] text-wb-teal">
          PMCC
        </span>
        {model.kind === 'neutral' && (
          <span className="font-wb-mono text-xs tracking-[0.05em] text-wb-text-muted">
            {model.phaseLabel}
          </span>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <PmccLane
          name="Short call lane"
          title={short?.title ?? 'SHORT CALL'}
          facts={short?.facts ?? '—'}
          verdict={short?.verdict ?? null}
        />
        <PmccLane
          name="LEAPS lane"
          title={leaps?.title ?? 'LEAPS'}
          facts={leaps?.facts ?? '—'}
          verdict={leaps?.verdict ?? null}
        />
      </div>

      <div className="flex flex-wrap items-baseline gap-3 border-t border-wb-border pt-3">
        <span className="font-wb-mono text-[10px] font-semibold tracking-[0.12em] text-wb-text-muted">
          {pnl.label}
        </span>
        <span className="font-sans text-[28px] font-bold leading-none">
          <span
            data-testid="pmcc-net-pnl"
            className={pnl.tone === null ? LANE_TONE.muted.text : PNL_TONE[pnl.tone]}
          >
            {pnl.amount}
          </span>
          {pnl.wide && <WidePnlMark />}
        </span>
        {pnl.line !== null && (
          <span data-testid="pmcc-net-pnl-line" className="font-wb-mono text-xs text-wb-text-muted">
            {pnl.line}
          </span>
        )}
      </div>
    </div>
  )
}
