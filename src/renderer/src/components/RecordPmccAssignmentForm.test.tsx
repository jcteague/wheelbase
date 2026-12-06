// [US-111] The Record Assignment sheet's body: the assigned short and the LEAPS cards, the three
// settlements as a radio group, the inputs each settlement reads (swapped with `useWatch`), the
// settlement date that follows an untouched assignment date, the live Result card, and the
// confirm button judged from the values.
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { FormProvider } from 'react-hook-form'
import { describe, expect, it, vi } from 'vitest'
import type { OptionSnapshot } from '../api/market-data'
import { useAssignPmccForm } from '../hooks/useAssignPmccForm'
import type { PmccAssignmentContext } from '../lib/pmcc-assignment-view'
import type { PmccAssignmentSettlement } from '../../../main/schemas'
import {
  XYZ_ASSIGNMENT_CONTEXT,
  XYZ_ASSIGNMENT_LEAPS_SNAPSHOT,
  XYZ_ASSIGNMENT_PRICE
} from '../test-fixtures/pmcc-assignment'
import { RecordPmccAssignmentForm } from './RecordPmccAssignmentForm'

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

type HarnessProps = {
  ctx?: PmccAssignmentContext
  settlement?: PmccAssignmentSettlement
  snapshot?: OptionSnapshot | null
}

function Harness({
  ctx = XYZ_ASSIGNMENT_CONTEXT,
  settlement = 'SELL_AND_COVER',
  snapshot = XYZ_ASSIGNMENT_LEAPS_SNAPSHOT
}: HarnessProps): React.JSX.Element {
  const { methods, schema } = useAssignPmccForm(ctx, {
    settlement,
    mid: snapshot?.mid ?? null,
    underlyingPrice: XYZ_ASSIGNMENT_PRICE
  })
  return (
    <FormProvider {...methods}>
      <RecordPmccAssignmentForm
        schema={schema}
        ctx={ctx}
        snapshot={snapshot}
        underlyingPrice={XYZ_ASSIGNMENT_PRICE}
        isPending={false}
        onSubmit={(event) => event.preventDefault()}
        onClose={() => {}}
      />
    </FormProvider>
  )
}

const confirm = (): HTMLElement => screen.getByRole('button', { name: 'Confirm Assignment' })
const radio = (name: string): HTMLElement => screen.getByRole('radio', { name })
const EXERCISE = 'Exercise the LEAPS'
const SELL_AND_COVER = 'Sell the LEAPS and buy shares to deliver'
const COVER_AND_KEEP = 'Buy shares to deliver, keep the LEAPS'

/** The value shown beside `label` in a card's stat. */
function valueOf(card: HTMLElement, label: string): string | null {
  return within(card).getByText(label).nextElementSibling?.textContent ?? null
}

async function replaceText(input: HTMLElement, text: string): Promise<void> {
  const user = userEvent.setup()
  await user.clear(input)
  if (text !== '') await user.type(input, text)
}

describe('RecordPmccAssignmentForm — the cards', () => {
  it('lays out the assigned short call and its delivery', () => {
    render(<Harness />)
    const card = screen.getByRole('group', { name: 'Assigned short call' })
    expect(valueOf(card, 'Strike')).toBe('$118.00')
    expect(valueOf(card, 'Expiration')).toBe('2027-08-20')
    expect(valueOf(card, 'Sold')).toBe('2027-07-23 at $1.95')
    expect(valueOf(card, 'Held')).toBe('28 days')
    expect(
      within(card).getByText('100 shares delivered at $118.00 = $11,800.00 received')
    ).toBeVisible()
  })

  it('lays out the LEAPS with its mid, DTE, intrinsic and extrinsic', () => {
    render(<Harness />)
    const card = screen.getByRole('group', { name: 'Your LEAPS' })
    expect(valueOf(card, 'Strike')).toBe('$85.00')
    expect(valueOf(card, 'Expiration')).toBe('2028-01-21 · 151 DTE')
    expect(valueOf(card, 'Mid')).toBe('$37.20 ($37.00 × $37.40)')
    expect(within(card).getByText('intrinsic $36.40 · extrinsic $0.80')).toBeVisible()
  })

  it('counts the days held to the assignment date typed', async () => {
    render(<Harness />)
    await replaceText(screen.getByLabelText('Assignment date'), '2027-08-11')
    expect(valueOf(screen.getByRole('group', { name: 'Assigned short call' }), 'Held')).toBe(
      '19 days'
    )
  })
})

describe('RecordPmccAssignmentForm — the settlements', () => {
  it('offers the three settlements with their notes', () => {
    render(<Harness />)
    const group = screen.getByRole('radiogroup', { name: 'Settlement' })
    expect(within(group).getAllByRole('radio')).toHaveLength(3)
    expect(radio(EXERCISE)).toHaveAccessibleDescription(
      'forfeits $80.00 extrinsic · position closes'
    )
    expect(radio(SELL_AND_COVER)).toHaveAccessibleDescription(
      'captures the extrinsic · position closes better than exercising by $80.00 — the extrinsic value the exercise would forfeit'
    )
    expect(radio(COVER_AND_KEEP)).toHaveAccessibleDescription(
      'cycle nets a loss · position continues LEAPS-only'
    )
    expect(radio(SELL_AND_COVER)).toBeChecked()
  })

  it('sell and cover reads both prices, the settlement date and both fees', () => {
    render(<Harness />)
    expect(screen.getByLabelText('LEAPS sale price / share')).toHaveValue('37.20')
    expect(screen.getByLabelText('Share purchase price')).toHaveValue('121.40')
    expect(screen.getByLabelText('Settlement date')).toHaveValue('2027-08-20')
    expect(screen.getByLabelText('LEAPS fees')).toHaveValue('0.00')
    expect(screen.getByLabelText('Share fees')).toHaveValue('0.00')
    expect(screen.getByTestId('pmcc-assignment-cash-line')).toHaveTextContent(
      'Sell LEAPS +$3,720.00 · buy 100 shares −$12,140.00 · deliver at $118.00 +$11,800.00 · settlement cash +$3,380.00'
    )
    expect(screen.getByTestId('pmcc-assignment-realized')).toHaveTextContent(
      'Realized P&L +$2,725.00 — settlement cash $3,380.00 less cost basis $655.00'
    )
  })

  it('exercise hides the prices and the settlement date and previews the exercise', async () => {
    render(<Harness />)
    await userEvent.click(radio(EXERCISE))
    expect(screen.queryByLabelText('LEAPS sale price / share')).toBeNull()
    expect(screen.queryByLabelText('Share purchase price')).toBeNull()
    expect(screen.queryByLabelText('Settlement date')).toBeNull()
    expect(screen.queryByLabelText('Share fees')).toBeNull()
    expect(screen.getByLabelText('LEAPS fees')).toBeVisible()
    expect(screen.getByTestId('pmcc-assignment-cash-line')).toHaveTextContent(
      'Pay $8,500.00 for 100 shares at $85.00 · deliver at $118.00 for $11,800.00 · settlement cash +$3,300.00'
    )
    expect(screen.getByText('Forfeits $80.00 of extrinsic value')).toBeVisible()
  })

  it('cover and keep reads only the share price, the settlement date and its fee', async () => {
    render(<Harness />)
    await userEvent.click(radio(COVER_AND_KEEP))
    expect(screen.queryByLabelText('LEAPS sale price / share')).toBeNull()
    expect(screen.queryByLabelText('LEAPS fees')).toBeNull()
    expect(screen.getByLabelText('Share purchase price')).toHaveValue('121.40')
    expect(screen.getByLabelText('Settlement date')).toBeVisible()
    expect(screen.getByLabelText('Share fees')).toBeVisible()
    expect(screen.getByTestId('pmcc-assignment-cycle-net')).toHaveTextContent(
      'Cycle 9 net −$1.45 / share (−$145.00)'
    )
    expect(screen.getByTestId('pmcc-assignment-basis-after')).toHaveTextContent(
      'Cost basis after: $9.95 / share (from $6.55) · effective share cost $94.95 (from $91.55)'
    )
  })

  it('keeps a typed price across a switch of settlement', async () => {
    render(<Harness />)
    await replaceText(screen.getByLabelText('LEAPS sale price / share'), '37.50')
    await userEvent.click(radio(COVER_AND_KEEP))
    await userEvent.click(radio(SELL_AND_COVER))
    expect(screen.getByLabelText('LEAPS sale price / share')).toHaveValue('37.50')
    expect(screen.getByTestId('pmcc-assignment-realized')).toHaveTextContent(
      'Realized P&L +$2,755.00'
    )
  })

  it('reads a missing LEAPS quote as unknown extrinsic', () => {
    render(<Harness settlement="EXERCISE" snapshot={null} />)
    expect(radio(EXERCISE)).toHaveAccessibleDescription(
      'extrinsic unknown (no LEAPS quote) · position closes'
    )
    expect(valueOf(screen.getByRole('group', { name: 'Your LEAPS' }), 'Mid')).toBe('—')
    expect(radio(EXERCISE)).toBeChecked()
  })
})

describe('RecordPmccAssignmentForm — the dates', () => {
  it('moves an untouched settlement date with the assignment date', async () => {
    render(<Harness />)
    await replaceText(screen.getByLabelText('Assignment date'), '2027-08-19')
    expect(screen.getByLabelText('Settlement date')).toHaveValue('2027-08-19')
    expect(screen.getByTestId('sheet-subtitle')).toHaveTextContent('assigned 2027-08-19')
  })

  it('keeps a settlement date the trader typed', async () => {
    render(<Harness />)
    await replaceText(screen.getByLabelText('Settlement date'), '2027-08-23')
    await replaceText(screen.getByLabelText('Assignment date'), '2027-08-19')
    expect(screen.getByLabelText('Settlement date')).toHaveValue('2027-08-23')
  })
})

describe('RecordPmccAssignmentForm — confirm', () => {
  it('is enabled for the defaults', () => {
    render(<Harness />)
    expect(confirm()).toBeEnabled()
  })

  it('a missing price shows the placeholder and disables confirm', async () => {
    render(<Harness />)
    await replaceText(screen.getByLabelText('Share purchase price'), '')
    expect(screen.getByText('Enter the prices to preview the result.')).toBeVisible()
    expect(confirm()).toBeDisabled()
  })
})
