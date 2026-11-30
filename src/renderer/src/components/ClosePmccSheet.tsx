// [US-120] The Close Position sheet: a 460px portal dialog owning the LEAPS-sale form, the LEAPS
// quote its sale price starts at, the mutation, where a rejected close's server errors land, and
// the success state. Always mounted open: the page renders it with the context captured at open.
import { useEffect, useMemo, useRef, useState } from 'react'
import { FormProvider, type UseFormReturn } from 'react-hook-form'
import type { PmccLedgerResult } from '../../../main/core/costbasis'
import { pmccFillDateFloor, type PmccLeapsCloseField } from '../../../main/core/pmcc-rules'
import { occSymbolForLeg } from '../../../shared/option-symbol'
import type { OptionSnapshot } from '../api/market-data'
import type { ClosePmccPayload, ClosePmccResponse, LegDetail } from '../api/positions'
import { useClosePmccForm } from '../hooks/useClosePmccForm'
import { useClosePmccPosition } from '../hooks/useClosePmccPosition'
import { useOptionSnapshots } from '../hooks/useOptionSnapshots'
import { useRollSheetSubmit } from '../hooks/useRollSheetSubmit'
import { newYorkToday } from '../lib/dates'
import { fieldTargetFrom } from '../lib/ipc-field-errors'
import { usableSnapshot } from '../lib/option-mark'
import { closePmccSuccess, type ClosePmccTimeline } from '../lib/pmcc-close-view'
import {
  closePmccDefaults,
  toClosePmccPayload,
  type ClosePmccFormValues
} from '../schemas/close-pmcc'
import { ClosePmccForm } from './ClosePmccForm'
import { ClosePmccSuccess } from './ClosePmccSuccess'
import { PmccRollSheetDialog } from './PmccRollSheetDialog'

export type ClosePmccSheetProps = {
  positionId: string
  ticker: string
  /** The held LEAPS: `pmccOpenLegs.long`. */
  leaps: LegDetail
  /** `positions:get`'s `pmccLedger`: the basis the sale settles against. */
  ledger: PmccLedgerResult
  /** `positions:get`'s `pmccTimeline`: its start and cycle count. */
  timeline: ClosePmccTimeline
  /** `positions:get`'s `pmccShortRetiredOn`: with the LEAPS fill, the fill date's floor. */
  previousShortRetiredOn: string | null
  /** The underlying's last price; `null` without a quote. */
  underlyingPrice: string | null
  /** The Eastern valuation day: the fill date's default and latest allowed day. */
  today?: string
  onClose: () => void
}

const SAVE_FAILED = 'Could not close the position. Your entries are preserved. Try again.'

/** Every field a rejected close's server errors name: the payload's and the engine rule's. */
type CloseErrorField = Exclude<keyof ClosePmccPayload, 'positionId'> | PmccLeapsCloseField

// The form's fields carry the payload's names, so each lands on the field of the same name;
// keyed by `CloseErrorField` so a missing or misspelled field fails to compile. Any other field
// (`__root__`, `__phase__`) is the save alert.
const errorTarget = fieldTargetFrom<CloseErrorField, keyof ClosePmccFormValues>({
  salePricePerShare: 'salePricePerShare',
  fillDate: 'fillDate',
  fees: 'fees'
})

/** The held LEAPS' option snapshot, `undefined` until (or unless) one is quoted. */
function useLeapsSnapshot(ticker: string, leaps: LegDetail): OptionSnapshot | undefined {
  const legs = useMemo(
    () => [
      {
        ticker,
        expiration: leaps.expiration,
        strike: leaps.strike,
        instrumentType: 'CALL' as const
      }
    ],
    [ticker, leaps.expiration, leaps.strike]
  )
  const { data } = useOptionSnapshots(legs)
  const symbol = occSymbolForLeg(legs[0])
  return symbol === null ? undefined : data?.[symbol]
}

/**
 * Seeds the sale price with the mid once, when the quote arrives after the form opened, unless the
 * trader has already typed a price. Later polls never move it.
 */
function useSeedSalePrice(
  methods: UseFormReturn<ClosePmccFormValues>,
  mid: string | null,
  today: string
): void {
  const seeded = useRef(mid !== null)
  useEffect(() => {
    if (seeded.current || mid === null) return
    seeded.current = true
    if (methods.getFieldState('salePricePerShare').isDirty) return
    methods.resetField('salePricePerShare', {
      defaultValue: closePmccDefaults({ mid, today }).salePricePerShare
    })
  }, [methods, mid, today])
}

export function ClosePmccSheet({
  positionId,
  ticker,
  leaps,
  ledger,
  timeline,
  previousShortRetiredOn,
  underlyingPrice,
  today = newYorkToday(),
  onClose
}: ClosePmccSheetProps): React.JSX.Element {
  const [closed, setClosed] = useState<ClosePmccResponse | null>(null)
  const snapshot = useLeapsSnapshot(ticker, leaps)
  const mid = usableSnapshot(snapshot)?.mid ?? null
  const floor = pmccFillDateFloor({ previousShortRetiredOn, leapsFillDate: leaps.fillDate })
  const { methods, schema } = useClosePmccForm({ floor, today }, mid)
  useSeedSalePrice(methods, mid, today)
  const mutation = useClosePmccPosition({ onSuccess: setClosed })
  const onSubmit = useRollSheetSubmit({
    methods,
    mutation,
    toPayload: (values) => toClosePmccPayload(values, positionId),
    errorRouting: { target: errorTarget, saveMessage: SAVE_FAILED, showUnplacedMessages: true }
  })

  return (
    <PmccRollSheetDialog label="Close Position" width={460} onClose={onClose}>
      {closed ? (
        <ClosePmccSuccess
          view={closePmccSuccess({
            ticker,
            leaps,
            salePricePerShare: closed.leg.premiumPerContract,
            fillDate: closed.leg.fillDate,
            finalPnl: closed.costBasisSnapshot.finalPnl,
            ledger: closed.ledger,
            timeline
          })}
          closedDate={closed.position.closedDate}
          onClose={onClose}
        />
      ) : (
        <FormProvider {...methods}>
          <ClosePmccForm
            schema={schema}
            ticker={ticker}
            leaps={leaps}
            ledger={ledger}
            timeline={timeline}
            snapshot={snapshot}
            underlyingPrice={underlyingPrice}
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
