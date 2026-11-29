// [US-119] The Close Short Early sheet's body, top to bottom as the mockup's `RetireShortSheet` in
// `close` mode: the LEAPS that stays open, the current short call, the buyback inputs, the live
// Net card and the footer. Presentational: the sheet owns the form.
import { Controller, useFormContext, useWatch } from 'react-hook-form'
import type { PmccLedgerWithStrike } from '../../../main/core/costbasis'
import { daysBetween } from '../../../main/core/dte'
import type { PmccUnendedCycle } from '../../../main/core/pmcc-cycle'
import { DatePicker } from '@/components/ui/date-picker'
import type { LegDetail } from '../api/positions'
import { fieldErrorId } from '../lib/field-error-id'
import { fmtMoney } from '../lib/format'
import { closeEarlyPreview } from '../lib/pmcc-retire'
import { retireTitle } from '../lib/pmcc-retire-copy'
import type { ClosePmccShortFormValues, ClosePmccShortSchema } from '../schemas/close-pmcc-short'
import { PmccCoverageContextCard } from './PmccCoverageContextCard'
import { PmccRetireNetCard } from './PmccRetireNetCard'
import { AlertBox } from './ui/AlertBox'
import { FormButton } from './ui/FormButton'
import { Field } from './ui/FormField'
import { NumberInput } from './ui/NumberInput'
import { SectionCard } from './ui/SectionCard'
import { SheetBody, SheetFooter, SheetHeader } from './ui/Sheet'
import { SummaryRow } from './ui/SummaryRow'

export const CLOSE_SHORT_EARLY_EYEBROW = 'CLOSE SHORT EARLY'

const COST_ID = 'pmcc-close-cost-to-close'
const FILL_DATE_ID = 'pmcc-close-fill-date'
const FEES_ID = 'pmcc-close-fees'

/** `aria-describedby` for an input whose field shows `error`. */
const describedBy = (id: string, error: unknown): string | undefined =>
  error ? fieldErrorId(id) : undefined

type ClosePmccShortEarlyFormProps = {
  /** The schema `useClosePmccShortEarlyForm` resolves with; `valid` is judged by the same one. */
  schema: ClosePmccShortSchema
  ticker: string
  openShort: LegDetail
  leaps: LegDetail
  ledger: Pick<PmccLedgerWithStrike, 'basisPerShare' | 'effectiveShareCost'>
  /** The timeline's open cycle holding the short; `null` leaves the Net card at `—`. */
  cycle: PmccUnendedCycle | null
  /** The Eastern valuation day (`yyyy-MM-dd`) the DTE figures are counted from. */
  today: string
  isPending: boolean
  onSubmit: (event: React.FormEvent<HTMLFormElement>) => void
  onClose: () => void
}

export function ClosePmccShortEarlyForm({
  schema,
  ticker,
  openShort,
  leaps,
  ledger,
  cycle,
  today,
  isPending,
  onSubmit,
  onClose
}: ClosePmccShortEarlyFormProps): React.JSX.Element {
  const {
    control,
    register,
    formState: { errors }
  } = useFormContext<ClosePmccShortFormValues>()
  const [costToClosePerContract, fillDate, fees] = useWatch({
    control,
    name: ['costToClosePerContract', 'fillDate', 'fees']
  })
  // Judged from the values, not RHF's `isValid`: a failed save's `setError` would otherwise
  // disable the retry its own message invites.
  const valid = schema.safeParse({ costToClosePerContract, fillDate, fees }).success
  const preview =
    cycle === null
      ? null
      : closeEarlyPreview({
          cycle,
          ledger,
          leaps: { strike: leaps.strike, contracts: leaps.contracts },
          shortContracts: openShort.contracts,
          draft: { cost: costToClosePerContract, fillDate, fees }
        })

  return (
    <form onSubmit={onSubmit} noValidate className="flex h-full min-h-0 flex-1 flex-col">
      <SheetHeader
        eyebrow={CLOSE_SHORT_EARLY_EYEBROW}
        title={retireTitle(ticker, openShort)}
        onClose={onClose}
      />
      <SheetBody>
        <PmccCoverageContextCard leaps={leaps} today={today} />
        <SectionCard header="Current short call">
          <div
            role="group"
            aria-label="Current short call"
            className="flex flex-col gap-2 px-4 py-3"
          >
            <SummaryRow
              label="Sold"
              value={`${openShort.fillDate} at ${fmtMoney(openShort.premiumPerContract)}`}
            />
            <SummaryRow label="Expires" value={openShort.expiration} />
            <SummaryRow label="DTE" value={String(daysBetween(today, openShort.expiration))} />
          </div>
        </SectionCard>

        <div className="grid grid-cols-2 gap-3">
          <Field
            label="Cost to close / share"
            htmlFor={COST_ID}
            error={errors.costToClosePerContract?.message}
          >
            <NumberInput
              {...register('costToClosePerContract')}
              id={COST_ID}
              inputMode="decimal"
              prefix="$"
              hasError={Boolean(errors.costToClosePerContract)}
              aria-describedby={describedBy(COST_ID, errors.costToClosePerContract)}
            />
          </Field>
          <Field label="Fill date" htmlFor={FILL_DATE_ID} error={errors.fillDate?.message}>
            <Controller
              name="fillDate"
              control={control}
              render={({ field }) => (
                <DatePicker
                  id={FILL_DATE_ID}
                  aria-label="Fill date"
                  aria-describedby={describedBy(FILL_DATE_ID, errors.fillDate)}
                  value={field.value}
                  hasError={Boolean(errors.fillDate)}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                />
              )}
            />
          </Field>
          <Field label="Fees" htmlFor={FEES_ID} error={errors.fees?.message}>
            <NumberInput
              {...register('fees')}
              id={FEES_ID}
              inputMode="decimal"
              prefix="$"
              hasError={Boolean(errors.fees)}
              aria-describedby={describedBy(FEES_ID, errors.fees)}
            />
          </Field>
        </div>

        <PmccRetireNetCard preview={preview} />
        {errors.root?.save ? (
          <AlertBox variant="error" role="alert">
            {errors.root.save.message}
          </AlertBox>
        ) : null}
      </SheetBody>
      <SheetFooter>
        <div className="grid w-full grid-cols-2 gap-3">
          <FormButton label="Cancel" variant="secondary" onClick={onClose} />
          <FormButton
            label="Confirm Close"
            pendingLabel="Recording…"
            isPending={isPending}
            disabled={!valid}
          />
        </div>
      </SheetFooter>
    </form>
  )
}
