// [US-101] One PMCC leg. [US-129] Split into its two parts so the entry form can show them on
// different steps:
// - `PmccLegPick`: the leg header, then the expiration buttons and strike ladder, or the manual
//   Strike and Expiration inputs. A pick writes the contract, strike, expiration and the mid as
//   the fill.
// - `PmccLegFill`: one fill row (side, contract, the picked quote's mid and Δ, the fill input),
//   with the leg's fees and fill date inline when the form has no `FillDetails`.
// [US-115] `PmccLegSection` is the Sell Short Call sheet's composition of both parts on one
// screen: the ticker and the live LEAPS bounds come in as props, with its own fill label, no
// `__pair__` rule, and its Contracts field as `children`.
import { parseISO } from 'date-fns'
import { useEffect, useRef, useState } from 'react'
import { useFormContext, useWatch } from 'react-hook-form'
import type { OptionChainQuote } from '../api/market-data'
import type { UseCallChainResult } from '../hooks/useCallChain'
import { usePmccLegChain } from '../hooks/usePmccLegChain'
import { computeDteFromInput, fmtMoney } from '../lib/format'
import {
  ladderCells,
  type ContractSelection,
  type LegPreset,
  type ShortCallChainBounds
} from '../lib/pmcc-entry'
import { pickLabel, type PmccLeg } from '../lib/pmcc-entry-steps'
import type { PmccEntryFormValues, PmccLegFormSlice } from '../schemas/pmcc-entry'
import { ExpirationStrikePicker } from './ExpirationStrikePicker'
import { LegDatePicker } from './LegDatePicker'
import { Field } from './ui/FormField'
import { LinkButton } from './ui/LinkButton'
import { NumberInput } from './ui/NumberInput'
import { SectionCard } from './ui/SectionCard'

/** Every piece of copy that differs between the legs. */
const LEG_COPY: Record<
  PmccLeg,
  { title: string; heading: string; action: string; side: string; fillLabel: string }
> = {
  long: {
    title: 'Buy LEAPS call',
    heading: 'LEAPS call',
    action: 'BUY TO OPEN',
    side: 'BUY',
    fillLabel: 'Bought at / share'
  },
  short: {
    title: 'Sell short call',
    heading: 'Short call',
    action: 'SELL TO OPEN',
    side: 'SELL',
    fillLabel: 'Sold at / share'
  }
}

/** `180+ DTE · Δ 0.70–0.85` / `20–45 DTE · Δ 0.25–0.35`; with LEAPS bounds,
 *  `XYZ calls before 2028-01-21, strikes above $85.00 · 20–45 DTE · Δ 0.25–0.35`. */
function presetCaption(preset: LegPreset, ticker: string, bounds?: ShortCallChainBounds): string {
  const dte = preset.dteMax === null ? `${preset.dteMin}+` : `${preset.dteMin}–${preset.dteMax}`
  const band = `${dte} DTE · Δ ${preset.deltaMin}–${preset.deltaMax}`
  if (!bounds) return band
  return `${ticker} calls before ${bounds.expirationBefore}, strikes above ${fmtMoney(bounds.strikeAbove)} · ${band}`
}

/**
 * The parts' form: the slice both sheets share, plus what only US-101's entry form has (the
 * LEAPS leg, the ticker and rule 16's `__pair__`), picked from that form's own values so a rename
 * there breaks this type. They are optional because the sell form has none of them; only the
 * entry form renders a `long` part or sets `pairRule`.
 */
export type PmccLegSectionValues = PmccLegFormSlice &
  Partial<Pick<PmccEntryFormValues, 'long' | 'ticker' | '__pair__'>>

const fieldId = (leg: PmccLeg, field: string): string => `${leg}-${field}`

export type PmccLegPickProps = {
  leg: PmccLeg
  preset: LegPreset
  chain: UseCallChainResult
  /** `yyyy-MM-dd`, the day the DTE figures count from. */
  today: string
  /** Manual Strike and Expiration inputs in place of the ladder. */
  manual: boolean
  onManualChange: (manual: boolean) => void
  /** Re-run rule 16 on `__pair__` after a pick (the entry form). */
  pairRule: boolean
  /** Called after a ladder pick (the entry form moves to the next step). */
  onPicked?: () => void
  /**
   * Set (a new object each time) when the form routes an error to this leg's strike or
   * expiration. In ladder mode those fields have no input, so the leg's error alert takes focus.
   */
  focusError?: object | null
  /** [US-115] The ticker and LEAPS bounds the caption names. */
  captionTicker?: string
  bounds?: ShortCallChainBounds
}

export function PmccLegPick({
  leg,
  preset,
  chain,
  today,
  manual,
  onManualChange,
  pairRule,
  onPicked,
  focusError = null,
  captionTicker = '',
  bounds
}: PmccLegPickProps): React.JSX.Element {
  const copy = LEG_COPY[leg]
  const {
    register,
    control,
    setValue,
    trigger,
    formState: { errors }
  } = useFormContext<PmccLegSectionValues>()
  const [contractId, expiration] = useWatch({
    control,
    name: [`${leg}.contractId`, `${leg}.expiration`]
  })
  const todayDate = parseISO(today)
  const dte = computeDteFromInput(expiration, today)
  const legErrors = errors[leg]
  const write = { shouldValidate: true, shouldDirty: true }
  // A rule on the strike or expiration (above the LEAPS, before it, unexpired) can break after a
  // ladder pick; with no input to sit beside, it shows above the ladder.
  const pickErrors = [legErrors?.strike?.message, legErrors?.expiration?.message].filter(
    (message): message is string => Boolean(message)
  )
  const alertRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (focusError) alertRef.current?.focus()
  }, [focusError])

  function select(selection: ContractSelection): void {
    setValue(`${leg}.contractId`, selection.contractId, { shouldDirty: true })
    setValue(`${leg}.strike`, selection.strike, write)
    setValue(`${leg}.expiration`, selection.expiration, write)
    setValue(`${leg}.fillPrice`, selection.fillPrice, write)
    if (pairRule) void trigger('__pair__')
    onPicked?.()
  }

  // A hand-entered contract keeps what the trader picked so far; going back to the chain clears
  // it, so the ladder never shows no row pressed while a hand-entered contract is recorded.
  function enterManually(): void {
    setValue(`${leg}.contractId`, undefined)
    onManualChange(true)
  }

  function pickFromChain(): void {
    setValue(`${leg}.contractId`, undefined)
    ;(['strike', 'expiration', 'fillPrice'] as const).forEach((field) =>
      setValue(`${leg}.${field}`, '', { shouldDirty: true })
    )
    onManualChange(false)
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2">
          <span className="rounded bg-wb-gold-dim px-2 py-1 font-wb-mono text-xs font-bold tracking-wide text-wb-gold">
            {copy.action}
          </span>
          <span className="font-wb-mono text-sm font-semibold text-wb-text-primary">
            {copy.heading}
          </span>
        </div>
        <span className="font-wb-mono text-[10px] text-wb-text-secondary">
          {presetCaption(preset, captionTicker, bounds)}
        </span>
      </div>
      {manual ? (
        <>
          <div className="grid grid-cols-2 gap-3">
            <Field
              label="Strike"
              htmlFor={fieldId(leg, 'strike')}
              error={legErrors?.strike?.message}
            >
              <NumberInput
                {...register(`${leg}.strike`)}
                id={fieldId(leg, 'strike')}
                inputMode="decimal"
                placeholder="0.00"
                hasError={Boolean(legErrors?.strike)}
              />
            </Field>
            <Field
              label="Expiration"
              htmlFor={fieldId(leg, 'expiration')}
              hint={dte === null ? undefined : `${dte} DTE`}
              error={legErrors?.expiration?.message}
            >
              <LegDatePicker
                name={`${leg}.expiration`}
                id={fieldId(leg, 'expiration')}
                label="Expiration"
                hasError={Boolean(legErrors?.expiration)}
              />
            </Field>
          </div>
          <LinkButton onClick={pickFromChain}>Pick from the chain</LinkButton>
        </>
      ) : (
        <>
          {pickErrors.length > 0 ? (
            <div
              ref={alertRef}
              role="alert"
              tabIndex={-1}
              className="flex flex-col gap-1 rounded-md border border-wb-red/30 bg-wb-red-dim px-3 py-2 font-wb-mono text-xs text-wb-red"
            >
              {pickErrors.map((message) => (
                <span key={message}>{message}</span>
              ))}
            </div>
          ) : null}
          <ExpirationStrikePicker
            legLabel={copy.heading}
            chain={chain}
            selectedContractId={contractId}
            onSelect={select}
            onManual={enterManually}
            today={todayDate}
          />
        </>
      )}
    </div>
  )
}

export type PmccLegFillProps = {
  leg: PmccLeg
  /** The leg's contract as its step tab names it (`Sep 17 '27 $90`); `null` while it is unset. */
  pick: string | null
  /** The picked contract's quote; `undefined` for a hand-entered leg or a chain that is down. */
  quote: OptionChainQuote | undefined
  /** The fill's label; defaults to `Bought at / share` / `Sold at / share`. */
  fillLabel?: string
  /** Re-run rule 16 on `__pair__` when the fill blurs (the entry form). */
  pairRule: boolean
  /** The leg's fees and fill date inline (the sell sheet, which has no `FillDetails`). */
  inlineDetails: boolean
  /** [US-122] A note under the fill (`from screener — editable` on a promoted leg). */
  hint?: string
  /** Extra fields after the fill and fees (the sell sheet's Contracts). */
  children?: React.ReactNode
}

export function PmccLegFill({
  leg,
  pick,
  quote,
  fillLabel,
  pairRule,
  inlineDetails,
  hint,
  children
}: PmccLegFillProps): React.JSX.Element {
  const copy = LEG_COPY[leg]
  const {
    register,
    trigger,
    formState: { errors }
  } = useFormContext<PmccLegSectionValues>()
  const cells = quote ? ladderCells(quote) : undefined
  const legErrors = errors[leg]

  const fill = (
    // Rule 16 (net debit before fees) reports on `__pair__`, which no input owns, so onBlur
    // validation never shows it on its own; each fill re-runs it on blur — in the entry form
    // only (`pairRule`), since no other form has the rule.
    <Field
      label={fillLabel ?? copy.fillLabel}
      htmlFor={fieldId(leg, 'fill')}
      hint={hint}
      error={legErrors?.fillPrice?.message}
    >
      <NumberInput
        {...register(`${leg}.fillPrice`, {
          onBlur: pairRule ? () => void trigger('__pair__') : undefined
        })}
        id={fieldId(leg, 'fill')}
        inputMode="decimal"
        placeholder="0.00"
        hasError={Boolean(legErrors?.fillPrice)}
      />
    </Field>
  )

  return (
    <div role="group" aria-label={copy.title} className="flex flex-col gap-3">
      <div className="flex items-baseline gap-2 font-wb-mono text-xs">
        <span className="rounded bg-wb-gold-dim px-2 py-0.5 font-bold tracking-wide text-wb-gold">
          {copy.side}
        </span>
        <span className="font-semibold text-wb-text-primary">{pick ? `${pick} call` : '—'}</span>
        {cells ? (
          <span className="text-wb-text-secondary">
            mid {cells.mid} · Δ {cells.delta}
          </span>
        ) : null}
      </div>
      {inlineDetails ? (
        <>
          <div className="grid grid-cols-2 gap-3">
            {fill}
            <Field
              label="Total leg fees"
              htmlFor={fieldId(leg, 'fees')}
              error={legErrors?.fees?.message}
            >
              <NumberInput
                {...register(`${leg}.fees`)}
                id={fieldId(leg, 'fees')}
                inputMode="decimal"
                hasError={Boolean(legErrors?.fees)}
              />
            </Field>
          </div>
          {children}
          <Field
            label="Fill date"
            htmlFor={fieldId(leg, 'fill-date')}
            error={legErrors?.fillDate?.message}
          >
            <LegDatePicker
              name={`${leg}.fillDate`}
              id={fieldId(leg, 'fill-date')}
              label="Fill date"
              hasError={Boolean(legErrors?.fillDate)}
            />
          </Field>
        </>
      ) : (
        <>
          {fill}
          {children}
        </>
      )}
    </div>
  )
}

/** [US-115] The Sell Short Call sheet's short leg: it passes the underlying and the live LEAPS
 *  bounds the chain, and any held quote, must stay inside. */
export type PmccLegSectionProps = {
  leg: 'short'
  preset: LegPreset
  /** `yyyy-MM-dd`, the day the DTE figures count from. */
  today: string
  ticker: string
  bounds: ShortCallChainBounds
  /** The fill's label; defaults to `Sold at / share`. */
  fillLabel?: string
  /** The sheet's Contracts field, after the fill and fees. */
  children?: React.ReactNode
}

export function PmccLegSection({
  leg,
  preset,
  today,
  ticker,
  bounds,
  fillLabel,
  children
}: PmccLegSectionProps): React.JSX.Element {
  const { control } = useFormContext<PmccLegSectionValues>()
  const [contractId, strike, expiration] = useWatch({
    control,
    name: [`${leg}.contractId`, `${leg}.strike`, `${leg}.expiration`]
  })
  const { chain, quote } = usePmccLegChain({ ticker, contractId, preset, bounds })
  const [manual, setManual] = useState(false)

  return (
    <SectionCard header={LEG_COPY[leg].title} headerVariant="emphasized" className="shrink-0">
      <div className="flex flex-col gap-4 p-4">
        <PmccLegPick
          leg={leg}
          preset={preset}
          chain={chain}
          today={today}
          manual={manual}
          onManualChange={setManual}
          pairRule={false}
          captionTicker={ticker}
          bounds={bounds}
        />
        <PmccLegFill
          leg={leg}
          pick={pickLabel({ strike, expiration })}
          quote={quote}
          fillLabel={fillLabel}
          pairRule={false}
          inlineDetails
        >
          {children}
        </PmccLegFill>
      </div>
    </SectionCard>
  )
}
