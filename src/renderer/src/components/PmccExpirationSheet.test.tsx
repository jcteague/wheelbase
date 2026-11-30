// [US-119] The Record Expiration sheet: what the expiring cycle netted, the expiration-day close
// advisory (never blocking), the one-click confirmation through `window.api.expirePmccShort`, its
// failure message, and the success state pointing at the next short call.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PmccUnendedCycle } from '../../../main/core/pmcc-cycle'
import {
  CYCLE_8_EXPIRE_RESPONSE,
  RETIRE_PMCC_ID,
  xyzCycle2Unrecorded,
  xyzCycle8Unrecorded
} from '../test-fixtures/pmcc-retire'
import { PmccExpirationSheet, type PmccExpirationSheetProps } from './PmccExpirationSheet'

const AT_OR_ABOVE =
  'XYZ closed at $114.30 on 2027-07-16, at or above the $112.00 strike — this call may have been assigned. Check with your broker; if it was, record an assignment instead.'
const BELOW =
  'XYZ closed at $104.20 on 2027-07-16 — below the $112.00 strike. Confirm with your broker that this call was not assigned.'
const NO_CLOSE = 'Confirm with your broker that this call was not assigned'
const SAVE_FAILED = 'Could not record the expiration. Try again.'

const CYCLE_8_SHORT = { strike: '112.0000', expiration: '2027-07-16', contracts: 1 }
const CYCLE_8_LEAPS = { strike: '85.0000', expiration: '2028-01-21', contracts: 1 }
const CYCLE_2_SHORT = { strike: '112.0000', expiration: '2026-12-18', contracts: 1 }
const CYCLE_2_LEAPS = { strike: '80.0000', expiration: '2027-09-17', contracts: 1 }

const mockExpirePmccShort = vi.fn<typeof window.api.expirePmccShort>()
const mockStockClose = vi.fn<typeof window.api.marketData.stockClose>()
const onClose = vi.fn()
const onSellNextShort = vi.fn()

let cycle8: PmccUnendedCycle
let cycle2: PmccUnendedCycle

beforeAll(() => {
  cycle8 = xyzCycle8Unrecorded()
  cycle2 = xyzCycle2Unrecorded()
})

beforeEach(() => {
  onClose.mockReset()
  onSellNextShort.mockReset()
  mockExpirePmccShort.mockReset()
  mockStockClose.mockReset()
  mockStockClose.mockResolvedValue({ ok: true, close: '104.2000' })
  Object.assign(window, {
    api: {
      ...(window.api ?? {}),
      expirePmccShort: mockExpirePmccShort,
      marketData: { ...(window.api?.marketData ?? {}), stockClose: mockStockClose }
    }
  })
})

function renderSheet(overrides: Partial<PmccExpirationSheetProps> = {}): void {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
  })
  render(
    <QueryClientProvider client={queryClient}>
      <PmccExpirationSheet
        positionId={RETIRE_PMCC_ID}
        ticker="XYZ"
        openShort={CYCLE_8_SHORT}
        leaps={CYCLE_8_LEAPS}
        cycle={cycle8}
        today="2027-07-19"
        onClose={onClose}
        onSellNextShort={onSellNextShort}
        {...overrides}
      />
    </QueryClientProvider>
  )
}

function renderRolledCycle2(): void {
  renderSheet({
    openShort: CYCLE_2_SHORT,
    leaps: CYCLE_2_LEAPS,
    cycle: cycle2,
    today: '2026-12-21'
  })
}

const confirm = (): HTMLElement => screen.getByRole('button', { name: 'Confirm Expiration' })
const group = (name: string): HTMLElement => screen.getByRole('group', { name })

async function confirmExpiration(): Promise<void> {
  renderSheet()
  await userEvent.click(confirm())
}

describe('PmccExpirationSheet — what the cycle netted', () => {
  it('opens a 440px dialog named Record Expiration', () => {
    renderSheet()
    const dialog = screen.getByRole('dialog', { name: 'Record Expiration' })
    expect(dialog.parentElement).toHaveStyle({ width: '440px' })
  })

  it('shows the RECORD EXPIRATION eyebrow and the expiring contract as the title', () => {
    renderSheet()
    expect(screen.getByText('RECORD EXPIRATION')).toBeInTheDocument()
    expect(screen.getByText('XYZ $112.00 call · 2027-07-16')).toBeInTheDocument()
  })

  it('shows the LEAPS that stays open, with its DTE from the valuation day', () => {
    renderSheet()
    expect(group('Coverage · stays open')).toHaveTextContent('$85.00 · 2028-01-21 · 186 DTE')
  })

  it('shows the expiring contract in the `This cycle · 8` card', () => {
    renderSheet()
    expect(group('This cycle · 8')).toHaveTextContent(
      '$112.00 · 2027-07-16 · sold at $2.40 · 24 days held'
    )
  })

  it('shows the cycle net and its share of max in the Net card', () => {
    renderSheet()
    expect(group('Net')).toHaveTextContent('Cycle 8 net +$2.40 / share (+$240.00) · 100% of max')
  })

  it('says the credit moves from open to realized with the basis unchanged', () => {
    renderSheet()
    expect(group('Net')).toHaveTextContent(
      'Credit $240.00 moves from open to realized · basis unchanged'
    )
  })

  it('shows the expiration as text, with no input or date picker', () => {
    renderSheet()
    expect(group('This cycle · 8')).toHaveTextContent('2027-07-16')
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.queryByRole('spinbutton')).toBeNull()
  })

  it('reads `—` in the Net card when no cycle holds the short', () => {
    renderSheet({ cycle: null })
    expect(group('Net')).toHaveTextContent(/^—$/)
  })
})

describe('PmccExpirationSheet — a rolled cycle', () => {
  it('shows the contract that expires, sold by the roll, not the opening sale', () => {
    renderRolledCycle2()
    const card = group('This cycle · 2')
    expect(card).toHaveTextContent('$112.00 · 2026-12-18 · sold at $2.40')
    expect(within(card).queryByText(/sold at \$1\.80/)).toBeNull()
    expect(within(card).queryByText(/\$108\.00/)).toBeNull()
  })

  it('sums the rolled cycle up in a second line', () => {
    renderRolledCycle2()
    expect(group('This cycle · 2')).toHaveTextContent(
      'opened 2026-10-23 · rolled 1× · cycle net +$1.20 / share'
    )
  })

  it('reads the percentage against the cycle net credit', () => {
    renderRolledCycle2()
    expect(group('Net')).toHaveTextContent(
      'Cycle 2 net +$1.20 / share (+$120.00) · 100% of cycle net credit'
    )
  })
})

describe('PmccExpirationSheet — the expiration-day close', () => {
  it('looks up the close on the short call’s expiration day', async () => {
    renderSheet()
    await screen.findByText(BELOW)
    expect(mockStockClose).toHaveBeenCalledWith({ ticker: 'XYZ', date: '2027-07-16' })
  })

  it('warns in a gold alert when the stock closed at or above the strike', async () => {
    mockStockClose.mockResolvedValue({ ok: true, close: '114.3000' })
    renderSheet()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(AT_OR_ABOVE)
    expect(alert).toHaveStyle({ color: 'var(--wb-gold)' })
  })

  it('keeps Confirm Expiration enabled under the warning', async () => {
    mockStockClose.mockResolvedValue({ ok: true, close: '114.3000' })
    renderSheet()
    await screen.findByRole('alert')
    expect(confirm()).toBeEnabled()
  })

  it('shows a muted line, not an alert, when the stock closed below the strike', async () => {
    renderSheet()
    expect(await screen.findByText(BELOW)).toHaveClass('text-wb-text-muted')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(confirm()).toBeEnabled()
  })

  it('asks to confirm with the broker, muted, when there is no close', async () => {
    mockStockClose.mockResolvedValue({ ok: true, close: null })
    renderSheet()
    expect(await screen.findByText(NO_CLOSE)).toHaveClass('text-wb-text-muted')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(confirm()).toBeEnabled()
  })

  it('shows no advisory while the close is loading, and leaves Confirm enabled', () => {
    mockStockClose.mockReturnValue(new Promise(() => {}))
    renderSheet()
    expect(group('Net')).toHaveTextContent('Cycle 8 net')
    expect(screen.queryByText(/closed at|Confirm with your broker/)).toBeNull()
    expect(confirm()).toBeEnabled()
  })
})

describe('PmccExpirationSheet — confirming', () => {
  it('records the expiration with only the position id, once', async () => {
    mockExpirePmccShort.mockResolvedValue({ ok: true, ...CYCLE_8_EXPIRE_RESPONSE })
    await confirmExpiration()
    await screen.findByText('Expired worthless')
    expect(mockExpirePmccShort).toHaveBeenCalledTimes(1)
    expect(mockExpirePmccShort).toHaveBeenCalledWith({ positionId: RETIRE_PMCC_ID })
  })

  it('disables Confirm Expiration while the save is pending', async () => {
    mockExpirePmccShort.mockReturnValue(new Promise(() => {}))
    await confirmExpiration()
    await waitFor(() => expect(confirm()).toBeDisabled())
  })

  it('shows the failure in a danger alert and stays on the confirmation', async () => {
    mockStockClose.mockResolvedValue({ ok: true, close: null })
    mockExpirePmccShort.mockResolvedValue({
      ok: false,
      errors: [
        { field: '__root__', code: 'internal_error', message: 'An unexpected error occurred' }
      ]
    })
    await confirmExpiration()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(SAVE_FAILED)
    expect(alert).toHaveStyle({ color: 'var(--wb-red)' })
    expect(confirm()).toBeEnabled()
  })

  it('Cancel closes the sheet without recording', async () => {
    renderSheet()
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(mockExpirePmccShort).not.toHaveBeenCalled()
  })
})

describe('PmccExpirationSheet — success', () => {
  beforeEach(() => {
    mockExpirePmccShort.mockResolvedValue({ ok: true, ...CYCLE_8_EXPIRE_RESPONSE })
  })

  it('badges the cycle `Expired worthless` and shows what it netted', async () => {
    await confirmExpiration()
    const recorded = await screen.findByRole('group', { name: 'Recorded' })
    expect(recorded).toHaveTextContent('Expired worthless')
    expect(recorded).toHaveTextContent('Cycle 8 net +$2.40 / share (+$240.00)')
  })

  it('`Sell the next short call →` hands over to the next cycle', async () => {
    await confirmExpiration()
    await userEvent.click(await screen.findByRole('button', { name: 'Sell the next short call →' }))
    expect(onSellNextShort).toHaveBeenCalledTimes(1)
  })

  it('`Done` closes the sheet', async () => {
    await confirmExpiration()
    await userEvent.click(await screen.findByRole('button', { name: 'Done' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('reads `—` when the service returned no cycle', async () => {
    mockExpirePmccShort.mockResolvedValue({ ok: true, ...CYCLE_8_EXPIRE_RESPONSE, cycle: null })
    await confirmExpiration()
    expect(await screen.findByRole('group', { name: 'Recorded' })).toHaveTextContent(
      /^Expired worthless—$/
    )
  })
})
