// [US-120] The Close Position sheet's success state: the realized Final P&L in its tone, what the
// position earned over its life, and `Back to positions` → the list (no annualized figure: ClosePmccSheet.test).
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ClosePmccSuccessView } from '../lib/pmcc-close-view'
import { ClosePmccSuccess } from './ClosePmccSuccess'

const mockNavigate = vi.fn()
vi.mock('wouter', () => ({ useLocation: () => ['/positions/pmcc-xyz', mockNavigate] }))

/** The XYZ LEAPS sold at $24.10 on 2027-07-19 (data-model § 6). */
const XYZ_SUCCESS: ClosePmccSuccessView = {
  finalPnl: '+$1,560.00',
  tone: 'gain',
  summary: 'held 308 days · 8 cycles · 62.2% of LEAPS cost recovered by credits',
  detail:
    'XYZ $85.00 LEAPS · 2028-01-21 sold to close at $24.10 on 2027-07-19 · cost basis $8.50 / share unchanged'
}

const onClose = vi.fn()

function renderSuccess(view: ClosePmccSuccessView = XYZ_SUCCESS): void {
  render(<ClosePmccSuccess view={view} closedDate="2027-07-19" onClose={onClose} />)
}

beforeEach(() => {
  mockNavigate.mockReset()
  onClose.mockReset()
})

describe('ClosePmccSuccess', () => {
  it('heads the view PMCC closed, with the day it was sold', () => {
    renderSuccess()
    expect(screen.getByText('CLOSE POSITION')).toBeInTheDocument()
    expect(screen.getByText('PMCC closed')).toBeInTheDocument()
    expect(screen.getByText('sold to close 2027-07-19')).toBeInTheDocument()
  })

  it('shows the Final P&L in the gain colour, the life summary and what was sold', () => {
    renderSuccess()
    expect(screen.getByText('Final P&L')).toBeInTheDocument()
    expect(screen.getByText('+$1,560.00')).toHaveClass('text-wb-green')
    expect(
      screen.getByText('held 308 days · 8 cycles · 62.2% of LEAPS cost recovered by credits')
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        'XYZ $85.00 LEAPS · 2028-01-21 sold to close at $24.10 on 2027-07-19 · cost basis $8.50 / share unchanged'
      )
    ).toBeInTheDocument()
  })

  it('shows a losing close in the loss colour', () => {
    renderSuccess({ ...XYZ_SUCCESS, finalPnl: '−$210.00', tone: 'loss' })
    expect(screen.getByText('−$210.00')).toHaveClass('text-wb-red')
  })

  it('Back to positions navigates to the list', async () => {
    renderSuccess()
    await userEvent.click(screen.getByRole('button', { name: 'Back to positions' }))
    expect(mockNavigate).toHaveBeenCalledWith('/')
  })

  it('the header close button closes the sheet without navigating', async () => {
    renderSuccess()
    await userEvent.click(screen.getByRole('button', { name: 'Close sheet' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(mockNavigate).not.toHaveBeenCalled()
  })
})
