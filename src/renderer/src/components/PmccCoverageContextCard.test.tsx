// [US-119] The retire sheets' Coverage card: the LEAPS that stays open, with its DTE counted from
// the sheet's valuation day.
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { PmccCoverageContextCard } from './PmccCoverageContextCard'

const card = (): HTMLElement => screen.getByRole('group', { name: 'Coverage · stays open' })

describe('PmccCoverageContextCard', () => {
  it('heads the card `Coverage · stays open`', () => {
    render(
      <PmccCoverageContextCard
        leaps={{ strike: '85.0000', expiration: '2028-01-21' }}
        today="2027-07-19"
      />
    )
    expect(screen.getByText('Coverage · stays open')).toBeInTheDocument()
  })

  it('shows the LEAPS strike, expiration and DTE from today (cycle 8 open)', () => {
    render(
      <PmccCoverageContextCard
        leaps={{ strike: '85.0000', expiration: '2028-01-21' }}
        today="2027-07-19"
      />
    )
    expect(card()).toHaveTextContent('$85.00 · 2028-01-21 · 186 DTE')
  })

  it('counts the DTE from the passed day, not the clock (cycle 5 open)', () => {
    render(
      <PmccCoverageContextCard
        leaps={{ strike: '80.0000', expiration: '2027-09-17' }}
        today="2027-04-02"
      />
    )
    expect(card()).toHaveTextContent('$80.00 · 2027-09-17 · 168 DTE')
  })
})
