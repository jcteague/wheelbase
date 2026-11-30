// [US-119] The Close Short Early sheet: the cards it opens on, the form's defaults, the live Net
// card (a winning and a losing buyback), the AC's invalid rows beside their fields, the payload it
// records through `window.api.closePmccShortEarly`, where a rejected close's errors land, and the
// success view that points at the next cycle.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PmccUnendedCycle } from '../../../main/core/pmcc-cycle'
import { LOSING_CYCLE_NOTE } from '../lib/pmcc-retire-copy'
import { legRecord } from '../test-fixtures/position-records'
import {
  CYCLE_5_CLOSE_RESPONSE,
  CYCLE_5_LOSING,
  RETIRE_PMCC_ID,
  xyzCycle5Open
} from '../test-fixtures/pmcc-retire'
import { ClosePmccShortEarlySheet } from './ClosePmccShortEarlySheet'

vi.mock('@/components/ui/date-picker', () => ({
  DatePicker: ({
    id,
    value,
    onChange,
    'aria-describedby': describedBy
  }: {
    id?: string
    value?: string
    onChange: (value: string) => void
    'aria-describedby'?: string
  }) => (
    <input
      id={id}
      aria-describedby={describedBy}
      value={value ?? ''}
      onChange={(event) => onChange(event.target.value)}
    />
  )
}))

const TODAY = '2027-04-02'
const SAVE_FAILED = 'Could not record the close. Your entries are preserved. Try again.'

/** `atCycle5Open`: the $114 · 2027-04-16 call sold 2027-03-15 at $2.20. */
const CYCLE_5_SHORT = legRecord({
  id: 'leg-short-5',
  positionId: RETIRE_PMCC_ID,
  legRole: 'SHORT_CALL_OPEN',
  action: 'SELL',
  instrumentType: 'CALL',
  strike: '114.0000',
  expiration: '2027-04-16',
  contracts: 1,
  premiumPerContract: '2.2000',
  fillDate: '2027-03-15'
})

/** The $80 · 2027-09-17 LEAPS the short is sold against. */
const CYCLE_5_LEAPS = legRecord({
  id: 'leg-leaps-80',
  positionId: RETIRE_PMCC_ID,
  legRole: 'LEAPS_OPEN',
  action: 'BUY',
  instrumentType: 'CALL',
  strike: '80.0000',
  expiration: '2027-09-17',
  contracts: 1,
  premiumPerContract: '25.0000',
  fillDate: '2026-09-14'
})

const CYCLE_5_LEDGER = { basisPerShare: '16.3500', effectiveShareCost: '96.3500' }

const mockClosePmccShortEarly = vi.fn<typeof window.api.closePmccShortEarly>()
const onClose = vi.fn()
const onSellNextShort = vi.fn()

let cycle5: PmccUnendedCycle

beforeAll(() => {
  cycle5 = xyzCycle5Open()
})

beforeEach(() => {
  onClose.mockReset()
  onSellNextShort.mockReset()
  mockClosePmccShortEarly.mockReset()
  mockClosePmccShortEarly.mockResolvedValue({ ok: true, ...CYCLE_5_CLOSE_RESPONSE })
  Object.assign(window, {
    api: { ...(window.api ?? {}), closePmccShortEarly: mockClosePmccShortEarly }
  })
})

function renderSheet({ cycle = cycle5 }: { cycle?: PmccUnendedCycle | null } = {}): void {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
  })
  render(
    <QueryClientProvider client={queryClient}>
      <ClosePmccShortEarlySheet
        positionId={RETIRE_PMCC_ID}
        ticker="XYZ"
        openShort={CYCLE_5_SHORT}
        leaps={CYCLE_5_LEAPS}
        ledger={CYCLE_5_LEDGER}
        cycle={cycle}
        today={TODAY}
        onClose={onClose}
        onSellNextShort={onSellNextShort}
      />
    </QueryClientProvider>
  )
}

const confirm = (): HTMLElement => screen.getByRole('button', { name: 'Confirm Close' })
const costInput = (): HTMLElement => screen.getByLabelText('Cost to close / share')
const fillDateInput = (): HTMLElement => screen.getByLabelText('Fill date')
const feesInput = (): HTMLElement => screen.getByLabelText('Fees')
const netCard = (): HTMLElement => screen.getByRole('group', { name: 'Net' })

/** The value shown beside `label` in a card's summary row. */
function rowValue(card: HTMLElement, label: string): string | null {
  return within(card).getByText(label).nextElementSibling?.textContent ?? null
}

async function replaceText(input: HTMLElement, text: string): Promise<void> {
  const user = userEvent.setup()
  await user.clear(input)
  if (text !== '') await user.type(input, text)
}

async function submitBuyback(cost = '0.55'): Promise<void> {
  renderSheet()
  await replaceText(costInput(), cost)
  await waitFor(() => expect(confirm()).toBeEnabled())
  await userEvent.click(confirm())
}

describe('ClosePmccShortEarlySheet — what it opens on', () => {
  it('is a dialog named Close Short Early with the eyebrow and the contract as its title', () => {
    renderSheet()
    const dialog = screen.getByRole('dialog', { name: 'Close Short Early' })
    expect(within(dialog).getByText('CLOSE SHORT EARLY')).toBeInTheDocument()
    expect(within(dialog).getByText('XYZ $114.00 call · 2027-04-16')).toBeInTheDocument()
  })

  it('shows the LEAPS that stays open: $80.00 · 2027-09-17 · 168 DTE', () => {
    renderSheet()
    expect(screen.getByText('$80.00 · 2027-09-17 · 168 DTE')).toBeInTheDocument()
  })

  it('shows the current short call: sold 2027-03-15 at $2.20, expires 2027-04-16, 14 DTE', () => {
    renderSheet()
    const card = screen.getByRole('group', { name: 'Current short call' })
    expect(rowValue(card, 'Sold')).toBe('2027-03-15 at $2.20')
    expect(rowValue(card, 'Expires')).toBe('2027-04-16')
    expect(rowValue(card, 'DTE')).toBe('14')
  })

  it('opens with an empty cost, today as the fill date and $0.00 fees', () => {
    renderSheet()
    expect(costInput()).toHaveValue('')
    expect(fillDateInput()).toHaveValue('2027-04-02')
    expect(feesInput()).toHaveValue('0.00')
  })

  it('prefixes the cost to close and the fees with $', () => {
    renderSheet()
    expect(costInput().previousElementSibling).toHaveTextContent('$')
    expect(feesInput().previousElementSibling).toHaveTextContent('$')
  })

  it('shows — in the Net card and disables Confirm Close until a cost is entered', () => {
    renderSheet()
    expect(within(netCard()).getByText('—')).toBeInTheDocument()
    expect(confirm()).toBeDisabled()
  })

  it('shows — in the Net card when the timeline holds no open cycle for the short', async () => {
    renderSheet({ cycle: null })
    await replaceText(costInput(), '0.55')
    expect(within(netCard()).getByText('—')).toBeInTheDocument()
  })

  it('Cancel closes the sheet', async () => {
    renderSheet()
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('Escape closes the sheet', async () => {
    renderSheet()
    screen.getByRole('dialog').focus()
    await userEvent.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})

describe('ClosePmccShortEarlySheet — live Net card', () => {
  it('a $0.55 buyback previews the cycle net, the basis and the effective share cost after', async () => {
    renderSheet()
    await replaceText(costInput(), '0.55')
    const card = netCard()
    expect(within(card).getByText('Cycle net +$1.65 / share · 75.0% of max captured')).toHaveClass(
      'text-wb-green'
    )
    expect(
      within(card).getByText('Cost basis after: $16.90 / share (from $16.35)')
    ).toBeInTheDocument()
    expect(
      within(card).getByText('Effective share cost after: $96.90 (from $96.35)')
    ).toBeInTheDocument()
    expect(screen.queryByText(LOSING_CYCLE_NOTE)).not.toBeInTheDocument()
  })

  it('fees on the buyback raise the basis in the preview', async () => {
    renderSheet()
    await replaceText(costInput(), '0.55')
    await replaceText(feesInput(), '1.00')
    // $0.55 + $1.00 / 100 shares = $0.56 more basis.
    expect(
      within(netCard()).getByText('Cost basis after: $16.91 / share (from $16.35)')
    ).toBeInTheDocument()
  })

  it('a $3.10 buyback previews a loss in the loss colour with no percentage', async () => {
    renderSheet()
    await replaceText(costInput(), '3.10')
    const card = netCard()
    expect(within(card).getByText('Cycle net −$0.90 / share (−$90.00)')).toHaveClass('text-wb-red')
    expect(within(card).queryByText(/% of/)).not.toBeInTheDocument()
  })

  it('a $3.10 buyback shows the losing-cycle note as a warning and leaves Confirm Close enabled', async () => {
    renderSheet()
    await replaceText(costInput(), '3.10')
    const note = screen.getByText(LOSING_CYCLE_NOTE)
    expect(note).toHaveStyle({ color: 'var(--wb-gold)' })
    await waitFor(() => expect(confirm()).toBeEnabled())
  })
})

describe('ClosePmccShortEarlySheet — invalid entries', () => {
  it.each([
    ['0', 'Cost to close must be greater than zero'],
    ['', 'Cost to close must be greater than zero']
  ])('a cost of %j shows %j beside the cost and disables Confirm Close', async (cost, message) => {
    renderSheet()
    await replaceText(costInput(), '1')
    await replaceText(costInput(), cost)
    await waitFor(() => expect(costInput()).toHaveAccessibleDescription(message))
    expect(confirm()).toBeDisabled()
  })

  it.each([
    ['2027-03-14', 'Fill date cannot be before the short call was sold (2027-03-15)'],
    ['2027-04-17', 'Fill date cannot be after the expiration (2027-04-16)'],
    ['2027-04-03', 'Fill date cannot be in the future']
  ])(
    'a fill date of %s shows %j beside the fill date and disables Confirm Close',
    async (fillDate, message) => {
      renderSheet()
      await replaceText(costInput(), '0.55')
      await waitFor(() => expect(confirm()).toBeEnabled())
      await replaceText(fillDateInput(), fillDate)
      await waitFor(() => expect(fillDateInput()).toHaveAccessibleDescription(message))
      expect(confirm()).toBeDisabled()
    }
  )

  it('negative fees show the engine message beside the fees and disable Confirm Close', async () => {
    renderSheet()
    await replaceText(costInput(), '0.55')
    await replaceText(feesInput(), '-1')
    await waitFor(() => expect(feesInput()).toHaveAccessibleDescription('Fees cannot be negative.'))
    expect(confirm()).toBeDisabled()
  })
})

describe('ClosePmccShortEarlySheet — recording the close', () => {
  it('sends the buyback as numbers once', async () => {
    await submitBuyback()
    await waitFor(() => expect(mockClosePmccShortEarly).toHaveBeenCalledTimes(1))
    expect(mockClosePmccShortEarly).toHaveBeenCalledWith({
      positionId: 'pmcc-xyz',
      costToClosePerContract: 0.55,
      fillDate: '2027-04-02',
      fees: 0
    })
  })

  it('disables the confirm button while the save is pending and records only once', async () => {
    mockClosePmccShortEarly.mockReturnValue(new Promise(() => {}))
    await submitBuyback()
    const pending = await screen.findByRole('button', { name: 'Recording…' })
    expect(pending).toBeDisabled()
    await userEvent.click(pending)
    expect(mockClosePmccShortEarly).toHaveBeenCalledTimes(1)
  })

  it('a server fill-date error lands beside the fill date', async () => {
    const message = 'Fill date cannot be before the last recorded event (Mar 20, 2027)'
    mockClosePmccShortEarly.mockResolvedValue({
      ok: false,
      errors: [{ field: 'fillDate', code: 'close_date_before_last_event', message }]
    })
    await submitBuyback()
    await waitFor(() => expect(fillDateInput()).toHaveAccessibleDescription(message))
  })

  it("a rejection no input owns shows the engine's own message", async () => {
    const message = 'This PMCC has no open short call to retire.'
    mockClosePmccShortEarly.mockResolvedValue({
      ok: false,
      errors: [{ field: '__phase__', code: 'no_open_short_call', message }]
    })
    await submitBuyback()
    expect(await screen.findByText(message)).toBeInTheDocument()
  })

  it('a storage failure says the entries are preserved, keeps them and allows a retry', async () => {
    mockClosePmccShortEarly.mockResolvedValue({
      ok: false,
      errors: [
        { field: '__root__', code: 'internal_error', message: 'An unexpected error occurred' }
      ]
    })
    renderSheet()
    await replaceText(costInput(), '3.10')
    await replaceText(feesInput(), '0.65')
    await waitFor(() => expect(confirm()).toBeEnabled())
    await userEvent.click(confirm())

    expect(await screen.findByText(SAVE_FAILED)).toBeInTheDocument()
    expect(costInput()).toHaveValue('3.10')
    expect(fillDateInput()).toHaveValue('2027-04-02')
    expect(feesInput()).toHaveValue('0.65')
    expect(confirm()).toBeEnabled()
  })
})

describe('ClosePmccShortEarlySheet — success', () => {
  it('shows the Closed early badge and what the cycle netted', async () => {
    await submitBuyback()
    expect(await screen.findByText('Closed early')).toBeInTheDocument()
    expect(
      screen.getByText('+$1.65 / share (+$165.00) · 75.0% of max captured · 18 days held')
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Confirm Close' })).not.toBeInTheDocument()
  })

  it("shows a losing close's net from the recorded cycle, with no percentage", async () => {
    mockClosePmccShortEarly.mockResolvedValue({
      ok: true,
      ...CYCLE_5_CLOSE_RESPONSE,
      cycle: CYCLE_5_LOSING
    })
    await submitBuyback('3.10')
    expect(await screen.findByText('−$0.90 / share (−$90.00) · 18 days held')).toBeInTheDocument()
  })

  it('Sell the next short call → hands over to the next cycle', async () => {
    await submitBuyback()
    await userEvent.click(await screen.findByRole('button', { name: 'Sell the next short call →' }))
    expect(onSellNextShort).toHaveBeenCalledTimes(1)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('Done closes the sheet', async () => {
    await submitBuyback()
    await userEvent.click(await screen.findByRole('button', { name: 'Done' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onSellNextShort).not.toHaveBeenCalled()
  })
  it('reads `—` when the service returned no cycle', async () => {
    mockClosePmccShortEarly.mockResolvedValue({ ok: true, ...CYCLE_5_CLOSE_RESPONSE, cycle: null })
    await submitBuyback()
    expect(await screen.findByRole('group', { name: 'Recorded' })).toHaveTextContent(
      /^Closed early—$/
    )
  })
})
