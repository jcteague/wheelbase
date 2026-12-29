// [US-101] One PMCC leg. [US-129] Its pick part (ladder or manual inputs) and fill part, as the
// stepped entry form uses them, and [US-115] the Sell Short Call sheet's one-screen composition.
import { zodResolver } from '@hookform/resolvers/zod'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createRef, useImperativeHandle } from 'react'
import {
  FormProvider,
  useForm,
  useFormContext,
  type Resolver,
  type UseFormReturn
} from 'react-hook-form'
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest'
import type { OptionChainQuote } from '../api/market-data'
import { useCallChain, type UseCallChainResult } from '../hooks/useCallChain'
import {
  filterCallChain,
  LEAPS_PRESET,
  SHORT_PRESET,
  type ShortCallChainBounds
} from '../lib/pmcc-entry'
import {
  EMPTY_PMCC_DEFAULTS,
  pmccEntrySchema,
  type PmccEntryFormValues
} from '../schemas/pmcc-entry'
import {
  EMPTY_SELL_PMCC_SHORT_DEFAULTS,
  type SellPmccShortFormValues
} from '../schemas/sell-pmcc-short'
import {
  JAN_110,
  LEAPS_LADDER,
  SEP_90,
  SHORT_LADDER,
  STEPS_TODAY
} from '../test-fixtures/pmcc-entry-steps'
import { PmccLegFill, PmccLegPick, PmccLegSection } from './PmccLegSection'

vi.mock('../hooks/useCallChain')
vi.mock('../hooks/useUnderlyingPrice', () => ({
  useUnderlyingPrice: vi.fn(() => '100.00')
}))
vi.mock('@/components/ui/date-picker', () => ({
  DatePicker: ({
    value,
    onChange,
    id,
    'aria-label': ariaLabel
  }: {
    value?: string
    onChange: (v: string) => void
    id?: string
    'aria-label'?: string
  }) => (
    <input
      id={id}
      aria-label={ariaLabel}
      value={value ?? ''}
      onChange={(e) => onChange(e.target.value)}
    />
  )
}))

const mockUseCallChain = vi.mocked(useCallChain)

const loaded = (contracts: OptionChainQuote[]): UseCallChainResult => ({
  status: 'success',
  contracts,
  error: null
})

const PAIR_ERROR = 'This PMCC entry requires a net debit before fees.'
const MANUAL_LINK = 'Not listed? Enter strike and expiration'

const EMPTY = { ...EMPTY_PMCC_DEFAULTS(STEPS_TODAY), ticker: 'XYZ', contracts: '1' }

/** Both legs picked as OPT-34's Background: Sep 17 '27 $90 at 21.30, Jan 15 '27 $110 at 2.40. */
const PICKED: PmccEntryFormValues = {
  ...EMPTY,
  long: {
    ...EMPTY.long,
    contractId: SEP_90.contractId,
    strike: '90.00',
    expiration: '2027-09-17',
    fillPrice: '21.30'
  },
  short: {
    ...EMPTY.short,
    contractId: JAN_110.contractId,
    strike: '110.00',
    expiration: '2027-01-15',
    fillPrice: '2.40'
  }
}

/** A draft whose short fill (30.00) is a net credit against any LEAPS fill below it. */
const CREDIT_SHORT: PmccEntryFormValues = {
  ...EMPTY,
  short: { ...PICKED.short, fillPrice: '30.00' }
}

const formRef = createRef<UseFormReturn<PmccEntryFormValues>>()

/** The entry form under test, as React Hook Form hands it out. */
function entryForm(): UseFormReturn<PmccEntryFormValues> {
  if (!formRef.current) throw new Error('the entry form has not rendered')
  return formRef.current
}

/** The entry form's own resolver, so `__pair__` (rule 16) is judged as US-101 judges it. */
function EntryForm({
  values,
  children
}: {
  values: PmccEntryFormValues
  children: React.ReactNode
}): React.JSX.Element {
  const methods = useForm<PmccEntryFormValues>({
    defaultValues: values,
    resolver: zodResolver(pmccEntrySchema(STEPS_TODAY))
  })
  useImperativeHandle(formRef, () => methods, [methods])
  return (
    <FormProvider {...methods}>
      {children}
      <PairError />
    </FormProvider>
  )
}

function PairError(): React.JSX.Element {
  const {
    formState: { errors }
  } = useFormContext<PmccEntryFormValues>()
  return <p>{errors.__pair__?.message}</p>
}

type PickProps = React.ComponentProps<typeof PmccLegPick>

function renderPick(
  props: Partial<PickProps> = {},
  values: PmccEntryFormValues = EMPTY
): { onManualChange: ReturnType<typeof vi.fn>; onPicked: ReturnType<typeof vi.fn> } {
  const onManualChange = vi.fn()
  const onPicked = vi.fn()
  const leg = props.leg ?? 'long'
  render(
    <EntryForm values={values}>
      <PmccLegPick
        leg={leg}
        preset={leg === 'long' ? LEAPS_PRESET : SHORT_PRESET}
        chain={loaded(leg === 'long' ? LEAPS_LADDER : SHORT_LADDER)}
        today={STEPS_TODAY}
        manual={false}
        onManualChange={onManualChange}
        pairRule
        onPicked={onPicked}
        {...props}
      />
    </EntryForm>
  )
  return { onManualChange, onPicked }
}

const row = (name: string): HTMLElement => screen.getByRole('button', { name })

/** Lets a blur's async validation settle before asserting what it reported. */
async function settleValidation(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-05T14:45:00Z'))
})

afterEach(() => {
  vi.useRealTimers()
  mockUseCallChain.mockReset()
})

describe('PmccLegPick — header', () => {
  it('heads the long leg BUY TO OPEN · LEAPS call with its band caption', () => {
    renderPick({ leg: 'long' })
    expect(screen.getByText('BUY TO OPEN')).toBeInTheDocument()
    expect(screen.getByText('LEAPS call')).toBeInTheDocument()
    expect(screen.getByText('180+ DTE · Δ 0.70–0.85')).toBeInTheDocument()
  })

  it('heads the short leg SELL TO OPEN · Short call with its band caption', () => {
    renderPick({ leg: 'short' })
    expect(screen.getByText('SELL TO OPEN')).toBeInTheDocument()
    expect(screen.getByText('Short call')).toBeInTheDocument()
    expect(screen.getByText('20–45 DTE · Δ 0.25–0.35')).toBeInTheDocument()
  })
})

describe('PmccLegPick — picking from the ladder', () => {
  it('writes the contract, strike, expiration and the mid as the fill, then reports the pick', async () => {
    const { onPicked } = renderPick()
    await userEvent.click(screen.getByRole('button', { name: "Sep 17 '27 · 286 DTE" }))
    await userEvent.click(row("Sep 17 '27 · $90.00 · Δ 0.78 · mid 21.30"))

    expect(entryForm().getValues('long')).toEqual(
      expect.objectContaining({
        contractId: 'XYZ270917C00090000',
        strike: '90.00',
        expiration: '2027-09-17',
        fillPrice: '21.30'
      })
    )
    expect(onPicked).toHaveBeenCalledTimes(1)
  })

  it('overwrites a fill typed for the previous contract with the new mid', async () => {
    renderPick({}, { ...PICKED, long: { ...PICKED.long, fillPrice: '21.45' } })
    await userEvent.click(row("Sep 17 '27 · $85.00 · Δ 0.83 · mid 24.80"))
    expect(entryForm().getValues('long.fillPrice')).toBe('24.80')
  })

  it('re-runs the net-debit rule after a pick in the entry form', async () => {
    renderPick({}, CREDIT_SHORT)
    expect(screen.queryByText(PAIR_ERROR)).not.toBeInTheDocument()
    await userEvent.click(row("Jun 18 '27 · $90.00 · Δ 0.80 · mid 19.20"))
    await settleValidation()
    expect(screen.getByText(PAIR_ERROR)).toBeInTheDocument()
  })

  it('does not run the net-debit rule after a pick without pairRule', async () => {
    renderPick({ pairRule: false }, CREDIT_SHORT)
    await userEvent.click(row("Jun 18 '27 · $90.00 · Δ 0.80 · mid 19.20"))
    await settleValidation()
    expect(entryForm().getValues('long.fillPrice')).toBe('19.20')
    expect(screen.queryByText(PAIR_ERROR)).not.toBeInTheDocument()
  })
})

describe('PmccLegPick — manual entry', () => {
  it('shows Strike and Expiration in place of the ladder', () => {
    renderPick({ manual: true }, PICKED)
    expect(screen.getByLabelText('Strike')).toHaveAttribute('id', 'long-strike')
    expect(screen.getByLabelText('Strike')).toHaveValue('90.00')
    expect(screen.getByLabelText('Expiration')).toHaveAttribute('id', 'long-expiration')
    expect(screen.getByText('286 DTE')).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'LEAPS call expiration' })).not.toBeInTheDocument()
  })

  it('"Not listed?" keeps the leg’s values and forgets only the contract', async () => {
    const { onManualChange } = renderPick({}, PICKED)
    await userEvent.click(screen.getByRole('button', { name: MANUAL_LINK }))
    expect(onManualChange).toHaveBeenCalledWith(true)
    expect(entryForm().getValues('long')).toEqual(
      expect.objectContaining({
        contractId: undefined,
        strike: '90.00',
        expiration: '2027-09-17',
        fillPrice: '21.30'
      })
    )
  })

  it('"Pick from the chain" clears the hand-entered strike, expiration and fill', async () => {
    const { onManualChange } = renderPick({ manual: true }, PICKED)
    await userEvent.click(screen.getByRole('button', { name: 'Pick from the chain' }))
    expect(onManualChange).toHaveBeenCalledWith(false)
    expect(entryForm().getValues('long')).toEqual(
      expect.objectContaining({ strike: '', expiration: '', fillPrice: '' })
    )
  })

  it('shows a manual Strike’s validation message beside it', async () => {
    renderPick({ manual: true })
    await userEvent.type(screen.getByLabelText('Strike'), '0')
    await act(async () => {
      await entryForm().trigger('long.strike')
    })
    expect(screen.getByRole('alert')).toHaveTextContent('Strike must be positive')
  })
})

describe('PmccLegFill', () => {
  function renderFill(
    props: Partial<React.ComponentProps<typeof PmccLegFill>> = {},
    values: PmccEntryFormValues = PICKED
  ): void {
    render(
      <EntryForm values={values}>
        <PmccLegFill
          leg="long"
          pick="Sep 17 '27 $90"
          quote={SEP_90}
          pairRule
          inlineDetails={false}
          {...props}
        />
      </EntryForm>
    )
  }

  it('reads BUY, the LEAPS contract and its mid and Δ beside the Bought at fill', () => {
    renderFill()
    const group = screen.getByRole('group', { name: 'Buy LEAPS call' })
    expect(within(group).getByText('BUY')).toBeInTheDocument()
    expect(within(group).getByText("Sep 17 '27 $90 call")).toBeInTheDocument()
    expect(within(group).getByText('mid 21.30 · Δ 0.78')).toBeInTheDocument()
    expect(within(group).getByLabelText('Bought at / share')).toHaveAttribute('id', 'long-fill')
    expect(within(group).getByLabelText('Bought at / share')).toHaveValue('21.30')
  })

  it('reads SELL, the short contract and its mid and Δ beside the Sold at fill', () => {
    renderFill({ leg: 'short', pick: "Jan 15 '27 $110", quote: JAN_110 })
    const group = screen.getByRole('group', { name: 'Sell short call' })
    expect(within(group).getByText('SELL')).toBeInTheDocument()
    expect(within(group).getByText("Jan 15 '27 $110 call")).toBeInTheDocument()
    expect(within(group).getByText('mid 2.40 · Δ 0.34')).toBeInTheDocument()
    expect(within(group).getByLabelText('Sold at / share')).toHaveAttribute('id', 'short-fill')
  })

  it('shows no hint for a leg with no quote', () => {
    renderFill({ quote: undefined })
    const group = screen.getByRole('group', { name: 'Buy LEAPS call' })
    expect(within(group).getByText("Sep 17 '27 $90 call")).toBeInTheDocument()
    expect(group).not.toHaveTextContent('mid 21.30')
  })

  it('dashes the contract of a leg not yet set', () => {
    renderFill({ pick: null, quote: undefined }, EMPTY)
    const group = screen.getByRole('group', { name: 'Buy LEAPS call' })
    expect(within(group).getByText('—')).toBeInTheDocument()
  })

  it('renders the leg’s fees and fill date only inline', () => {
    renderFill({ leg: 'short', quote: JAN_110, inlineDetails: true })
    expect(screen.getByLabelText('Total leg fees')).toHaveAttribute('id', 'short-fees')
    expect(screen.getByLabelText('Fill date')).toHaveAttribute('id', 'short-fill-date')
  })

  it('leaves the fees and fill date out without inlineDetails', () => {
    renderFill({ leg: 'short', quote: JAN_110 })
    expect(screen.getByLabelText('Sold at / share')).toBeInTheDocument()
    expect(document.querySelector('#short-fees')).not.toBeInTheDocument()
    expect(document.querySelector('#short-fill-date')).not.toBeInTheDocument()
  })

  it('re-runs the net-debit rule when the fill blurs in the entry form', async () => {
    renderFill(
      { leg: 'short', quote: JAN_110 },
      { ...PICKED, short: { ...PICKED.short, fillPrice: '25.00' } }
    )
    fireEvent.blur(screen.getByLabelText('Sold at / share'))
    await settleValidation()
    expect(screen.getByText(PAIR_ERROR)).toBeInTheDocument()
  })

  it('shows a promoted fill hint beside the fill', () => {
    renderFill({ hint: 'from screener — editable' })
    const group = screen.getByRole('group', { name: 'Buy LEAPS call' })
    expect(within(group).getByText('from screener — editable')).toBeInTheDocument()
  })

  it('shows no fill hint when none is given', () => {
    renderFill()
    const group = screen.getByRole('group', { name: 'Buy LEAPS call' })
    expect(within(group).getByLabelText('Bought at / share')).toBeInTheDocument()
    expect(group).not.toHaveTextContent('from screener')
  })

  it('shows the fill’s validation message beside it', async () => {
    renderFill({}, { ...PICKED, long: { ...PICKED.long, fillPrice: '' } })
    await act(async () => {
      await entryForm().trigger('long.fillPrice')
    })
    expect(screen.getByRole('alert')).toHaveTextContent('Enter the actual LEAPS fill price.')
  })
})

// [US-115] The Sell Short Call sheet's use: a form with no ticker and no LEAPS leg of its own,
// a chain bounded by the live LEAPS ($85.00 · 2028-01-21), on the Background's 2027-07-23.
const SALE_DAY = '2027-07-23'

const BOUNDS: ShortCallChainBounds = { expirationBefore: '2028-01-21', strikeAbove: '85.0000' }

const SALE: OptionChainQuote = {
  ...JAN_110,
  contractId: 'XYZ270820C00118000',
  strike: '118.0000',
  expiration: '2027-08-20',
  bid: '1.90',
  ask: '2.00',
  mid: '1.95',
  greeks: { delta: '0.3000', gamma: '0.0100', theta: '-0.0200', vega: '0.3000' },
  timestamp: '2027-07-23T14:42:00Z'
}

/** Strikes at the LEAPS strike: not above it, so the bounds drop it. */
const AT_LEAPS_STRIKE: OptionChainQuote = {
  ...SALE,
  contractId: 'XYZ270820C00085000',
  strike: '85.0000'
}

const OTHER_TICKER: OptionChainQuote = { ...SALE, contractId: 'ABC270820C00118000' }

const SALE_ROW = "Aug 20 '27 · $118.00 · Δ 0.30 · mid 1.95"

const UNSELECTED = EMPTY_SELL_PMCC_SHORT_DEFAULTS(SALE_DAY, 1)

const SALE_SELECTED: SellPmccShortFormValues = {
  ...UNSELECTED,
  short: {
    ...UNSELECTED.short,
    contractId: SALE.contractId,
    strike: '118.00',
    expiration: '2027-08-20'
  }
}

const sellFormRef = createRef<UseFormReturn<SellPmccShortFormValues>>()

function SellHarness({
  values = UNSELECTED,
  resolver,
  children
}: {
  values?: SellPmccShortFormValues
  resolver?: Resolver<SellPmccShortFormValues>
  children?: React.ReactNode
}): React.JSX.Element {
  const methods = useForm<SellPmccShortFormValues>({ defaultValues: values, resolver })
  useImperativeHandle(sellFormRef, () => methods, [methods])
  return (
    <FormProvider {...methods}>
      <PmccLegSection
        leg="short"
        preset={SHORT_PRESET}
        today={SALE_DAY}
        ticker="XYZ"
        bounds={BOUNDS}
        fillLabel="Actual sale price / share"
      >
        {children}
      </PmccLegSection>
    </FormProvider>
  )
}

const ladderRows = (): (string | null)[] =>
  within(screen.getByRole('group', { name: 'Short call strikes' }))
    .getAllByRole('button')
    .map((b) => b.getAttribute('aria-label'))

describe('PmccLegSection — the Sell Short Call sheet', () => {
  beforeEach(() => {
    vi.setSystemTime(new Date('2027-07-23T14:45:00Z'))
    // The hook's own filter, so the ladder follows the ticker and bounds the section passes.
    mockUseCallChain.mockImplementation(({ ticker, preset, bounds }) =>
      loaded(
        filterCallChain([SALE, AT_LEAPS_STRIKE, OTHER_TICKER], preset, {
          underlying: ticker,
          bounds
        })
      )
    )
  })

  it('requests the given ticker’s chain inside the LEAPS bounds and ladders only what they cover', () => {
    render(<SellHarness />)
    expect(mockUseCallChain).toHaveBeenLastCalledWith(
      expect.objectContaining({ ticker: 'XYZ', bounds: BOUNDS })
    )
    expect(ladderRows()).toEqual([SALE_ROW])
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
  })

  it('types the sell composition to the short leg, its ticker and the LEAPS bounds', () => {
    type SellProps = React.ComponentProps<typeof PmccLegSection>
    expectTypeOf<SellProps['leg']>().toEqualTypeOf<'short'>()
    expectTypeOf<SellProps['ticker']>().toEqualTypeOf<string>()
    expectTypeOf<SellProps['bounds']>().toEqualTypeOf<ShortCallChainBounds>()
  })

  it('captions the ladder with the LEAPS bounds ahead of the preset band', () => {
    render(<SellHarness />)
    expect(
      screen.getByText(
        'XYZ calls before 2028-01-21, strikes above $85.00 · 20–45 DTE · Δ 0.25–0.35'
      )
    ).toBeInTheDocument()
  })

  it('picks a row on the same screen: strike, expiration and the mid as the fill', async () => {
    render(<SellHarness />)
    await userEvent.click(row(SALE_ROW))

    expect(sellFormRef.current?.getValues('short')).toEqual(
      expect.objectContaining({
        contractId: SALE.contractId,
        strike: '118.00',
        expiration: '2027-08-20',
        fillPrice: '1.95'
      })
    )
    expect(screen.getByLabelText('Actual sale price / share')).toHaveValue('1.95')
    expect(screen.getByLabelText('Total leg fees')).toBeInTheDocument()
    expect(screen.getByLabelText('Fill date')).toBeInTheDocument()
    expect(row(SALE_ROW)).toHaveAttribute('aria-pressed', 'true')
  })

  it('shows the picked contract’s mid and Δ beside the fill', () => {
    render(<SellHarness values={SALE_SELECTED} />)
    expect(screen.getByText("Aug 20 '27 $118 call")).toBeInTheDocument()
    expect(screen.getByText('mid 1.95 · Δ 0.30')).toBeInTheDocument()
  })

  it('does not validate the form when the fill blurs', async () => {
    const resolver = vi.fn<Resolver<SellPmccShortFormValues>>(async (values) => ({
      values,
      errors: {}
    }))
    render(<SellHarness resolver={resolver} />)
    fireEvent.blur(screen.getByLabelText('Actual sale price / share'))
    await settleValidation()
    expect(resolver).not.toHaveBeenCalled()
  })

  it('renders its children inside the section', () => {
    render(
      <SellHarness>
        <label htmlFor="sell-contracts">Contracts</label>
        <input id="sell-contracts" defaultValue="1" />
      </SellHarness>
    )
    const section = screen.getByText('Sell short call').closest('section')
    expect(section).toContainElement(screen.getByLabelText('Contracts'))
  })

  it('offers manual entry with the unavailable notice when the chain fails', async () => {
    mockUseCallChain.mockReturnValue({ status: 'error', contracts: [], error: null })
    render(<SellHarness values={SALE_SELECTED} />)
    expect(screen.getByRole('status')).toHaveTextContent(
      'Quotes unavailable. Enter your filled trade manually.'
    )

    await userEvent.click(screen.getByRole('button', { name: MANUAL_LINK }))

    expect(screen.getByLabelText('Strike')).toHaveValue('118.00')
    expect(screen.getByLabelText('Expiration')).toHaveValue('2027-08-20')
  })
})
