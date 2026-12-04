// [US-120] The Close Position form: the header, the `Your LEAPS` and `This position` cards, the
// inputs' defaults and hints, the live Result preview (a winning and a losing sale), the AC's
// invalid rows beside their fields, and the no-quote state. Every figure is a literal from
// plans/us-120/data-model.md § 6–7 (the XYZ Background without cycle 9, valued 2027-07-19).
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { FormProvider } from 'react-hook-form'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { OptionSnapshot } from '../api/market-data'
import type { PmccLedgerResult } from '../../../main/core/costbasis'
import { useClosePmccForm } from '../hooks/useClosePmccForm'
import type { ClosePmccFormContext } from '../schemas/close-pmcc'
import { CLOSE_TODAY, XYZ_CLOSE_TIMELINE, XYZ_LEAPS_SNAPSHOT } from '../test-fixtures/pmcc-close'
import { XYZ_LEAPS, XYZ_LEDGER } from '../test-fixtures/pmcc-sell-short'
import { ClosePmccForm } from './ClosePmccForm'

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

/** Cycle 8 retired 2027-07-16, after the 2027-07-09 LEAPS roll: the short binds the floor. */
const CTX: ClosePmccFormContext = {
  floor: { kind: 'previousShort', date: '2027-07-16' },
  today: CLOSE_TODAY
}

const onSubmit = vi.fn((event: React.FormEvent<HTMLFormElement>) => event.preventDefault())
const onClose = vi.fn()

/** Short credits of $24.00 / share exceed the $22.50 LEAPS cost: a −$1.50 / share (−$150.00) basis. */
const CREDITS_EXCEED_LEDGER: PmccLedgerResult = {
  ...XYZ_LEDGER,
  basisPerShare: '-1.5000',
  basisTotal: '-150.0000',
  shortCreditsPerShare: '24.0000',
  shortCreditsTotal: '2400.0000',
  effectiveShareCost: '83.5000',
  premiumRecoveredPercent: '106.6667'
}

function Harness({
  snapshot,
  ledger = XYZ_LEDGER
}: {
  snapshot: OptionSnapshot | undefined
  ledger?: PmccLedgerResult
}): React.JSX.Element {
  const { methods, schema } = useClosePmccForm(CTX, snapshot?.mid ?? null)
  return (
    <FormProvider {...methods}>
      <ClosePmccForm
        schema={schema}
        ticker="XYZ"
        leaps={XYZ_LEAPS}
        ledger={ledger}
        timeline={XYZ_CLOSE_TIMELINE}
        snapshot={snapshot}
        underlyingPrice="103.1000"
        today={CLOSE_TODAY}
        isPending={false}
        onSubmit={onSubmit}
        onClose={onClose}
      />
    </FormProvider>
  )
}

/** `quoted: false` opens the sheet with no LEAPS snapshot; `ledger` defaults to the XYZ one. */
function renderForm({
  quoted = true,
  ledger
}: { quoted?: boolean; ledger?: PmccLedgerResult } = {}): void {
  render(<Harness snapshot={quoted ? XYZ_LEAPS_SNAPSHOT : undefined} ledger={ledger} />)
}

const confirm = (): HTMLElement => screen.getByRole('button', { name: 'Confirm Close' })
const saleInput = (): HTMLElement => screen.getByLabelText('Sale price / share')
const fillDateInput = (): HTMLElement => screen.getByLabelText('Fill date')
const feesInput = (): HTMLElement => screen.getByLabelText('Fees')
const resultCard = (): HTMLElement => screen.getByRole('group', { name: 'Result' })

/** The value shown beside `label` in a card's summary row or stat. */
function valueOf(card: HTMLElement, label: string): string | null {
  return within(card).getByText(label).nextElementSibling?.textContent ?? null
}

async function replaceText(input: HTMLElement, text: string): Promise<void> {
  const user = userEvent.setup()
  await user.clear(input)
  if (text !== '') await user.type(input, text)
}

beforeEach(() => {
  onSubmit.mockClear()
  onClose.mockReset()
})

describe('ClosePmccForm — what it opens on', () => {
  it('heads the sheet with the eyebrow, the LEAPS as its title and what the close does', () => {
    renderForm()
    expect(screen.getByText('CLOSE POSITION')).toBeInTheDocument()
    expect(screen.getByText('XYZ $85.00 LEAPS · 2028-01-21')).toBeInTheDocument()
    expect(screen.getByText('sell to close · position ends')).toBeInTheDocument()
  })

  it('shows the held LEAPS in the Your LEAPS card', () => {
    renderForm()
    const card = screen.getByRole('group', { name: 'Your LEAPS' })
    expect(valueOf(card, 'Strike')).toBe('$85.00')
    expect(valueOf(card, 'Expires')).toBe('2028-01-21 · 186 DTE')
    expect(valueOf(card, 'Bought')).toBe('2027-07-09 at $23.50')
    expect(valueOf(card, 'Contracts')).toBe('1')
    expect(valueOf(card, 'LEAPS cost to date')).toBe('$22.50 / share')
    expect(valueOf(card, 'Mid')).toBe('$24.10 ($23.80 × $24.40)')
    expect(valueOf(card, 'Δ')).toBe('0.81')
    expect(valueOf(card, 'Intrinsic · extrinsic')).toBe('$18.10 · $6.00')
  })

  it('shows the position the sale settles against in the This position card', () => {
    renderForm()
    const card = screen.getByRole('group', { name: 'This position' })
    expect(
      within(card).getByText(
        '8 cycles · $14.00 / share credits realized · 62.2% of LEAPS cost recovered · held since 2026-09-14'
      )
    ).toBeInTheDocument()
    expect(valueOf(card, 'Cost basis')).toBe('$8.50 / share ($850.00)')
    expect(valueOf(card, 'Effective share cost')).toBe('$93.50')
  })

  it('opens with the mid as the sale price, today as the fill date and $0.00 fees', () => {
    renderForm()
    expect(saleInput()).toHaveValue('24.10')
    expect(fillDateInput()).toHaveValue('2027-07-19')
    expect(feesInput()).toHaveValue('0.00')
  })

  it('puts the bid and ask beside the mid default in the sale price hint', () => {
    renderForm()
    expect(screen.getByText('defaults to the mid · bid $23.80 · ask $24.40')).toBeInTheDocument()
  })

  it('prefixes the sale price and the fees with $', () => {
    renderForm()
    expect(saleInput().previousElementSibling).toHaveTextContent('$')
    expect(feesInput().previousElementSibling).toHaveTextContent('$')
  })

  it('warns that the close ends the position and keeps the history', () => {
    renderForm()
    expect(
      screen.getByText('This closes the position. Full leg history is preserved.')
    ).toBeInTheDocument()
  })

  it('enables Confirm Close on the defaults', async () => {
    renderForm()
    await waitFor(() => expect(confirm()).toBeEnabled())
  })

  it('Cancel closes the sheet', async () => {
    renderForm()
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})

describe('ClosePmccForm — the Result preview', () => {
  it('reconciles the $24.10 sale to the cost basis', () => {
    renderForm()
    const card = resultCard()
    expect(within(card).getByTestId('close-pmcc-cash-line')).toHaveTextContent(
      'Proceeds $2,410.00 · fees $0.00 · cost basis $850.00'
    )
    expect(valueOf(card, 'Proceeds · $24.10 × 100 sh')).toBe('+$2,410.00')
    expect(valueOf(card, 'Fees')).toBe('−$0.00')
    expect(valueOf(card, 'Cost basis')).toBe('−$850.00')
    expect(within(card).getByText('+183.5% of basis')).toBeInTheDocument()
    expect(
      within(card).getByText(
        'LEAPS cost $22.50 − credits $14.00 = cost basis $8.50 / share · matches the Cost basis drawer'
      )
    ).toBeInTheDocument()
  })

  it('shows a gain in the gain colour', () => {
    renderForm()
    expect(within(resultCard()).getByText('+$1,560.00')).toHaveClass('text-wb-green')
  })

  it('never shows the LEAPS-leg-alone +$160.00', () => {
    renderForm()
    // Positive control: the preview rendered its final P&L.
    expect(within(resultCard()).getByText('+$1,560.00')).toBeInTheDocument()
    expect(screen.queryByText(/\+\$160\.00/)).not.toBeInTheDocument()
  })

  it('takes typed fees off the result once', async () => {
    renderForm()
    await replaceText(feesInput(), '0.65')
    const card = resultCard()
    expect(within(card).getByTestId('close-pmcc-cash-line')).toHaveTextContent(
      'Proceeds $2,410.00 · fees $0.65 · cost basis $850.00'
    )
    expect(within(card).getByText('+$1,559.35')).toBeInTheDocument()
  })

  it('a $6.40 sale previews −$210.00 in the loss colour with the gold note, and stays confirmable', async () => {
    renderForm()
    await replaceText(saleInput(), '6.40')
    const card = resultCard()
    expect(within(card).getByText('−$210.00')).toHaveClass('text-wb-red')
    expect(
      within(card).getByText(
        'The LEAPS is being sold $16.10 / share below its cost to date; short-call credits of $14.00 recover all but $2.10'
      )
    ).toHaveClass('text-wb-gold')
    await waitFor(() => expect(confirm()).toBeEnabled())
  })

  it('a −$150.00 basis (credits exceed the LEAPS cost) shows the +$2,560.00 final P&L with no % of basis', () => {
    renderForm({ ledger: CREDITS_EXCEED_LEDGER })
    const card = resultCard()
    // Positive control: the preview rendered its final P&L (the XYZ case above shows its %).
    expect(within(card).getByText('+$2,560.00')).toHaveClass('text-wb-green')
    expect(within(card).queryByText(/% of basis/)).not.toBeInTheDocument()
  })

  it('a winning sale shows no loss note', () => {
    renderForm()
    // Positive control: the preview rendered.
    expect(within(resultCard()).getByText('+$1,560.00')).toBeInTheDocument()
    expect(screen.queryByText(/below its cost to date/)).not.toBeInTheDocument()
  })
})

describe('ClosePmccForm — invalid entries', () => {
  it('a sale price of 0 shows the engine message beside the sale price and disables Confirm Close', async () => {
    renderForm()
    await replaceText(saleInput(), '0')
    await waitFor(() =>
      expect(saleInput()).toHaveAccessibleDescription('Sale price must be greater than zero')
    )
    expect(confirm()).toBeDisabled()
  })

  it('an emptied sale price reads Enter a sale price and disables Confirm Close', async () => {
    renderForm()
    await replaceText(saleInput(), '')
    await waitFor(() => expect(saleInput()).toHaveAccessibleDescription('Enter a sale price'))
    expect(confirm()).toBeDisabled()
  })

  it.each([
    ['2027-07-15', 'Fill date cannot be before the last short call was retired (2027-07-16)'],
    ['2027-07-20', 'Fill date cannot be in the future']
  ])(
    'a fill date of %s shows %j beside the fill date and disables Confirm Close',
    async (fillDate, message) => {
      renderForm()
      await waitFor(() => expect(confirm()).toBeEnabled())
      await replaceText(fillDateInput(), fillDate)
      await waitFor(() => expect(fillDateInput()).toHaveAccessibleDescription(message))
      expect(confirm()).toBeDisabled()
    }
  )

  it('negative fees show the engine message beside the fees and disable Confirm Close', async () => {
    renderForm()
    await waitFor(() => expect(confirm()).toBeEnabled())
    await replaceText(feesInput(), '-1')
    await waitFor(() => expect(feesInput()).toHaveAccessibleDescription('Fees cannot be negative.'))
    expect(confirm()).toBeDisabled()
  })
})

describe('ClosePmccForm — no quote', () => {
  it('reads the quote figures as —, leaves the sale price empty and asks for the fill', () => {
    renderForm({ quoted: false })
    const card = screen.getByRole('group', { name: 'Your LEAPS' })
    expect(valueOf(card, 'Mid')).toBe('—')
    expect(valueOf(card, 'Δ')).toBe('—')
    expect(valueOf(card, 'Intrinsic · extrinsic')).toBe('—')
    expect(saleInput()).toHaveValue('')
    expect(screen.getByText('no quote — type your fill')).toBeInTheDocument()
  })

  it('shows the placeholder in the Result card and disables Confirm Close until a price is typed', () => {
    renderForm({ quoted: false })
    expect(
      within(resultCard()).getByText('Enter the sale price to preview the result.')
    ).toBeInTheDocument()
    expect(confirm()).toBeDisabled()
  })

  it('typing $24.10 shows the figures and enables Confirm Close', async () => {
    renderForm({ quoted: false })
    await replaceText(saleInput(), '24.10')
    expect(within(resultCard()).getByText('+$1,560.00')).toBeInTheDocument()
    expect(
      screen.queryByText('Enter the sale price to preview the result.')
    ).not.toBeInTheDocument()
    await waitFor(() => expect(confirm()).toBeEnabled())
  })
})
