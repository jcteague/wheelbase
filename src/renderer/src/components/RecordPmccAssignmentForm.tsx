// [US-111] The Record Assignment sheet's body, top to bottom as the mockup's `AssignmentSheet`: the
// assigned short call, the LEAPS, the assignment date, the three settlements as a radio group, the
// inputs the selected settlement reads (swapped with `useWatch`; hidden inputs keep their values),
// the live Result card and the footer. Presentational: the sheet owns the form.
import { Controller, useFormContext, useWatch, type UseFormRegisterReturn } from 'react-hook-form'
import { DatePicker } from '@/components/ui/date-picker'
import type { OptionSnapshot } from '../api/market-data'
import { fieldErrorId } from '../lib/field-error-id'
import {
  assignedShortCard,
  assignmentLeapsCard,
  assignmentResultView,
  leapsMarkOf,
  sellAndCoverNote,
  settlementOptions,
  type PmccAssignmentContext,
  type SettlementOptionView
} from '../lib/pmcc-assignment-view'
import {
  fieldsReadBy,
  type AssignPmccFormValues,
  type AssignPmccSchema
} from '../schemas/assign-pmcc-short'
import { RecordPmccAssignmentResultCard } from './RecordPmccAssignmentResultCard'
import { AlertBox } from './ui/AlertBox'
import { FormButton } from './ui/FormButton'
import { Field } from './ui/FormField'
import { NumberInput } from './ui/NumberInput'
import { SectionCard } from './ui/SectionCard'
import { SheetBody, SheetFooter, SheetHeader } from './ui/Sheet'
import { StatGrid } from './ui/Stat'

export const RECORD_ASSIGNMENT_EYEBROW = 'RECORD ASSIGNMENT'

const ASSIGNMENT_DATE_ID = 'pmcc-assignment-date'
const SETTLEMENT_DATE_ID = 'pmcc-assignment-settlement-date'
const SALE_ID = 'pmcc-assignment-sale-price'
const SHARE_ID = 'pmcc-assignment-share-price'
const LEAPS_FEES_ID = 'pmcc-assignment-leaps-fees'
const SHARE_FEES_ID = 'pmcc-assignment-share-fees'
const SETTLEMENT_ID = 'pmcc-assignment-settlement'

/** `aria-describedby` for an input whose field shows `error`. */
const describedBy = (id: string, error: unknown): string | undefined =>
  error ? fieldErrorId(id) : undefined

type SettlementOptionProps = {
  option: SettlementOptionView
  checked: boolean
  /** A second note line, sell and cover's `better than exercising by …`. */
  extraNote: string | null
  radio: UseFormRegisterReturn<'settlement'>
}

/** One settlement: its radio named by its label and described by its notes; the whole card picks it. */
function SettlementOption({
  option: { settlement, label, note },
  checked,
  extraNote,
  radio
}: SettlementOptionProps): React.JSX.Element {
  const id = `${SETTLEMENT_ID}-${settlement.toLowerCase()}`
  const notes = extraNote === null ? `${id}-note` : `${id}-note ${id}-extra`
  return (
    <label
      className={`flex cursor-pointer items-start gap-3 rounded-md border px-3 py-2.5 ${checked ? 'border-wb-gold-border bg-wb-gold-dim' : 'border-wb-border'}`}
    >
      <input
        {...radio}
        type="radio"
        value={settlement}
        aria-labelledby={`${id}-label`}
        aria-describedby={notes}
        className="mt-1"
      />
      <span className="flex flex-col">
        <span id={`${id}-label`} className="font-wb-mono text-sm text-wb-text-primary">
          {label}
        </span>
        <span id={`${id}-note`} className="font-wb-mono text-[0.7rem] text-wb-text-muted">
          {note}
        </span>
        {extraNote === null ? null : (
          <span id={`${id}-extra`} className="font-wb-mono text-[0.7rem] text-wb-green">
            {extraNote}
          </span>
        )}
      </span>
    </label>
  )
}

type MoneyFieldName = 'salePricePerShare' | 'sharePricePerShare' | 'leapsFees' | 'shareFees'

/** One dollar input of the settlement grid, wired to its field and its error. */
function MoneyField({
  name,
  id,
  label
}: {
  name: MoneyFieldName
  id: string
  label: string
}): React.JSX.Element {
  const {
    register,
    formState: { errors }
  } = useFormContext<AssignPmccFormValues>()
  const error = errors[name]
  return (
    <Field label={label} htmlFor={id} error={error?.message}>
      <NumberInput
        {...register(name)}
        id={id}
        inputMode="decimal"
        prefix="$"
        hasError={Boolean(error)}
        aria-describedby={describedBy(id, error)}
      />
    </Field>
  )
}

type RecordPmccAssignmentFormProps = {
  /** The schema `useAssignPmccForm` resolves with; `valid` is judged by the same one. */
  schema: AssignPmccSchema
  ctx: PmccAssignmentContext
  /** The LEAPS' usable option snapshot; `null` without a quote. */
  snapshot: OptionSnapshot | null
  /** The underlying's last price; `null` without a quote. */
  underlyingPrice: string | null
  isPending: boolean
  onSubmit: (event: React.FormEvent<HTMLFormElement>) => void
  onClose: () => void
}

export function RecordPmccAssignmentForm({
  schema,
  ctx,
  snapshot,
  underlyingPrice,
  isPending,
  onSubmit,
  onClose
}: RecordPmccAssignmentFormProps): React.JSX.Element {
  const {
    control,
    register,
    setValue,
    trigger,
    formState: { errors, dirtyFields }
  } = useFormContext<AssignPmccFormValues>()
  const [
    settlement,
    assignmentDate,
    settlementDate,
    salePricePerShare,
    sharePricePerShare,
    leapsFees,
    shareFees
  ] = useWatch({
    control,
    name: [
      'settlement',
      'assignmentDate',
      'settlementDate',
      'salePricePerShare',
      'sharePricePerShare',
      'leapsFees',
      'shareFees'
    ]
  })
  const draft = {
    settlement,
    assignmentDate,
    settlementDate,
    salePricePerShare,
    sharePricePerShare,
    leapsFees,
    shareFees
  }
  // Judged from the values, not RHF's `isValid`: a failed save's `setError` would otherwise
  // disable the retry its own message invites.
  const valid = schema.safeParse(draft).success
  const mark = leapsMarkOf(snapshot ?? undefined, underlyingPrice)
  const shortCard = assignedShortCard(ctx, assignmentDate)
  const leapsCard = assignmentLeapsCard(ctx, snapshot ?? undefined, underlyingPrice)
  const sellAndCoverExtra = sellAndCoverNote(ctx, mark)
  const settlementError = errors.settlement?.message
  const reads = fieldsReadBy(settlement)

  return (
    <form onSubmit={onSubmit} noValidate className="flex h-full min-h-0 flex-1 flex-col">
      <SheetHeader
        eyebrow={RECORD_ASSIGNMENT_EYEBROW}
        title={shortCard.title}
        subtitle={`assigned ${assignmentDate}`}
        onClose={onClose}
      />
      <SheetBody>
        <SectionCard header="Assigned short call">
          <div role="group" aria-label="Assigned short call">
            <StatGrid
              minWidth={100}
              items={[
                {
                  label: 'Strike',
                  value: <span className="text-wb-gold">{shortCard.stats.Strike}</span>
                },
                { label: 'Expiration', value: shortCard.stats.Expiration },
                { label: 'Sold', value: shortCard.stats.Sold },
                { label: 'Contracts', value: shortCard.stats.Contracts },
                { label: 'Held', value: shortCard.stats.Held }
              ]}
            />
            <div className="px-5 py-2.5 text-[0.75rem] text-wb-text-secondary">
              {shortCard.deliveryLine}
            </div>
          </div>
        </SectionCard>

        <SectionCard header="Your LEAPS">
          <div role="group" aria-label="Your LEAPS">
            <StatGrid
              minWidth={100}
              items={[
                {
                  label: 'Strike',
                  value: <span className="text-wb-gold">{leapsCard.stats.Strike}</span>
                },
                { label: 'Expiration', value: leapsCard.stats.Expiration },
                { label: 'Contracts', value: leapsCard.stats.Contracts },
                { label: 'Mid', value: leapsCard.stats.Mid }
              ]}
            />
            {leapsCard.valueLine === null ? null : (
              <div className="px-5 py-2.5 text-[0.75rem] text-wb-text-secondary">
                {leapsCard.valueLine}
              </div>
            )}
          </div>
        </SectionCard>

        <Field
          label="Assignment date"
          htmlFor={ASSIGNMENT_DATE_ID}
          error={errors.assignmentDate?.message}
        >
          <Controller
            name="assignmentDate"
            control={control}
            render={({ field }) => (
              <DatePicker
                id={ASSIGNMENT_DATE_ID}
                aria-label="Assignment date"
                aria-describedby={describedBy(ASSIGNMENT_DATE_ID, errors.assignmentDate)}
                value={field.value}
                hasError={Boolean(errors.assignmentDate)}
                onChange={(value) => {
                  field.onChange(value)
                  // An untouched settlement date settles on the assignment day. Setting it while
                  // RHF validates this change drops this field's result, so both are re-judged.
                  if (!dirtyFields.settlementDate) setValue('settlementDate', value)
                  void trigger(['assignmentDate', 'settlementDate'])
                }}
                onBlur={field.onBlur}
              />
            )}
          />
        </Field>

        <div
          role="radiogroup"
          aria-labelledby={`${SETTLEMENT_ID}-heading`}
          aria-describedby={describedBy(SETTLEMENT_ID, settlementError)}
          className="flex flex-col gap-2"
        >
          <span
            id={`${SETTLEMENT_ID}-heading`}
            className="font-wb-mono text-xs font-semibold uppercase tracking-widest text-wb-text-secondary"
          >
            Settlement
          </span>
          {settlementOptions(ctx, mark).map((option) => (
            <SettlementOption
              key={option.settlement}
              option={option}
              checked={settlement === option.settlement}
              extraNote={option.settlement === 'SELL_AND_COVER' ? sellAndCoverExtra : null}
              radio={register('settlement')}
            />
          ))}
          {settlementError ? (
            <span
              id={fieldErrorId(SETTLEMENT_ID)}
              role="alert"
              className="font-wb-mono text-xs text-wb-red"
            >
              {settlementError}
            </span>
          ) : null}
        </div>

        <div className="grid grid-cols-2 gap-3">
          {reads.salePricePerShare && (
            <MoneyField name="salePricePerShare" id={SALE_ID} label="LEAPS sale price / share" />
          )}
          {reads.sharePricePerShare && (
            <MoneyField name="sharePricePerShare" id={SHARE_ID} label="Share purchase price" />
          )}
          {reads.settlementDate && (
            <Field
              label="Settlement date"
              htmlFor={SETTLEMENT_DATE_ID}
              error={errors.settlementDate?.message}
            >
              <Controller
                name="settlementDate"
                control={control}
                render={({ field }) => (
                  <DatePicker
                    id={SETTLEMENT_DATE_ID}
                    aria-label="Settlement date"
                    aria-describedby={describedBy(SETTLEMENT_DATE_ID, errors.settlementDate)}
                    value={field.value}
                    hasError={Boolean(errors.settlementDate)}
                    onChange={field.onChange}
                    onBlur={field.onBlur}
                  />
                )}
              />
            </Field>
          )}
          {reads.leapsFees && <MoneyField name="leapsFees" id={LEAPS_FEES_ID} label="LEAPS fees" />}
          {reads.shareFees && <MoneyField name="shareFees" id={SHARE_FEES_ID} label="Share fees" />}
        </div>

        <RecordPmccAssignmentResultCard view={assignmentResultView(ctx, draft, mark)} />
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
            label="Confirm Assignment"
            pendingLabel="Recording…"
            isPending={isPending}
            disabled={!valid}
          />
        </div>
      </SheetFooter>
    </form>
  )
}
