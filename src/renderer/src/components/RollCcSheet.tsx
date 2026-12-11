import { useMemo, useState } from 'react'
import { zodResolver } from '@hookform/resolvers/zod'
import { useForm, useWatch } from 'react-hook-form'
import { createPortal } from 'react-dom'
import type { RollCcResponse } from '../api/positions'
import { useRollCc } from '../hooks/useRollCc'
import { marketToday } from '../lib/app-clock'
import { applyIpcFieldErrors, fieldTargetFrom } from '../lib/ipc-field-errors'
import { rollCcFillDateIssue, rollCcSchema, type RollCcFormValues } from '../schemas/roll-cc'
import { RollCcForm } from './RollCcForm'
import { RollCcSuccess } from './RollCcSuccess'
import { getSheetPortal } from '../lib/portal'
import { SheetOverlay, SheetPanel } from './ui/Sheet'

const SAVE_FAILED = 'Could not record the roll. Your entries are preserved. Try again.'

// A rejected roll's payload fields land on the input of the same meaning; any other field
// (`__root__`, `__phase__`, `__roll__`) is the save alert.
const errorTarget = fieldTargetFrom({
  fillDate: 'fill_date',
  newExpiration: 'new_expiration',
  newStrike: 'new_strike',
  costToClosePerContract: 'cost_to_close',
  newPremiumPerContract: 'new_premium'
} as const)

export interface RollCcSheetProps {
  open: boolean
  positionId: string
  ticker: string
  strike: string
  expiration: string
  contracts: number
  premiumPerContract: string
  basisPerShare: string
  totalPremiumCollected: string
  /** [US-127] The day the open call was sold: a roll cannot be dated before it. */
  ccOpenFillDate: string
  /** The Eastern day a blank fill date records as, and the latest allowed. */
  today?: string
  onClose: () => void
}

export function RollCcSheet({
  today = marketToday(),
  ...props
}: RollCcSheetProps): React.JSX.Element | null {
  const [successState, setSuccessState] = useState<RollCcResponse | null>(null)
  const [prevBasis, setPrevBasis] = useState<string>(props.basisPerShare)
  const { mutate, isPending } = useRollCc({ onSuccess: setSuccessState })
  const schemaContext = useMemo(
    () => ({ openCall: { fillDate: props.ccOpenFillDate, expiration: props.expiration }, today }),
    [props.ccOpenFillDate, props.expiration, today]
  )
  const schema = useMemo(() => rollCcSchema(schemaContext), [schemaContext])

  const {
    register,
    handleSubmit,
    control,
    setError,
    formState: { errors }
  } = useForm<RollCcFormValues>({
    mode: 'onChange',
    resolver: zodResolver(schema),
    defaultValues: {
      new_strike: parseFloat(props.strike).toFixed(2),
      cost_to_close: '',
      new_premium: '',
      new_expiration: '',
      fill_date: ''
    }
  })

  const [costToClose, newPremium, newStrike, newExpiration, fillDate] = useWatch({
    control,
    name: ['cost_to_close', 'new_premium', 'new_strike', 'new_expiration', 'fill_date']
  })
  // Judged as the values stand, not only once a field changes: a blank fill date is today, and
  // on an expired call it is refused before the trader touches anything. A fill_date error the
  // form holds (from the resolver or a server refusal) is shown first; the resolver's is
  // refreshed whenever the date changes.
  const fillDateError =
    errors.fill_date?.message ?? rollCcFillDateIssue(schemaContext, fillDate)?.message

  if (!props.open) return null

  function onSubmit(values: RollCcFormValues): void {
    setPrevBasis(props.basisPerShare)
    mutate(
      {
        positionId: props.positionId,
        costToClosePerContract: parseFloat(values.cost_to_close),
        newPremiumPerContract: parseFloat(values.new_premium),
        newExpiration: values.new_expiration,
        newStrike: parseFloat(values.new_strike),
        fillDate: values.fill_date || undefined
      },
      {
        onError: (error) =>
          applyIpcFieldErrors(error, setError, {
            target: errorTarget,
            saveMessage: SAVE_FAILED,
            showUnplacedMessages: true
          })
      }
    )
  }

  function handleFormSubmit(): void {
    void handleSubmit(onSubmit)()
  }

  return createPortal(
    <SheetOverlay onClose={props.onClose}>
      <SheetPanel width={420}>
        {successState ? (
          <RollCcSuccess
            response={successState}
            ticker={props.ticker}
            prevBasisPerShare={prevBasis}
            onClose={props.onClose}
          />
        ) : (
          <RollCcForm
            ticker={props.ticker}
            strike={props.strike}
            expiration={props.expiration}
            contracts={props.contracts}
            premiumPerContract={props.premiumPerContract}
            basisPerShare={props.basisPerShare}
            register={register}
            errors={errors}
            control={control}
            costToClose={costToClose}
            newPremium={newPremium}
            newStrike={newStrike}
            newExpiration={newExpiration}
            fillDateError={fillDateError}
            isPending={isPending}
            onSubmit={handleFormSubmit}
            onClose={props.onClose}
          />
        )}
      </SheetPanel>
    </SheetOverlay>,
    getSheetPortal()
  )
}
