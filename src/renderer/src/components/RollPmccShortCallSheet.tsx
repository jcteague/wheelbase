// [US-104] The Roll Short Call sheet: a portal dialog owning the form, the mutation, and where
// a rejected roll's server errors land.
import { FormProvider } from 'react-hook-form'
import type { PmccShortRollField } from '../../../main/core/pmcc-rules'
import type { IvRankPair } from '../api/ivr'
import type {
  LegDetail,
  RollPmccShortCallPayload,
  RollPmccShortCallResponse
} from '../api/positions'
import { useRollPmccShortCall } from '../hooks/useRollPmccShortCall'
import { useRollPmccShortCallForm } from '../hooks/useRollPmccShortCallForm'
import { useRollSheetSubmit } from '../hooks/useRollSheetSubmit'
import { marketToday } from '../lib/app-clock'
import { fieldTargetFrom } from '../lib/ipc-field-errors'
import { toRollPmccShortCallPayload } from '../schemas/roll-pmcc-short-call'
import { PmccRollSheetDialog } from './PmccRollSheetDialog'
import { RollPmccShortCallForm } from './RollPmccShortCallForm'

type RollPmccShortCallSheetProps = {
  positionId: string
  ticker: string
  openShort: LegDetail
  leaps: LegDetail
  basisPerShare: string
  effectiveShareCost: string
  ivr: IvRankPair
  nextEarnings: string | null
  today?: string
  onClose: () => void
  onRecorded: (response: RollPmccShortCallResponse) => void
}

const SAVE_FAILED = 'Could not record the roll. Your entries are preserved. Try again.'

/** Every field a rejected roll's server errors name: the payload's and the engine rules'. */
type RollErrorField = Exclude<keyof RollPmccShortCallPayload, 'positionId'> | PmccShortRollField

// The form's fields carry the payload's names, so each lands on the field of the same name;
// keyed by `RollErrorField` so a missing or misspelled field fails to compile. Any other field
// (`__root__`, `__phase__`) is the save alert.
const errorTarget = fieldTargetFrom<RollErrorField, RollErrorField>({
  costToClosePerContract: 'costToClosePerContract',
  newPremiumPerContract: 'newPremiumPerContract',
  newStrike: 'newStrike',
  newExpiration: 'newExpiration',
  fillDate: 'fillDate',
  __roll__: '__roll__'
})

export function RollPmccShortCallSheet({
  positionId,
  ticker,
  openShort,
  leaps,
  basisPerShare,
  effectiveShareCost,
  ivr,
  nextEarnings,
  today = marketToday(),
  onClose,
  onRecorded
}: RollPmccShortCallSheetProps): React.JSX.Element {
  const { methods, schema } = useRollPmccShortCallForm(
    { openShort, leapsExpiration: leaps.expiration },
    today
  )
  const mutation = useRollPmccShortCall({ onSuccess: onRecorded })
  const onSubmit = useRollSheetSubmit({
    methods,
    mutation,
    toPayload: (values) => toRollPmccShortCallPayload(values, positionId),
    errorRouting: { target: errorTarget, saveMessage: SAVE_FAILED, showUnplacedMessages: true }
  })

  return (
    <PmccRollSheetDialog label="Roll Short Call" onClose={onClose}>
      <FormProvider {...methods}>
        <RollPmccShortCallForm
          schema={schema}
          ticker={ticker}
          openShort={openShort}
          leaps={leaps}
          basisPerShare={basisPerShare}
          effectiveShareCost={effectiveShareCost}
          today={today}
          ivr={ivr}
          nextEarnings={nextEarnings}
          isPending={mutation.isPending}
          onSubmit={onSubmit}
          onClose={onClose}
        />
      </FormProvider>
    </PmccRollSheetDialog>
  )
}
