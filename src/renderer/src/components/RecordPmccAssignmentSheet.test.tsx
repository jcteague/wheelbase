// [US-111] The Record Assignment sheet: the 460px dialog, the settlement preselected and the prices
// seeded from the quotes, the AC's rejections disabling confirm, the payload it records through
// `window.api.assignPmccShort` (once, however fast confirm is clicked), where a rejected
// assignment's errors land, the save failure that keeps the entries, and both success views.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PmccAssignmentContext } from '../lib/pmcc-assignment-view'
import {
  XYZ_ASSIGNMENT_CONTEXT,
  XYZ_ASSIGNMENT_CONTEXT_1_OF_2,
  XYZ_ASSIGNMENT_LEAPS_SNAPSHOT,
  XYZ_ASSIGNMENT_PRICE,
  XYZ_COVER_AND_KEEP_RESPONSE,
  XYZ_SELL_AND_COVER_RESPONSE
} from '../test-fixtures/pmcc-assignment'
import { RecordPmccAssignmentSheet } from './RecordPmccAssignmentSheet'

vi.mock('@/components/ui/date-picker', () => ({
  DatePicker: ({
    id,
    value,
    onChange,
    'aria-label': label,
    'aria-describedby': describedBy
  }: {
    id?: string
    value?: string
    onChange: (value: string) => void
    'aria-label'?: string
    'aria-describedby'?: string
  }) => (
    <input
      id={id}
      aria-label={label}
      aria-describedby={describedBy}
      value={value ?? ''}
      onChange={(event) => onChange(event.target.value)}
    />
  )
}))

const mockNavigate = vi.fn()
vi.mock('wouter', () => ({ useLocation: () => ['/positions/pmcc-xyz', mockNavigate] }))

const SAVE_FAILED = 'Could not record the assignment. Your entries are preserved. Try again.'
const XYZ_LEAPS_OCC = 'XYZ280121C00085000'

const mockAssignPmccShort = vi.fn<typeof window.api.assignPmccShort>()
const mockGetOptionSnapshots = vi.fn<typeof window.api.getOptionSnapshots>()
const onClose = vi.fn()
const onSellNextShort = vi.fn()

beforeEach(() => {
  onClose.mockReset()
  onSellNextShort.mockReset()
  mockNavigate.mockReset()
  mockAssignPmccShort.mockReset()
  mockAssignPmccShort.mockResolvedValue({ ok: true, ...XYZ_SELL_AND_COVER_RESPONSE })
  mockGetOptionSnapshots.mockReset()
  mockGetOptionSnapshots.mockResolvedValue({
    ok: true,
    snapshots: { [XYZ_LEAPS_OCC]: XYZ_ASSIGNMENT_LEAPS_SNAPSHOT },
    unavailable: false
  })
  Object.assign(window, {
    api: {
      ...(window.api ?? {}),
      assignPmccShort: mockAssignPmccShort,
      getOptionSnapshots: mockGetOptionSnapshots
    }
  })
})

function renderSheet(
  context: PmccAssignmentContext = XYZ_ASSIGNMENT_CONTEXT,
  underlyingPrice: string | null = XYZ_ASSIGNMENT_PRICE
): void {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
  })
  render(
    <QueryClientProvider client={queryClient}>
      <RecordPmccAssignmentSheet
        context={context}
        underlyingPrice={underlyingPrice}
        onClose={onClose}
        onSellNextShort={onSellNextShort}
      />
    </QueryClientProvider>
  )
}

const confirm = (): HTMLElement => screen.getByRole('button', { name: 'Confirm Assignment' })
const radio = (name: string): HTMLElement => screen.getByRole('radio', { name })
const saleInput = (): HTMLElement => screen.getByLabelText('LEAPS sale price / share')
const shareInput = (): HTMLElement => screen.getByLabelText('Share purchase price')
const assignmentDateInput = (): HTMLElement => screen.getByLabelText('Assignment date')
const settlementDateInput = (): HTMLElement => screen.getByLabelText('Settlement date')
const EXERCISE = 'Exercise the LEAPS'
const SELL_AND_COVER = 'Sell the LEAPS and buy shares to deliver'
const COVER_AND_KEEP = 'Buy shares to deliver, keep the LEAPS'

async function replaceText(input: HTMLElement, text: string): Promise<void> {
  const user = userEvent.setup()
  await user.clear(input)
  if (text !== '') await user.type(input, text)
}

/** Opens the sheet and waits for the LEAPS quote to preselect sell and cover and seed its price. */
async function renderQuoted(context?: PmccAssignmentContext): Promise<void> {
  renderSheet(context)
  await waitFor(() => expect(radio(SELL_AND_COVER)).toBeChecked())
  await waitFor(() => expect(saleInput()).toHaveValue('37.20'))
}

async function submitSellAndCover(): Promise<void> {
  await renderQuoted()
  await replaceText(settlementDateInput(), '2027-08-23')
  await waitFor(() => expect(confirm()).toBeEnabled())
  await userEvent.click(confirm())
}

describe('RecordPmccAssignmentSheet — the dialog', () => {
  it('is a 460px dialog named Record Assignment with the assigned short as its title', () => {
    renderSheet()
    const dialog = screen.getByRole('dialog', { name: 'Record Assignment' })
    expect(dialog.parentElement).toHaveStyle({ width: '460px' })
    expect(screen.getByTestId('pmcc-assignment-sheet')).toBeVisible()
    expect(screen.getByText('RECORD ASSIGNMENT')).toBeVisible()
    expect(screen.getByText('XYZ $118.00 call · assigned')).toBeVisible()
    expect(screen.getByTestId('sheet-subtitle')).toHaveTextContent('assigned 2027-08-20')
  })

  it('Escape closes the sheet', async () => {
    renderSheet()
    screen.getByRole('dialog').focus()
    await userEvent.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})

describe('RecordPmccAssignmentSheet — the quotes', () => {
  it('asks for the LEAPS quote, preselects sell and cover and seeds both prices', async () => {
    await renderQuoted()
    expect(mockGetOptionSnapshots).toHaveBeenCalledWith({ symbols: [XYZ_LEAPS_OCC] })
    expect(shareInput()).toHaveValue('121.40')
    expect(settlementDateInput()).toHaveValue('2027-08-20')
    expect(
      screen.getByText(
        'better than exercising by $80.00 — the extrinsic value the exercise would forfeit'
      )
    ).toBeVisible()
  })

  it('with no LEAPS quote preselects the exercise', async () => {
    mockGetOptionSnapshots.mockResolvedValue({ ok: true, snapshots: {}, unavailable: true })
    renderSheet()
    await waitFor(() => expect(mockGetOptionSnapshots).toHaveBeenCalledTimes(1))
    expect(radio(EXERCISE)).toBeChecked()
    expect(radio(EXERCISE)).toHaveAccessibleDescription(
      'extrinsic unknown (no LEAPS quote) · position closes'
    )
  })

  it('with no stock quote preselects the exercise and leaves the share price for the trader', async () => {
    renderSheet(XYZ_ASSIGNMENT_CONTEXT, null)
    await waitFor(() => expect(mockGetOptionSnapshots).toHaveBeenCalledTimes(1))
    expect(radio(EXERCISE)).toBeChecked()
    await userEvent.click(radio(COVER_AND_KEEP))
    expect(shareInput()).toHaveValue('')
  })

  it('keeps a settlement the trader picked before the quote arrived', async () => {
    let answer: (
      value: Awaited<ReturnType<typeof window.api.getOptionSnapshots>>
    ) => void = () => {}
    mockGetOptionSnapshots.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    renderSheet()
    await userEvent.click(radio(COVER_AND_KEEP))

    answer({
      ok: true,
      snapshots: { [XYZ_LEAPS_OCC]: XYZ_ASSIGNMENT_LEAPS_SNAPSHOT },
      unavailable: false
    })

    // Positive control: the quote did arrive.
    expect(await screen.findByText('$37.20 ($37.00 × $37.40)')).toBeVisible()
    expect(radio(COVER_AND_KEEP)).toBeChecked()
  })
})

describe('RecordPmccAssignmentSheet — Reject invalid settlement input', () => {
  it.each<[string, () => Promise<void>, string]>([
    [
      'assignment date 2027-07-22',
      () => replaceText(assignmentDateInput(), '2027-07-22'),
      'Assignment date cannot be before the short call was sold (2027-07-23)'
    ],
    [
      'assignment date 2027-08-21',
      () => replaceText(assignmentDateInput(), '2027-08-21'),
      'Assignment date cannot be after the expiration (2027-08-20)'
    ],
    [
      'assignment date 2027-08-25',
      () => replaceText(assignmentDateInput(), '2027-08-25'),
      'Assignment date cannot be in the future'
    ],
    [
      'settlement date 2027-08-19',
      () => replaceText(settlementDateInput(), '2027-08-19'),
      'Settlement date cannot be before the assignment date'
    ],
    [
      'LEAPS sale price $0.00',
      () => replaceText(saleInput(), '0.00'),
      'LEAPS sale price must be greater than zero'
    ],
    [
      'share purchase price $0.00',
      () => replaceText(shareInput(), '0.00'),
      'Share purchase price must be greater than zero'
    ]
  ])('%s', async (_name, enter, message) => {
    await renderQuoted()
    // Positive control: the defaults confirm.
    expect(confirm()).toBeEnabled()
    await enter()
    expect(await screen.findByText(message)).toBeVisible()
    expect(confirm()).toBeDisabled()
  })
})

describe('RecordPmccAssignmentSheet — Reject exercise when the LEAPS cannot cover the short', () => {
  const MESSAGE =
    '1 LEAPS contract cannot deliver 200 shares — sell and cover, or cover from the market'

  it('names the shortfall beside the settlements and re-enables confirm on another settlement', async () => {
    await renderQuoted(XYZ_ASSIGNMENT_CONTEXT_1_OF_2)
    await userEvent.click(radio(EXERCISE))
    const group = screen.getByRole('radiogroup', { name: 'Settlement' })
    expect(group).toHaveAccessibleDescription(MESSAGE)
    expect(confirm()).toBeDisabled()

    await userEvent.click(radio(SELL_AND_COVER))
    expect(screen.queryByText(MESSAGE)).toBeNull()
    expect(confirm()).toBeEnabled()
  })
})

describe('RecordPmccAssignmentSheet — recording the assignment', () => {
  it('sends the sell and cover as numbers once', async () => {
    await submitSellAndCover()
    await waitFor(() => expect(mockAssignPmccShort).toHaveBeenCalledTimes(1))
    expect(mockAssignPmccShort).toHaveBeenCalledWith({
      positionId: 'pmcc-xyz',
      settlement: 'SELL_AND_COVER',
      assignmentDate: '2027-08-20',
      settlementDate: '2027-08-23',
      salePricePerShare: 37.2,
      sharePricePerShare: 121.4,
      leapsFees: 0,
      shareFees: 0
    })
  })

  it('shows Recording… and records only once on a double click', async () => {
    mockAssignPmccShort.mockReturnValue(new Promise(() => {}))
    await renderQuoted()
    await userEvent.dblClick(confirm())
    expect(await screen.findByRole('button', { name: 'Recording…' })).toBeDisabled()
    expect(mockAssignPmccShort).toHaveBeenCalledTimes(1)
  })

  it('a server sale-price error lands beside the sale price', async () => {
    const message = 'LEAPS sale price must be greater than zero'
    mockAssignPmccShort.mockResolvedValue({
      ok: false,
      errors: [{ field: 'salePricePerShare', code: 'must_be_positive', message }]
    })
    await submitSellAndCover()
    await waitFor(() => expect(saleInput()).toHaveAccessibleDescription(message))
  })

  it('a refusal with no field shows the engine message as the alert', async () => {
    const message = 'This PMCC has no open short call to assign.'
    mockAssignPmccShort.mockResolvedValue({
      ok: false,
      errors: [{ field: '__root__', code: 'no_open_short_call', message }]
    })
    await submitSellAndCover()
    expect(await screen.findByRole('alert')).toHaveTextContent(message)
  })

  it('a storage failure says the entries are preserved, keeps them and allows a retry', async () => {
    mockAssignPmccShort.mockResolvedValue({
      ok: false,
      errors: [
        { field: '__root__', code: 'internal_error', message: 'An unexpected error occurred' }
      ]
    })
    await submitSellAndCover()

    expect(await screen.findByText(SAVE_FAILED)).toBeVisible()
    expect(screen.queryByText('An unexpected error occurred')).toBeNull()
    expect(radio(SELL_AND_COVER)).toBeChecked()
    expect(saleInput()).toHaveValue('37.20')
    expect(shareInput()).toHaveValue('121.40')
    expect(settlementDateInput()).toHaveValue('2027-08-23')
    expect(confirm()).toBeEnabled()
  })
})

describe('RecordPmccAssignmentSheet — success', () => {
  it('a closing settlement reads PMCC closed with its final P&L, and leaves for the list', async () => {
    await submitSellAndCover()
    expect(await screen.findByText('PMCC closed')).toBeVisible()
    expect(screen.getByText('+$2,725.00')).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Confirm Assignment' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Back to positions' }))
    expect(mockNavigate).toHaveBeenCalledWith('/')
  })

  it('cover and keep reads Short call covered with the basis after, and offers the next short', async () => {
    mockAssignPmccShort.mockResolvedValue({ ok: true, ...XYZ_COVER_AND_KEEP_RESPONSE })
    await renderQuoted()
    await userEvent.click(radio(COVER_AND_KEEP))
    await userEvent.click(confirm())

    expect(await screen.findByText('Short call covered')).toBeVisible()
    expect(screen.getByText('Cost basis $9.95 / share (from $6.55)')).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Sell the next short call →' }))
    expect(onSellNextShort).toHaveBeenCalledTimes(1)
  })
})
