// [US-101] The PMCC branch of the New position sheet. [US-129] In three steps — `1 · LEAPS`,
// `2 · Short call`, `3 · Fills` — on OPT-34's Background: today 2026-12-05, XYZ at $104.20 and
// the § 6 chain, ticker XYZ, one contract per leg.
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OptionChainQuote } from '../api/market-data'
import { useCallChain, type UseCallChainResult } from '../hooks/useCallChain'
import { filterCallChain, LEAPS_PRESET, SHORT_PRESET } from '../lib/pmcc-entry'
import { JAN_110, SEP_90, STEPS_CHAIN, STEPS_TODAY } from '../test-fixtures/pmcc-entry-steps'
import type { SharedFieldsHandle } from './new-position-shared'
import { PmccEntryForm } from './PmccEntryForm'

const mocks = vi.hoisted(() => ({ mutate: vi.fn(), isPending: false }))

vi.mock('../hooks/useCallChain')
vi.mock('../hooks/useUnderlyingPrice', () => ({
  useUnderlyingPrice: () => '104.20'
}))
vi.mock('../hooks/useCreatePmccPosition', () => ({
  useCreatePmccPosition: () => ({ mutate: mocks.mutate, isPending: mocks.isPending })
}))
vi.mock('@/components/ui/date-picker', () => ({
  DatePicker: ({
    value,
    onChange,
    id,
    'aria-label': ariaLabel,
    ref
  }: {
    value?: string
    onChange: (v: string) => void
    id?: string
    'aria-label'?: string
    ref?: React.Ref<HTMLInputElement>
  }) => (
    <input
      ref={ref}
      id={id}
      aria-label={ariaLabel}
      value={value ?? ''}
      onChange={(e) => onChange(e.target.value)}
    />
  )
}))

const TODAY = STEPS_TODAY

const SEP_CHIP = "Sep 17 '27 · 286 DTE"
const SEP_90_ROW = "Sep 17 '27 · $90.00 · Δ 0.78 · mid 21.30"
const SEP_85_ROW = "Sep 17 '27 · $85.00 · Δ 0.83 · mid 24.80"
const JAN_110_ROW = "Jan 15 '27 · $110.00 · Δ 0.34 · mid 2.40"
const MANUAL_LINK = 'Not listed? Enter strike and expiration'
const SHORT_BEFORE_LEAPS = 'Short call must expire before the LEAPS call.'
const PAIR_ERROR = 'This PMCC entry requires a net debit before fees.'
const STRIKE_ABOVE_LEAPS = 'Short-call strike must be above the LEAPS strike.'

/** The OPT-34 picks recorded: Sep 17 '27 $90 at 21.30, Jan 15 '27 $110 at 2.40. */
const EXPECTED_PAYLOAD = {
  strategy: 'PMCC',
  ticker: 'XYZ',
  long: {
    underlying: 'XYZ',
    instrumentType: 'CALL',
    deliverableShares: 100,
    strike: 90,
    expiration: '2027-09-17',
    contracts: 1,
    fillPrice: 21.3,
    fillDate: TODAY,
    fees: 0
  },
  short: {
    underlying: 'XYZ',
    instrumentType: 'CALL',
    deliverableShares: 100,
    strike: 110,
    expiration: '2027-01-15',
    contracts: 1,
    fillPrice: 2.4,
    fillDate: TODAY,
    fees: 0
  },
  thesis: undefined,
  notes: undefined
}

const mockUseCallChain = vi.mocked(useCallChain)

/** The hook's own filter over the § 6 chain, so each leg's ladder is its band's rows. */
function chainFor(
  { ticker, preset, selectedContractId }: Parameters<typeof useCallChain>[0],
  quotes: OptionChainQuote[] = STEPS_CHAIN
): UseCallChainResult {
  if (ticker === '') return { status: 'idle', contracts: [], error: null }
  return {
    status: 'success',
    contracts: filterCallChain(quotes, preset, {
      underlying: ticker,
      keepContractId: selectedContractId
    }),
    error: null
  }
}

type Props = Partial<React.ComponentProps<typeof PmccEntryForm>>

function renderForm(props: Props = {}): {
  onRecorded: ReturnType<typeof vi.fn>
  onCancel: ReturnType<typeof vi.fn>
} {
  const onRecorded = vi.fn()
  const onCancel = vi.fn()
  render(
    <PmccEntryForm
      onRecorded={onRecorded}
      onCancel={onCancel}
      today={TODAY}
      defaultTicker="XYZ"
      {...props}
    />
  )
  return { onRecorded, onCancel }
}

const input = (selector: string): HTMLInputElement => {
  const el = document.querySelector<HTMLInputElement>(selector)
  if (!el) throw new Error(`missing ${selector}`)
  return el
}

const button = (name: string): HTMLElement => screen.getByRole('button', { name })
const tabs = (): HTMLElement[] =>
  within(screen.getByRole('navigation', { name: 'Steps' })).getAllByRole('button')
const currentTab = (): HTMLElement | undefined =>
  tabs().find((t) => t.getAttribute('aria-current') === 'step')
const recordButton = (): HTMLElement => screen.getByTestId('record-pmcc')
const legGroup = (name: 'Buy LEAPS call' | 'Sell short call'): HTMLElement =>
  screen.getByRole('group', { name })
const cashFlow = (label: string): string | null | undefined =>
  screen.getByText(label).parentElement?.textContent

async function type(selector: string, value: string): Promise<void> {
  await userEvent.clear(input(selector))
  await userEvent.type(input(selector), value)
}

async function pickLeaps(row = SEP_90_ROW): Promise<void> {
  await userEvent.click(button(SEP_CHIP))
  await userEvent.click(button(row))
}

/** Contracts 1, the $90 LEAPS under Sep 17 '27, then the $110 short under Jan 15 '27. */
async function pickBoth(): Promise<void> {
  await type('#pmcc-contracts', '1')
  await pickLeaps()
  await userEvent.click(button(JAN_110_ROW))
}

async function record(): Promise<void> {
  await userEvent.click(recordButton())
}

function rejectWith(detail: { field: string; code: string; message: string }[]): void {
  mocks.mutate.mockImplementation((_payload, options) =>
    options.onError({ status: 400, body: { detail } })
  )
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-05T14:45:00Z'))
  mocks.mutate.mockReset()
  mocks.isPending = false
  mockUseCallChain.mockImplementation((args) => chainFor(args))
})

afterEach(() => {
  vi.useRealTimers()
  mockUseCallChain.mockReset()
})

describe('PmccEntryForm — opens on the LEAPS step', () => {
  it('reads the three step tabs with "1 · LEAPS" current', () => {
    renderForm()
    expect(tabs().map((t) => t.textContent)).toEqual(['1 · LEAPS', '2 · Short call', '3 · Fills'])
    expect(currentTab()).toBe(tabs()[0])
  })

  it('shows BUY TO OPEN · LEAPS call with the LEAPS band caption', () => {
    renderForm()
    expect(screen.getByText('BUY TO OPEN')).toBeInTheDocument()
    expect(screen.getByText('LEAPS call')).toBeInTheDocument()
    expect(screen.getByText('180+ DTE · Δ 0.70–0.85')).toBeInTheDocument()
  })

  it('shows Cancel and a disabled Next, and no Record PMCC yet', () => {
    renderForm()
    expect(button('Cancel')).toBeEnabled()
    expect(button('Next')).toBeDisabled()
    expect(screen.queryByTestId('record-pmcc')).not.toBeInTheDocument()
  })

  it('has no contract dropdown anywhere', () => {
    renderForm()
    expect(screen.getByRole('group', { name: 'LEAPS call expiration' })).toBeInTheDocument()
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
  })

  it('puts Ticker and Contracts per leg side by side above the steps', () => {
    renderForm()
    const grid = screen.getByLabelText('Ticker').closest('.grid-cols-2')
    expect(grid).toContainElement(screen.getByLabelText('Contracts per leg'))
    expect(
      screen.getByLabelText('Ticker').compareDocumentPosition(tabs()[0]) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
  })

  it('pre-fills the ticker from defaultTicker', () => {
    renderForm({ defaultTicker: 'XYZ' })
    expect(input('#pmcc-ticker')).toHaveValue('XYZ')
  })

  it('Cancel calls onCancel', async () => {
    const { onCancel } = renderForm()
    await userEvent.click(button('Cancel'))
    expect(onCancel).toHaveBeenCalledTimes(1)
  })
})

describe('PmccEntryForm — picking the LEAPS', () => {
  it("reads the pick on the LEAPS tab: Sep 17 '27 $90", async () => {
    renderForm()
    await pickLeaps()
    expect(tabs()[0]).toHaveTextContent("1 · LEAPSSep 17 '27 $90")
  })

  it('moves to "2 · Short call" with its SELL TO OPEN header and band', async () => {
    renderForm()
    await pickLeaps()
    expect(currentTab()).toBe(tabs()[1])
    expect(screen.getByText('SELL TO OPEN')).toBeInTheDocument()
    expect(screen.getByText('20–45 DTE · Δ 0.25–0.35')).toBeInTheDocument()
  })
})

describe('PmccEntryForm — picking the short call', () => {
  it("reads the pick on the short tab and moves to Fills: Jan 15 '27 $110", async () => {
    renderForm()
    await pickBoth()
    expect(tabs()[1]).toHaveTextContent("2 · Short callJan 15 '27 $110")
    expect(currentTab()).toBe(tabs()[2])
  })

  it('shows a BUY and a SELL row, each with its contract, mid and Δ and the mid as the fill', async () => {
    renderForm()
    await pickBoth()
    const long = legGroup('Buy LEAPS call')
    expect(long).toHaveTextContent("BUYSep 17 '27 $90 callmid 21.30 · Δ 0.78")
    expect(within(long).getByLabelText('Bought at / share')).toHaveValue('21.30')
    const short = legGroup('Sell short call')
    expect(short).toHaveTextContent("SELLJan 15 '27 $110 callmid 2.40 · Δ 0.34")
    expect(within(short).getByLabelText('Sold at / share')).toHaveValue('2.40')
  })

  it('folds fees and fill dates into "Filled today · $0.00 fees" with Edit', async () => {
    renderForm()
    await pickBoth()
    expect(screen.getByText('Filled today · $0.00 fees')).toBeInTheDocument()
    expect(button('Edit')).toBeInTheDocument()
  })

  it('shows the opening cash flows: $2,130.00, $240.00 and $0.00', async () => {
    renderForm()
    await pickBoth()
    expect(cashFlow('LEAPS purchase cost')).toBe('LEAPS purchase cost$2,130.00')
    expect(cashFlow('Short-call credit')).toBe('Short-call credit$240.00')
    expect(cashFlow('Fees')).toBe('Fees$0.00')
  })

  it('footers Initial net debit $1,890.00 with Back and Record PMCC', async () => {
    renderForm()
    await pickBoth()
    expect(screen.getByTestId('pmcc-initial-net-debit')).toHaveTextContent('$1,890.00')
    expect(button('Back')).toBeEnabled()
    expect(recordButton()).toHaveTextContent('Record PMCC')
    expect(screen.getByText('Uses your actual fills. No order is placed.')).toBeInTheDocument()
  })
})

describe('PmccEntryForm — correcting a fill', () => {
  it('reprices the LEAPS cost and the debit from the corrected fill', async () => {
    renderForm()
    await pickBoth()
    await type('#long-fill', '21.45')
    expect(cashFlow('LEAPS purchase cost')).toBe('LEAPS purchase cost$2,145.00')
    expect(screen.getByTestId('pmcc-initial-net-debit')).toHaveTextContent('$1,905.00')
  })

  it('records the corrected fill, not the mid', async () => {
    renderForm()
    await pickBoth()
    await type('#long-fill', '21.45')
    await record()
    await waitFor(() => expect(mocks.mutate).toHaveBeenCalledTimes(1))
    expect(mocks.mutate.mock.calls[0][0].long.fillPrice).toBe(21.45)
  })

  it('adds edited fees to the debit', async () => {
    renderForm()
    await pickBoth()
    await userEvent.click(button('Edit'))
    await type('#short-fees', '0.65')
    await userEvent.click(button('Done'))
    expect(screen.getByText('Filled today · $0.65 fees')).toBeInTheDocument()
    expect(screen.getByTestId('pmcc-initial-net-debit')).toHaveTextContent('$1,890.65')
  })
})

describe('PmccEntryForm — moving between steps', () => {
  it('jumping back to "1 · LEAPS" shows the picked expiration and row', async () => {
    renderForm()
    await pickBoth()
    await userEvent.click(tabs()[0])
    expect(button(SEP_CHIP)).toHaveAttribute('aria-pressed', 'true')
    expect(button(SEP_90_ROW)).toHaveAttribute('aria-pressed', 'true')
  })

  it('a re-pick takes the new mid as the fill and keeps the short call', async () => {
    renderForm()
    await pickBoth()
    await userEvent.click(tabs()[0])
    await userEvent.click(button(SEP_85_ROW))

    expect(currentTab()).toBe(tabs()[1])
    expect(button(JAN_110_ROW)).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(tabs()[2])
    expect(input('#long-fill')).toHaveValue('24.80')
  })

  it('Back on the short call returns to the LEAPS, and Back on Fills to the short call', async () => {
    renderForm()
    await pickBoth()
    await userEvent.click(button('Back'))
    expect(currentTab()).toBe(tabs()[1])
    await userEvent.click(button('Back'))
    expect(currentTab()).toBe(tabs()[0])
    expect(button('Cancel')).toBeInTheDocument()
  })

  it('Next stays on the short call while its expiration breaks a rule', async () => {
    renderForm()
    await pickLeaps()
    await userEvent.click(button(MANUAL_LINK))
    await type('#short-strike', '110')
    await type('#short-expiration', '2027-09-17')
    await userEvent.click(button('Next'))

    expect(await screen.findByText(SHORT_BEFORE_LEAPS)).toBeInTheDocument()
    expect(currentTab()).toBe(tabs()[1])
  })

  it('Next moves on once the step’s leg is set', async () => {
    renderForm()
    await pickBoth()
    await userEvent.click(tabs()[0])
    await userEvent.click(button('Next'))
    expect(currentTab()).toBe(tabs()[1])
    await userEvent.click(button('Next'))
    expect(currentTab()).toBe(tabs()[2])
  })
})

describe('PmccEntryForm — reaching Fills', () => {
  it('disables "3 · Fills" while only the LEAPS is picked', async () => {
    renderForm()
    await pickLeaps()
    expect(tabs()[2]).toBeDisabled()
    expect(tabs()[1]).toBeEnabled()
  })

  it('enables the short call’s Next once a short call is entered by hand', async () => {
    renderForm()
    await pickLeaps()
    expect(button('Next')).toBeDisabled()

    await userEvent.click(button(MANUAL_LINK))
    await type('#short-strike', '110')
    await type('#short-expiration', '2027-01-15')

    expect(button('Next')).toBeEnabled()
  })
})

describe('PmccEntryForm — a LEAPS entered by hand', () => {
  it('"Not listed?" replaces the ladder with Strike and Expiration', async () => {
    renderForm()
    await userEvent.click(button(MANUAL_LINK))
    expect(screen.getByLabelText('Strike')).toHaveAttribute('id', 'long-strike')
    expect(screen.getByLabelText('Expiration')).toHaveAttribute('id', 'long-expiration')
    expect(screen.queryByRole('group', { name: 'LEAPS call expiration' })).not.toBeInTheDocument()
  })

  it('enables Next once both are entered, and leaves the fill empty', async () => {
    renderForm()
    await userEvent.click(button(MANUAL_LINK))
    await type('#long-strike', '90')
    expect(button('Next')).toBeDisabled()
    await type('#long-expiration', '2027-09-17')
    expect(button('Next')).toBeEnabled()

    await userEvent.click(button('Next'))
    await userEvent.click(button(JAN_110_ROW))
    expect(input('#long-fill')).toHaveValue('')
    expect(input('#short-fill')).toHaveValue('2.40')
  })

  it('keeps hand entry when the trader leaves the step and comes back', async () => {
    renderForm()
    await userEvent.click(button(MANUAL_LINK))
    await type('#long-strike', '90')
    await type('#long-expiration', '2027-09-17')
    await userEvent.click(button('Next'))
    await userEvent.click(tabs()[0])
    expect(screen.getByLabelText('Strike')).toHaveValue('90')
  })

  it('"Pick from the chain" brings the ladder back', async () => {
    renderForm()
    await userEvent.click(button(MANUAL_LINK))
    await userEvent.click(button('Pick from the chain'))
    expect(screen.getByRole('group', { name: 'LEAPS call expiration' })).toBeInTheDocument()
    expect(screen.queryByLabelText('Strike')).not.toBeInTheDocument()
  })
})

describe('PmccEntryForm — errors send the trader to their step', () => {
  async function shortExpiringWithTheLeaps(): Promise<void> {
    await type('#pmcc-contracts', '1')
    await pickLeaps()
    await userEvent.click(button(MANUAL_LINK))
    await type('#short-strike', '110')
    await type('#short-expiration', '2027-09-17')
    await userEvent.click(tabs()[2])
    await type('#short-fill', '2.40')
  }

  it('returns to "2 · Short call", marked with an error, when Record PMCC breaks rule 10', async () => {
    renderForm()
    await shortExpiringWithTheLeaps()
    await record()

    await waitFor(() => expect(currentTab()).toBe(tabs()[1]))
    expect(tabs()[1]).toHaveAccessibleName("2 · Short call · Sep 17 '27 $110, has an error")
    expect(mocks.mutate).not.toHaveBeenCalled()
  })

  it('shows the rule on the short call’s Expiration and focuses it', async () => {
    renderForm()
    await shortExpiringWithTheLeaps()
    await record()

    const field = await waitFor(() => {
      const el = input('#short-expiration').parentElement
      expect(el).toHaveTextContent(SHORT_BEFORE_LEAPS)
      return el
    })
    expect(field).toContainElement(input('#short-expiration'))
    await waitFor(() => expect(input('#short-expiration')).toHaveFocus())
  })

  it('names a missing LEAPS fill beside it on Fills, focuses it and records nothing', async () => {
    renderForm()
    await pickBoth()
    await userEvent.clear(input('#long-fill'))
    await record()

    const alert = await within(legGroup('Buy LEAPS call')).findByRole('alert')
    expect(alert).toHaveTextContent('Enter the actual LEAPS fill price.')
    expect(currentTab()).toBe(tabs()[2])
    await waitFor(() => expect(input('#long-fill')).toHaveFocus())
    expect(mocks.mutate).not.toHaveBeenCalled()
  })

  it('lands an IPC short.expiration rejection on "2 · Short call"', async () => {
    rejectWith([
      { field: 'short.expiration', code: 'short_not_before_long', message: SHORT_BEFORE_LEAPS }
    ])
    renderForm()
    await pickBoth()
    await record()

    await waitFor(() => expect(currentTab()).toBe(tabs()[1]))
    // The short call was picked from the ladder: the rule shows above it, no hand entry needed.
    expect(screen.getByRole('group', { name: 'Short call strikes' })).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent(SHORT_BEFORE_LEAPS)
  })

  it('keeps an IPC __pair__ rejection on Fills, above the cash flows', async () => {
    rejectWith([{ field: '__pair__', code: 'not_net_debit', message: PAIR_ERROR }])
    renderForm()
    await pickBoth()
    await record()

    const alert = await screen.findByText(PAIR_ERROR)
    expect(currentTab()).toBe(tabs()[2])
    expect(
      alert.compareDocumentPosition(screen.getByText('Opening cash flows')) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
  })

  /** A LEAPS entered by hand at $120 under Sep 17 '27, then the $110 short picked from the ladder. */
  async function shortPickedBelowTheLeaps(): Promise<void> {
    await type('#pmcc-contracts', '1')
    await userEvent.click(button(MANUAL_LINK))
    await type('#long-strike', '120')
    await type('#long-expiration', '2027-09-17')
    await userEvent.click(button('Next'))
    await userEvent.click(button(JAN_110_ROW))
  }

  it('shows a rule broken by a ladder pick on its step, above the ladder, and focuses it', async () => {
    renderForm()
    await shortPickedBelowTheLeaps()
    await record()

    await waitFor(() => expect(currentTab()).toBe(tabs()[1]))
    expect(button(JAN_110_ROW)).toHaveAttribute('aria-pressed', 'true')
    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent(STRIKE_ABOVE_LEAPS)
    await waitFor(() => expect(alert).toHaveFocus())
    expect(mocks.mutate).not.toHaveBeenCalled()
  })

  it('focuses the rule once: coming back to the step later leaves focus on the tab', async () => {
    renderForm()
    await shortPickedBelowTheLeaps()
    await record()
    const alert = await screen.findByRole('alert')
    await waitFor(() => expect(alert).toHaveFocus())

    await userEvent.click(tabs()[0])
    await userEvent.click(tabs()[1])

    expect(screen.getByRole('alert')).toHaveTextContent(STRIKE_ABOVE_LEAPS)
    expect(tabs()[1]).toHaveFocus()
  })

  it('clears the short call’s rule once a re-picked LEAPS settles it', async () => {
    renderForm()
    await shortPickedBelowTheLeaps()
    await record()
    await waitFor(() => expect(currentTab()).toBe(tabs()[1]))

    await userEvent.click(tabs()[0])
    await userEvent.click(button('Pick from the chain'))
    await pickLeaps()

    expect(currentTab()).toBe(tabs()[1])
    await waitFor(() => expect(screen.queryByText(STRIKE_ABOVE_LEAPS)).not.toBeInTheDocument())
    expect(tabs()[1]).toHaveAccessibleName("2 · Short call · Jan 15 '27 $110")
  })

  it('keeps a boundary-only IPC rejection (short.instrumentType) on Fills, in the pair slot', async () => {
    rejectWith([
      {
        field: 'short.instrumentType',
        code: 'not_a_call',
        message: 'PMCC entry requires two call options.'
      }
    ])
    renderForm()
    await pickBoth()
    await record()

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'PMCC entry requires two call options.'
    )
    expect(currentTab()).toBe(tabs()[2])
  })

  it('opens the fees and fill dates on an invalid fee', async () => {
    renderForm()
    await pickBoth()
    await userEvent.click(button('Edit'))
    await type('#long-fees', '-1')
    await record()

    expect(await screen.findByText('Fees cannot be negative.')).toBeInTheDocument()
    expect(screen.getByLabelText('LEAPS fees')).toHaveValue('-1')
    expect(currentTab()).toBe(tabs()[2])
    expect(mocks.mutate).not.toHaveBeenCalled()
  })

  it('explains a net-credit entry on blur, and again on Record PMCC without recording it', async () => {
    renderForm()
    await pickBoth()
    await type('#short-fill', '30.00')
    await userEvent.tab()
    expect(await screen.findByText(PAIR_ERROR)).toHaveAttribute('role', 'alert')

    await record()
    expect(await screen.findByText(PAIR_ERROR)).toHaveAttribute('role', 'alert')
    expect(mocks.mutate).not.toHaveBeenCalled()
  })

  it('shows an IPC long.contracts rejection on Contracts per leg', async () => {
    rejectWith([
      {
        field: 'long.contracts',
        code: 'must_be_positive_integer',
        message: 'Contracts must be a positive whole number.'
      }
    ])
    renderForm()
    await pickBoth()
    await record()
    const field = screen.getByLabelText('Contracts per leg').parentElement
    if (!field) throw new Error('missing contracts field')
    expect(await within(field).findByRole('alert')).toHaveTextContent(
      'Contracts must be a positive whole number.'
    )
  })
})

describe('PmccEntryForm — changing the ticker', () => {
  it('returns to "1 · LEAPS" with both legs unset', async () => {
    renderForm()
    await pickBoth()
    await type('#pmcc-ticker', 'ABC')
    expect(currentTab()).toBe(tabs()[0])
    expect(tabs().map((t) => t.textContent)).toEqual(['1 · LEAPS', '2 · Short call', '3 · Fills'])
    expect(tabs()[1]).toBeDisabled()
  })

  it('clears the save alert', async () => {
    rejectWith([{ field: '__root__', code: 'internal_error', message: 'SQLITE_READONLY' }])
    renderForm()
    await pickBoth()
    await record()
    await screen.findByTestId('pmcc-save-error')

    await type('#pmcc-ticker', 'ABC')
    expect(screen.queryByTestId('pmcc-save-error')).not.toBeInTheDocument()
    // Positive control: the form is still on screen, back on the LEAPS step.
    expect(currentTab()).toBe(tabs()[0])
  })

  it('keeps a fee’s error, since the fee itself is kept', async () => {
    renderForm()
    await pickBoth()
    await userEvent.click(button('Edit'))
    await type('#long-fees', '-1')
    await record()
    expect(await screen.findByText('Fees cannot be negative.')).toBeInTheDocument()

    await type('#pmcc-ticker', 'XYZ')
    await screen.findByRole('button', { name: SEP_CHIP })
    await pickLeaps()
    await userEvent.click(button(JAN_110_ROW))
    expect(screen.getByLabelText('LEAPS fees')).toHaveValue('-1')
    expect(screen.getByText('Fees cannot be negative.')).toBeInTheDocument()
  })

  it('keeps the fees but not the fills', async () => {
    renderForm()
    await pickBoth()
    await userEvent.click(button('Edit'))
    await type('#long-fees', '1.00')
    await type('#pmcc-ticker', 'XYZ')

    // The new ticker's chain is requested once the typed ticker settles.
    await screen.findByRole('button', { name: SEP_CHIP })
    await pickLeaps()
    await userEvent.click(button(MANUAL_LINK))
    await type('#short-strike', '110')
    await type('#short-expiration', '2027-01-15')
    await userEvent.click(button('Next'))
    expect(input('#short-fill')).toHaveValue('')
    expect(screen.getByText('Filled today · $1.00 fees')).toBeInTheDocument()
  })
})

describe('PmccEntryForm — recording', () => {
  it('submits the picks as the contract example payload', async () => {
    renderForm()
    await pickBoth()
    await record()
    await waitFor(() => expect(mocks.mutate).toHaveBeenCalledTimes(1))
    expect(mocks.mutate.mock.calls[0][0]).toEqual(EXPECTED_PAYLOAD)
  })

  it('reports a recorded PMCC to onRecorded', async () => {
    mocks.mutate.mockImplementation((_payload, options) =>
      options.onSuccess({ position: { id: 'pos-1', ticker: 'XYZ' } })
    )
    const { onRecorded } = renderForm()
    await pickBoth()
    await record()
    await waitFor(() => expect(onRecorded).toHaveBeenCalledWith({ id: 'pos-1', ticker: 'XYZ' }))
  })

  it('reads "Recording…" and stays disabled while the save is pending', async () => {
    mocks.isPending = true
    renderForm()
    await pickBoth()
    expect(recordButton()).toHaveTextContent('Recording…')
    expect(recordButton()).toBeDisabled()
  })

  it('disables the step tabs while the save is pending', async () => {
    mocks.isPending = true
    renderForm()
    await pickBoth()
    expect(tabs().map((t) => (t as HTMLButtonElement).disabled)).toEqual([true, true, true])
  })

  it('reports the pending state to its host', () => {
    mocks.isPending = true
    const onPendingChange = vi.fn()
    renderForm({ onPendingChange })
    expect(onPendingChange).toHaveBeenLastCalledWith(true)
  })

  it('records once however quickly Record PMCC is clicked again', async () => {
    renderForm()
    await pickBoth()
    await userEvent.dblClick(recordButton())
    await waitFor(() => expect(mocks.mutate).toHaveBeenCalled())
    await userEvent.click(recordButton())
    await act(async () => {})
    expect(mocks.mutate).toHaveBeenCalledTimes(1)
  })

  it('recovers from an internal error with entries preserved and Record PMCC available', async () => {
    rejectWith([{ field: '__root__', code: 'internal_error', message: 'SQLITE_READONLY' }])
    renderForm()
    await pickBoth()
    await record()
    const alert = await screen.findByTestId('pmcc-save-error')
    expect(alert).toHaveTextContent('Could not record PMCC. Your entries are preserved. Try again.')
    expect(currentTab()).toBe(tabs()[2])
    expect(input('#pmcc-ticker')).toHaveValue('XYZ')
    expect(input('#long-fill')).toHaveValue('21.30')
    expect(input('#short-fill')).toHaveValue('2.40')
    expect(recordButton()).toBeEnabled()
  })

  it.each([
    ['a non-400 error without detail', { status: 500, body: { message: 'boom' } }],
    ['a 400 with an empty detail list', { status: 400, body: { detail: [] } }]
  ])('shows the save alert for %s with entries preserved', async (_, error) => {
    mocks.mutate.mockImplementation((_payload, options) => options.onError(error))
    renderForm()
    await pickBoth()
    await record()
    expect(await screen.findByTestId('pmcc-save-error')).toHaveTextContent(
      'Could not record PMCC. Your entries are preserved. Try again.'
    )
    expect(input('#long-fill')).toHaveValue('21.30')
  })
})

describe('PmccEntryForm — market data', () => {
  it('shows no chain notice on a fresh form with no ticker', () => {
    renderForm({ defaultTicker: undefined })
    expect(button(MANUAL_LINK)).toBeInTheDocument()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('requests both legs’ chains while active', () => {
    renderForm()
    expect(mockUseCallChain).toHaveBeenCalledWith(
      expect.objectContaining({ preset: LEAPS_PRESET, enabled: true })
    )
    expect(mockUseCallChain).toHaveBeenCalledWith(
      expect.objectContaining({ preset: SHORT_PRESET, enabled: true })
    )
    expect(mockUseCallChain).not.toHaveBeenCalledWith(expect.objectContaining({ enabled: false }))
  })

  it('disables both legs’ chain requests while inactive', () => {
    renderForm({ active: false })
    expect(mockUseCallChain).toHaveBeenCalledWith(
      expect.objectContaining({ preset: LEAPS_PRESET, enabled: false })
    )
    expect(mockUseCallChain).toHaveBeenCalledWith(
      expect.objectContaining({ preset: SHORT_PRESET, enabled: false })
    )
    expect(mockUseCallChain).not.toHaveBeenCalledWith(expect.objectContaining({ enabled: true }))
  })
})

describe('PmccEntryForm — shared fields handle', () => {
  it('exposes ticker and contracts through sharedRef', async () => {
    const sharedRef: React.RefObject<SharedFieldsHandle | null> = { current: null }
    renderForm({ sharedRef })
    await type('#pmcc-contracts', '2')
    expect(sharedRef.current?.getShared()).toEqual({ ticker: 'XYZ', contracts: '2' })
  })

  it('accepts ticker and contracts through sharedRef', () => {
    const sharedRef: React.RefObject<SharedFieldsHandle | null> = { current: null }
    renderForm({ sharedRef, defaultTicker: undefined })
    act(() => sharedRef.current?.setShared({ ticker: 'XYZ', contracts: '2' }))
    expect(input('#pmcc-ticker')).toHaveValue('XYZ')
    expect(input('#pmcc-contracts')).toHaveValue('2')
  })

  it('a different ticker through sharedRef returns to "1 · LEAPS" with both legs unset', async () => {
    const sharedRef: React.RefObject<SharedFieldsHandle | null> = { current: null }
    renderForm({ sharedRef })
    await pickBoth()
    act(() => sharedRef.current?.setShared({ ticker: 'ABC', contracts: '1' }))
    expect(currentTab()).toBe(tabs()[0])
    expect(tabs()[2]).toBeDisabled()
  })

  it('the same ticker through sharedRef keeps the step and the picks', async () => {
    const sharedRef: React.RefObject<SharedFieldsHandle | null> = { current: null }
    renderForm({ sharedRef })
    await pickBoth()
    act(() => sharedRef.current?.setShared({ ticker: 'XYZ', contracts: '1' }))
    expect(currentTab()).toBe(tabs()[2])
    expect(input('#long-fill')).toHaveValue('21.30')
  })
})

describe('PmccEntryForm — IV term structure (US-113)', () => {
  type QuoteOverride = Partial<OptionChainQuote>

  /** The § 6 chain with per-contract overrides; `shortStatus` replaces the short leg's request. */
  function quoteChain({
    long = {},
    short = {},
    shortStatus = 'success'
  }: {
    long?: QuoteOverride
    short?: QuoteOverride
    shortStatus?: 'success' | 'error'
  }): void {
    // Built once, so a re-render sees the same quote objects (the held-quote hook keys on them).
    const quotes = STEPS_CHAIN.map((q) =>
      q.contractId === SEP_90.contractId
        ? { ...q, ...long }
        : q.contractId === JAN_110.contractId
          ? { ...q, ...short }
          : q
    )
    const failed: UseCallChainResult = {
      status: 'error',
      contracts: [],
      error: { status: 503, body: null }
    }
    mockUseCallChain.mockImplementation((args) =>
      args.preset === SHORT_PRESET && shortStatus === 'error' ? failed : chainFor(args, quotes)
    )
  }

  const ivBlock = (): HTMLElement => screen.getByRole('region', { name: 'IV term structure' })
  const FRONT_RICH = {
    long: { impliedVolatility: '0.2800' },
    short: { impliedVolatility: '0.3400' }
  }

  it('reads BACKWARDATION · FRONT RICH on Fills, between the fees line and the cash flows', async () => {
    quoteChain(FRONT_RICH)
    renderForm()
    await pickBoth()

    const block = ivBlock()
    expect(within(block).getByText('BACKWARDATION · FRONT RICH')).toBeInTheDocument()
    expect(within(block).getAllByText('quoted 09:42 ET')).toHaveLength(2)
    const fees = screen.getByText('Filled today · $0.00 fees')
    const cashFlows = screen.getByText('Opening cash flows')
    expect(fees.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(block.compareDocumentPosition(cashFlows) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('shows no block on the LEAPS or short-call steps', async () => {
    quoteChain(FRONT_RICH)
    renderForm()
    expect(screen.getByRole('group', { name: 'LEAPS call strikes' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'IV term structure' })).not.toBeInTheDocument()

    await pickLeaps()
    expect(screen.getByRole('group', { name: 'Short call strikes' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'IV term structure' })).not.toBeInTheDocument()
  })

  it('reads n/a for a short call entered by hand', async () => {
    quoteChain(FRONT_RICH)
    renderForm()
    await pickLeaps()
    await userEvent.click(button(MANUAL_LINK))
    await type('#short-strike', '110')
    await type('#short-expiration', '2027-01-15')
    await userEvent.click(button('Next'))

    expect(
      within(ivBlock()).getByText("manual entry — no quote to read the short call's IV")
    ).toBeInTheDocument()
    expect(within(ivBlock()).getByText('n/a')).toBeInTheDocument()
  })

  it("reads Stale · — when the short call's quote is 6 minutes old, as its picker would", async () => {
    quoteChain({ ...FRONT_RICH, short: { ...FRONT_RICH.short, timestamp: '2026-12-05T14:39:00Z' } })
    renderForm()
    await pickBoth()

    expect(within(ivBlock()).getByText('Stale · —')).toBeInTheDocument()
    expect(within(ivBlock()).queryByText(/BACKWARDATION/)).not.toBeInTheDocument()
  })

  it('reads Quotes unavailable · — once the short chain fails, keeping the held 34.0% muted', async () => {
    quoteChain(FRONT_RICH)
    renderForm()
    await pickBoth()

    quoteChain({ ...FRONT_RICH, shortStatus: 'error' })
    await type('#long-fill', '25.00')

    const block = ivBlock()
    expect(within(block).getByText('Quotes unavailable · —')).toBeInTheDocument()
    expect(within(block).getByText('34.0%')).toHaveClass('text-wb-text-muted')
  })

  it('a refreshed quote re-reads FLAT · FLAT and leaves the typed fills alone', async () => {
    quoteChain(FRONT_RICH)
    renderForm()
    await pickBoth()
    await type('#long-fill', '25.00')

    quoteChain({ ...FRONT_RICH, short: { impliedVolatility: '0.2900' } })
    await type('#short-fill', '2.00')

    const block = ivBlock()
    expect(within(block).getByText('FLAT · FLAT')).toBeInTheDocument()
    expect(within(block).getByText('+1.0 pt')).toBeInTheDocument()
    expect(within(block).getByText('1.04')).toBeInTheDocument()
    expect(input('#long-fill')).toHaveValue('25.00')
    expect(input('#short-fill')).toHaveValue('2.00')
  })

  it('records the same payload whatever the read: CONTANGO · FRONT THIN sends the example entry', async () => {
    quoteChain({ long: { impliedVolatility: '0.3400' }, short: { impliedVolatility: '0.2800' } })
    renderForm()
    await pickBoth()
    expect(within(ivBlock()).getByText('CONTANGO · FRONT THIN')).toBeInTheDocument()

    await record()
    await waitFor(() => expect(mocks.mutate).toHaveBeenCalledTimes(1))
    expect(mocks.mutate.mock.calls[0][0]).toEqual(EXPECTED_PAYLOAD)
  })
})
