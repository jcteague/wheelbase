// [US-118] The PMCC cockpit: the hero over the guardrails strip, both from one view model.
import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { BACKGROUND_MODEL, NEUTRAL_MODEL } from './PmccCockpit.fixture'
import { PmccCockpit } from './PmccCockpit'

describe('PmccCockpit', () => {
  it('renders the hero above the guardrails strip', () => {
    render(<PmccCockpit ticker="XYZ" model={BACKGROUND_MODEL} />)
    const hero = screen.getByRole('region', { name: 'PMCC status' })
    const guardrails = screen.getByRole('region', { name: 'PMCC guardrails' })
    expect(hero.compareDocumentPosition(guardrails) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(within(hero).getByTestId('pmcc-net-pnl')).toHaveTextContent('+$1,775.00')
    expect(within(guardrails).getByText('154 days slack')).toBeInTheDocument()
  })

  it('keeps the guardrails under a neutral hero', () => {
    render(<PmccCockpit ticker="XYZ" model={NEUTRAL_MODEL} />)
    expect(screen.getByRole('region', { name: 'PMCC status' })).toHaveTextContent('PMCC_ASSIGNED')
    expect(
      within(screen.getByRole('region', { name: 'PMCC guardrails' })).getByText(
        '9 · 9 closed · 0 open'
      )
    ).toBeInTheDocument()
  })
})
