// [US-120] The Close Position sheet: the 460px dialog, the sale price seeded from the LEAPS quote it
// fetches, the payload it records through `window.api.closePmcc` (once, however fast confirm is
// clicked), where a rejected close's errors land, the save failure that keeps the entries, the
// success state, and the wheel's close path left untouched.
import { readFileSync } from 'fs'
import { join } from 'path'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CLOSE_PMCC_ID,
  CLOSE_TODAY,
  XYZ_CLOSE_RESPONSE,
  XYZ_CLOSE_TIMELINE,
  XYZ_LEAPS_OCC,
  XYZ_LEAPS_SNAPSHOT
} from '../test-fixtures/pmcc-close'
import { XYZ_LEAPS, XYZ_LEDGER } from '../test-fixtures/pmcc-sell-short'
import type { LegDetail } from '../api/positions'
import { CloseCspForm } from './CloseCspForm'
import { ClosePmccSheet } from './ClosePmccSheet'
import { PmccRollSheetDialog } from './PmccRollSheetDialog'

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

const mockNavigate = vi.fn()
vi.mock('wouter', () => ({ useLocation: () => ['/positions/pmcc-xyz', mockNavigate] }))

const SAVE_FAILED = 'Could not close the position. Your entries are preserved. Try again.'

const mockClosePmcc = vi.fn<typeof window.api.closePmcc>()
const mockGetOptionSnapshots = vi.fn<typeof window.api.getOptionSnapshots>()
const onClose = vi.fn()

beforeEach(() => {
  onClose.mockReset()
  mockNavigate.mockReset()
  mockClosePmcc.mockReset()
  mockClosePmcc.mockResolvedValue({ ok: true, ...XYZ_CLOSE_RESPONSE })
  mockGetOptionSnapshots.mockReset()
  mockGetOptionSnapshots.mockResolvedValue({
    ok: true,
    snapshots: { [XYZ_LEAPS_OCC]: XYZ_LEAPS_SNAPSHOT },
    unavailable: false
  })
  Object.assign(window, {
    api: {
      ...(window.api ?? {}),
      closePmcc: mockClosePmcc,
      getOptionSnapshots: mockGetOptionSnapshots
    }
  })
})

function newQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
  })
}

/** `leaps` defaults to the held $85 · 2028-01-21 XYZ LEAPS. */
function renderSheet(leaps: LegDetail = XYZ_LEAPS): void {
  render(
    <QueryClientProvider client={newQueryClient()}>
      <ClosePmccSheet
        positionId={CLOSE_PMCC_ID}
        ticker="XYZ"
        leaps={leaps}
        ledger={XYZ_LEDGER}
        timeline={XYZ_CLOSE_TIMELINE}
        previousShortRetiredOn="2027-07-16"
        underlyingPrice="103.1000"
        today={CLOSE_TODAY}
        onClose={onClose}
      />
    </QueryClientProvider>
  )
}

const confirm = (): HTMLElement => screen.getByRole('button', { name: 'Confirm Close' })
const saleInput = (): HTMLElement => screen.getByLabelText('Sale price / share')
const fillDateInput = (): HTMLElement => screen.getByLabelText('Fill date')
const feesInput = (): HTMLElement => screen.getByLabelText('Fees')

/** The value shown beside `label` in a card's stat. */
function valueOf(card: HTMLElement, label: string): string | null {
  return within(card).getByText(label).nextElementSibling?.textContent ?? null
}

async function replaceText(input: HTMLElement, text: string): Promise<void> {
  const user = userEvent.setup()
  await user.clear(input)
  if (text !== '') await user.type(input, text)
}

/** Opens the sheet, waits for the quote to seed the sale price, and confirms. */
async function submitClose(): Promise<void> {
  renderSheet()
  await waitFor(() => expect(saleInput()).toHaveValue('24.10'))
  await waitFor(() => expect(confirm()).toBeEnabled())
  await userEvent.click(confirm())
}

describe('ClosePmccSheet — the dialog', () => {
  it('is a 460px dialog named Close Position', () => {
    renderSheet()
    const dialog = screen.getByRole('dialog', { name: 'Close Position' })
    expect(dialog.parentElement).toHaveStyle({ width: '460px' })
  })

  it('leaves the roll dialogs at 440px', () => {
    render(
      <PmccRollSheetDialog label="Roll LEAPS" onClose={onClose}>
        <p>roll</p>
      </PmccRollSheetDialog>
    )
    expect(screen.getByRole('dialog', { name: 'Roll LEAPS' }).parentElement).toHaveStyle({
      width: '440px'
    })
  })

  it('Escape closes the sheet', async () => {
    renderSheet()
    screen.getByRole('dialog').focus()
    await userEvent.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})

describe('ClosePmccSheet — the LEAPS quote', () => {
  it('asks for the held LEAPS quote and seeds the sale price with its mid', async () => {
    renderSheet()
    await waitFor(() => expect(saleInput()).toHaveValue('24.10'))
    expect(mockGetOptionSnapshots).toHaveBeenCalledWith({ symbols: ['XYZ280121C00085000'] })
    expect(screen.getByText('defaults to the mid · bid $23.80 · ask $24.40')).toBeInTheDocument()
  })

  it('keeps a price the trader typed before the quote arrived', async () => {
    let answer: (
      value: Awaited<ReturnType<typeof window.api.getOptionSnapshots>>
    ) => void = () => {}
    mockGetOptionSnapshots.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    renderSheet()
    await replaceText(saleInput(), '23.95')

    answer({ ok: true, snapshots: { [XYZ_LEAPS_OCC]: XYZ_LEAPS_SNAPSHOT }, unavailable: false })

    // Positive control: the quote did arrive.
    expect(await screen.findByText('defaults to the mid · bid $23.80 · ask $24.40')).toBeVisible()
    expect(saleInput()).toHaveValue('23.95')
  })

  it('with no quote leaves the sale price empty and still lets a typed price be confirmed', async () => {
    mockGetOptionSnapshots.mockResolvedValue({ ok: true, snapshots: {}, unavailable: true })
    renderSheet()
    await waitFor(() => expect(mockGetOptionSnapshots).toHaveBeenCalledTimes(1))
    expect(saleInput()).toHaveValue('')
    expect(screen.getByText('no quote — type your fill')).toBeInTheDocument()
    expect(screen.getByText('Enter the sale price to preview the result.')).toBeInTheDocument()

    await replaceText(saleInput(), '24.10')

    expect(screen.getByText('+$1,560.00')).toBeInTheDocument()
    await waitFor(() => expect(confirm()).toBeEnabled())
  })
})

describe('ClosePmccSheet — a LEAPS with no OCC symbol', () => {
  // An expiration carrying a time is not `yyyy-MM-dd`, so no OCC symbol, and no quote, exists.
  const UNQUOTABLE_LEAPS: LegDetail = { ...XYZ_LEAPS, expiration: '2028-01-21T00:00:00' }

  it('asks for no quote, reads the quote figures as — and leaves the sale price empty', async () => {
    renderSheet(UNQUOTABLE_LEAPS)
    const card = screen.getByRole('group', { name: 'Your LEAPS' })
    // Positive control: the sheet rendered the held LEAPS.
    expect(valueOf(card, 'Strike')).toBe('$85.00')
    expect(await screen.findByText('no quote — type your fill')).toBeInTheDocument()
    expect(valueOf(card, 'Mid')).toBe('—')
    expect(valueOf(card, 'Δ')).toBe('—')
    expect(valueOf(card, 'Intrinsic · extrinsic')).toBe('—')
    expect(saleInput()).toHaveValue('')
    expect(mockGetOptionSnapshots).not.toHaveBeenCalled()
  })
})

describe('ClosePmccSheet — recording the close', () => {
  it('sends the sale as numbers once', async () => {
    await submitClose()
    await waitFor(() => expect(mockClosePmcc).toHaveBeenCalledTimes(1))
    expect(mockClosePmcc).toHaveBeenCalledWith({
      positionId: 'pmcc-xyz',
      salePricePerShare: 24.1,
      fillDate: '2027-07-19',
      fees: 0
    })
  })

  it('records only once on a double click', async () => {
    mockClosePmcc.mockReturnValue(new Promise(() => {}))
    renderSheet()
    await waitFor(() => expect(saleInput()).toHaveValue('24.10'))
    await waitFor(() => expect(confirm()).toBeEnabled())
    await userEvent.dblClick(confirm())
    expect(await screen.findByRole('button', { name: 'Closing…' })).toBeDisabled()
    expect(mockClosePmcc).toHaveBeenCalledTimes(1)
  })

  it('a refused close under an open short call shows the engine message as the alert', async () => {
    const message =
      'This PMCC has an open short call — selling the LEAPS would leave it naked. Retire or roll the short call first.'
    mockClosePmcc.mockResolvedValue({
      ok: false,
      errors: [{ field: '__root__', code: 'short_call_open', message }]
    })
    await submitClose()
    expect(await screen.findByRole('alert')).toHaveTextContent(message)
  })

  it('a server fill-date error lands beside the fill date', async () => {
    const message = 'Fill date cannot be before the last short call was retired (2027-07-16)'
    mockClosePmcc.mockResolvedValue({
      ok: false,
      errors: [{ field: 'fillDate', code: 'before_short_retired', message }]
    })
    await submitClose()
    await waitFor(() => expect(fillDateInput()).toHaveAccessibleDescription(message))
  })

  it('a server sale-price error lands beside the sale price', async () => {
    const message = 'Sale price must be greater than zero'
    mockClosePmcc.mockResolvedValue({
      ok: false,
      errors: [{ field: 'salePricePerShare', code: 'must_be_positive', message }]
    })
    await submitClose()
    await waitFor(() => expect(saleInput()).toHaveAccessibleDescription(message))
  })

  it('a storage failure says the entries are preserved, keeps them and allows a retry', async () => {
    mockClosePmcc.mockResolvedValue({
      ok: false,
      errors: [
        { field: '__root__', code: 'internal_error', message: 'An unexpected error occurred' }
      ]
    })
    renderSheet()
    await waitFor(() => expect(saleInput()).toHaveValue('24.10'))
    await replaceText(saleInput(), '6.40')
    await replaceText(feesInput(), '0.65')
    await waitFor(() => expect(confirm()).toBeEnabled())
    await userEvent.click(confirm())

    expect(await screen.findByText(SAVE_FAILED)).toBeInTheDocument()
    expect(screen.queryByText('An unexpected error occurred')).not.toBeInTheDocument()
    expect(saleInput()).toHaveValue('6.40')
    expect(fillDateInput()).toHaveValue('2027-07-19')
    expect(feesInput()).toHaveValue('0.65')
    expect(confirm()).toBeEnabled()
  })
})

describe('ClosePmccSheet — success', () => {
  it('shows PMCC closed with the final P&L and the life summary, and no form', async () => {
    await submitClose()
    expect(await screen.findByText('PMCC closed')).toBeInTheDocument()
    expect(screen.getByText('+$1,560.00')).toBeInTheDocument()
    expect(
      screen.getByText('held 308 days · 8 cycles · 62.2% of LEAPS cost recovered by credits')
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        'XYZ $85.00 LEAPS · 2028-01-21 sold to close at $24.10 on 2027-07-19 · cost basis $8.50 / share unchanged'
      )
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Confirm Close' })).not.toBeInTheDocument()
  })

  it('shows no annualized figure', async () => {
    await submitClose()
    // Positive control: the success view rendered its Final P&L.
    expect(await screen.findByText('Final P&L')).toBeInTheDocument()
    const dialog = screen.getByRole('dialog', { name: 'Close Position' })
    expect(within(dialog).queryByText(/annualized/i)).not.toBeInTheDocument()
    expect(dialog).not.toHaveTextContent(/\/yr/)
  })

  it('Back to positions navigates to the list', async () => {
    await submitClose()
    await userEvent.click(await screen.findByRole('button', { name: 'Back to positions' }))
    expect(mockNavigate).toHaveBeenCalledWith('/')
  })
})

describe('the wheel close path is unchanged', () => {
  // Every wheel close sheet: none may reach for the PMCC close.
  const WHEEL_CLOSE_SOURCES = [
    'CloseCspForm.tsx',
    'CloseCcEarlySheet.tsx',
    'CallAwaySheet.tsx',
    'ExpirationSheet.tsx',
    'CcExpirationSheet.tsx'
  ]

  it.each(WHEEL_CLOSE_SOURCES)('%s does not import the PMCC close sheet', (file) => {
    const source = readFileSync(join(__dirname, file), 'utf-8')
    // Positive control: the file was read and is a component.
    expect(source).toMatch(/export function \w+/)
    expect(source).not.toMatch(/ClosePmcc/)
  })

  it('the wheel CSP close form shows no LEAPS, cycle or effective share cost', () => {
    render(
      <QueryClientProvider client={newQueryClient()}>
        <CloseCspForm
          positionId="pos-123"
          openPremiumPerContract="2.50"
          contracts={1}
          expiration="2026-04-17"
          openFillDate="2026-03-01"
        />
      </QueryClientProvider>
    )
    // Positive control: the wheel form rendered.
    expect(screen.getByLabelText('Premium / Share')).toBeInTheDocument()
    expect(screen.queryByText(/LEAPS/)).not.toBeInTheDocument()
    expect(screen.queryByText(/cycle/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/Effective share cost/)).not.toBeInTheDocument()
  })
})
