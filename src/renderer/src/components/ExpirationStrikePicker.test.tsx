// [US-129] One leg's chain as expiration buttons over a strike ladder, replacing US-101's
// contract <select>. Fixture: OPT-34's LEAPS ladder (Δ 0.70–0.85) on 2026-12-05.
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { parseISO } from 'date-fns'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UseCallChainResult } from '../hooks/useCallChain'
import type { ContractSelection } from '../lib/pmcc-entry'
import { LEAPS_LADDER, SEP_90, STEPS_TODAY } from '../test-fixtures/pmcc-entry-steps'
import { ExpirationStrikePicker } from './ExpirationStrikePicker'

const LOADED: UseCallChainResult = { status: 'success', contracts: LEAPS_LADDER, error: null }
const MANUAL_LINK = 'Not listed? Enter strike and expiration'

const onSelect = vi.fn<(selection: ContractSelection) => void>()
const onManual = vi.fn<() => void>()

function renderPicker(
  props: Partial<React.ComponentProps<typeof ExpirationStrikePicker>> = {}
): void {
  render(
    <ExpirationStrikePicker
      legLabel="LEAPS"
      chain={LOADED}
      onSelect={onSelect}
      onManual={onManual}
      today={parseISO(STEPS_TODAY)}
      {...props}
    />
  )
}

const expirations = (): HTMLElement => screen.getByRole('group', { name: 'LEAPS expiration' })
const ladder = (): HTMLElement => screen.getByRole('group', { name: 'LEAPS strikes' })

/** Each ladder row's four cells: strike, Δ, bid × ask, mid. */
const ladderCells = (): string[][] =>
  within(ladder())
    .getAllByRole('button')
    .map((row) => Array.from(row.children).map((cell) => cell.textContent ?? ''))

beforeEach(() => {
  // The stale-quote notice compares the quote's time with now: 2026-12-05 14:45Z, 3 minutes on.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-05T14:45:00Z'))
})

afterEach(() => {
  vi.useRealTimers()
  onSelect.mockReset()
  onManual.mockReset()
})

describe('ExpirationStrikePicker — expirations', () => {
  it('shows each expiration as a button, opening on the first with an in-band contract', () => {
    renderPicker()
    const buttons = within(expirations()).getAllByRole('button')
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual([
      "Jun 18 '27 · 195 DTE",
      "Sep 17 '27 · 286 DTE"
    ])
    expect(buttons.map((b) => b.getAttribute('aria-pressed'))).toEqual(['true', 'false'])
  })

  it('reads each expiration button as the date over its DTE', () => {
    renderPicker()
    const sep = within(expirations()).getByRole('button', { name: "Sep 17 '27 · 286 DTE" })
    expect(Array.from(sep.children).map((line) => line.textContent)).toEqual([
      "Sep 17 '27",
      '286 DTE'
    ])
  })

  it('opens on the picked contract’s expiration, with only that row pressed', () => {
    renderPicker({ selectedContractId: SEP_90.contractId })
    expect(
      within(expirations()).getByRole('button', { name: "Sep 17 '27 · 286 DTE" })
    ).toHaveAttribute('aria-pressed', 'true')
    const rows = within(ladder()).getAllByRole('button')
    expect(rows.map((r) => r.getAttribute('aria-pressed'))).toEqual(['false', 'true', 'false'])
    expect(rows[1]).toHaveAccessibleName("Sep 17 '27 · $90.00 · Δ 0.78 · mid 21.30")
  })

  it('has no contract dropdown', () => {
    renderPicker()
    expect(expirations()).toBeInTheDocument()
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
  })
})

describe('ExpirationStrikePicker — the strike ladder', () => {
  it('lists the chosen expiration’s strikes ascending, with Δ, bid × ask and mid', async () => {
    renderPicker()
    await userEvent.click(screen.getByRole('button', { name: "Sep 17 '27 · 286 DTE" }))
    expect(ladderCells()).toEqual([
      ['$85.00', '0.83', '24.45 × 25.15', '24.80'],
      ['$90.00', '0.78', '21.00 × 21.60', '21.30'],
      ['$95.00', '0.72', '17.90 × 18.40', '18.15']
    ])
  })

  it('heads its columns Strike, Δ, Bid × Ask and Mid', () => {
    renderPicker()
    ;['Strike', 'Δ', 'Bid × Ask', 'Mid'].forEach((head) =>
      expect(screen.getByText(head, { exact: true })).toBeInTheDocument()
    )
  })

  it('picks a row: its contract, strike, expiration and mid as the fill', async () => {
    renderPicker()
    await userEvent.click(screen.getByRole('button', { name: "Sep 17 '27 · 286 DTE" }))
    await userEvent.click(
      screen.getByRole('button', { name: "Sep 17 '27 · $90.00 · Δ 0.78 · mid 21.30" })
    )
    expect(onSelect).toHaveBeenCalledWith({
      contractId: 'XYZ270917C00090000',
      strike: '90.00',
      expiration: '2027-09-17',
      fillPrice: '21.30'
    })
  })

  it('reads — in the Δ cell of a contract without Greeks', () => {
    renderPicker({
      chain: { ...LOADED, contracts: [{ ...SEP_90, greeks: undefined }] }
    })
    expect(ladderCells()).toEqual([['$90.00', '—', '21.00 × 21.60', '21.30']])
  })

  it('tags each row with its contract for the e2e suite', () => {
    renderPicker({ selectedContractId: SEP_90.contractId })
    expect(
      screen.getByRole('button', { name: "Sep 17 '27 · $90.00 · Δ 0.78 · mid 21.30" })
    ).toHaveAttribute('data-contract-id', 'XYZ270917C00090000')
  })
})

describe('ExpirationStrikePicker — notices and manual entry', () => {
  it.each([
    ['pending', [], 'Loading call contracts…'],
    ['error', [], 'Quotes unavailable. Enter your filled trade manually.'],
    ['success', [], 'No matching calls. Adjust filters or enter manually.']
  ] as const)('shows the %s notice and keeps the manual link', (status, contracts, copy) => {
    renderPicker({ chain: { status, contracts: [...contracts], error: null } })
    expect(screen.getByRole('status')).toHaveTextContent(copy)
    expect(screen.getByRole('button', { name: MANUAL_LINK })).toBeInTheDocument()
  })

  it('shows no notice and no contracts before a ticker is entered, only the manual link', () => {
    renderPicker({ chain: { status: 'idle', contracts: [], error: null } })
    expect(screen.getByRole('button', { name: MANUAL_LINK })).toBeInTheDocument()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(screen.getAllByRole('button')).toHaveLength(1)
  })

  it('shows the stale notice when the picked contract’s quote is over five minutes old', () => {
    vi.setSystemTime(new Date('2026-12-05T14:48:00Z'))
    renderPicker({ selectedContractId: SEP_90.contractId })
    expect(screen.getByRole('status')).toHaveTextContent(
      'Quote is stale. Verify against your actual fill.'
    )
  })

  it('asks for manual entry from the link', async () => {
    renderPicker()
    await userEvent.click(screen.getByRole('button', { name: MANUAL_LINK }))
    expect(onManual).toHaveBeenCalledTimes(1)
    expect(onSelect).not.toHaveBeenCalled()
  })
})
