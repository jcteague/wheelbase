// [US-111] The Record Assignment sheet's success state, by settlement family: a closing settlement
// reads `PMCC closed` with its final P&L and leaves for the list; cover and keep reads `Short call
// covered` with the basis it raised and offers the next short call.
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  XYZ_COVER_AND_KEEP_RESPONSE,
  XYZ_SELL_AND_COVER_RESPONSE
} from '../test-fixtures/pmcc-assignment'
import { RecordPmccAssignmentSuccess } from './RecordPmccAssignmentSuccess'

const mockNavigate = vi.fn()
vi.mock('wouter', () => ({ useLocation: () => ['/positions/pmcc-xyz', mockNavigate] }))

const onClose = vi.fn()
const onSellNextShort = vi.fn()

beforeEach(() => {
  mockNavigate.mockReset()
  onClose.mockReset()
  onSellNextShort.mockReset()
})

function renderSuccess(
  response: Parameters<typeof RecordPmccAssignmentSuccess>[0]['response']
): void {
  render(
    <RecordPmccAssignmentSuccess
      response={response}
      onSellNextShort={onSellNextShort}
      onClose={onClose}
    />
  )
}

describe('RecordPmccAssignmentSuccess — a closing settlement', () => {
  it('reads PMCC closed with the final P&L in green and the day it closed', () => {
    renderSuccess(XYZ_SELL_AND_COVER_RESPONSE)
    expect(screen.getByText('PMCC closed')).toBeVisible()
    expect(screen.getByText('Final P&L')).toBeVisible()
    expect(screen.getByText('+$2,725.00')).toHaveClass('text-wb-green')
    expect(screen.getByText('assigned 2027-08-20 · closed 2027-08-23')).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Sell the next short call →' })).toBeNull()
  })

  it('Back to positions navigates to the list', async () => {
    renderSuccess(XYZ_SELL_AND_COVER_RESPONSE)
    await userEvent.click(screen.getByRole('button', { name: 'Back to positions' }))
    expect(mockNavigate).toHaveBeenCalledWith('/')
  })

  it('reads a losing assignment in red', () => {
    renderSuccess({
      ...XYZ_SELL_AND_COVER_RESPONSE,
      costBasisSnapshot: { ...XYZ_SELL_AND_COVER_RESPONSE.costBasisSnapshot, finalPnl: '-65.0000' }
    })
    expect(screen.getByText('−$65.00')).toHaveClass('text-wb-red')
  })
})

describe('RecordPmccAssignmentSuccess — cover and keep', () => {
  it('reads Short call covered with the basis the cover raised', () => {
    renderSuccess(XYZ_COVER_AND_KEEP_RESPONSE)
    expect(screen.getByText('Short call covered')).toBeVisible()
    expect(screen.getByText('Cost basis $9.95 / share (from $6.55)')).toBeVisible()
    expect(screen.queryByText('Final P&L')).toBeNull()
  })

  it('Sell the next short call → hands off to the sell sheet; Done closes', async () => {
    renderSuccess(XYZ_COVER_AND_KEEP_RESPONSE)
    await userEvent.click(screen.getByRole('button', { name: 'Sell the next short call →' }))
    expect(onSellNextShort).toHaveBeenCalledTimes(1)
    await userEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(mockNavigate).not.toHaveBeenCalled()
  })
})
