// [US-111] The Record Assignment sheet's success state, by settlement family. A closing settlement
// reads `PMCC closed` with its realized Final P&L and `Back to positions`, as US-120's
// `ClosePmccSuccess`; cover and keep reads `Short call covered` with the basis the cover raised and
// `Sell the next short call →`, as US-119's `PmccRetireSuccess`.
//
// Props:
// - `response` — `positions:assign-pmcc-short`'s success.
// - `onSellNextShort` — cover and keep's primary action: close this sheet and open Sell Short Call.
// - `onClose` — `Done`, and the header's close button.
import Decimal from 'decimal.js'
import { useLocation } from 'wouter'
import type {
  AssignPmccShortClosedResponse,
  AssignPmccShortKeptResponse,
  AssignPmccShortResponse
} from '../api/positions'
import { minusMoneyGrouped, signedMoneyGrouped } from '../lib/money-format'
import { RECORD_ASSIGNMENT_EYEBROW } from './RecordPmccAssignmentForm'
import { AlertBox } from './ui/AlertBox'
import { FormButton } from './ui/FormButton'
import { SheetBody, SheetFooter, SheetHeader } from './ui/Sheet'

type RecordPmccAssignmentSuccessProps = {
  response: AssignPmccShortResponse
  onSellNextShort: () => void
  onClose: () => void
}

const assignedOn = (response: AssignPmccShortResponse): string =>
  `assigned ${response.assignedLeg.fillDate}`

function ClosedSuccess({
  response,
  onClose
}: {
  response: AssignPmccShortClosedResponse
  onClose: () => void
}): React.JSX.Element {
  const [, navigate] = useLocation()
  const { finalPnl } = response.costBasisSnapshot
  const tone = new Decimal(finalPnl).isNegative() ? 'text-wb-red' : 'text-wb-green'
  return (
    <>
      <SheetHeader
        eyebrow={RECORD_ASSIGNMENT_EYEBROW}
        title="PMCC closed"
        subtitle={`${assignedOn(response)} · closed ${response.position.closedDate}`}
        onClose={onClose}
      />
      <SheetBody>
        <div className="flex flex-col items-center gap-3 py-8 text-center">
          <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-wb-text-muted">
            Final P&amp;L
          </span>
          <span className={`text-[32px] font-bold leading-none ${tone}`}>
            {signedMoneyGrouped(finalPnl)}
          </span>
        </div>
        <AlertBox variant="success">
          Recorded — the assigned short call, its settlement legs, the position closed{' '}
          {response.position.closedDate}, and a terminal cost-basis snapshot carrying the final
          P&amp;L.
        </AlertBox>
      </SheetBody>
      <SheetFooter>
        <FormButton label="Back to positions" type="button" onClick={() => navigate('/')} />
      </SheetFooter>
    </>
  )
}

function KeptSuccess({
  response,
  onSellNextShort,
  onClose
}: {
  response: AssignPmccShortKeptResponse
  onSellNextShort: () => void
  onClose: () => void
}): React.JSX.Element {
  const after = minusMoneyGrouped(response.ledger.basisPerShare)
  const before = minusMoneyGrouped(response.ledgerBefore.basisPerShare)
  return (
    <>
      <SheetHeader
        eyebrow={RECORD_ASSIGNMENT_EYEBROW}
        title="Short call covered"
        subtitle={assignedOn(response)}
        onClose={onClose}
      />
      <SheetBody>
        <div className="flex flex-col items-center gap-3 py-8 text-center">
          <span className="text-[0.85rem] font-semibold text-wb-text-primary">
            {`Cost basis ${after} / share (from ${before})`}
          </span>
        </div>
      </SheetBody>
      <SheetFooter>
        <FormButton label="Sell the next short call →" type="button" onClick={onSellNextShort} />
        <FormButton label="Done" variant="secondary" onClick={onClose} />
      </SheetFooter>
    </>
  )
}

export function RecordPmccAssignmentSuccess({
  response,
  onSellNextShort,
  onClose
}: RecordPmccAssignmentSuccessProps): React.JSX.Element {
  return response.settlement === 'COVER_AND_KEEP' ? (
    <KeptSuccess response={response} onSellNextShort={onSellNextShort} onClose={onClose} />
  ) : (
    <ClosedSuccess response={response} onClose={onClose} />
  )
}
