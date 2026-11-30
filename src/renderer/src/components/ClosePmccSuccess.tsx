// [US-120] The Close Position sheet's success state, as the mockup's `close-success` preset: the
// realized Final P&L in its tone, what the position earned over its life, and `Back to positions`.
// No annualized figure: a closed PMCC's return is the realized P&L against its basis.
//
// Props:
// - `view` — `closePmccSuccess(…)` over the close's response.
// - `closedDate` — the day the LEAPS was sold, for the subtitle.
// - `onClose` — the header's close button; `Back to positions` leaves for the list instead.
import { useLocation } from 'wouter'
import type { ClosePmccSuccessView } from '../lib/pmcc-close-view'
import { CLOSE_POSITION_EYEBROW } from './ClosePmccForm'
import { AlertBox } from './ui/AlertBox'
import { FormButton } from './ui/FormButton'
import { SheetBody, SheetFooter, SheetHeader } from './ui/Sheet'

type ClosePmccSuccessProps = {
  view: ClosePmccSuccessView
  closedDate: string
  onClose: () => void
}

export function ClosePmccSuccess({
  view,
  closedDate,
  onClose
}: ClosePmccSuccessProps): React.JSX.Element {
  const [, navigate] = useLocation()
  return (
    <>
      <SheetHeader
        eyebrow={CLOSE_POSITION_EYEBROW}
        title="PMCC closed"
        subtitle={`sold to close ${closedDate}`}
        onClose={onClose}
      />
      <SheetBody>
        <div className="flex flex-col items-center gap-3 py-8 text-center">
          <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-wb-text-muted">
            Final P&amp;L
          </span>
          <span
            className={`text-[32px] font-bold leading-none ${view.tone === 'gain' ? 'text-wb-green' : 'text-wb-red'}`}
          >
            {view.finalPnl}
          </span>
          <span className="text-xs text-wb-text-secondary">{view.summary}</span>
          <span className="text-[11px] text-wb-text-muted">{view.detail}</span>
        </div>
        <AlertBox variant="success">
          Recorded — one terminal SELL leg on the LEAPS, the position closed {closedDate}, and a
          terminal cost-basis snapshot carrying the final P&amp;L.
        </AlertBox>
      </SheetBody>
      <SheetFooter>
        <FormButton label="Back to positions" type="button" onClick={() => navigate('/')} />
      </SheetFooter>
    </>
  )
}
