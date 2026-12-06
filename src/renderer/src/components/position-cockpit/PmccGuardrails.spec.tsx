// [US-118] The four-cell guardrails strip under the PMCC hero.
import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { GuardrailCell } from '../../lib/pmcc-cockpit-display'
import { BACKGROUND_GUARDRAILS, CLOSED_MODEL } from './PmccCockpit.fixture'
import { PmccGuardrails } from './PmccGuardrails'

const strip = (): HTMLElement => screen.getByRole('region', { name: 'PMCC guardrails' })

function withPremium(premium: GuardrailCell): GuardrailCell[] {
  return BACKGROUND_GUARDRAILS.map((cell) => (cell.label === premium.label ? premium : cell))
}

describe('PmccGuardrails', () => {
  it('renders the four cells in order, labels written upper-case', () => {
    render(<PmccGuardrails cells={BACKGROUND_GUARDRAILS} />)
    const cells = ['effective-share-cost', 'coverage', 'premium-recovered', 'cycles'].map((slug) =>
      within(strip()).getByTestId(`guardrail-${slug}`)
    )
    expect(cells.map((cell) => cell.firstElementChild?.textContent)).toEqual([
      'EFFECTIVE SHARE COST',
      'COVERAGE',
      'PREMIUM RECOVERED',
      'CYCLES'
    ])
    cells.slice(1).forEach((later, i) => {
      expect(
        cells[i].compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy()
    })
  })

  it('shows each cell value and sub-line', () => {
    render(<PmccGuardrails cells={BACKGROUND_GUARDRAILS} />)
    const esc = within(strip()).getByTestId('guardrail-effective-share-cost')
    expect(within(esc).getByText('$91.55')).toBeInTheDocument()
    expect(
      within(esc).getByText('short $118.00 is +$26.45 above · call-away locks in +$2,645.00')
    ).toBeInTheDocument()
    const cycles = within(strip()).getByTestId('guardrail-cycles')
    expect(within(cycles).getByText('9 · 8 closed · 1 open')).toBeInTheDocument()
    expect(within(cycles).getByText('+$1.75 avg net · 44d uncovered')).toBeInTheDocument()
  })

  it('colours a green cell green and leaves a default cell primary', () => {
    render(<PmccGuardrails cells={BACKGROUND_GUARDRAILS} />)
    const coverage = within(strip()).getByTestId('guardrail-coverage')
    expect(coverage).toHaveAttribute('data-tone', 'green')
    expect(within(coverage).getByText('154 days slack')).toHaveClass('text-wb-green')
    expect(within(strip()).getByText('9 · 8 closed · 1 open')).toHaveClass('text-wb-text-primary')
  })

  it('carries text-wb-red on a red sub-line', () => {
    render(
      <PmccGuardrails
        cells={BACKGROUND_GUARDRAILS.map((cell) =>
          cell.label === 'COVERAGE'
            ? {
                label: 'COVERAGE',
                value: '−29 days',
                sub: 'short outlasts the LEAPS · US-102 rejects new legs in this shape',
                tone: 'red'
              }
            : cell
        )}
      />
    )
    const coverage = within(strip()).getByTestId('guardrail-coverage')
    expect(coverage).toHaveAttribute('data-tone', 'red')
    expect(
      within(coverage).getByText('short outlasts the LEAPS · US-102 rejects new legs in this shape')
    ).toHaveClass('text-wb-red')
    expect(within(coverage).getByText('−29 days')).toHaveClass('text-wb-red')
  })

  it('mutes a closed strip', () => {
    render(<PmccGuardrails cells={CLOSED_MODEL.guardrails} />)
    const esc = within(strip()).getByTestId('guardrail-effective-share-cost')
    expect(esc).toHaveAttribute('data-tone', 'muted')
    expect(within(esc).getByText('$91.55')).toHaveClass('text-wb-text-muted')
  })

  it('meters the premium recovered to one decimal, green under 100%', () => {
    render(<PmccGuardrails cells={BACKGROUND_GUARDRAILS} />)
    const meter = within(strip()).getByRole('meter', { name: 'Premium recovered' })
    expect(meter).toHaveAttribute('aria-valuenow', '70.9')
    expect(meter).toHaveAttribute('aria-valuetext', '70.9%')
    expect(meter).toHaveAttribute('aria-valuemin', '0')
    expect(meter).toHaveAttribute('aria-valuemax', '100')
    expect(meter).toHaveAttribute('data-tone', 'green')
  })

  it.each([
    // 70.85 → 70.9 half up; the fraction 0.7085 is what premiumRecoveredFraction('70.8500') gives
    ['70.9%', 0.7085, '70.9'],
    // 70.55 → 70.6 half up, though (0.7055 × 100).toFixed(1) reads 70.5 in float
    ['70.6%', 0.7055, '70.6']
  ])(
    'reads the cell value %s as the meter value, not its float fraction',
    (value, fraction, now) => {
      render(
        <PmccGuardrails
          cells={withPremium({
            label: 'PREMIUM RECOVERED',
            value,
            sub: '$15.94 of $22.50',
            tone: 'default',
            meter: { fraction, tone: 'green' }
          })}
        />
      )
      const meter = within(strip()).getByRole('meter', { name: 'Premium recovered' })
      expect(meter).toHaveAttribute('aria-valuenow', now)
      expect(meter).toHaveAttribute('aria-valuetext', value)
    }
  )

  it('turns the meter gold once the LEAPS is paid for, reading 112.0% past its full bar', () => {
    // premiumRecoveredFraction clamps 112.0 to a full bar: 1
    render(
      <PmccGuardrails
        cells={withPremium({
          label: 'PREMIUM RECOVERED',
          value: '112.0%',
          sub: '$25.20 of $22.50',
          tone: 'gold',
          meter: { fraction: 1, tone: 'gold' }
        })}
      />
    )
    const meter = within(strip()).getByRole('meter', { name: 'Premium recovered' })
    expect(meter).toHaveAttribute('aria-valuenow', '112')
    expect(meter).toHaveAttribute('aria-valuemax', '112')
    expect(meter).toHaveAttribute('aria-valuetext', '112.0%')
    expect(meter).toHaveAttribute('data-tone', 'gold')
  })

  it('draws no meter when the premium recovered has no fraction', () => {
    render(
      <PmccGuardrails
        cells={withPremium({
          label: 'PREMIUM RECOVERED',
          value: '—',
          sub: '$0.00 of $0.00',
          tone: 'default'
        })}
      />
    )
    expect(within(strip()).getByTestId('guardrail-premium-recovered')).toHaveTextContent('—')
    expect(within(strip()).queryByRole('meter')).not.toBeInTheDocument()
  })

  it('names no region Coverage', () => {
    render(<PmccGuardrails cells={BACKGROUND_GUARDRAILS} />)
    expect(strip()).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: /coverage/i })).not.toBeInTheDocument()
  })
})
