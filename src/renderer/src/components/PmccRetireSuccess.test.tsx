// [US-119] The retire sheets' success view: outcome badge, the cycle's net and the next step.
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PmccRetireSuccess, type PmccRetireSuccessProps } from './PmccRetireSuccess'

const onSellNextShort = vi.fn()
const onClose = vi.fn()

function renderSuccess(overrides: Partial<PmccRetireSuccessProps> = {}): void {
  render(
    <PmccRetireSuccess
      eyebrow="RECORD EXPIRATION"
      title="XYZ $112.00 call · 2027-07-16"
      outcome="EXPIRED"
      netLine="Cycle 8 net +$2.40 / share (+$240.00) · 100% of max"
      onSellNextShort={onSellNextShort}
      onClose={onClose}
      {...overrides}
    />
  )
}

const result = (): HTMLElement => screen.getByRole('group', { name: 'Recorded' })

beforeEach(() => {
  onSellNextShort.mockReset()
  onClose.mockReset()
})

describe('PmccRetireSuccess', () => {
  it('shows the eyebrow and the retired contract as the title', () => {
    renderSuccess()
    expect(screen.getByText('RECORD EXPIRATION')).toBeInTheDocument()
    expect(screen.getByText('XYZ $112.00 call · 2027-07-16')).toBeInTheDocument()
  })

  it('badges an expiration `Expired worthless` in the settled green', () => {
    renderSuccess()
    expect(screen.getByText('Expired worthless')).toHaveClass('text-wb-green')
  })

  it('badges an early close `Closed early`', () => {
    renderSuccess({ outcome: 'CLOSED' })
    expect(screen.getByText('Closed early')).toHaveClass('text-wb-green')
  })

  it('shows the net line it is given', () => {
    renderSuccess({
      outcome: 'CLOSED',
      netLine: '+$1.65 / share (+$165.00) · 75.0% of max captured · 18 days held'
    })
    expect(result()).toHaveTextContent(
      '+$1.65 / share (+$165.00) · 75.0% of max captured · 18 days held'
    )
  })

  it('reads `—` when there is no net line', () => {
    renderSuccess({ netLine: null })
    expect(result()).toHaveTextContent(/^Expired worthless—$/)
  })

  it('`Sell the next short call →` calls onSellNextShort, not onClose', async () => {
    renderSuccess()
    await userEvent.click(screen.getByRole('button', { name: 'Sell the next short call →' }))
    expect(onSellNextShort).toHaveBeenCalledTimes(1)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('`Done` calls onClose, not onSellNextShort', async () => {
    renderSuccess()
    await userEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onSellNextShort).not.toHaveBeenCalled()
  })
})
