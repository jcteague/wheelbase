// [US-111] The Record Assignment sheet's emphasized Result card: one layout per settlement family,
// the realized P&L or the cycle net in its tone, the forfeit and below-cost notes, and a
// placeholder while a price is missing.
import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { AssignmentResultView } from '../lib/pmcc-assignment-view'
import { RecordPmccAssignmentResultCard } from './RecordPmccAssignmentResultCard'

/** The AC's exercise of the XYZ LEAPS (data-model § 7). */
const EXERCISE_VIEW: AssignmentResultView = {
  kind: 'CLOSING',
  cashLine:
    'Pay $8,500.00 for 100 shares at $85.00 · deliver at $118.00 for $11,800.00 · settlement cash +$3,300.00',
  realizedLine: 'Realized P&L +$2,645.00 — settlement cash $3,300.00 less cost basis $655.00',
  realizedTone: 'gain',
  forfeitNote: 'Forfeits $80.00 of extrinsic value',
  belowCostNote: null
}

/** The loss case: the $99 short under a $99.65 effective share cost. */
const LOSS_VIEW: AssignmentResultView = {
  kind: 'CLOSING',
  cashLine:
    'Pay $8,000.00 for 100 shares at $80.00 · deliver at $99.00 for $9,900.00 · settlement cash +$1,900.00',
  realizedLine: 'Realized P&L −$65.00 — settlement cash $1,900.00 less cost basis $1,965.00',
  realizedTone: 'loss',
  forfeitNote: null,
  belowCostNote:
    'The short strike sat below your effective share cost of $99.65 — this assignment locks in a loss on the diagonal'
}

/** The AC's cover and keep: 100 shares at $121.40. */
const COVER_VIEW: AssignmentResultView = {
  kind: 'COVER',
  cashLine: 'Buy 100 shares −$12,140.00 · deliver at $118.00 +$11,800.00 · cost to cover −$340.00',
  cycleNetLine: 'Cycle 9 net −$1.45 / share (−$145.00)',
  cycleNetTone: 'loss',
  basisAfterLine:
    'Cost basis after: $9.95 / share (from $6.55) · effective share cost $94.95 (from $91.55)'
}

const card = (): HTMLElement => screen.getByRole('group', { name: 'Result' })

describe('RecordPmccAssignmentResultCard', () => {
  it('asks for the prices while one is missing', () => {
    render(<RecordPmccAssignmentResultCard view={null} />)
    expect(within(card()).getByText('Enter the prices to preview the result.')).toBeVisible()
  })

  it('shows a closing settlement: the cash line, the realized P&L in green and the forfeit note', () => {
    render(<RecordPmccAssignmentResultCard view={EXERCISE_VIEW} />)
    expect(screen.getByTestId('pmcc-assignment-cash-line')).toHaveTextContent(
      'Pay $8,500.00 for 100 shares at $85.00 · deliver at $118.00 for $11,800.00 · settlement cash +$3,300.00'
    )
    const realized = screen.getByTestId('pmcc-assignment-realized')
    expect(realized).toHaveTextContent(
      'Realized P&L +$2,645.00 — settlement cash $3,300.00 less cost basis $655.00'
    )
    expect(realized).toHaveClass('text-wb-green')
    expect(within(card()).getByText('Forfeits $80.00 of extrinsic value')).toBeVisible()
    expect(screen.queryByText(/effective share cost/)).not.toBeInTheDocument()
  })

  it('shows a loss in red with the below-cost note', () => {
    render(<RecordPmccAssignmentResultCard view={LOSS_VIEW} />)
    expect(screen.getByTestId('pmcc-assignment-realized')).toHaveClass('text-wb-red')
    expect(
      within(card()).getByText(
        'The short strike sat below your effective share cost of $99.65 — this assignment locks in a loss on the diagonal'
      )
    ).toBeVisible()
    expect(screen.queryByText(/Forfeits/)).not.toBeInTheDocument()
  })

  it('shows cover and keep: the cash line, the cycle net in red and the basis after', () => {
    render(<RecordPmccAssignmentResultCard view={COVER_VIEW} />)
    expect(screen.getByTestId('pmcc-assignment-cash-line')).toHaveTextContent(
      'Buy 100 shares −$12,140.00 · deliver at $118.00 +$11,800.00 · cost to cover −$340.00'
    )
    const cycleNet = screen.getByTestId('pmcc-assignment-cycle-net')
    expect(cycleNet).toHaveTextContent('Cycle 9 net −$1.45 / share (−$145.00)')
    expect(cycleNet).toHaveClass('text-wb-red')
    expect(screen.getByTestId('pmcc-assignment-basis-after')).toHaveTextContent(
      'Cost basis after: $9.95 / share (from $6.55) · effective share cost $94.95 (from $91.55)'
    )
    expect(screen.queryByTestId('pmcc-assignment-realized')).not.toBeInTheDocument()
  })

  it('shows a cycle that still nets a credit in green', () => {
    render(
      <RecordPmccAssignmentResultCard
        view={{
          ...COVER_VIEW,
          cycleNetLine: 'Cycle 9 net +$2.45 / share (+$245.00)',
          cycleNetTone: 'gain'
        }}
      />
    )
    expect(screen.getByTestId('pmcc-assignment-cycle-net')).toHaveClass('text-wb-green')
  })
})
