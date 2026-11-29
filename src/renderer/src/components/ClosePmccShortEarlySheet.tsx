// [US-119] The Close Short Early sheet: a portal dialog owning the buyback form, the mutation,
// where a rejected close's server errors land, and the success view that points at the next cycle.
import { useState } from 'react'
import { FormProvider } from 'react-hook-form'
import type { PmccLedgerWithStrike } from '../../../main/core/costbasis'
import type { PmccUnendedCycle } from '../../../main/core/pmcc-cycle'
import type { PmccShortCloseField } from '../../../main/core/pmcc-rules'
import type {
  ClosePmccShortEarlyPayload,
  ClosePmccShortEarlyResponse,
  LegDetail
} from '../api/positions'
import { useClosePmccShortEarly } from '../hooks/useClosePmccShortEarly'
import { useClosePmccShortEarlyForm } from '../hooks/useClosePmccShortEarlyForm'
import { useRollSheetSubmit } from '../hooks/useRollSheetSubmit'
import { fieldTargetFrom } from '../lib/ipc-field-errors'
import { closedCycleNetLine, retireTitle } from '../lib/pmcc-retire-copy'
import { toClosePmccShortPayload } from '../schemas/close-pmcc-short'
import { CLOSE_SHORT_EARLY_EYEBROW, ClosePmccShortEarlyForm } from './ClosePmccShortEarlyForm'
import { PmccRetireSuccess } from './PmccRetireSuccess'
import { PmccRollSheetDialog } from './PmccRollSheetDialog'

type ClosePmccShortEarlySheetProps = {
  positionId: string
  ticker: string
  /** The open short being bought back: the `ROLL_TO` leg on a rolled cycle. */
  openShort: LegDetail
  leaps: LegDetail
  ledger: Pick<PmccLedgerWithStrike, 'basisPerShare' | 'effectiveShareCost'>
  /** The timeline's open cycle holding `openShort` (`findOpenCycle`); `null` previews `—`. */
  cycle: PmccUnendedCycle | null
  /** The Eastern valuation day: the fill date's default and the close's latest allowed day. */
  today: string
  onClose: () => void
  onSellNextShort: () => void
}

const SAVE_FAILED = 'Could not record the close. Your entries are preserved. Try again.'

type SheetStep = { step: 'form' } | { step: 'success'; result: ClosePmccShortEarlyResponse }

/** Every field a rejected close's server errors name: the payload's and the engine rule's. */
type CloseErrorField = Exclude<keyof ClosePmccShortEarlyPayload, 'positionId'> | PmccShortCloseField

// The form's fields carry the payload's names, so each lands on the field of the same name;
// keyed by `CloseErrorField` so a missing or misspelled field fails to compile. Any other field
// (`__root__`, `__phase__`) is the save alert.
const errorTarget = fieldTargetFrom<CloseErrorField, CloseErrorField>({
  costToClosePerContract: 'costToClosePerContract',
  fillDate: 'fillDate',
  fees: 'fees'
})

export function ClosePmccShortEarlySheet({
  positionId,
  ticker,
  openShort,
  leaps,
  ledger,
  cycle,
  today,
  onClose,
  onSellNextShort
}: ClosePmccShortEarlySheetProps): React.JSX.Element {
  const [sheet, setSheet] = useState<SheetStep>({ step: 'form' })
  const { methods, schema } = useClosePmccShortEarlyForm({ openShort, today })
  const mutation = useClosePmccShortEarly({
    onSuccess: (result) => setSheet({ step: 'success', result })
  })
  const onSubmit = useRollSheetSubmit({
    methods,
    mutation,
    toPayload: (values) => toClosePmccShortPayload(positionId, values),
    errorRouting: { target: errorTarget, saveMessage: SAVE_FAILED, showUnplacedMessages: true }
  })

  return (
    <PmccRollSheetDialog label="Close Short Early" onClose={onClose}>
      {sheet.step === 'success' ? (
        <PmccRetireSuccess
          eyebrow={CLOSE_SHORT_EARLY_EYEBROW}
          title={retireTitle(ticker, openShort)}
          outcome="CLOSED"
          netLine={sheet.result.cycle ? closedCycleNetLine(sheet.result.cycle) : null}
          onSellNextShort={onSellNextShort}
          onClose={onClose}
        />
      ) : (
        <FormProvider {...methods}>
          <ClosePmccShortEarlyForm
            schema={schema}
            ticker={ticker}
            openShort={openShort}
            leaps={leaps}
            ledger={ledger}
            cycle={cycle}
            today={today}
            isPending={mutation.isPending}
            onSubmit={onSubmit}
            onClose={onClose}
          />
        </FormProvider>
      )}
    </PmccRollSheetDialog>
  )
}
