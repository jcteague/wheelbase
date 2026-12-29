// [US-101] The PMCC branch of the new-position sheet. Owns its <form>, the sheet body and
// the footer, so the sheet mounts it as-is and hides it (never unmounts it) on toggle.
// [US-129] In three steps — `1 · LEAPS`, `2 · Short call`, `3 · Fills` — inside the one form:
// the step only decides what renders. Fields on other steps unmount but keep their values, and
// the resolver still judges the whole entry on Record PMCC.
// [US-113] Fills shows the read-only IV term structure of the two picked contracts, between the
// fees line and the cash flows; it never touches validation or the payload.
// [US-122] A diagonal promoted from the PMCC lens opens on Fills with both legs set as ladder
// picks and the promoted marks as fills. A leg stays promoted while it holds its promoted
// contract; the strip and banner come from `PmccPromotedChrome`, mounted while either leg is.
import { zodResolver } from '@hookform/resolvers/zod'
import { useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react'
import {
  FormProvider,
  get,
  useForm,
  useWatch,
  type FieldErrors,
  type FieldPath,
  type UseFormSetValue
} from 'react-hook-form'
import {
  calculatePmccOpeningDebit,
  type PmccOpeningDebitResult
} from '../../../main/core/costbasis'
import { ipcFieldErrorsOf } from '../api/error'
import type { CreatePmccPositionResponse } from '../api/positions'
import { useCreatePmccPosition } from '../hooks/useCreatePmccPosition'
import { usePmccLegChain } from '../hooks/usePmccLegChain'
import { marketToday } from '../lib/app-clock'
import { applyIpcFieldErrors } from '../lib/ipc-field-errors'
import { parseInputDecimal, parsePositiveInputDecimal } from '../lib/decimal-input'
import { fmtMoneyGrouped } from '../lib/format'
import { termLegOf, termQuoteState, type TermQuoteState } from '../lib/iv-term-structure'
import { chainNoticeFor, LEAPS_PRESET, SHORT_PRESET } from '../lib/pmcc-entry'
import {
  promotedContractId,
  promotedPmccDefaults,
  type PmccPromotedCandidate
} from '../lib/pmcc-promote'
import {
  legIsSet,
  pickLabel,
  PICK_STEP_LEG,
  PMCC_STEPS,
  reachableSteps,
  STEP_FIELDS,
  stepErrorFlags,
  stepWithError,
  type PmccLeg,
  type PmccStep
} from '../lib/pmcc-entry-steps'
import {
  EMPTY_PMCC_DEFAULTS,
  pmccEntrySchema,
  toCreatePmccPayload,
  type PmccEntryFormValues
} from '../schemas/pmcc-entry'
import { FillDetails } from './FillDetails'
import { IvTermStructureBlock } from './pmcc/IvTermStructureBlock'
import type { PmccRecorded, SharedFieldsHandle } from './new-position-shared'
import { PmccCashFlows } from './PmccCashFlows'
import { PmccLegFill, PmccLegPick } from './PmccLegSection'
import { PmccPromotedChrome } from './PmccPromotedChrome'
import { PmccStepTabs } from './PmccStepTabs'
import { AlertBox } from './ui/AlertBox'
import { ErrorAlert } from './ui/ErrorAlert'
import { Field } from './ui/FormField'
import { FormButton } from './ui/FormButton'
import { NumberInput } from './ui/NumberInput'
import { SheetBody, SheetFooter } from './ui/Sheet'

type PmccEntryFormProps = {
  onRecorded: (recorded: PmccRecorded) => void
  onCancel: () => void
  sharedRef?: Ref<SharedFieldsHandle>
  onPendingChange?: (isPending: boolean) => void
  defaultTicker?: string
  /** `false` while the sheet hides this form: its chain and price requests stop, its draft stays. */
  active?: boolean
  /** Local calendar date (`yyyy-MM-dd`) the date rules and DTE figures are judged against. */
  today?: string
  /** [US-122] A screener diagonal to open as a ready-made entry on Fills. */
  promoted?: PmccPromotedCandidate
}

const PROMOTED_FILL_HINT = 'from screener — editable'

const SAVE_FAILED = 'Could not record PMCC. Your entries are preserved. Try again.'

type FormPath = FieldPath<PmccEntryFormValues>

/** Every path an error can sit on: the shared fields, then each step's own. The engine's IPC
 *  field paths match the form's 1:1. */
const ERROR_PATHS: readonly FormPath[] = [
  'ticker',
  'contracts',
  ...PMCC_STEPS.flatMap((step) => STEP_FIELDS[step])
]

/** The two pick steps' fields: each leg's contract, strike and expiration. */
const PICK_PATHS: readonly FormPath[] = [...STEP_FIELDS.leaps, ...STEP_FIELDS.short]

/** The form path an IPC field error is shown on; `null` is the save alert. */
function errorTarget(field: string): FormPath | null {
  if (field === 'long.contracts' || field === 'short.contracts') return 'contracts'
  if (field === '__root__') return null
  // `__pair__` and the boundary-only rules (underlying, instrument, deliverable) have no
  // field of their own.
  return ERROR_PATHS.find((p) => p === field) ?? '__pair__'
}

// A leg's chain pick and fill belong to the ticker they were entered for; fees and fill
// dates do not.
const TICKER_BOUND_FIELDS = ['contractId', 'strike', 'expiration', 'fillPrice'] as const

const TICKER_BOUND_PATHS: readonly FormPath[] = (['long', 'short'] as const).flatMap((leg) =>
  TICKER_BOUND_FIELDS.map((field) => `${leg}.${field}` as const)
)

function clearTickerBoundFields(setValue: UseFormSetValue<PmccEntryFormValues>): void {
  ;(['long', 'short'] as const).forEach((leg) =>
    TICKER_BOUND_FIELDS.forEach((field) =>
      setValue(`${leg}.${field}`, field === 'contractId' ? undefined : '')
    )
  )
}

type PreviewInput = [
  contracts: string,
  longStrike: string,
  longFill: string,
  longFees: string,
  shortStrike: string,
  shortFill: string,
  shortFees: string
]

/** The opening cash flows, or `null` while any input is empty or half-typed. */
function previewDebit([
  contracts,
  longStrike,
  longFill,
  longFees,
  shortStrike,
  shortFill,
  shortFees
]: PreviewInput): PmccOpeningDebitResult | null {
  const quantity = parsePositiveInputDecimal(contracts)
  const priced = [longStrike, longFill, shortStrike, shortFill].every(parsePositiveInputDecimal)
  const fees = [longFees, shortFees].every((v) => parseInputDecimal(v)?.gte(0))
  if (!quantity?.isInteger() || !priced || !fees) return null
  return calculatePmccOpeningDebit({
    contracts: quantity.toNumber(),
    long: { strike: longStrike, fillPrice: longFill, fees: longFees },
    short: { strike: shortStrike, fillPrice: shortFill, fees: shortFees }
  })
}

const NO_MANUAL: Record<PmccLeg, boolean> = { long: false, short: false }

/** The step after / before `step` in step order. */
const nextStep = (step: PmccStep): PmccStep =>
  PMCC_STEPS[Math.min(PMCC_STEPS.indexOf(step) + 1, PMCC_STEPS.length - 1)]
const previousStep = (step: PmccStep): PmccStep =>
  PMCC_STEPS[Math.max(PMCC_STEPS.indexOf(step) - 1, 0)]

export function PmccEntryForm({
  onRecorded,
  onCancel,
  sharedRef,
  onPendingChange,
  defaultTicker,
  active = true,
  today = marketToday(),
  promoted
}: PmccEntryFormProps): React.JSX.Element {
  const schema = useMemo(() => pmccEntrySchema(today), [today])
  // `shouldUnregister` stays `false` (the default): a step's fields unmount when the trader
  // moves on, and their values must survive until Record PMCC.
  const methods = useForm<PmccEntryFormValues>({
    resolver: zodResolver(schema),
    mode: 'onBlur',
    defaultValues: promoted
      ? promotedPmccDefaults(promoted, today)
      : { ...EMPTY_PMCC_DEFAULTS(today), ticker: defaultTicker ?? '' }
  })
  const {
    register,
    control,
    handleSubmit,
    setError,
    setValue,
    setFocus,
    getValues,
    getFieldState,
    clearErrors,
    trigger,
    formState: { errors, isSubmitting }
  } = methods
  const { mutate, isPending } = useCreatePmccPosition()
  // Set before `mutate`, cleared when it settles: `isPending` only reaches the button on the
  // next render, so a second click queued before it would otherwise record a second PMCC.
  const inFlight = useRef(false)
  const [step, setStep] = useState<PmccStep>(promoted ? 'fills' : 'leaps')
  // A promoted thesis is shown, not hidden behind the disclosure; the trader may still close it.
  const [advancedOpen, setAdvancedOpen] = useState(Boolean(promoted?.thesis))
  // Per leg, and owned here so it survives the leg's pick step unmounting.
  const [manual, setManual] = useState<Record<PmccLeg, boolean>>(NO_MANUAL)
  // A field to focus once the step holding it has rendered; a new object per request.
  const [focusRequest, setFocusRequest] = useState<{ path: FormPath } | null>(null)

  useEffect(() => {
    onPendingChange?.(isPending)
  }, [isPending, onPendingChange])

  // Runs after the pick step's own effect, which focuses its error alert when the leg is in
  // ladder mode; in manual mode, or on Fills, the field itself takes focus here.
  useEffect(() => {
    if (focusRequest) setFocus(focusRequest.path)
  }, [focusRequest, setFocus])

  /** The trader's own step change: a later visit to a step must not pull focus to its error. */
  function goTo(next: PmccStep): void {
    setFocusRequest(null)
    setStep(next)
  }

  /** A new ticker clears both legs' picks and fills, so the entry starts again on the LEAPS. */
  function restartLegs(): void {
    clearTickerBoundFields(setValue)
    // Errors on what was cleared judged the old ticker's entry; fees and fill dates keep theirs.
    clearErrors([...TICKER_BOUND_PATHS, '__pair__'])
    clearErrors('root')
    goTo('leaps')
    setManual(NO_MANUAL)
  }

  useImperativeHandle(sharedRef, () => ({
    getShared: () => ({ ticker: getValues('ticker'), contracts: getValues('contracts') }),
    setShared: ({ ticker, contracts }) => {
      if (ticker !== getValues('ticker')) {
        setValue('ticker', ticker)
        restartLegs()
      }
      setValue('contracts', contracts)
    }
  }))

  const [ticker, longContractId, shortContractId, longStrike, longExpiration] = useWatch({
    control,
    name: ['ticker', 'long.contractId', 'short.contractId', 'long.strike', 'long.expiration']
  })
  const [shortStrike, shortExpiration] = useWatch({
    control,
    name: ['short.strike', 'short.expiration']
  })
  // Both legs' chains keep polling whatever the step: Fills reads both picked quotes.
  const longChain = usePmccLegChain({
    ticker,
    contractId: longContractId,
    preset: LEAPS_PRESET,
    active
  })
  const shortChain = usePmccLegChain({
    ticker,
    contractId: shortContractId,
    preset: SHORT_PRESET,
    active
  })
  const legs = {
    long: { strike: longStrike, expiration: longExpiration },
    short: { strike: shortStrike, expiration: shortExpiration }
  }
  // One leg's contract can settle a rule on the other (strike above, expiration before the
  // LEAPS): whenever a contract changes, re-check the pick fields that hold an error.
  useEffect(() => {
    const stale = PICK_PATHS.filter((path) => getFieldState(path).invalid)
    if (stale.length > 0) void trigger(stale)
  }, [longStrike, longExpiration, shortStrike, shortExpiration, getFieldState, trigger])

  // [US-113] The pickers' own notice rule on the picker's wall clock, so the IV block withholds
  // its read exactly when a picker would show its notice.
  const fillsQuoteState = (): TermQuoteState => {
    const now = new Date()
    return termQuoteState([
      chainNoticeFor(longChain.chain, longContractId, now),
      chainNoticeFor(shortChain.chain, shortContractId, now)
    ])
  }

  // [US-122] Derived, never stored: every way of replacing a contract changes its id.
  const [longFill, shortFill] = useWatch({ control, name: ['long.fillPrice', 'short.fillPrice'] })
  const stillPromoted: Record<PmccLeg, boolean> = {
    long: promoted !== undefined && longContractId === promotedContractId(promoted, 'long'),
    short: promoted !== undefined && shortContractId === promotedContractId(promoted, 'short')
  }
  const fillHint = (leg: PmccLeg): string | undefined =>
    stillPromoted[leg] ? PROMOTED_FILL_HINT : undefined

  const reachable = reachableSteps(legs)
  const picks = { leaps: pickLabel(legs.long), short: pickLabel(legs.short) }
  const errorPaths = ERROR_PATHS.filter((path) => get(errors, path))

  const preview = useWatch({
    control,
    name: [
      'contracts',
      'long.strike',
      'long.fillPrice',
      'long.fees',
      'short.strike',
      'short.fillPrice',
      'short.fees'
    ]
  })
  const debit = previewDebit(preview)

  /** Shows the first step holding an error, and focuses that error's field. */
  function goToError(paths: readonly FormPath[]): void {
    const target = stepWithError(paths)
    if (target === null) return
    setStep(target)
    const path = STEP_FIELDS[target].find((p) => paths.includes(p))
    if (path) setFocusRequest({ path })
  }

  function onInvalid(invalid: FieldErrors<PmccEntryFormValues>): void {
    goToError(ERROR_PATHS.filter((path) => get(invalid, path)))
  }

  function onSubmit(values: PmccEntryFormValues): void {
    if (isPending || inFlight.current) return
    inFlight.current = true
    mutate(toCreatePmccPayload(values), {
      onSuccess: ({ position }: CreatePmccPositionResponse) => {
        inFlight.current = false
        onRecorded({ id: position.id, ticker: position.ticker })
      },
      onError: (error) => {
        inFlight.current = false
        applyIpcFieldErrors(error, setError, { target: errorTarget, saveMessage: SAVE_FAILED })
        goToError(ipcFieldErrorsOf(error).flatMap((fe) => errorTarget(fe.field) ?? []))
      }
    })
  }

  async function next(): Promise<void> {
    if (await trigger([...STEP_FIELDS[step]])) goTo(nextStep(step))
  }

  // Rule 16 and the boundary-only rules share one slot, whether client or server raised them.
  const pairError = errors.__pair__?.message
  const pickLeg = step === 'fills' ? null : PICK_STEP_LEG[step]

  return (
    <FormProvider {...methods}>
      <form
        onSubmit={(event) => void handleSubmit(onSubmit, onInvalid)(event)}
        noValidate
        className="flex h-full min-h-0 flex-1 flex-col"
      >
        <SheetBody>
          {errors.root?.save ? (
            <AlertBox variant="error" data-testid="pmcc-save-error">
              {errors.root.save.message}
            </AlertBox>
          ) : null}
          {promoted && (stillPromoted.long || stillPromoted.short) ? (
            <PmccPromotedChrome
              promoted={promoted}
              fills={{ long: longFill, short: shortFill }}
              stillPromoted={stillPromoted}
            />
          ) : null}
          <div className="grid grid-cols-2 gap-4">
            <Field label="Ticker" htmlFor="pmcc-ticker" error={errors.ticker?.message}>
              <NumberInput
                {...register('ticker', { onChange: restartLegs })}
                id="pmcc-ticker"
                placeholder="TSLA"
                hasError={Boolean(errors.ticker)}
              />
            </Field>
            <Field
              label="Contracts per leg"
              htmlFor="pmcc-contracts"
              error={errors.contracts?.message}
            >
              <NumberInput
                {...register('contracts')}
                id="pmcc-contracts"
                inputMode="numeric"
                placeholder="1"
                hasError={Boolean(errors.contracts)}
              />
            </Field>
          </div>
          <PmccStepTabs
            current={step}
            reachable={reachable}
            picks={picks}
            errors={stepErrorFlags(errorPaths)}
            onStep={goTo}
            disabled={isPending}
          />
          {pickLeg ? (
            <PmccLegPick
              key={pickLeg}
              leg={pickLeg}
              preset={pickLeg === 'long' ? LEAPS_PRESET : SHORT_PRESET}
              chain={(pickLeg === 'long' ? longChain : shortChain).chain}
              today={today}
              manual={manual[pickLeg]}
              onManualChange={(on) => setManual((current) => ({ ...current, [pickLeg]: on }))}
              pairRule
              onPicked={() => goTo(nextStep(step))}
              focusError={focusRequest?.path.startsWith(`${pickLeg}.`) ? focusRequest : null}
            />
          ) : (
            <>
              <PmccLegFill
                leg="long"
                pick={picks.leaps}
                quote={longChain.quote}
                pairRule
                inlineDetails={false}
                hint={fillHint('long')}
              />
              <PmccLegFill
                leg="short"
                pick={picks.short}
                quote={shortChain.quote}
                pairRule
                inlineDetails={false}
                hint={fillHint('short')}
              />
              <FillDetails today={today} />
              <IvTermStructureBlock
                short={termLegOf(shortContractId, shortChain.quote)}
                leaps={termLegOf(longContractId, longChain.quote)}
                quoteState={fillsQuoteState()}
              />
              {pairError ? <ErrorAlert message={pairError} /> : null}
              <PmccCashFlows debit={debit} />
              <details
                open={advancedOpen}
                onToggle={(event) => setAdvancedOpen(event.currentTarget.open)}
                className="font-wb-mono text-xs text-wb-text-secondary"
              >
                <summary className="cursor-pointer">Advanced · Thesis and notes</summary>
                <div className="mt-3 flex flex-col gap-3">
                  <Field label="Thesis" htmlFor="pmcc-thesis" error={errors.thesis?.message}>
                    <NumberInput
                      {...register('thesis')}
                      id="pmcc-thesis"
                      placeholder="Why this trade?"
                    />
                  </Field>
                  <Field label="Notes" htmlFor="pmcc-notes" error={errors.notes?.message}>
                    <NumberInput
                      {...register('notes')}
                      id="pmcc-notes"
                      placeholder="Additional notes…"
                    />
                  </Field>
                </div>
              </details>
            </>
          )}
        </SheetBody>
        <SheetFooter>
          {pickLeg ? (
            <div className="grid w-full grid-cols-2 gap-3">
              {step === 'leaps' ? (
                <FormButton label="Cancel" variant="secondary" onClick={onCancel} />
              ) : (
                <FormButton
                  label="Back"
                  variant="secondary"
                  onClick={() => goTo(previousStep(step))}
                />
              )}
              <FormButton
                label="Next"
                type="button"
                disabled={!legIsSet(legs[pickLeg])}
                onClick={() => void next()}
              />
            </div>
          ) : (
            <div className="flex w-full flex-col gap-3">
              <div className="flex justify-between font-wb-mono text-sm">
                <span className="text-wb-text-secondary">Initial net debit</span>
                <strong data-testid="pmcc-initial-net-debit" className="text-wb-gold">
                  {debit ? fmtMoneyGrouped(debit.initialNetDebit) : '—'}
                </strong>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <FormButton
                  label="Back"
                  variant="secondary"
                  disabled={isPending}
                  onClick={() => goTo(previousStep(step))}
                />
                <FormButton
                  label="Record PMCC"
                  pendingLabel="Recording…"
                  isPending={isPending}
                  disabled={isSubmitting}
                  data-testid="record-pmcc"
                />
              </div>
              <span className="font-wb-mono text-[10px] text-wb-text-secondary">
                Uses your actual fills. No order is placed.
              </span>
            </div>
          )}
        </SheetFooter>
      </form>
    </FormProvider>
  )
}
