import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { PositionDetail } from '../api/positions'
import { PositionDetailContent } from './PositionDetailContent'
import { NO_IV_CONTEXT } from '../test-fixtures/ivr-pairs'

vi.mock('../components/PositionAlertOverridesForm', () => ({
  PositionAlertOverridesForm: () => <div data-testid="position-alert-overrides-form" />
}))

vi.mock('../components/position-cockpit/PositionCockpit', () => ({
  PositionCockpit: () => <div data-testid="position-cockpit" />
}))

vi.mock('../components/CloseCspForm', () => ({
  CloseCspForm: () => <div data-testid="close-csp-form" />
}))

const WHEEL_DETAIL: PositionDetail = {
  ...NO_IV_CONTEXT,
  position: {
    id: 'pos-1',
    ticker: 'AAPL',
    phase: 'HOLDING_SHARES',
    status: 'ACTIVE',
    strategyType: 'WHEEL',
    openedDate: '2026-09-01',
    closedDate: null,
    accountId: null,
    notes: null,
    thesis: null,
    tags: [],
    profitTargetPercent: null,
    managementWindowDteOverride: null,
    createdAt: '2026-09-01T00:00:00Z',
    updatedAt: '2026-09-01T00:00:00Z'
  },
  activeLeg: null,
  costBasisSnapshot: null,
  legs: [],
  allSnapshots: [],
  initialNetDebit: null,
  pmccLedger: null,
  pmccOpenLegs: null,
  pmccShortRetiredOn: null,
  pmccTimeline: null
}

const PMCC_DETAIL: PositionDetail = {
  ...WHEEL_DETAIL,
  position: { ...WHEEL_DETAIL.position, ticker: 'XYZ', phase: 'PMCC_OPEN', strategyType: 'PMCC' }
}

it('renders the alert overrides form for a wheel', () => {
  render(<PositionDetailContent detail={WHEEL_DETAIL} overlayOpen={false} />)
  expect(screen.getByTestId('position-cockpit')).toBeInTheDocument()
  expect(screen.getByTestId('position-alert-overrides-form')).toBeInTheDocument()
})

it('hides the alert overrides form for a PMCC', () => {
  render(<PositionDetailContent detail={PMCC_DETAIL} overlayOpen={false} />)
  expect(screen.getByTestId('position-cockpit')).toBeInTheDocument()
  expect(screen.queryByTestId('position-alert-overrides-form')).not.toBeInTheDocument()
})

// [US-120] The closed banner: a closed PMCC states its final P&L from the terminal snapshot.
const TERMINAL_SNAPSHOT: NonNullable<PositionDetail['costBasisSnapshot']> = {
  id: 'snap-leaps-close',
  positionId: 'pmcc-xyz',
  basisPerShare: '8.5000',
  totalPremiumCollected: '1400.0000',
  finalPnl: '1560.0000',
  triggerEvent: 'PMCC_LEAPS_CLOSED',
  snapshotAt: '2027-07-19',
  createdAt: '2027-07-19T20:00:00Z'
}

const CLOSED_PMCC_DETAIL: PositionDetail = {
  ...PMCC_DETAIL,
  position: {
    ...PMCC_DETAIL.position,
    phase: 'PMCC_CLOSED',
    status: 'CLOSED',
    closedDate: '2027-07-19'
  },
  costBasisSnapshot: TERMINAL_SNAPSHOT
}

const CLOSED_WHEEL_DETAIL: PositionDetail = {
  ...WHEEL_DETAIL,
  position: {
    ...WHEEL_DETAIL.position,
    phase: 'WHEEL_COMPLETE',
    status: 'CLOSED',
    closedDate: '2026-04-17'
  },
  costBasisSnapshot: { ...TERMINAL_SNAPSHOT, positionId: 'pos-1', finalPnl: '250.0000' }
}

function closedBanner(): HTMLElement {
  return screen.getByTestId('position-closed-banner')
}

describe('closed banner', () => {
  it('a closed PMCC reads its close date and final P&L, the gain in green', () => {
    render(<PositionDetailContent detail={CLOSED_PMCC_DETAIL} overlayOpen={false} />)
    expect(closedBanner()).toHaveTextContent(/^Closed on 2027-07-19 · Final P&L \+\$1,560\.00$/)
    expect(screen.getByText('+$1,560.00')).toHaveClass('text-wb-green')
    expect(screen.getByText('+$1,560.00')).not.toHaveClass('text-wb-red')
  })

  it('a losing close reads its final P&L with the U+2212 minus, in red', () => {
    render(
      <PositionDetailContent
        detail={{
          ...CLOSED_PMCC_DETAIL,
          costBasisSnapshot: { ...TERMINAL_SNAPSHOT, finalPnl: '-210.0000' }
        }}
        overlayOpen={false}
      />
    )
    expect(closedBanner()).toHaveTextContent(/^Closed on 2027-07-19 · Final P&L −\$210\.00$/)
    expect(screen.getByText('−$210.00')).toHaveClass('text-wb-red')
    expect(screen.getByText('−$210.00')).not.toHaveClass('text-wb-green')
  })

  it('a break-even close reads +$0.00 in green', () => {
    render(
      <PositionDetailContent
        detail={{
          ...CLOSED_PMCC_DETAIL,
          costBasisSnapshot: { ...TERMINAL_SNAPSHOT, finalPnl: '0.0000' }
        }}
        overlayOpen={false}
      />
    )
    expect(screen.getByText('+$0.00')).toHaveClass('text-wb-green')
  })

  it('a closed PMCC whose latest snapshot has no final P&L reads only its close date', () => {
    render(
      <PositionDetailContent
        detail={{
          ...CLOSED_PMCC_DETAIL,
          costBasisSnapshot: { ...TERMINAL_SNAPSHOT, finalPnl: null }
        }}
        overlayOpen={false}
      />
    )
    expect(closedBanner()).toHaveTextContent(/^Closed on 2027-07-19$/)
  })

  it('a closed wheel keeps its banner unchanged, with no final P&L, even when its snapshot has one', () => {
    render(<PositionDetailContent detail={CLOSED_WHEEL_DETAIL} overlayOpen={false} />)
    expect(closedBanner()).toHaveTextContent(/^Closed on 2026-04-17$/)
    expect(screen.queryByText(/Final P&L/)).not.toBeInTheDocument()
  })

  it('an open PMCC shows no closed banner', () => {
    render(<PositionDetailContent detail={PMCC_DETAIL} overlayOpen={false} />)
    expect(screen.queryByTestId('position-closed-banner')).not.toBeInTheDocument()
    expect(screen.queryByText(/Closed on/)).not.toBeInTheDocument()
  })
})
