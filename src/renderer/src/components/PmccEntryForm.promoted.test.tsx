// [US-122] The PMCC entry form opened from a promoted screener diagonal: OPT-28's Background,
// valued Fri 2026-09-18, with XLF's $42.00 LEAPS (Jan 21 '28) and $53.00 short (Oct 23 '26). The
// chain, the one-shot re-quote and the market status are mocked at their hooks; the banner's
// state machine and copy run for real.
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OptionChainQuote } from '../api/market-data'
import { useCallChain, type UseCallChainResult } from '../hooks/useCallChain'
import { useMarketStatusDisplay } from '../hooks/useMarketStatusDisplay'
import { usePromotedSnapshots } from '../hooks/usePromotedQuote'
import { filterCallChain } from '../lib/pmcc-entry'
import type { PmccPromotedCandidate } from '../lib/pmcc-promote'
import type { PromotedLegQuote } from '../lib/promote'
import { PmccEntryForm } from './PmccEntryForm'

const mocks = vi.hoisted(() => ({ mutate: vi.fn() }))

vi.mock('../hooks/useCallChain')
vi.mock('../hooks/useMarketStatusDisplay')
vi.mock('../hooks/usePromotedQuote')
vi.mock('../hooks/useUnderlyingPrice', () => ({ useUnderlyingPrice: () => '51.20' }))
vi.mock('../hooks/useCreatePmccPosition', () => ({
  useCreatePmccPosition: () => ({ mutate: mocks.mutate, isPending: false })
}))

const TODAY = '2026-09-18'
const NOTE = 'Core financials ETF — run a PMCC while IVR stays under 50'

const LEAPS_ID = 'XLF280121C00042000'
const SHORT_ID = 'XLF261023C00053000'

function call(
  contractId: string,
  strike: string,
  expiration: string,
  delta: string,
  [bid, ask, mid]: [string, string, string]
): OptionChainQuote {
  return {
    contractId,
    strike,
    expiration,
    contractType: 'call',
    bid,
    ask,
    mid,
    lastTrade: mid,
    openInterest: 500,
    volume: 50,
    greeks: { delta, gamma: '0.0100', theta: '-0.0100', vega: '0.1000' },
    timestamp: '2026-09-18T14:42:15Z'
  }
}

const XLF_42 = call(LEAPS_ID, '42.0000', '2028-01-21', '0.8100', ['10.15', '10.45', '10.30'])
const XLF_53 = call(SHORT_ID, '53.0000', '2026-10-23', '0.2900', ['0.62', '0.66', '0.64'])
const XLF_54 = call('XLF261023C00054000', '54.0000', '2026-10-23', '0.2600', [
  '0.46',
  '0.50',
  '0.48'
])
const XLF_CHAIN = [XLF_42, XLF_53, XLF_54]

const XLF: PmccPromotedCandidate = {
  ticker: 'XLF',
  long: { strike: '42', expiration: '2028-01-21', mark: '10.30' },
  short: { strike: '53', expiration: '2026-10-23', mark: '0.64' },
  quotedAt: '2026-09-18T10:42:15-04:00',
  thesis: NOTE
}

const FRESH_AT = '2026-09-18T10:58:40-04:00'
const MATCH = 'Fresh quotes LEAPS $10.30 · short $0.64 — no material move from the promoted marks.'

const mockUseCallChain = vi.mocked(useCallChain)
const mockUsePromotedSnapshots = vi.mocked(usePromotedSnapshots)
const mockUseMarketStatusDisplay = vi.mocked(useMarketStatusDisplay)

function chainFor({
  ticker,
  preset,
  selectedContractId
}: Parameters<typeof useCallChain>[0]): UseCallChainResult {
  if (ticker !== 'XLF') return { status: 'idle', contracts: [], error: null }
  return {
    status: 'success',
    contracts: filterCallChain(XLF_CHAIN, preset, {
      underlying: ticker,
      keepContractId: selectedContractId
    }),
    error: null
  }
}

function setSnapshots(long: PromotedLegQuote, short: PromotedLegQuote): void {
  mockUsePromotedSnapshots.mockReturnValue({ long, short })
}

/** `null` renders the plain form. */
function renderForm(promoted: PmccPromotedCandidate | null = XLF): void {
  render(
    <PmccEntryForm
      onRecorded={vi.fn()}
      onCancel={vi.fn()}
      today={TODAY}
      defaultTicker={promoted ? undefined : 'XLF'}
      promoted={promoted ?? undefined}
    />
  )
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
const legGroup = (name: 'Buy LEAPS call' | 'Sell short call'): HTMLElement =>
  screen.getByRole('group', { name })
const cashFlow = (label: string): string | null | undefined =>
  screen.getByText(label).parentElement?.textContent
const banner = (): HTMLElement => screen.getByTestId('promote-banner')

async function type(selector: string, value: string): Promise<void> {
  await userEvent.clear(input(selector))
  await userEvent.type(input(selector), value)
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-09-18T14:45:00Z'))
  mocks.mutate.mockReset()
  mockUsePromotedSnapshots.mockClear()
  mockUseMarketStatusDisplay.mockClear()
  mockUseCallChain.mockImplementation((args) => chainFor(args))
  setSnapshots({ mark: '10.30', timestamp: FRESH_AT }, { mark: '0.64', timestamp: FRESH_AT })
  mockUseMarketStatusDisplay.mockReturnValue({
    settingsQuery: {} as ReturnType<typeof useMarketStatusDisplay>['settingsQuery'],
    hasMarketData: true,
    statusQuery: {} as ReturnType<typeof useMarketStatusDisplay>['statusQuery'],
    display: 'LIVE'
  })
})

afterEach(() => {
  vi.useRealTimers()
  mockUseCallChain.mockReset()
})

describe('PmccEntryForm — promoted from the screener', () => {
  it('opens on "3 · Fills" with both legs set from the diagonal', () => {
    renderForm()
    expect(currentTab()).toBe(tabs()[2])
    expect(tabs()[0]).toHaveTextContent("1 · LEAPSJan 21 '28 $42")
    expect(tabs()[1]).toHaveTextContent("2 · Short callOct 23 '26 $53")
    expect(input('#pmcc-ticker')).toHaveValue('XLF')
    expect(input('#pmcc-contracts')).toHaveValue('1')
  })

  it('reads both Fills rows with the promoted marks as editable fills', () => {
    renderForm()
    const long = legGroup('Buy LEAPS call')
    expect(within(long).getByText("Jan 21 '28 $42 call")).toBeInTheDocument()
    expect(within(long).getByText('mid 10.30 · Δ 0.81')).toBeInTheDocument()
    expect(within(long).getByLabelText('Bought at / share')).toHaveValue('10.30')
    expect(within(long).getByText('from screener — editable')).toBeInTheDocument()

    const short = legGroup('Sell short call')
    expect(within(short).getByText("Oct 23 '26 $53 call")).toBeInTheDocument()
    expect(within(short).getByText('mid 0.64 · Δ 0.29')).toBeInTheDocument()
    expect(within(short).getByLabelText('Sold at / share')).toHaveValue('0.64')
    expect(within(short).getByText('from screener — editable')).toBeInTheDocument()
  })

  it('keeps US-129’s fees and fill dates and opens the thesis from the note', () => {
    renderForm()
    expect(screen.getByText('Filled today · $0.00 fees')).toBeInTheDocument()
    expect(screen.getByText('Advanced · Thesis and notes').closest('details')).toHaveAttribute(
      'open'
    )
    expect(input('#pmcc-thesis')).toHaveValue(NOTE)
  })

  it('shows the promoted strip and the match banner', () => {
    renderForm()
    expect(screen.getByTestId('promote-provenance')).toHaveTextContent(
      '⊞ Promoted from Screener · PMCCQuoted 10:58:40'
    )
    expect(banner()).toHaveTextContent(MATCH)
  })

  it('computes the opening cash flows from the pre-filled fills', () => {
    renderForm()
    expect(cashFlow('LEAPS purchase cost')).toContain('$1,030.00')
    expect(cashFlow('Short-call credit')).toContain('$64.00')
    expect(screen.getByTestId('pmcc-initial-net-debit')).toHaveTextContent('$966.00')
    expect(screen.getByText(/Strike width \/ share/)).toHaveTextContent('$11.00')
    expect(screen.getByText(/Debit \/ strike width, before fees/)).toHaveTextContent('87.82%')
  })

  it('opens the LEAPS step on the promoted expiration with the $42.00 row selected', async () => {
    renderForm()
    await userEvent.click(tabs()[0])
    expect(button("Jan 21 '28 · 490 DTE")).toHaveAttribute('aria-pressed', 'true')
    expect(button("Jan 21 '28 · $42.00 · Δ 0.81 · mid 10.30")).toHaveAttribute(
      'aria-pressed',
      'true'
    )
  })

  it('opens the short step on the promoted expiration with the $53.00 row selected', async () => {
    renderForm()
    await userEvent.click(tabs()[1])
    expect(button("Oct 23 '26 · 35 DTE")).toHaveAttribute('aria-pressed', 'true')
    expect(button("Oct 23 '26 · $53.00 · Δ 0.29 · mid 0.64")).toHaveAttribute(
      'aria-pressed',
      'true'
    )
  })

  it('recomputes and announces an edited fill', async () => {
    renderForm()
    await type('#long-fill', '10.40')
    expect(cashFlow('LEAPS purchase cost')).toContain('$1,040.00')
    expect(screen.getByTestId('pmcc-initial-net-debit')).toHaveTextContent('$976.00')
    expect(screen.getByText(/Debit \/ strike width, before fees/)).toHaveTextContent('88.73%')
    expect(banner()).toHaveTextContent(
      'Recording your entered prices, not the screener snapshot (LEAPS $10.40 vs $10.30).'
    )
  })

  it('drops the promoted mark of a replaced contract', async () => {
    renderForm()
    await userEvent.click(tabs()[1])
    await userEvent.click(button("Oct 23 '26 · $54.00 · Δ 0.26 · mid 0.48"))

    expect(currentTab()).toBe(tabs()[2])
    const short = legGroup('Sell short call')
    expect(within(short).getByText("Oct 23 '26 $54 call")).toBeInTheDocument()
    expect(within(short).getByLabelText('Sold at / share')).toHaveValue('0.48')
    expect(within(short).queryByText('from screener — editable')).toBeNull()
    expect(banner()).toHaveTextContent(
      'Fresh quotes LEAPS $10.30 — no material move from the promoted marks.'
    )
  })

  it('keeps a re-picked promoted contract promoted, announcing its new fill', async () => {
    setSnapshots({ mark: '10.30', timestamp: FRESH_AT }, { mark: '0.64', timestamp: FRESH_AT })
    renderForm()
    await type('#short-fill', '0.60')
    await userEvent.click(tabs()[1])
    await userEvent.click(button("Oct 23 '26 · $53.00 · Δ 0.29 · mid 0.64"))

    expect(input('#short-fill')).toHaveValue('0.64')
    expect(
      within(legGroup('Sell short call')).getByText('from screener — editable')
    ).toBeInTheDocument()
    expect(banner()).toHaveTextContent(MATCH)
  })

  it('drops the promoted mark of a leg entered by hand', async () => {
    renderForm()
    await userEvent.click(tabs()[0])
    await userEvent.click(button('Not listed? Enter strike and expiration'))
    await userEvent.click(tabs()[2])

    expect(within(legGroup('Buy LEAPS call')).queryByText('from screener — editable')).toBeNull()
    expect(banner()).toHaveTextContent(
      'Fresh quotes short $0.64 — no material move from the promoted marks.'
    )
  })

  it('starts over on "1 · LEAPS" with no strip or banner when the ticker changes', async () => {
    renderForm()
    expect(screen.getByTestId('promote-provenance')).toBeInTheDocument()
    await type('#pmcc-ticker', 'XLE')
    expect(currentTab()).toBe(tabs()[0])
    expect(screen.queryByTestId('promote-banner')).toBeNull()
    expect(screen.queryByTestId('promote-provenance')).toBeNull()
  })

  it('keeps the strip while one leg is still promoted and hides it once both are replaced', async () => {
    renderForm()
    await userEvent.click(tabs()[1])
    await userEvent.click(button("Oct 23 '26 · $54.00 · Δ 0.26 · mid 0.48"))
    expect(screen.getByTestId('promote-provenance')).toBeInTheDocument()

    await userEvent.click(tabs()[0])
    await userEvent.click(button('Not listed? Enter strike and expiration'))
    expect(screen.queryByTestId('promote-provenance')).toBeNull()
  })

  it('still requires a LEAPS fill', async () => {
    renderForm()
    await userEvent.clear(input('#long-fill'))
    await userEvent.click(screen.getByTestId('record-pmcc'))

    expect(await screen.findByText('Enter the actual LEAPS fill price.')).toBeInTheDocument()
    expect(mocks.mutate).not.toHaveBeenCalled()
  })

  it('records the promoted fills, one contract and the thesis', async () => {
    renderForm()
    await userEvent.click(screen.getByTestId('record-pmcc'))

    await waitFor(() => expect(mocks.mutate).toHaveBeenCalledTimes(1))
    expect(mocks.mutate.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        ticker: 'XLF',
        long: expect.objectContaining({ strike: 42, contracts: 1, fillPrice: 10.3 }),
        short: expect.objectContaining({ strike: 53, contracts: 1, fillPrice: 0.64 }),
        thesis: NOTE
      })
    )
  })
})

describe('PmccEntryForm — not promoted', () => {
  it('opens on "1 · LEAPS" with no promoted strip or re-quote', () => {
    renderForm(null)
    expect(currentTab()).toBe(tabs()[0])
    expect(screen.getByText('BUY TO OPEN')).toBeInTheDocument()
    expect(screen.queryByTestId('promote-provenance')).toBeNull()
    expect(mockUsePromotedSnapshots).not.toHaveBeenCalled()
    expect(mockUseMarketStatusDisplay).not.toHaveBeenCalled()
  })
})
