// [US-112] Tier 2's IV row: the short-call and LEAPS readings of the same number, side by side.
import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { leapsContext, shortCallContext } from '../../lib/ivr-context'
import type { PmccIvrContext } from '../../lib/pmcc-card-display'
import { ivrReading } from '../../test-fixtures/ivr-pairs'
import { IvrContextRow } from './IvrContextRow'

function contextFor(value: string, state: 'fresh' | 'stale' = 'fresh'): PmccIvrContext {
  const ivr = ivrReading(value, state, state === 'stale' ? 5 : 1)
  return {
    short: shortCallContext({
      ivr,
      hasShortCall: true,
      earningsBeforeShortExpiry: false,
      nextEarnings: null
    }),
    leaps: leapsContext({ ivr, leapsInRollWindow: false })
  }
}

function renderRow(context: PmccIvrContext): HTMLElement[] {
  render(<IvrContextRow context={context} />)
  return within(screen.getByRole('list', { name: 'IV context' })).getAllByRole('listitem')
}

describe('IvrContextRow', () => {
  it('shows the short-call cell then the LEAPS cell, each a status in its tone and a sentence', () => {
    const [short, leaps] = renderRow(contextFor('62'))

    expect(short).toHaveAttribute('data-testid', 'pmcc-ivr-context-short')
    expect(short).toHaveAttribute('data-status', 'RICH')
    expect(short).toHaveAttribute('data-tone', 'green')
    expect(short).toHaveTextContent(
      /^Short-call IV contextRICHpremium is rich — a roll up-and-out collects more than usual$/
    )
    expect(within(short).getByText('RICH')).toHaveClass('text-wb-green')

    expect(leaps).toHaveAttribute('data-testid', 'pmcc-ivr-context-leaps')
    expect(leaps).toHaveAttribute('data-status', 'PRICEY TO ROLL')
    expect(leaps).toHaveAttribute('data-tone', 'gold')
    expect(leaps).toHaveTextContent(
      /^LEAPS IV contextPRICEY TO ROLLIV inflates the LEAPS mark and any roll — some of this P&L is vega$/
    )
    expect(within(leaps).getByText('PRICEY TO ROLL')).toHaveClass('text-wb-gold')
  })

  it('reads the thin reading the other way round', () => {
    const [short, leaps] = renderRow(contextFor('22'))

    expect(within(short).getByText('THIN')).toHaveClass('text-wb-gold')
    expect(within(leaps).getByText('CHEAP TO ROLL')).toHaveClass('text-wb-green')
  })

  it('withholds both cells the same way for a stale reading, muted', () => {
    const cells = renderRow(contextFor('62', 'stale'))

    for (const cell of cells) {
      expect(cell).toHaveAttribute('data-tone', 'muted')
      expect(within(cell).getByText('Stale · —')).toHaveClass('text-wb-text-muted')
      expect(cell).toHaveTextContent(
        '5 trading days old — collect a fresh reading before acting on it'
      )
    }
  })

  it('is not one of the seven tier-2 detail cells and carries no inline style', () => {
    const cells = renderRow(contextFor('62'))

    expect(screen.queryByTestId('tier2-cell')).not.toBeInTheDocument()
    expect(cells).toHaveLength(2)
    for (const el of screen.getByRole('list', { name: 'IV context' }).querySelectorAll('*')) {
      expect(el).not.toHaveAttribute('style')
    }
  })
})
