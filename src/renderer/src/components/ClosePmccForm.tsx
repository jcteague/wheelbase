// [US-120] The Close Position sheet's body, top to bottom as the mockup's `ClosePositionSheet`: the
// LEAPS being sold, the position it settles, the sale inputs, the live Result card reconciled to
// the cost basis, the warning and the footer. Presentational: the sheet owns the form.
import { Controller, useFormContext, useWatch } from 'react-hook-form'
import type { PmccLedgerResult } from '../../../main/core/costbasis'
import { DatePicker } from '@/components/ui/date-picker'
import type { OptionSnapshot } from '../api/market-data'
import { fieldErrorId } from '../lib/field-error-id'
import { fmtMoneyGrouped } from '../lib/format'
import {
  closePmccLeapsCard,
  closePmccPositionCard,
  closePmccResult,
  type ClosePmccLeaps,
  type ClosePmccTimeline
} from '../lib/pmcc-close-view'
import type { ClosePmccFormValues, ClosePmccSchema } from '../schemas/close-pmcc'
import { ClosePmccResultCard } from './ClosePmccResultCard'
import { AlertBox } from './ui/AlertBox'
import { FormButton } from './ui/FormButton'
import { Field } from './ui/FormField'
import { NumberInput } from './ui/NumberInput'
import { SectionCard } from './ui/SectionCard'
import { SheetBody, SheetFooter, SheetHeader } from './ui/Sheet'
import { StatGrid } from './ui/Stat'
import { SummaryRow } from './ui/SummaryRow'

export const CLOSE_POSITION_EYEBROW = 'CLOSE POSITION'

const SALE_ID = 'pmcc-close-sale-price'
const FILL_DATE_ID = 'pmcc-close-leaps-fill-date'
const FEES_ID = 'pmcc-close-leaps-fees'

/** `aria-describedby` for an input whose field shows `error`. */
const describedBy = (id: string, error: unknown): string | undefined =>
  error ? fieldErrorId(id) : undefined

/** The sheet's title: the LEAPS being sold. */
const closePmccTitle = (ticker: string, leaps: ClosePmccLeaps): string =>
  `${ticker} ${fmtMoneyGrouped(leaps.strike)} LEAPS · ${leaps.expiration}`

type ClosePmccFormProps = {
  /** The schema `useClosePmccForm` resolves with; `valid` is judged by the same one. */
  schema: ClosePmccSchema
  ticker: string
  /** The held LEAPS (`pmccOpenLegs.long`). */
  leaps: ClosePmccLeaps
  ledger: PmccLedgerResult
  timeline: ClosePmccTimeline
  /** The LEAPS' option snapshot; `undefined` (or unusable) reads as no quote. */
  snapshot: OptionSnapshot | undefined
  /** The underlying's last price; `null` without a quote. */
  underlyingPrice: string | null
  /** The Eastern valuation day (`yyyy-MM-dd`) the DTE is counted from. */
  today: string
  isPending: boolean
  onSubmit: (event: React.FormEvent<HTMLFormElement>) => void
  onClose: () => void
}

export function ClosePmccForm({
  schema,
  ticker,
  leaps,
  ledger,
  timeline,
  snapshot,
  underlyingPrice,
  today,
  isPending,
  onSubmit,
  onClose
}: ClosePmccFormProps): React.JSX.Element {
  const {
    control,
    register,
    formState: { errors }
  } = useFormContext<ClosePmccFormValues>()
  const [salePricePerShare, fillDate, fees] = useWatch({
    control,
    name: ['salePricePerShare', 'fillDate', 'fees']
  })
  // Judged from the values, not RHF's `isValid`: a failed save's `setError` would otherwise
  // disable the retry its own message invites.
  const valid = schema.safeParse({ salePricePerShare, fillDate, fees }).success
  const card = closePmccLeapsCard({ leaps, ledger, snapshot, underlyingPrice, today })
  const position = closePmccPositionCard({ ledger, timeline })
  const result = closePmccResult({
    draft: { salePricePerShare, fees },
    contracts: leaps.contracts,
    ledger
  })

  return (
    <form onSubmit={onSubmit} noValidate className="flex h-full min-h-0 flex-1 flex-col">
      <SheetHeader
        eyebrow={CLOSE_POSITION_EYEBROW}
        title={closePmccTitle(ticker, leaps)}
        subtitle="sell to close · position ends"
        onClose={onClose}
      />
      <SheetBody>
        <SectionCard header="Your LEAPS">
          <div role="group" aria-label="Your LEAPS">
            <StatGrid
              minWidth={100}
              items={[
                { label: 'Strike', value: <span className="text-wb-gold">{card.strike}</span> },
                { label: 'Expires', value: card.expires },
                { label: 'Bought', value: card.bought },
                { label: 'Contracts', value: card.contracts },
                { label: 'LEAPS cost to date', value: card.leapsCost },
                { label: 'Mid', value: card.mid },
                { label: 'Δ', value: card.delta },
                { label: 'Intrinsic · extrinsic', value: card.intrinsicExtrinsic }
              ]}
            />
          </div>
        </SectionCard>

        <SectionCard header="This position">
          <div role="group" aria-label="This position" className="flex flex-col gap-1.5 p-4">
            <div className="text-[0.75rem] leading-relaxed text-wb-text-secondary">
              {position.line}
            </div>
            <SummaryRow label="Cost basis" value={position.costBasis} highlight />
            <SummaryRow label="Effective share cost" value={position.effectiveShareCost} />
          </div>
        </SectionCard>

        <div className="grid grid-cols-2 gap-3">
          <Field
            label="Sale price / share"
            htmlFor={SALE_ID}
            error={errors.salePricePerShare?.message}
            hint={card.saleHint}
          >
            <NumberInput
              {...register('salePricePerShare')}
              id={SALE_ID}
              inputMode="decimal"
              prefix="$"
              hasError={Boolean(errors.salePricePerShare)}
              aria-describedby={describedBy(SALE_ID, errors.salePricePerShare)}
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

        <ClosePmccResultCard result={result} />
        <AlertBox variant="warning">
          This closes the position. Full leg history is preserved.
        </AlertBox>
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
            pendingLabel="Closing…"
            isPending={isPending}
            disabled={!valid}
          />
        </div>
      </SheetFooter>
    </form>
  )
}
