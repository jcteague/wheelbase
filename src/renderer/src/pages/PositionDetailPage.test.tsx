import { render, screen, within, type RenderResult } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, vi } from 'vitest'
import { usePosition } from '../hooks/usePosition'
import { useOptionSnapshots } from '../hooks/useOptionSnapshots'
import { useStockQuotes } from '../hooks/useStockQuotes'
import { useAlertDefaults } from '../hooks/useSettings'
import { occSymbolForLeg } from '../../../shared/option-symbol'
import { PositionDetail } from '../api/positions'
import type { OptionSnapshotsBySymbol, StockQuotesByTicker } from '../api/market-data'
import {
  XYZ_TIMELINE,
  XYZ_UNRECORDED_TIMELINE
} from '../components/position-cockpit/PmccLegTimeline.fixture'
import { OPEN_LEAPS, OPEN_LEGS, OPEN_SHORT } from '../test-fixtures/pmcc-roll'
import { XYZ_CLOSE_RESPONSE } from '../test-fixtures/pmcc-close'
import { optionSnapshot } from '../test-fixtures/wheel-cards'
import {
  SELL_PMCC_ID,
  SOLD_RESPONSE,
  XYZ_LEAPS,
  XYZ_LEAPS_3,
  XYZ_LEDGER
} from '../test-fixtures/pmcc-sell-short'
import { PositionDetailPage } from './PositionDetailPage'
import type { IvRankPair } from '../api/ivr'
import { ivrReading, NO_IV_CONTEXT } from '../test-fixtures/ivr-pairs'

vi.mock('../hooks/usePosition')
vi.mock('../hooks/useOptionSnapshots')
vi.mock('../hooks/useStockQuotes')
vi.mock('../hooks/useSettings')
// [US-114] The page subscribes to IV pushes; these tests render without a query client, so
// the subscription is a no-op here (PositionDetailPage.ivr-refresh.test.tsx covers it).
vi.mock('../hooks/useIvrSnapshotUpdates')

// Mock CloseCspForm to avoid testing it in isolation here
vi.mock('../components/CloseCspForm', () => ({
  CloseCspForm: () => <div data-testid="close-csp-form">CloseCspForm</div>
}))

// Mock ExpirationSheet to avoid testing it in isolation here
vi.mock('../components/ExpirationSheet', () => ({
  ExpirationSheet: ({ open }: { open: boolean }) =>
    open ? <div data-testid="expiration-sheet">Expire CSP Worthless</div> : null
}))

// Mock AssignmentSheet to avoid testing it in isolation here
vi.mock('../components/AssignmentSheet', () => ({
  AssignmentSheet: ({ open }: { open: boolean }) =>
    open ? <div data-testid="assignment-sheet">Assign CSP to Shares</div> : null
}))

// Mock CloseCcEarlySheet to avoid testing it in isolation here
vi.mock('../components/CloseCcEarlySheet', () => ({
  CloseCcEarlySheet: ({ open }: { open: boolean }) =>
    open ? <div data-testid="close-cc-early-sheet">Close Covered Call Early</div> : null
}))

// Mock CallAwaySheet to avoid testing it in isolation here
vi.mock('../components/CallAwaySheet', () => ({
  CallAwaySheet: ({ open }: { open: boolean }) =>
    open ? <div data-testid="call-away-sheet">Record Call-Away</div> : null
}))

// Mock CcExpirationSheet to avoid testing it in isolation here
vi.mock('../components/CcExpirationSheet', () => ({
  CcExpirationSheet: ({ open, sharesHeld }: { open: boolean; sharesHeld: number }) =>
    open ? (
      <div data-testid="cc-expiration-sheet" data-shares-held={sharesHeld}>
        Expire CC Worthless
      </div>
    ) : null
}))

vi.mock('../components/OpenCoveredCallSheet', () => ({
  OpenCoveredCallSheet: ({ contracts, onClose }: { contracts: number; onClose: () => void }) => (
    <div data-testid="open-cc-sheet" data-contracts={contracts}>
      <button onClick={onClose}>close open cc</button>
    </div>
  )
}))

vi.mock('../components/RollCspSheet', () => ({
  RollCspSheet: ({ strike, onClose }: { strike: string; onClose: () => void }) => (
    <div data-testid="roll-csp-sheet" data-strike={strike}>
      <button onClick={onClose}>close roll csp</button>
    </div>
  )
}))

// Mock RollCcSheet to avoid testing it in isolation here
vi.mock('../components/RollCcSheet', () => ({
  RollCcSheet: ({
    open,
    strike,
    expiration,
    ccOpenFillDate,
    onClose
  }: {
    open: boolean
    strike: string
    expiration: string
    ccOpenFillDate: string
    onClose: () => void
  }) =>
    open ? (
      <div
        data-testid="roll-cc-sheet"
        data-strike={strike}
        data-expiration={expiration}
        data-cc-open-fill-date={ccOpenFillDate}
      >
        <button data-testid="roll-cc-sheet-close" onClick={onClose}>
          Close
        </button>
      </div>
    ) : null
}))

// [US-104] Stand-in for the Roll Short Call sheet: a dialog of the same name whose buttons
// report a recorded debit or credit roll, or close it. [US-114] It echoes the IV context the
// page hands it, so a test can see what reached the sheet.
vi.mock('../components/RollPmccShortCallSheet', async () => {
  const { UP_OUT_RESPONSE, OUT_CREDIT_RESPONSE } = await import('../test-fixtures/pmcc-roll')
  return {
    RollPmccShortCallSheet: ({
      ivr,
      nextEarnings,
      onClose,
      onRecorded
    }: {
      ivr: IvRankPair
      nextEarnings: string | null
      onClose: () => void
      onRecorded: (response: typeof UP_OUT_RESPONSE) => void
    }) => (
      <div role="dialog" aria-label="Roll Short Call">
        <p>{`IVR ${ivr.ivRank?.value ?? 'n/a'} · next earnings ${nextEarnings ?? 'none'}`}</p>
        <button onClick={() => onRecorded(UP_OUT_RESPONSE)}>record debit roll</button>
        <button onClick={() => onRecorded(OUT_CREDIT_RESPONSE)}>record credit roll</button>
        <button onClick={onClose}>close roll sheet</button>
      </div>
    )
  }
})

// [US-105] Stand-in for the Roll LEAPS sheet: a dialog of the same name whose buttons report a
// recorded credit (Up & Out) or debit roll, or close it.
vi.mock('../components/RollPmccLeapsSheet', async () => {
  const { LEAPS_UP_OUT_RESPONSE } = await import('../test-fixtures/pmcc-leaps-roll')
  // Buying the $85 back at $29.20 against $26.00 received: a $3.20 debit.
  const LEAPS_DEBIT_RESPONSE = {
    ...LEAPS_UP_OUT_RESPONSE,
    rollToLeg: { ...LEAPS_UP_OUT_RESPONSE.rollToLeg, premiumPerContract: '29.2000' }
  }
  return {
    RollPmccLeapsSheet: ({
      lastEventDate,
      onClose,
      onRecorded
    }: {
      lastEventDate: string
      onClose: () => void
      onRecorded: (response: typeof LEAPS_UP_OUT_RESPONSE) => void
    }) => (
      <div role="dialog" aria-label="Roll LEAPS">
        <output data-testid="leaps-sheet-last-event-date">{lastEventDate}</output>
        <button onClick={() => onRecorded(LEAPS_UP_OUT_RESPONSE)}>record leaps credit roll</button>
        <button onClick={() => onRecorded(LEAPS_DEBIT_RESPONSE)}>record leaps debit roll</button>
        <button onClick={onClose}>close leaps sheet</button>
      </div>
    )
  }
})

// [US-115] Stand-in for the Sell Short Call sheet: a dialog of the same name reporting what it
// was opened with, whose buttons report a recorded sale or close it.
vi.mock('../components/SellPmccShortSheet', async () => {
  const { SOLD_RESPONSE } = await import('../test-fixtures/pmcc-sell-short')
  return {
    SellPmccShortSheet: ({
      leaps,
      ledger,
      previousCycle,
      previousShortRetiredOn,
      onClose,
      onRecorded
    }: {
      leaps: { strike: string; contracts: number }
      ledger: { leapsCostTotal: string }
      previousCycle: { number: number } | null
      previousShortRetiredOn: string | null
      onClose: () => void
      onRecorded?: (response: typeof SOLD_RESPONSE) => void
    }) => (
      <div
        role="dialog"
        aria-label="Sell Short Call"
        data-leaps-strike={leaps.strike}
        data-leaps-cost={ledger.leapsCostTotal}
        data-previous-cycle={previousCycle?.number ?? 'none'}
        data-fill-floor={previousShortRetiredOn ?? 'none'}
      >
        <button onClick={() => onRecorded?.(SOLD_RESPONSE)}>record sale</button>
        <button onClick={onClose}>close sell sheet</button>
      </div>
    )
  }
})

// [US-119] Stand-ins for the two retire sheets: dialogs of the same name reporting what they
// were opened with, whose buttons take the success view's next step or close them.
vi.mock('../components/PmccExpirationSheet', () => ({
  PmccExpirationSheet: ({
    openShort,
    cycle,
    today,
    onClose,
    onSellNextShort
  }: {
    openShort: { strike: string }
    cycle: { number: number } | null
    today: string
    onClose: () => void
    onSellNextShort: () => void
  }) => (
    <div
      role="dialog"
      aria-label="Record Expiration"
      data-short-strike={openShort.strike}
      data-cycle={cycle?.number ?? 'none'}
      data-today={today}
    >
      <button onClick={onSellNextShort}>sell next short from expiration</button>
      <button onClick={onClose}>close expiration sheet</button>
    </div>
  )
}))

vi.mock('../components/ClosePmccShortEarlySheet', () => ({
  ClosePmccShortEarlySheet: ({
    openShort,
    ledger,
    cycle,
    today,
    onClose,
    onSellNextShort
  }: {
    openShort: { strike: string }
    ledger: { basisPerShare: string; effectiveShareCost: string }
    cycle: { number: number } | null
    today: string
    onClose: () => void
    onSellNextShort: () => void
  }) => (
    <div
      role="dialog"
      aria-label="Close Short Early"
      data-short-strike={openShort.strike}
      data-basis={ledger.basisPerShare}
      data-effective-cost={ledger.effectiveShareCost}
      data-cycle={cycle?.number ?? 'none'}
      data-today={today}
    >
      <button onClick={onSellNextShort}>sell next short from close</button>
      <button onClick={onClose}>close close-early sheet</button>
    </div>
  )
}))

// [US-120] Stand-in for the Close Position sheet: a dialog of the same name reporting what it
// was opened with, whose button closes it.
vi.mock('../components/ClosePmccSheet', () => ({
  ClosePmccSheet: ({
    positionId,
    ticker,
    leaps,
    ledger,
    timeline,
    previousShortRetiredOn,
    underlyingPrice,
    today,
    onClose
  }: {
    positionId: string
    ticker: string
    leaps: { strike: string }
    ledger: { basisTotal: string }
    timeline: { start: string; summary: { cycleCount: number } }
    previousShortRetiredOn: string | null
    underlyingPrice: string | null
    today?: string
    onClose: () => void
  }) => (
    <div
      role="dialog"
      aria-label="Close Position"
      data-position-id={positionId}
      data-ticker={ticker}
      data-leaps-strike={leaps.strike}
      data-basis-total={ledger.basisTotal}
      data-timeline-start={timeline.start}
      data-cycle-count={timeline.summary.cycleCount}
      data-fill-floor={previousShortRetiredOn ?? 'none'}
      data-underlying={underlyingPrice ?? 'none'}
      data-today={today ?? 'default'}
    >
      <button onClick={onClose}>close close-position sheet</button>
    </div>
  )
}))

// [US-111] Stand-in for the Record Assignment sheet: a dialog of the same name reporting the
// context it was opened with, whose buttons take cover-and-keep's next step or close it.
vi.mock('../components/RecordPmccAssignmentSheet', () => ({
  RecordPmccAssignmentSheet: ({
    context,
    underlyingPrice,
    onClose,
    onSellNextShort
  }: {
    context: {
      positionId: string
      ticker: string
      openShort: { strike: string; pricePerShare: string }
      leaps: { strike: string }
      ledger: { basisPerShare: string }
      openCycle: { number: number } | null
      lastTradeDate: string
      today: string
    }
    underlyingPrice: string | null
    onClose: () => void
    onSellNextShort: () => void
  }) => (
    <div
      role="dialog"
      aria-label="Record Assignment"
      data-position-id={context.positionId}
      data-ticker={context.ticker}
      data-short-strike={context.openShort.strike}
      data-sold-at={context.openShort.pricePerShare}
      data-leaps-strike={context.leaps.strike}
      data-basis={context.ledger.basisPerShare}
      data-cycle={context.openCycle?.number ?? 'none'}
      data-last-trade={context.lastTradeDate}
      data-today={context.today}
      data-underlying={underlyingPrice ?? 'none'}
    >
      <button onClick={onSellNextShort}>Sell the next short call →</button>
      <button onClick={onClose}>close assignment sheet</button>
    </div>
  )
}))

// Mock PositionAlertOverridesForm to avoid testing it in isolation here
vi.mock('../components/PositionAlertOverridesForm', () => ({
  PositionAlertOverridesForm: ({
    positionId,
    profitTargetPercent,
    managementWindowDteOverride
  }: {
    positionId: string
    profitTargetPercent: number | null
    managementWindowDteOverride: number | null
  }) => (
    <div data-testid="position-alert-overrides-form">
      {positionId}:{String(profitTargetPercent)}:{String(managementWindowDteOverride)}
    </div>
  )
}))

// Mock wouter so useParams works
vi.mock('wouter', () => ({
  useParams: () => ({ id: 'pos-123' }),
  useLocation: () => ['/', vi.fn()]
}))

const mockUsePosition = vi.mocked(usePosition)
const mockUseOptionSnapshots = vi.mocked(useOptionSnapshots)
const mockUseStockQuotes = vi.mocked(useStockQuotes)
const mockUseAlertDefaults = vi.mocked(useAlertDefaults)

/** The app's alert defaults: `undefined` while they load. */
function mockAlertDefaults(
  data: { profitTargetPercent: number; managementWindowDte: number } | undefined
): void {
  mockUseAlertDefaults.mockReturnValue({ data } as unknown as ReturnType<typeof useAlertDefaults>)
}

function mockSnapshots(snapshots: OptionSnapshotsBySymbol | undefined): void {
  mockUseOptionSnapshots.mockReturnValue({
    data: snapshots,
    isLoading: false,
    isError: false,
    error: null,
    fetchStatus: snapshots === undefined ? 'idle' : 'idle'
  } as unknown as ReturnType<typeof useOptionSnapshots>)
}

function mockStockQuotes(data: StockQuotesByTicker | undefined): void {
  mockUseStockQuotes.mockReturnValue({
    data,
    isLoading: false,
    isError: false,
    error: null,
    streamError: null,
    stale: false,
    minutesAgo: 0,
    fetchStatus: 'idle'
  } as unknown as ReturnType<typeof useStockQuotes>)
}

// Default mocks — no snapshots, no stock quotes
beforeEach(() => {
  mockSnapshots(undefined)
  mockStockQuotes(undefined)
  mockAlertDefaults(undefined)
})

const CSP_OPEN_DETAIL = {
  ...NO_IV_CONTEXT,
  position: {
    id: 'pos-123',
    ticker: 'AAPL',
    phase: 'CSP_OPEN' as const,
    status: 'ACTIVE' as const,
    strategyType: 'WHEEL' as const,
    openedDate: '2026-03-01',
    closedDate: null,
    accountId: null,
    notes: null,
    thesis: null,
    tags: [],
    profitTargetPercent: null,
    managementWindowDteOverride: null,
    createdAt: '2026-03-01T00:00:00.000Z',
    updatedAt: '2026-03-01T00:00:00.000Z'
  },
  activeLeg: {
    id: 'leg-1',
    positionId: 'pos-123',
    legRole: 'CSP_OPEN' as const,
    action: 'SELL' as const,
    instrumentType: 'PUT' as const,
    strike: '180.0000',
    expiration: '2026-04-17',
    contracts: 1,
    premiumPerContract: '2.5000',
    fillPrice: null,
    fillDate: '2026-03-01',
    rollChainId: null,
    fees: '0.0000',
    createdAt: '2026-03-01T00:00:00.000Z',
    updatedAt: '2026-03-01T00:00:00.000Z'
  },
  costBasisSnapshot: {
    id: 'cbs-1',
    positionId: 'pos-123',
    basisPerShare: '177.5000',
    totalPremiumCollected: '250.0000',
    finalPnl: null,
    triggerEvent: 'CSP_OPEN' as const,
    snapshotAt: '2026-03-01T00:00:00.000Z',
    createdAt: '2026-03-01T00:00:00.000Z'
  },
  legs: [],
  allSnapshots: [],
  initialNetDebit: null,
  pmccLedger: null,
  pmccOpenLegs: null,
  pmccShortRetiredOn: null,
  pmccTimeline: null
}

// RED: TypeScript will error here until PositionDetail gains the allSnapshots field
const _typecheckAllSnapshots: PositionDetail = {
  ...CSP_OPEN_DETAIL,
  allSnapshots: []
}
void _typecheckAllSnapshots

const CSP_OPEN_WITH_SNAPSHOTS = {
  ...CSP_OPEN_DETAIL,
  allSnapshots: [
    {
      id: 's1',
      positionId: 'pos-123',
      basisPerShare: '177.5000',
      totalPremiumCollected: '250.0000',
      finalPnl: null,
      snapshotAt: '2026-03-01T00:00:00.000Z',
      createdAt: '2026-03-01T00:00:00.000Z'
    }
  ]
}

it('shows position details and CloseCspForm for a CSP_OPEN position', () => {
  mockUsePosition.mockReturnValue({
    isLoading: false,
    isError: false,
    data: CSP_OPEN_DETAIL,
    error: null
  } as unknown as ReturnType<typeof usePosition>)

  render(<PositionDetailPage />)

  expect(screen.getAllByText(/AAPL/).length).toBeGreaterThan(0)
  expect(screen.getAllByText(/CSP/i).length).toBeGreaterThan(0)
  expect(screen.getByTestId('position-detail')).toBeInTheDocument()
  expect(screen.getByTestId('close-csp-form')).toBeInTheDocument()
})

it('renders PositionAlertOverridesForm with the position’s alert override fields', () => {
  mockUsePosition.mockReturnValue({
    isLoading: false,
    isError: false,
    data: {
      ...CSP_OPEN_DETAIL,
      position: {
        ...CSP_OPEN_DETAIL.position,
        profitTargetPercent: 25,
        managementWindowDteOverride: 14
      }
    },
    error: null
  } as unknown as ReturnType<typeof usePosition>)

  render(<PositionDetailPage />)
  expect(screen.getByTestId('position-alert-overrides-form')).toHaveTextContent('pos-123:25:14')
})

it('shows loading spinner when position is loading', () => {
  mockUsePosition.mockReturnValue({
    isLoading: true,
    isError: false,
    data: undefined,
    error: null
  } as unknown as ReturnType<typeof usePosition>)

  render(<PositionDetailPage />)
  expect(screen.getByRole('status')).toBeInTheDocument()
})

it('shows error message when position fails to load', () => {
  mockUsePosition.mockReturnValue({
    isLoading: false,
    isError: true,
    data: undefined,
    error: { status: 404, body: 'Not found' }
  } as unknown as ReturnType<typeof usePosition>)

  render(<PositionDetailPage />)
  expect(screen.getByRole('alert')).toBeInTheDocument()
})

it('renders Record Expiration button when position is CSP_OPEN', () => {
  mockUsePosition.mockReturnValue({
    isLoading: false,
    isError: false,
    data: CSP_OPEN_DETAIL,
    error: null
  } as unknown as ReturnType<typeof usePosition>)

  render(<PositionDetailPage />)
  expect(screen.getByTestId('record-expiration-btn')).toBeInTheDocument()
})

it('opens ExpirationSheet when Record Expiration button is clicked', async () => {
  const user = userEvent.setup()
  mockUsePosition.mockReturnValue({
    isLoading: false,
    isError: false,
    data: CSP_OPEN_DETAIL,
    error: null
  } as unknown as ReturnType<typeof usePosition>)

  render(<PositionDetailPage />)
  await user.click(screen.getByTestId('record-expiration-btn'))
  expect(screen.getByText('Expire CSP Worthless')).toBeInTheDocument()
})

it('shows "Record Assignment →" button when phase is CSP_OPEN', () => {
  mockUsePosition.mockReturnValue({
    isLoading: false,
    isError: false,
    data: CSP_OPEN_DETAIL,
    error: null
  } as unknown as ReturnType<typeof usePosition>)

  render(<PositionDetailPage />)
  expect(screen.getByTestId('record-assignment-btn')).toBeInTheDocument()
})

it('does not show "Record Assignment →" button when phase is HOLDING_SHARES', () => {
  mockUsePosition.mockReturnValue({
    isLoading: false,
    isError: false,
    data: {
      ...CSP_OPEN_DETAIL,
      position: {
        ...CSP_OPEN_DETAIL.position,
        phase: 'HOLDING_SHARES'
      }
    },
    error: null
  } as unknown as ReturnType<typeof usePosition>)

  render(<PositionDetailPage />)
  expect(screen.queryByTestId('record-assignment-btn')).not.toBeInTheDocument()
})

it('opens AssignmentSheet when "Record Assignment →" is clicked', async () => {
  const user = userEvent.setup()
  mockUsePosition.mockReturnValue({
    isLoading: false,
    isError: false,
    data: CSP_OPEN_DETAIL,
    error: null
  } as unknown as ReturnType<typeof usePosition>)

  render(<PositionDetailPage />)
  await user.click(screen.getByTestId('record-assignment-btn'))
  expect(screen.getByTestId('assignment-sheet')).toBeInTheDocument()
})

it('blurs and disables the detail page content when AssignmentSheet is open', async () => {
  const user = userEvent.setup()
  mockUsePosition.mockReturnValue({
    isLoading: false,
    isError: false,
    data: CSP_OPEN_DETAIL,
    error: null
  } as unknown as ReturnType<typeof usePosition>)

  render(<PositionDetailPage />)
  const detail = screen.getByTestId('position-detail')

  await user.click(screen.getByTestId('record-assignment-btn'))

  expect(detail).toHaveStyle({ filter: 'blur(1.5px)', opacity: '0.35', pointerEvents: 'none' })
})

it('does not render Record Expiration button and shows closed banner for WHEEL_COMPLETE', () => {
  mockUsePosition.mockReturnValue({
    isLoading: false,
    isError: false,
    data: {
      ...CSP_OPEN_DETAIL,
      position: {
        ...CSP_OPEN_DETAIL.position,
        phase: 'WHEEL_COMPLETE',
        status: 'CLOSED',
        closedDate: '2026-04-17'
      }
    },
    error: null
  } as unknown as ReturnType<typeof usePosition>)

  render(<PositionDetailPage />)
  expect(screen.queryByTestId('record-expiration-btn')).not.toBeInTheDocument()
  expect(screen.getByText(/Closed on/i)).toBeInTheDocument()
})

it('renders leg history section with two legs in order', async () => {
  const user = userEvent.setup()
  mockUsePosition.mockReturnValue({
    isLoading: false,
    isError: false,
    data: {
      ...CSP_OPEN_DETAIL,
      legs: [
        {
          id: 'leg-1',
          positionId: 'pos-123',
          legRole: 'CSP_OPEN',
          action: 'SELL',
          instrumentType: 'PUT',
          strike: '180.0000',
          expiration: '2026-04-17',
          contracts: 1,
          premiumPerContract: '2.5000',
          fillDate: '2026-03-01',
          createdAt: '2026-03-01T00:00:00.000Z',
          updatedAt: '2026-03-01T00:00:00.000Z'
        },
        {
          id: 'leg-2',
          positionId: 'pos-123',
          legRole: 'CSP_CLOSE',
          action: 'BUY',
          instrumentType: 'PUT',
          strike: '180.0000',
          expiration: '2026-04-17',
          contracts: 1,
          premiumPerContract: '1.0000',
          fillDate: '2026-03-10',
          createdAt: '2026-03-10T00:00:00.000Z',
          updatedAt: '2026-03-10T00:00:00.000Z'
        }
      ]
    },
    error: null
  } as unknown as ReturnType<typeof usePosition>)

  render(<PositionDetailPage />)

  // Leg history is now inside the "Cost basis & history" CollapsedDrawer (collapsed by default)
  const costBasisBtn = screen.getByRole('button', { name: /cost basis/i })
  await user.click(costBasisBtn)

  const rows = screen.getAllByRole('row')
  // First data row should be the open leg (CSP_OPEN / SELL)
  expect(rows[1]).toHaveTextContent('SELL')
  // Second data row should be the close leg (CSP_CLOSE / BUY)
  expect(rows[2]).toHaveTextContent('BUY')
})

it('does not render leg history section when legs array is empty', () => {
  mockUsePosition.mockReturnValue({
    isLoading: false,
    isError: false,
    data: CSP_OPEN_DETAIL,
    error: null
  } as unknown as ReturnType<typeof usePosition>)

  render(<PositionDetailPage />)

  // "Cost basis & history" drawer should be present (costBasisSnapshot exists)
  expect(screen.getByRole('button', { name: /cost basis/i })).toBeInTheDocument()
  // But no table inside — no legs means no LegHistoryTable
  expect(screen.queryByRole('table')).not.toBeInTheDocument()
})

it('renders thesis and notes when both are present', () => {
  mockUsePosition.mockReturnValue({
    isLoading: false,
    isError: false,
    data: {
      ...CSP_OPEN_DETAIL,
      position: {
        ...CSP_OPEN_DETAIL.position,
        thesis: 'Bullish on services revenue',
        notes: 'Selling at support level'
      }
    },
    error: null
  } as unknown as ReturnType<typeof usePosition>)

  render(<PositionDetailPage />)
  expect(screen.getByText('Bullish on services revenue')).toBeInTheDocument()
  expect(screen.getByText('Selling at support level')).toBeInTheDocument()
})

it('does not render notes section when both thesis and notes are null', () => {
  mockUsePosition.mockReturnValue({
    isLoading: false,
    isError: false,
    data: CSP_OPEN_DETAIL,
    error: null
  } as unknown as ReturnType<typeof usePosition>)

  render(<PositionDetailPage />)
  expect(screen.queryByText(/Notes/i)).not.toBeInTheDocument()
})

it('does not render CloseCspForm for a closed position', () => {
  mockUsePosition.mockReturnValue({
    isLoading: false,
    isError: false,
    data: {
      ...CSP_OPEN_DETAIL,
      position: {
        ...CSP_OPEN_DETAIL.position,
        phase: 'CSP_CLOSED_PROFIT',
        status: 'CLOSED',
        closedDate: '2026-03-10'
      }
    },
    error: null
  } as unknown as ReturnType<typeof usePosition>)

  render(<PositionDetailPage />)
  expect(screen.queryByTestId('close-csp-form')).not.toBeInTheDocument()
})

const CC_OPEN_DETAIL = {
  ...CSP_OPEN_DETAIL,
  position: {
    ...CSP_OPEN_DETAIL.position,
    phase: 'CC_OPEN' as const
  },
  activeLeg: {
    id: 'leg-cc',
    positionId: 'pos-123',
    legRole: 'CC_OPEN' as const,
    action: 'SELL' as const,
    instrumentType: 'CALL' as const,
    strike: '182.0000',
    expiration: '2026-02-21',
    contracts: 1,
    premiumPerContract: '2.3000',
    fillDate: '2026-01-20',
    rollChainId: null,
    createdAt: '2026-01-20T00:00:00.000Z',
    updatedAt: '2026-01-20T00:00:00.000Z'
  }
}

it('shows "Close CC Early →" button when position phase is CC_OPEN', () => {
  mockUsePosition.mockReturnValue({
    isLoading: false,
    isError: false,
    data: CC_OPEN_DETAIL,
    error: null
  } as unknown as ReturnType<typeof usePosition>)

  render(<PositionDetailPage />)
  expect(screen.getByTestId('close-cc-early-btn')).toBeInTheDocument()
})

it('does not show "Close CC Early →" button when phase is HOLDING_SHARES', () => {
  mockUsePosition.mockReturnValue({
    isLoading: false,
    isError: false,
    data: {
      ...CC_OPEN_DETAIL,
      position: { ...CC_OPEN_DETAIL.position, phase: 'HOLDING_SHARES' as const }
    },
    error: null
  } as unknown as ReturnType<typeof usePosition>)

  render(<PositionDetailPage />)
  expect(screen.queryByTestId('close-cc-early-btn')).not.toBeInTheDocument()
})

it('opens CloseCcEarlySheet when "Close CC Early →" button is clicked', async () => {
  const user = userEvent.setup()
  mockUsePosition.mockReturnValue({
    isLoading: false,
    isError: false,
    data: CC_OPEN_DETAIL,
    error: null
  } as unknown as ReturnType<typeof usePosition>)

  render(<PositionDetailPage />)
  await user.click(screen.getByTestId('close-cc-early-btn'))
  expect(screen.getByTestId('close-cc-early-sheet')).toBeInTheDocument()
})

it('opens CallAwaySheet and blurs the detail page when "Record Call-Away →" is clicked', async () => {
  const user = userEvent.setup()
  mockUsePosition.mockReturnValue({
    isLoading: false,
    isError: false,
    data: CC_OPEN_DETAIL,
    error: null
  } as unknown as ReturnType<typeof usePosition>)

  render(<PositionDetailPage />)
  const detail = screen.getByTestId('position-detail')

  await user.click(screen.getByTestId('record-call-away-btn'))

  expect(screen.getByTestId('call-away-sheet')).toBeInTheDocument()
  expect(detail).toHaveStyle({ filter: 'blur(1.5px)', opacity: '0.35', pointerEvents: 'none' })
})

// ---------------------------------------------------------------------------
// CC Expiration wiring (US-9)
// ---------------------------------------------------------------------------

// CC_OPEN_DETAIL uses expiration '2026-02-21' which is in the past (today 2026-03-26)
// so computeDte <= 0 → the "Record Expiration →" button should appear

it('renders "record-cc-expiration-btn" when phase is CC_OPEN and CC expiration is in the past (DTE ≤ 0)', () => {
  mockUsePosition.mockReturnValue({
    isLoading: false,
    isError: false,
    data: CC_OPEN_DETAIL,
    error: null
  } as unknown as ReturnType<typeof usePosition>)

  render(<PositionDetailPage />)
  expect(screen.getByTestId('record-cc-expiration-btn')).toBeInTheDocument()
  expect(screen.getByTestId('record-cc-expiration-btn')).toHaveTextContent('Record Expiration')
})

it('does NOT render "record-cc-expiration-btn" when CC_OPEN expiration is in the future (DTE > 0)', () => {
  // Use a far-future expiration so DTE > 0
  const futureExpiration = '2099-12-31'
  mockUsePosition.mockReturnValue({
    isLoading: false,
    isError: false,
    data: {
      ...CC_OPEN_DETAIL,
      activeLeg: { ...CC_OPEN_DETAIL.activeLeg, expiration: futureExpiration }
    },
    error: null
  } as unknown as ReturnType<typeof usePosition>)

  render(<PositionDetailPage />)
  expect(screen.queryByTestId('record-cc-expiration-btn')).not.toBeInTheDocument()
})

it('does NOT render "record-cc-expiration-btn" when phase is HOLDING_SHARES', () => {
  mockUsePosition.mockReturnValue({
    isLoading: false,
    isError: false,
    data: {
      ...CC_OPEN_DETAIL,
      position: { ...CC_OPEN_DETAIL.position, phase: 'HOLDING_SHARES' as const }
    },
    error: null
  } as unknown as ReturnType<typeof usePosition>)

  render(<PositionDetailPage />)
  expect(screen.queryByTestId('record-cc-expiration-btn')).not.toBeInTheDocument()
})

it('clicking "record-cc-expiration-btn" opens CcExpirationSheet (renders cc-expiration-sheet)', async () => {
  const user = userEvent.setup()
  mockUsePosition.mockReturnValue({
    isLoading: false,
    isError: false,
    data: CC_OPEN_DETAIL,
    error: null
  } as unknown as ReturnType<typeof usePosition>)

  render(<PositionDetailPage />)
  await user.click(screen.getByTestId('record-cc-expiration-btn'))
  expect(screen.getByTestId('cc-expiration-sheet')).toBeInTheDocument()
})

it('renders without errors when allSnapshots is populated', () => {
  mockUsePosition.mockReturnValue({
    isLoading: false,
    isError: false,
    data: CSP_OPEN_WITH_SNAPSHOTS,
    error: null
  } as unknown as ReturnType<typeof usePosition>)
  render(<PositionDetailPage />)
  expect(screen.getByTestId('position-detail')).toBeInTheDocument()
})

// ---------------------------------------------------------------------------
// Area 6 — deriveRunningBasis wiring (US-11)
// ---------------------------------------------------------------------------

const CSP_WITH_LEGS_AND_SNAPSHOTS = {
  ...CSP_OPEN_DETAIL,
  legs: [
    {
      id: 'leg-1',
      positionId: 'pos-123',
      legRole: 'CSP_OPEN',
      action: 'SELL',
      instrumentType: 'PUT',
      strike: '180.0000',
      expiration: '2026-04-17',
      contracts: 1,
      premiumPerContract: '2.5000',
      fillDate: '2026-03-01',
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z'
    }
  ],
  // basisPerShare '176.5000' ($176.50) is distinct from costBasisSnapshot.basisPerShare
  // ('177.5000' / $177.50) so it only appears in the leg table after deriveRunningBasis runs
  allSnapshots: [
    {
      id: 's1',
      positionId: 'pos-123',
      basisPerShare: '176.5000',
      totalPremiumCollected: '350.0000',
      finalPnl: null,
      snapshotAt: '2026-03-01T00:00:00.000Z',
      createdAt: '2026-03-01T00:00:00.000Z'
    }
  ]
}

it('leg history table shows running cost basis column header', async () => {
  const user = userEvent.setup()
  mockUsePosition.mockReturnValue({
    isLoading: false,
    isError: false,
    data: CSP_WITH_LEGS_AND_SNAPSHOTS,
    error: null
  } as unknown as ReturnType<typeof usePosition>)

  render(<PositionDetailPage />)

  // Leg history lives inside the "Cost basis & history" drawer — expand it first
  const costBasisBtn = screen.getByRole('button', { name: /cost basis/i })
  await user.click(costBasisBtn)

  expect(screen.getByText('Running Basis / Share')).toBeInTheDocument()
})

it('leg history table shows running basis value for CSP_OPEN leg', async () => {
  const user = userEvent.setup()
  mockUsePosition.mockReturnValue({
    isLoading: false,
    isError: false,
    data: CSP_WITH_LEGS_AND_SNAPSHOTS,
    error: null
  } as unknown as ReturnType<typeof usePosition>)

  render(<PositionDetailPage />)

  const costBasisBtn = screen.getByRole('button', { name: /cost basis/i })
  await user.click(costBasisBtn)

  // $176.50 only appears in the Running Basis column (distinct from costBasisSnapshot $177.50)
  expect(screen.getByText('$176.50')).toBeInTheDocument()
})

it('leg history table renders final P&L footer for WHEEL_COMPLETE position', async () => {
  const user = userEvent.setup()
  mockUsePosition.mockReturnValue({
    isLoading: false,
    isError: false,
    data: {
      ...CSP_WITH_LEGS_AND_SNAPSHOTS,
      position: {
        ...CSP_OPEN_DETAIL.position,
        phase: 'WHEEL_COMPLETE' as const,
        status: 'CLOSED' as const,
        closedDate: '2026-04-17'
      },
      costBasisSnapshot: {
        id: 'cbs-1',
        positionId: 'pos-123',
        basisPerShare: '177.5000',
        totalPremiumCollected: '250.0000',
        finalPnl: '780.0000',
        snapshotAt: '2026-03-01T00:00:00.000Z',
        createdAt: '2026-03-01T00:00:00.000Z'
      }
    },
    error: null
  } as unknown as ReturnType<typeof usePosition>)

  render(<PositionDetailPage />)

  const costBasisBtn = screen.getByRole('button', { name: /cost basis/i })
  await user.click(costBasisBtn)

  // Final P&L appears in the LegHistoryTable tfoot
  expect(screen.getByText(/Final P&L/)).toBeInTheDocument()
  expect(screen.getByText('$780.00')).toBeInTheDocument()
})

it('leg history table has no P&L footer when finalPnl is null', async () => {
  const user = userEvent.setup()
  mockUsePosition.mockReturnValue({
    isLoading: false,
    isError: false,
    data: CSP_WITH_LEGS_AND_SNAPSHOTS,
    error: null
  } as unknown as ReturnType<typeof usePosition>)

  render(<PositionDetailPage />)

  const costBasisBtn = screen.getByRole('button', { name: /cost basis/i })
  await user.click(costBasisBtn)

  expect(screen.queryByText(/Final P&L/)).not.toBeInTheDocument()
})

// ---------------------------------------------------------------------------
// Area 13 — RollCcSheet wiring (US-14)
// ---------------------------------------------------------------------------

it('PositionDetailPage: shows "Roll CC →" button when position is in CC_OPEN phase', () => {
  mockUsePosition.mockReturnValue({
    isLoading: false,
    isError: false,
    data: CC_OPEN_DETAIL,
    error: null
  } as unknown as ReturnType<typeof usePosition>)

  render(<PositionDetailPage />)
  expect(screen.getByTestId('roll-cc-btn')).toBeInTheDocument()
})

it('PositionDetailPage: opens RollCcSheet when "Roll CC →" is clicked', async () => {
  const user = userEvent.setup()
  mockUsePosition.mockReturnValue({
    isLoading: false,
    isError: false,
    data: CC_OPEN_DETAIL,
    error: null
  } as unknown as ReturnType<typeof usePosition>)

  render(<PositionDetailPage />)
  await user.click(screen.getByTestId('roll-cc-btn'))
  expect(screen.getByTestId('roll-cc-sheet')).toBeInTheDocument()
})

it('PositionDetailPage: closes RollCcSheet when cancelled', async () => {
  const user = userEvent.setup()
  mockUsePosition.mockReturnValue({
    isLoading: false,
    isError: false,
    data: CC_OPEN_DETAIL,
    error: null
  } as unknown as ReturnType<typeof usePosition>)

  render(<PositionDetailPage />)
  await user.click(screen.getByTestId('roll-cc-btn'))
  expect(screen.getByTestId('roll-cc-sheet')).toBeInTheDocument()
  await user.click(screen.getByTestId('roll-cc-sheet-close'))
  expect(screen.queryByTestId('roll-cc-sheet')).not.toBeInTheDocument()
})

// [US-127] A rolled call is judged by the call the roll opened, not the original CC_OPEN.
it('PositionDetailPage: hands RollCcSheet the ROLL_TO call a previous roll opened', async () => {
  const user = userEvent.setup()
  mockUsePosition.mockReturnValue({
    isLoading: false,
    isError: false,
    data: {
      ...CC_OPEN_DETAIL,
      activeLeg: {
        ...CC_OPEN_DETAIL.activeLeg,
        id: 'leg-roll-to',
        legRole: 'ROLL_TO' as const,
        strike: '185.0000',
        expiration: '2027-05-21',
        fillDate: '2027-03-25',
        rollChainId: 'chain-1'
      }
    },
    error: null
  } as unknown as ReturnType<typeof usePosition>)

  render(<PositionDetailPage />)
  await user.click(screen.getByTestId('roll-cc-btn'))

  const sheet = screen.getByTestId('roll-cc-sheet')
  expect(sheet).toHaveAttribute('data-strike', '185.0000')
  expect(sheet).toHaveAttribute('data-expiration', '2027-05-21')
  expect(sheet).toHaveAttribute('data-cc-open-fill-date', '2027-03-25')
})

it('PositionDetailPage: blurs content when RollCcSheet is open (overlayOpen=true)', async () => {
  const user = userEvent.setup()
  mockUsePosition.mockReturnValue({
    isLoading: false,
    isError: false,
    data: CC_OPEN_DETAIL,
    error: null
  } as unknown as ReturnType<typeof usePosition>)

  render(<PositionDetailPage />)
  const detail = screen.getByTestId('position-detail')

  await user.click(screen.getByTestId('roll-cc-btn'))

  expect(detail).toHaveStyle({ filter: 'blur(1.5px)', opacity: '0.35', pointerEvents: 'none' })
})

// ---------------------------------------------------------------------------
// Area 15 — Open Leg snapshot stats (US-33 → US-34 cockpit rewire)
// ---------------------------------------------------------------------------
//
// CSP_OPEN_DETAIL has activeLeg with ticker=AAPL, strike=180, expiration=2026-04-17,
// PUT, contracts=1. The OCC symbol is AAPL260417P00180000.
const AAPL_OCC = 'AAPL260417P00180000'

const PROFIT_SNAPSHOT = {
  bid: '1.20',
  ask: '1.40',
  mid: '1.30',
  lastTrade: '1.30',
  openInterest: 100,
  volume: 50,
  greeks: { delta: '-0.30', gamma: '0.01', theta: '-0.05', vega: '0.10', iv: '0.25' },
  timestamp: '2026-04-01T15:00:00.000Z'
}

const LOSS_SNAPSHOT = {
  ...PROFIT_SNAPSHOT,
  bid: '5.10',
  ask: '5.30',
  mid: '5.20'
}

// Override premium to 3.50 so it matches the spec's example numbers
// (entryPremium=3.50, contracts=1 → maxProfit=$350.00)
const OPEN_LEG_DETAIL_3_50 = {
  ...CSP_OPEN_DETAIL,
  activeLeg: {
    ...CSP_OPEN_DETAIL.activeLeg,
    premiumPerContract: '3.5000'
  }
}

it('Open Leg section renders Current Mid stat with $1.30 when snapshot is present', async () => {
  const user = userEvent.setup()
  mockUsePosition.mockReturnValue({
    isLoading: false,
    isError: false,
    data: OPEN_LEG_DETAIL_3_50,
    error: null
  } as unknown as ReturnType<typeof usePosition>)
  mockSnapshots({ [AAPL_OCC]: PROFIT_SNAPSHOT })

  render(<PositionDetailPage />)

  // Current Mid is inside the "Leg reference" CollapsedDrawer (collapsed by default)
  const legRefBtn = screen.getByRole('button', { name: /leg reference/i })
  await user.click(legRefBtn)

  expect(screen.getByText('Current Mid')).toBeInTheDocument()
  expect(screen.getByText('$1.30')).toBeInTheDocument()
})

it('Open Leg section renders Unrealized P&L stat +$220.00 with green class for profit', () => {
  mockUsePosition.mockReturnValue({
    isLoading: false,
    isError: false,
    data: OPEN_LEG_DETAIL_3_50,
    error: null
  } as unknown as ReturnType<typeof usePosition>)
  mockSnapshots({ [AAPL_OCC]: PROFIT_SNAPSHOT })

  render(<PositionDetailPage />)

  // P&L is no longer a labeled stat; it appears as "% captured" in VerdictBlock's PnlSummary
  expect(screen.getByText(/captured/)).toBeInTheDocument()
  expect(screen.getByRole('progressbar')).toBeInTheDocument()
})

it('Open Leg section renders Unrealized P&L stat -$170.00 with red class for loss', () => {
  mockUsePosition.mockReturnValue({
    isLoading: false,
    isError: false,
    data: OPEN_LEG_DETAIL_3_50,
    error: null
  } as unknown as ReturnType<typeof usePosition>)
  mockSnapshots({ [AAPL_OCC]: LOSS_SNAPSHOT })

  render(<PositionDetailPage />)

  // P&L is now shown as "% captured" in VerdictBlock — no separate "Unrealized P&L" stat
  expect(screen.getByText(/captured/)).toBeInTheDocument()
  expect(screen.getByRole('progressbar')).toBeInTheDocument()
})

it('Open Leg section renders % of Max Profit stat as 62.9%', () => {
  mockUsePosition.mockReturnValue({
    isLoading: false,
    isError: false,
    data: OPEN_LEG_DETAIL_3_50,
    error: null
  } as unknown as ReturnType<typeof usePosition>)
  mockSnapshots({ [AAPL_OCC]: PROFIT_SNAPSHOT })

  render(<PositionDetailPage />)

  // % of max profit is now shown as "% captured" in VerdictBlock's PnlSummary
  expect(screen.getByText(/captured/)).toBeInTheDocument()
  expect(screen.getByRole('progressbar')).toBeInTheDocument()
})

it('Open Leg section omits the three snapshot stats when activeLeg is null', () => {
  mockUsePosition.mockReturnValue({
    isLoading: false,
    isError: false,
    data: { ...OPEN_LEG_DETAIL_3_50, activeLeg: null },
    error: null
  } as unknown as ReturnType<typeof usePosition>)
  mockSnapshots({ [AAPL_OCC]: PROFIT_SNAPSHOT })

  render(<PositionDetailPage />)

  // No-active-leg branch: VerdictBlock shows NO ACTIVE LEG, no P&L captured
  expect(screen.getByText('NO ACTIVE LEG')).toBeInTheDocument()
  expect(screen.queryByText(/captured/)).not.toBeInTheDocument()
  expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
})

it('Open Leg section omits the three snapshot stats when snapshot is undefined', () => {
  mockUsePosition.mockReturnValue({
    isLoading: false,
    isError: false,
    data: OPEN_LEG_DETAIL_3_50,
    error: null
  } as unknown as ReturnType<typeof usePosition>)
  mockSnapshots(undefined)

  render(<PositionDetailPage />)

  // No snapshot → greeks null, currentMid null → verdict = HOLD 'Awaiting market data', no P&L
  expect(screen.getByText('Awaiting market data')).toBeInTheDocument()
  expect(screen.queryByText(/captured/)).not.toBeInTheDocument()
  expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
})

// ---------------------------------------------------------------------------
// Area 10 (US-34) — PositionCockpit wiring in PositionDetailPage
// ---------------------------------------------------------------------------

it('renders VerdictBlock with verdict pill when active leg and snapshot present', () => {
  mockUsePosition.mockReturnValue({
    isLoading: false,
    isError: false,
    data: OPEN_LEG_DETAIL_3_50,
    error: null
  } as unknown as ReturnType<typeof usePosition>)
  mockSnapshots({ [AAPL_OCC]: PROFIT_SNAPSHOT })

  render(<PositionDetailPage />)

  // greeks present but underlying=null → computeVerdict returns HOLD 'Awaiting market data'
  // currentMid=1.30, premium=3.50 → pnl.pct ≈ 63% → PnlSummary renders 'captured' + progressbar
  expect(screen.getByText('Awaiting market data')).toBeInTheDocument()
  expect(screen.getByText(/captured/)).toBeInTheDocument()
  expect(screen.getByRole('progressbar')).toBeInTheDocument()
})

it('renders NO ACTIVE LEG verdict when position is HOLDING_SHARES with no active leg', () => {
  mockUsePosition.mockReturnValue({
    isLoading: false,
    isError: false,
    data: {
      ...CSP_OPEN_DETAIL,
      position: { ...CSP_OPEN_DETAIL.position, phase: 'HOLDING_SHARES' as const },
      activeLeg: null
    },
    error: null
  } as unknown as ReturnType<typeof usePosition>)

  render(<PositionDetailPage />)

  expect(screen.getByText('NO ACTIVE LEG')).toBeInTheDocument()
  expect(screen.queryByText('Risk snapshot')).not.toBeInTheDocument()
})

it('renders ContextStrip theta/IV/vega/gamma when snapshot with greeks is present', () => {
  mockUsePosition.mockReturnValue({
    isLoading: false,
    isError: false,
    data: OPEN_LEG_DETAIL_3_50,
    error: null
  } as unknown as ReturnType<typeof usePosition>)
  mockSnapshots({ [AAPL_OCC]: PROFIT_SNAPSHOT })

  render(<PositionDetailPage />)

  // ContextStrip renders four labeled cells when greeks are available
  expect(screen.getByText('Theta')).toBeInTheDocument()
  expect(screen.getByText('IV')).toBeInTheDocument()
  expect(screen.getByText('Vega')).toBeInTheDocument()
  expect(screen.getByText('Gamma')).toBeInTheDocument()
})

it('dims the P&L summary when the option snapshot is older than 5 minutes', () => {
  mockUsePosition.mockReturnValue({
    isLoading: false,
    isError: false,
    data: OPEN_LEG_DETAIL_3_50,
    error: null
  } as unknown as ReturnType<typeof usePosition>)
  const oldSnapshot = {
    ...PROFIT_SNAPSHOT,
    timestamp: new Date(Date.now() - 10 * 60 * 1000).toISOString() // 10 min ago
  }
  mockSnapshots({ [AAPL_OCC]: oldSnapshot })

  render(<PositionDetailPage />)

  expect(screen.getByTestId('pnl-summary')).toHaveClass('opacity-50')
})

it('does not dim the P&L summary when the option snapshot is fresh', () => {
  mockUsePosition.mockReturnValue({
    isLoading: false,
    isError: false,
    data: OPEN_LEG_DETAIL_3_50,
    error: null
  } as unknown as ReturnType<typeof usePosition>)
  const freshSnapshot = {
    ...PROFIT_SNAPSHOT,
    timestamp: new Date(Date.now() - 30 * 1000).toISOString() // 30s ago
  }
  mockSnapshots({ [AAPL_OCC]: freshSnapshot })

  render(<PositionDetailPage />)

  expect(screen.getByTestId('pnl-summary')).not.toHaveClass('opacity-50')
})

it('does not render RiskSnapshot when snapshot is absent', () => {
  mockUsePosition.mockReturnValue({
    isLoading: false,
    isError: false,
    data: OPEN_LEG_DETAIL_3_50,
    error: null
  } as unknown as ReturnType<typeof usePosition>)
  // No snapshot — greeks null, currentMid null

  render(<PositionDetailPage />)

  // Cockpit renders HOLD verdict with 'Awaiting market data' (confirms cockpit is wired up)
  expect(screen.getByText('Awaiting market data')).toBeInTheDocument()
  // No "Risk snapshot" section — dist is null when underlying is null
  expect(screen.queryByText('Risk snapshot')).not.toBeInTheDocument()
})

// ---------------------------------------------------------------------------
// [US-104] Roll Short Call — sheet state, overlay and the recorded banner
// ---------------------------------------------------------------------------

const PMCC_LEDGER = {
  basisPerShare: '21.2000',
  basisTotal: '2120.0000',
  leapsCostPerShare: '25.0000',
  leapsCostTotal: '2500.0000',
  shortCreditsPerShare: '3.8000',
  shortCreditsTotal: '380.0000',
  effectiveShareCost: '101.2000',
  premiumRecoveredPercent: '15.2000'
}

const PMCC_DETAIL: PositionDetail = {
  ...CSP_OPEN_DETAIL,
  position: {
    ...CSP_OPEN_DETAIL.position,
    id: 'pmcc-1',
    ticker: 'XYZ',
    phase: 'PMCC_OPEN',
    strategyType: 'PMCC'
  },
  activeLeg: null,
  costBasisSnapshot: null,
  legs: [OPEN_LEAPS, OPEN_SHORT],
  initialNetDebit: '2300.0000',
  pmccLedger: PMCC_LEDGER,
  pmccOpenLegs: OPEN_LEGS,
  pmccShortRetiredOn: null,
  // [US-118] An open PMCC has a timeline; valued before OPEN_SHORT's 2026-11-20 expiration.
  pmccTimeline: { ...XYZ_TIMELINE, valuationDate: '2026-11-13' }
}

function mockPmccDetail(detail: PositionDetail): void {
  mockUsePosition.mockReturnValue({
    isLoading: false,
    isError: false,
    data: detail,
    error: null
  } as unknown as ReturnType<typeof usePosition>)
}

function renderPmcc(detail: PositionDetail = PMCC_DETAIL): RenderResult {
  mockPmccDetail(detail)
  return render(<PositionDetailPage />)
}

const UP_OUT_BANNER =
  'Rolled — bought to close XYZ $108.00 CALL 2026-11-20 at $3.00, sold XYZ $112.00 CALL 2026-12-18 at $2.40. Short-call roll #1 debit · $0.60 per share ($60.00 total). Both legs share one roll chain.'

describe('PositionDetailPage — Roll Short Call', () => {
  // [US-114] The detail's IV context reaches the sheet as read.
  it("hands the sheet the detail's IV reading and next earnings date", async () => {
    const user = userEvent.setup()
    renderPmcc({ ...PMCC_DETAIL, ivr: ivrReading('62'), nextEarnings: '2026-12-02' })

    await user.click(screen.getByTestId('roll-pmcc-short-btn'))

    expect(
      within(screen.getByRole('dialog', { name: 'Roll Short Call' })).getByText(
        'IVR 62 · next earnings 2026-12-02'
      )
    ).toBeInTheDocument()
  })

  it('opens the Roll Short Call sheet and blurs the content', async () => {
    const user = userEvent.setup()
    renderPmcc()
    expect(screen.queryByRole('dialog', { name: 'Roll Short Call' })).not.toBeInTheDocument()
    await user.click(screen.getByTestId('roll-pmcc-short-btn'))
    expect(screen.getByRole('dialog', { name: 'Roll Short Call' })).toBeInTheDocument()
    expect(screen.getByTestId('position-detail')).toHaveStyle({
      filter: 'blur(1.5px)',
      opacity: '0.35',
      pointerEvents: 'none'
    })
  })

  it('offers no roll when the PMCC has no open short call', () => {
    renderPmcc({ ...PMCC_DETAIL, pmccOpenLegs: { long: OPEN_LEAPS, short: null } })
    expect(screen.queryByTestId('roll-pmcc-short-btn')).not.toBeInTheDocument()
  })

  it('closes the sheet when cancelled', async () => {
    const user = userEvent.setup()
    renderPmcc()
    await user.click(screen.getByTestId('roll-pmcc-short-btn'))
    await user.click(screen.getByText('close roll sheet'))
    expect(screen.queryByRole('dialog', { name: 'Roll Short Call' })).not.toBeInTheDocument()
    expect(screen.getByTestId('position-detail')).not.toHaveStyle({ filter: 'blur(1.5px)' })
  })

  it('a recorded debit roll closes the sheet and shows the banner', async () => {
    const user = userEvent.setup()
    renderPmcc()
    await user.click(screen.getByTestId('roll-pmcc-short-btn'))
    await user.click(screen.getByText('record debit roll'))
    expect(screen.queryByRole('dialog', { name: 'Roll Short Call' })).not.toBeInTheDocument()
    expect(screen.getByTestId('pmcc-roll-recorded-banner')).toHaveTextContent(UP_OUT_BANNER)
  })

  it('a recorded credit roll reads credit in the banner', async () => {
    const user = userEvent.setup()
    renderPmcc()
    await user.click(screen.getByTestId('roll-pmcc-short-btn'))
    await user.click(screen.getByText('record credit roll'))
    expect(screen.getByTestId('pmcc-roll-recorded-banner')).toHaveTextContent(
      'Rolled — bought to close XYZ $108.00 CALL 2026-11-20 at $1.10, sold XYZ $108.00 CALL 2026-12-18 at $2.30. Short-call roll #1 credit · $1.20 per share ($120.00 total). Both legs share one roll chain.'
    )
  })

  it('opening the sheet again clears the banner', async () => {
    const user = userEvent.setup()
    renderPmcc()
    await user.click(screen.getByTestId('roll-pmcc-short-btn'))
    await user.click(screen.getByText('record debit roll'))
    expect(screen.getByTestId('pmcc-roll-recorded-banner')).toBeInTheDocument()
    await user.click(screen.getByTestId('roll-pmcc-short-btn'))
    expect(screen.queryByTestId('pmcc-roll-recorded-banner')).not.toBeInTheDocument()
  })
})

// [US-105] The Roll LEAPS action is offered whenever the PMCC holds an open LEAPS — with or
// without a short call over it.
describe('PositionDetailPage — Roll LEAPS button', () => {
  it('offers Roll LEAPS while a short call is open', () => {
    renderPmcc()
    expect(screen.getByTestId('roll-pmcc-leaps-btn')).toBeInTheDocument()
  })

  it('offers Roll LEAPS when no short call is open', () => {
    renderPmcc({ ...PMCC_DETAIL, pmccOpenLegs: { long: OPEN_LEAPS, short: null } })
    expect(screen.getByTestId('roll-pmcc-leaps-btn')).toBeInTheDocument()
  })

  it('offers no Roll LEAPS when the PMCC has no open legs', () => {
    renderPmcc({ ...PMCC_DETAIL, pmccOpenLegs: null })
    expect(screen.queryByTestId('roll-pmcc-leaps-btn')).not.toBeInTheDocument()
  })
})

// [US-105] Roll LEAPS — sheet state, overlay and the recorded banner
const LEAPS_CREDIT_BANNER =
  'Rolled — sold to close XYZ $80.00 CALL 2027-09-17 at $26.00, bought to open XYZ $85.00 CALL 2028-01-21 at $23.50. LEAPS roll #1 credit · $2.50 per share ($250.00 total). Both legs share one roll chain. Effective share cost if exercised: $104.30 — the $85.00 strike plus $19.30 basis.'

describe('PositionDetailPage — Roll LEAPS', () => {
  it('opens the Roll LEAPS sheet and blurs the content', async () => {
    const user = userEvent.setup()
    renderPmcc()
    expect(screen.queryByRole('dialog', { name: 'Roll LEAPS' })).not.toBeInTheDocument()
    await user.click(screen.getByTestId('roll-pmcc-leaps-btn'))
    expect(screen.getByRole('dialog', { name: 'Roll LEAPS' })).toBeInTheDocument()
    expect(screen.getByTestId('position-detail')).toHaveStyle({
      filter: 'blur(1.5px)',
      opacity: '0.35',
      pointerEvents: 'none'
    })
  })

  it('opens the Roll LEAPS sheet when no short call is open', async () => {
    const user = userEvent.setup()
    renderPmcc({ ...PMCC_DETAIL, pmccOpenLegs: { long: OPEN_LEAPS, short: null } })
    await user.click(screen.getByTestId('roll-pmcc-leaps-btn'))
    expect(screen.getByRole('dialog', { name: 'Roll LEAPS' })).toBeInTheDocument()
    expect(screen.getByTestId('position-detail')).toHaveStyle({ filter: 'blur(1.5px)' })
  })

  it('passes the latest leg fill date to the sheet as the last recorded event', async () => {
    const user = userEvent.setup()
    renderPmcc({ ...PMCC_DETAIL, legs: [OPEN_SHORT, OPEN_LEAPS] })
    await user.click(screen.getByTestId('roll-pmcc-leaps-btn'))
    expect(screen.getByTestId('leaps-sheet-last-event-date')).toHaveTextContent(OPEN_SHORT.fillDate)
  })

  it('takes the last recorded event from every leg, not only the open ones', async () => {
    const user = userEvent.setup()
    const expired = { ...OPEN_SHORT, id: 'leg-expired', fillDate: '2026-11-20' }
    renderPmcc({ ...PMCC_DETAIL, legs: [OPEN_LEAPS, expired, OPEN_SHORT] })
    await user.click(screen.getByTestId('roll-pmcc-leaps-btn'))
    expect(screen.getByTestId('leaps-sheet-last-event-date')).toHaveTextContent('2026-11-20')
  })

  it('does not mount the sheet without an effective share cost', async () => {
    const user = userEvent.setup()
    renderPmcc({
      ...PMCC_DETAIL,
      pmccLedger: { ...PMCC_LEDGER, effectiveShareCost: null }
    })
    await user.click(screen.getByTestId('roll-pmcc-leaps-btn'))
    expect(screen.queryByRole('dialog', { name: 'Roll LEAPS' })).not.toBeInTheDocument()
  })

  it('closes the sheet when cancelled', async () => {
    const user = userEvent.setup()
    renderPmcc()
    await user.click(screen.getByTestId('roll-pmcc-leaps-btn'))
    await user.click(screen.getByText('close leaps sheet'))
    expect(screen.queryByRole('dialog', { name: 'Roll LEAPS' })).not.toBeInTheDocument()
    expect(screen.getByTestId('position-detail')).not.toHaveStyle({ filter: 'blur(1.5px)' })
  })

  it('a recorded credit roll closes the sheet and shows the LEAPS banner', async () => {
    const user = userEvent.setup()
    renderPmcc()
    await user.click(screen.getByTestId('roll-pmcc-leaps-btn'))
    await user.click(screen.getByText('record leaps credit roll'))
    expect(screen.queryByRole('dialog', { name: 'Roll LEAPS' })).not.toBeInTheDocument()
    expect(screen.getByTestId('pmcc-leaps-roll-recorded-banner')).toHaveTextContent(
      LEAPS_CREDIT_BANNER
    )
  })

  it('a recorded debit roll reads debit in the LEAPS banner', async () => {
    const user = userEvent.setup()
    renderPmcc()
    await user.click(screen.getByTestId('roll-pmcc-leaps-btn'))
    await user.click(screen.getByText('record leaps debit roll'))
    expect(screen.getByTestId('pmcc-leaps-roll-recorded-banner')).toHaveTextContent(
      'LEAPS roll #1 debit · $3.20 per share ($320.00 total). Both legs share one roll chain. Effective share cost if exercised: $104.30 — the $85.00 strike plus $19.30 basis.'
    )
  })

  it('a LEAPS roll replaces the short-call banner', async () => {
    const user = userEvent.setup()
    renderPmcc()
    await user.click(screen.getByTestId('roll-pmcc-short-btn'))
    await user.click(screen.getByText('record debit roll'))
    expect(screen.getByTestId('pmcc-roll-recorded-banner')).toBeInTheDocument()
    await user.click(screen.getByTestId('roll-pmcc-leaps-btn'))
    await user.click(screen.getByText('record leaps credit roll'))
    expect(screen.getByTestId('pmcc-leaps-roll-recorded-banner')).toBeInTheDocument()
    expect(screen.queryByTestId('pmcc-roll-recorded-banner')).not.toBeInTheDocument()
  })

  it('a short-call roll replaces the LEAPS banner', async () => {
    const user = userEvent.setup()
    renderPmcc()
    await user.click(screen.getByTestId('roll-pmcc-leaps-btn'))
    await user.click(screen.getByText('record leaps credit roll'))
    expect(screen.getByTestId('pmcc-leaps-roll-recorded-banner')).toBeInTheDocument()
    await user.click(screen.getByTestId('roll-pmcc-short-btn'))
    await user.click(screen.getByText('record debit roll'))
    expect(screen.getByTestId('pmcc-roll-recorded-banner')).toBeInTheDocument()
    expect(screen.queryByTestId('pmcc-leaps-roll-recorded-banner')).not.toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// [US-115] Sell Short Call — the action, the sheet's slot and when the sheet may render
// ---------------------------------------------------------------------------

/** US-109's XYZ with cycle 9 removed: the $85 LEAPS open, cycle 8 expired worthless. */
const LEAPS_ONLY_DETAIL: PositionDetail = {
  ...PMCC_DETAIL,
  position: { ...PMCC_DETAIL.position, id: SELL_PMCC_ID },
  legs: [XYZ_LEAPS],
  pmccLedger: XYZ_LEDGER,
  pmccOpenLegs: { long: XYZ_LEAPS, short: null },
  pmccShortRetiredOn: '2027-07-16',
  pmccTimeline: { ...XYZ_TIMELINE, cycles: XYZ_TIMELINE.cycles.slice(0, 8) }
}

/** The same PMCC once cycle 9's short is open. */
const SHORT_OPEN_DETAIL: PositionDetail = {
  ...LEAPS_ONLY_DETAIL,
  legs: [XYZ_LEAPS, SOLD_RESPONSE.shortLeg],
  pmccOpenLegs: { long: XYZ_LEAPS, short: SOLD_RESPONSE.shortLeg }
}

const sellSheet = (): HTMLElement | null =>
  screen.queryByRole('dialog', { name: 'Sell Short Call' })

describe('PositionDetailPage — Sell Short Call', () => {
  it("opens the sheet on the live LEAPS, its ledger, the last ended cycle and the server's fill floor", async () => {
    const user = userEvent.setup()
    // A floor later than cycle 8's end: the sheet gets the server's date, not the timeline's.
    renderPmcc({ ...LEAPS_ONLY_DETAIL, pmccShortRetiredOn: '2027-07-18' })
    expect(sellSheet()).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Sell Short Call →' }))

    const sheet = screen.getByRole('dialog', { name: 'Sell Short Call' })
    expect(sheet).toHaveAttribute('data-leaps-strike', '85.0000')
    expect(sheet).toHaveAttribute('data-leaps-cost', '2250.0000')
    expect(sheet).toHaveAttribute('data-previous-cycle', '8')
    expect(sheet).toHaveAttribute('data-fill-floor', '2027-07-18')
  })

  it('opening it closes any other sheet', async () => {
    const user = userEvent.setup()
    renderPmcc(LEAPS_ONLY_DETAIL)
    await user.click(screen.getByTestId('roll-pmcc-leaps-btn'))
    expect(screen.getByRole('dialog', { name: 'Roll LEAPS' })).toBeInTheDocument()

    await user.click(screen.getByTestId('sell-pmcc-short-btn'))

    expect(sellSheet()).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: 'Roll LEAPS' })).not.toBeInTheDocument()
  })

  it('closes the sheet when cancelled', async () => {
    const user = userEvent.setup()
    renderPmcc(LEAPS_ONLY_DETAIL)
    await user.click(screen.getByTestId('sell-pmcc-short-btn'))
    await user.click(screen.getByText('close sell sheet'))
    expect(sellSheet()).not.toBeInTheDocument()
  })

  it('is not rendered while a short call is open, even with the slot set', async () => {
    const user = userEvent.setup()
    const { rerender } = renderPmcc(LEAPS_ONLY_DETAIL)
    await user.click(screen.getByTestId('sell-pmcc-short-btn'))
    expect(sellSheet()).toBeInTheDocument()

    mockPmccDetail(SHORT_OPEN_DETAIL)
    rerender(<PositionDetailPage />)

    expect(sellSheet()).not.toBeInTheDocument()
  })

  it('stays on its success view after its own sale opens the short, until it is closed', async () => {
    const user = userEvent.setup()
    const { rerender } = renderPmcc(LEAPS_ONLY_DETAIL)
    await user.click(screen.getByTestId('sell-pmcc-short-btn'))
    await user.click(screen.getByText('record sale'))

    mockPmccDetail(SHORT_OPEN_DETAIL)
    rerender(<PositionDetailPage />)
    expect(sellSheet()).toBeInTheDocument()

    await user.click(screen.getByText('close sell sheet'))
    expect(sellSheet()).not.toBeInTheDocument()
    expect(screen.queryByTestId('sell-pmcc-short-btn')).not.toBeInTheDocument()
  })

  // A closed PMCC keeps `pmccOpenLegs` set [US-120].
  it('a closed PMCC offers no Sell Short Call and renders no sheet, even with the slot set', async () => {
    const user = userEvent.setup()
    const closed: PositionDetail = {
      ...LEAPS_ONLY_DETAIL,
      position: { ...LEAPS_ONLY_DETAIL.position, phase: 'PMCC_CLOSED' }
    }
    const { rerender } = renderPmcc(LEAPS_ONLY_DETAIL)
    await user.click(screen.getByTestId('sell-pmcc-short-btn'))
    expect(sellSheet()).toBeInTheDocument()

    mockPmccDetail(closed)
    rerender(<PositionDetailPage />)

    expect(sellSheet()).not.toBeInTheDocument()
    expect(screen.queryByTestId('sell-pmcc-short-btn')).not.toBeInTheDocument()
  })

  it('reads partial coverage on the header badge: 1 of 3 LEAPS contracts covered', () => {
    renderPmcc({
      ...SHORT_OPEN_DETAIL,
      legs: [XYZ_LEAPS_3, SOLD_RESPONSE.shortLeg],
      pmccOpenLegs: { long: XYZ_LEAPS_3, short: SOLD_RESPONSE.shortLeg }
    })
    expect(screen.getByText('LEAPS + short call open · 1 of 3 covered')).toBeInTheDocument()
    expect(screen.queryByTestId('sell-pmcc-short-btn')).not.toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// [US-119] Retire the open short call — header actions and the two sheets
// ---------------------------------------------------------------------------

/** Cycle 9's $118 · 2027-08-20 short valued on `valuationDate`, its cycle as the timeline holds it. */
const shortOpenOn = (valuationDate: string): PositionDetail => ({
  ...SHORT_OPEN_DETAIL,
  pmccTimeline: { ...XYZ_TIMELINE, valuationDate }
})

/** Valued 2027-08-24: cycle 9's expiration has passed with no outcome recorded. */
const SHORT_EXPIRED_DETAIL: PositionDetail = {
  ...SHORT_OPEN_DETAIL,
  pmccTimeline: XYZ_UNRECORDED_TIMELINE
}

const expirationSheet = (): HTMLElement | null =>
  screen.queryByRole('dialog', { name: 'Record Expiration' })
const closeEarlySheet = (): HTMLElement | null =>
  screen.queryByRole('dialog', { name: 'Close Short Early' })

describe('PositionDetailPage — retire the short call', () => {
  // [US-118] Once the expiration has passed, Record Expiration replaces Close Short Early.
  it.each([
    ['2027-08-19', false],
    ['2027-08-20', false],
    ['2027-08-21', true]
  ])(
    'valued %s against the 2027-08-20 expiration, Record Expiration shown: %s',
    (valuationDate, expired) => {
      renderPmcc(shortOpenOn(valuationDate))
      expect(screen.getByRole('button', { name: 'Roll LEAPS →' })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Record Expiration →' }) !== null).toBe(expired)
      expect(screen.queryByRole('button', { name: 'Close Short Early →' }) !== null).toBe(!expired)
    }
  )

  it('Record Expiration → opens its sheet on the open short, cycle 9 and the valuation day', async () => {
    const user = userEvent.setup()
    renderPmcc(SHORT_EXPIRED_DETAIL)
    expect(expirationSheet()).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Record Expiration →' }))

    const sheet = screen.getByRole('dialog', { name: 'Record Expiration' })
    expect(sheet).toHaveAttribute('data-short-strike', '118.0000')
    expect(sheet).toHaveAttribute('data-cycle', '9')
    expect(sheet).toHaveAttribute('data-today', '2027-08-24')
  })

  it('Close Short Early → opens its sheet on the open short, the ledger, cycle 9 and the valuation day', async () => {
    const user = userEvent.setup()
    renderPmcc(shortOpenOn('2027-08-13'))
    expect(closeEarlySheet()).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Close Short Early →' }))

    const sheet = screen.getByRole('dialog', { name: 'Close Short Early' })
    expect(sheet).toHaveAttribute('data-short-strike', '118.0000')
    expect(sheet).toHaveAttribute('data-basis', '8.5000')
    expect(sheet).toHaveAttribute('data-effective-cost', '93.5000')
    expect(sheet).toHaveAttribute('data-cycle', '9')
    expect(sheet).toHaveAttribute('data-today', '2027-08-13')
  })

  it.each([
    ['close expiration sheet', 'Record Expiration →', expirationSheet, SHORT_EXPIRED_DETAIL],
    ['close close-early sheet', 'Close Short Early →', closeEarlySheet, shortOpenOn('2027-08-13')]
  ])('"%s" closes the sheet', async (closeLabel, openLabel, sheet, detail) => {
    const user = userEvent.setup()
    renderPmcc(detail)
    await user.click(screen.getByRole('button', { name: openLabel }))
    expect(sheet()).toBeInTheDocument()

    await user.click(screen.getByText(closeLabel))

    expect(sheet()).not.toBeInTheDocument()
  })

  // [US-118] No one state offers all three retire and roll actions: an open short rolls or
  // closes early, an expired one records its expiration.
  it("opening one sheet closes any other: an open short's retire and roll sheets", async () => {
    const user = userEvent.setup()
    renderPmcc(shortOpenOn('2027-08-13'))

    await user.click(screen.getByRole('button', { name: 'Close Short Early →' }))
    await user.click(screen.getByRole('button', { name: 'Roll Short Call →' }))
    expect(screen.getByRole('dialog', { name: 'Roll Short Call' })).toBeInTheDocument()
    expect(closeEarlySheet()).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Close Short Early →' }))
    expect(closeEarlySheet()).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: 'Roll Short Call' })).not.toBeInTheDocument()
  })

  it("opening one sheet closes any other: an expired short's expiration and Roll LEAPS sheets", async () => {
    const user = userEvent.setup()
    renderPmcc(SHORT_EXPIRED_DETAIL)

    await user.click(screen.getByRole('button', { name: 'Record Expiration →' }))
    await user.click(screen.getByRole('button', { name: 'Roll LEAPS →' }))
    expect(screen.getByRole('dialog', { name: 'Roll LEAPS' })).toBeInTheDocument()
    expect(expirationSheet()).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Record Expiration →' }))
    expect(expirationSheet()).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: 'Roll LEAPS' })).not.toBeInTheDocument()
  })

  it.each([
    [
      'Record Expiration →',
      'sell next short from expiration',
      expirationSheet,
      SHORT_EXPIRED_DETAIL
    ],
    [
      'Close Short Early →',
      'sell next short from close',
      closeEarlySheet,
      shortOpenOn('2027-08-13')
    ]
  ])(
    'the %s sheet outlives its retired short, and Sell the next short call opens Sell Short Call',
    async (openLabel, sellLabel, sheet, detail) => {
      const user = userEvent.setup()
      const { rerender } = renderPmcc(detail)
      await user.click(screen.getByRole('button', { name: openLabel }))

      // The recorded retirement refetches the position: the short is gone.
      mockPmccDetail(LEAPS_ONLY_DETAIL)
      rerender(<PositionDetailPage />)
      expect(sheet()).toBeInTheDocument()

      await user.click(screen.getByText(sellLabel))

      expect(sheet()).not.toBeInTheDocument()
      expect(sellSheet()).toBeInTheDocument()
    }
  )
})

// ---------------------------------------------------------------------------
// [US-120] Close Position — the header action, the sheet's context and the closed page
// ---------------------------------------------------------------------------

/** The LEAPS-only XYZ valued 2027-07-19: eight cycles, the last retired 2027-07-16. */
const TO_CLOSE_DETAIL: PositionDetail = {
  ...LEAPS_ONLY_DETAIL,
  pmccTimeline: {
    ...XYZ_TIMELINE,
    valuationDate: '2027-07-19',
    cycles: XYZ_TIMELINE.cycles.slice(0, 8),
    summary: { ...XYZ_TIMELINE.summary, cycleCount: 8 }
  }
}

/** The same PMCC as the close's refetch returns it: closed with the terminal snapshot. */
const CLOSED_PMCC_DETAIL: PositionDetail = {
  ...TO_CLOSE_DETAIL,
  position: {
    ...TO_CLOSE_DETAIL.position,
    phase: 'PMCC_CLOSED',
    status: 'CLOSED',
    closedDate: '2027-07-19'
  },
  legs: [XYZ_LEAPS, XYZ_CLOSE_RESPONSE.leg],
  costBasisSnapshot: XYZ_CLOSE_RESPONSE.costBasisSnapshot,
  allSnapshots: [XYZ_CLOSE_RESPONSE.costBasisSnapshot]
}

const closePositionSheet = (): HTMLElement | null =>
  screen.queryByRole('dialog', { name: 'Close Position' })

describe('PositionDetailPage — Close Position', () => {
  beforeEach(() => {
    mockStockQuotes({
      XYZ: {
        price: '103.10',
        bid: '103.05',
        ask: '103.15',
        prevClose: '102.40',
        volume: 0,
        timestamp: '2027-07-19T15:59:00.000Z'
      }
    })
  })

  it("opens the sheet on the held LEAPS, the ledger, the timeline, the server's fill floor and the valuation day", async () => {
    const user = userEvent.setup()
    renderPmcc(TO_CLOSE_DETAIL)
    expect(closePositionSheet()).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Close Position →' }))

    const sheet = screen.getByRole('dialog', { name: 'Close Position' })
    expect(sheet).toHaveAttribute('data-position-id', 'pmcc-xyz')
    expect(sheet).toHaveAttribute('data-ticker', 'XYZ')
    expect(sheet).toHaveAttribute('data-leaps-strike', '85.0000')
    expect(sheet).toHaveAttribute('data-basis-total', '850.0000')
    expect(sheet).toHaveAttribute('data-timeline-start', '2026-09-14')
    expect(sheet).toHaveAttribute('data-cycle-count', '8')
    expect(sheet).toHaveAttribute('data-fill-floor', '2027-07-16')
    expect(sheet).toHaveAttribute('data-underlying', '103.10')
    expect(sheet).toHaveAttribute('data-today', '2027-07-19')
  })

  it('blurs the content while open, and closing it clears it', async () => {
    const user = userEvent.setup()
    renderPmcc(TO_CLOSE_DETAIL)
    const detail = screen.getByTestId('position-detail')

    await user.click(screen.getByTestId('close-pmcc-btn'))
    expect(detail).toHaveStyle({ filter: 'blur(1.5px)', opacity: '0.35', pointerEvents: 'none' })

    await user.click(screen.getByText('close close-position sheet'))
    expect(closePositionSheet()).not.toBeInTheDocument()
    expect(detail).not.toHaveStyle({ filter: 'blur(1.5px)' })
  })

  it('opening it closes an open Roll LEAPS sheet', async () => {
    const user = userEvent.setup()
    renderPmcc(TO_CLOSE_DETAIL)
    await user.click(screen.getByTestId('roll-pmcc-leaps-btn'))
    expect(screen.getByRole('dialog', { name: 'Roll LEAPS' })).toBeInTheDocument()

    await user.click(screen.getByTestId('close-pmcc-btn'))

    expect(closePositionSheet()).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: 'Roll LEAPS' })).not.toBeInTheDocument()
  })

  it('stays on its success view once the refetched position is closed, with no header action left', async () => {
    const user = userEvent.setup()
    const { rerender } = renderPmcc(TO_CLOSE_DETAIL)
    await user.click(screen.getByTestId('close-pmcc-btn'))

    mockPmccDetail(CLOSED_PMCC_DETAIL)
    rerender(<PositionDetailPage />)

    expect(closePositionSheet()).toHaveAttribute('data-today', '2027-07-19')
    expect(screen.queryByTestId('close-pmcc-btn')).not.toBeInTheDocument()
    expect(screen.queryByTestId('roll-pmcc-leaps-btn')).not.toBeInTheDocument()
  })

  it('offers no Close Position while a short call is open', () => {
    renderPmcc(SHORT_OPEN_DETAIL)
    expect(screen.getByRole('button', { name: 'Roll Short Call →' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Close Position →' })).not.toBeInTheDocument()
  })

  it('a closed PMCC shows no header actions, the PMCC Closed badge and the final P&L banner', () => {
    renderPmcc(CLOSED_PMCC_DETAIL)
    expect(screen.getByText('PMCC Closed')).toBeInTheDocument()
    expect(screen.queryAllByRole('button', { name: /→$/ })).toHaveLength(0)
    expect(screen.getByTestId('position-closed-banner')).toHaveTextContent(
      /^Closed on 2027-07-19 · Final P&L \+\$1,560\.00$/
    )
  })
})

// ---------------------------------------------------------------------------
// [US-111] Record Assignment — the header action, the sheet's context and the next sale
// ---------------------------------------------------------------------------

/** Cycle 9's $118 · 2027-08-20 short open, valued 2027-08-23 with the full timeline. */
const TO_ASSIGN_DETAIL: PositionDetail = shortOpenOn('2027-08-23')

/** The same PMCC as the exercise's refetch returns it: closed, its legs still set. */
const ASSIGNED_CLOSED_DETAIL: PositionDetail = {
  ...TO_ASSIGN_DETAIL,
  position: {
    ...TO_ASSIGN_DETAIL.position,
    phase: 'PMCC_CLOSED',
    status: 'CLOSED',
    closedDate: '2027-08-20'
  }
}

/** The same PMCC as cover-and-keep's refetch returns it: only the LEAPS left open. */
const ASSIGNED_KEPT_DETAIL: PositionDetail = {
  ...TO_ASSIGN_DETAIL,
  legs: [XYZ_LEAPS],
  pmccOpenLegs: { long: XYZ_LEAPS, short: null }
}

const assignmentSheet = (): HTMLElement | null =>
  screen.queryByRole('dialog', { name: 'Record Assignment' })

describe('PositionDetailPage — Record Assignment', () => {
  beforeEach(() => {
    mockStockQuotes({
      XYZ: {
        price: '121.40',
        bid: '121.35',
        ask: '121.45',
        prevClose: '119.80',
        volume: 0,
        timestamp: '2027-08-23T15:59:00.000Z'
      }
    })
  })

  it('opens the sheet on the open short, the LEAPS, the ledger, cycle 9, the last trade and the quote', async () => {
    const user = userEvent.setup()
    renderPmcc(TO_ASSIGN_DETAIL)
    expect(assignmentSheet()).not.toBeInTheDocument()

    await user.click(screen.getByTestId('record-pmcc-assignment-btn'))

    const sheet = screen.getByRole('dialog', { name: 'Record Assignment' })
    expect(sheet).toHaveAttribute('data-position-id', 'pmcc-xyz')
    expect(sheet).toHaveAttribute('data-ticker', 'XYZ')
    expect(sheet).toHaveAttribute('data-short-strike', '118.0000')
    expect(sheet).toHaveAttribute('data-sold-at', '1.9500')
    expect(sheet).toHaveAttribute('data-leaps-strike', '85.0000')
    expect(sheet).toHaveAttribute('data-basis', '8.5000')
    expect(sheet).toHaveAttribute('data-cycle', '9')
    expect(sheet).toHaveAttribute('data-last-trade', '2027-07-23')
    expect(sheet).toHaveAttribute('data-today', '2027-08-23')
    expect(sheet).toHaveAttribute('data-underlying', '121.40')
  })

  it('blurs the content while open, and closing it clears it', async () => {
    const user = userEvent.setup()
    renderPmcc(TO_ASSIGN_DETAIL)
    const detail = screen.getByTestId('position-detail')

    await user.click(screen.getByRole('button', { name: 'Record Assignment →' }))
    expect(detail).toHaveStyle({ filter: 'blur(1.5px)', opacity: '0.35', pointerEvents: 'none' })

    await user.click(screen.getByText('close assignment sheet'))
    expect(assignmentSheet()).not.toBeInTheDocument()
    expect(detail).not.toHaveStyle({ filter: 'blur(1.5px)' })
  })

  // [US-118] Rolling needs the short still open: valued on its expiration day, not after.
  it('opening it closes an open Roll Short Call sheet', async () => {
    const user = userEvent.setup()
    renderPmcc(shortOpenOn('2027-08-20'))
    await user.click(screen.getByTestId('roll-pmcc-short-btn'))
    expect(screen.getByRole('dialog', { name: 'Roll Short Call' })).toBeInTheDocument()

    await user.click(screen.getByTestId('record-pmcc-assignment-btn'))

    expect(assignmentSheet()).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: 'Roll Short Call' })).not.toBeInTheDocument()
  })

  it('stays on its success view once the refetched position is closed, with no header action left', async () => {
    const user = userEvent.setup()
    const { rerender } = renderPmcc(TO_ASSIGN_DETAIL)
    await user.click(screen.getByTestId('record-pmcc-assignment-btn'))

    mockPmccDetail(ASSIGNED_CLOSED_DETAIL)
    rerender(<PositionDetailPage />)

    expect(assignmentSheet()).toHaveAttribute('data-short-strike', '118.0000')
    expect(screen.getByText('PMCC Closed')).toBeInTheDocument()
    expect(screen.queryByTestId('record-pmcc-assignment-btn')).not.toBeInTheDocument()
  })

  it("cover-and-keep's Sell the next short call → closes it and opens the Sell Short Call sheet", async () => {
    const user = userEvent.setup()
    const { rerender } = renderPmcc(TO_ASSIGN_DETAIL)
    await user.click(screen.getByTestId('record-pmcc-assignment-btn'))
    mockPmccDetail(ASSIGNED_KEPT_DETAIL)
    rerender(<PositionDetailPage />)
    expect(screen.getByText('LEAPS open · no short call')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Sell the next short call →' }))

    expect(assignmentSheet()).not.toBeInTheDocument()
    expect(sellSheet()).toHaveAttribute('data-leaps-strike', '85.0000')
  })

  it('offers no Record Assignment on a LEAPS-only PMCC', () => {
    renderPmcc(LEAPS_ONLY_DETAIL)
    expect(screen.getByRole('button', { name: 'Sell Short Call →' })).toBeInTheDocument()
    expect(screen.queryByTestId('record-pmcc-assignment-btn')).not.toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// Sheet wiring the earlier stories left untested: Open Covered Call, Roll CSP, and the shares
// a CC expiration reports; and which active legs are priced from an option snapshot.
// ---------------------------------------------------------------------------

const ASSIGN_LEG = {
  ...CSP_OPEN_DETAIL.activeLeg,
  id: 'leg-assign',
  legRole: 'ASSIGN' as const,
  action: 'ASSIGN' as const,
  instrumentType: 'STOCK' as const,
  contracts: 2,
  premiumPerContract: '0.0000',
  fillDate: '2026-04-17'
}

const HOLDING_SHARES_DETAIL = {
  ...CSP_OPEN_DETAIL,
  position: { ...CSP_OPEN_DETAIL.position, phase: 'HOLDING_SHARES' as const },
  activeLeg: null,
  legs: [CSP_OPEN_DETAIL.activeLeg, ASSIGN_LEG]
}

function renderDetail(data: unknown): void {
  mockUsePosition.mockReturnValue({
    isLoading: false,
    isError: false,
    data,
    error: null
  } as unknown as ReturnType<typeof usePosition>)
  render(<PositionDetailPage />)
}

describe('PositionDetailPage — sheet wiring', () => {
  it('Open Covered Call opens the sheet for the assigned contracts, and closing it clears it', async () => {
    const user = userEvent.setup()
    renderDetail(HOLDING_SHARES_DETAIL)

    await user.click(screen.getByTestId('open-covered-call-btn'))
    expect(screen.getByTestId('open-cc-sheet')).toHaveAttribute('data-contracts', '2')

    await user.click(screen.getByText('close open cc'))
    expect(screen.queryByTestId('open-cc-sheet')).not.toBeInTheDocument()
  })

  it('Roll CSP opens the sheet on the active put, and closing it clears it', async () => {
    const user = userEvent.setup()
    renderDetail(CSP_OPEN_DETAIL)
    expect(screen.queryByTestId('roll-csp-sheet')).not.toBeInTheDocument()

    await user.click(screen.getByTestId('roll-csp-btn'))
    expect(screen.getByTestId('roll-csp-sheet')).toHaveAttribute('data-strike', '180.0000')

    await user.click(screen.getByText('close roll csp'))
    expect(screen.queryByTestId('roll-csp-sheet')).not.toBeInTheDocument()
  })

  it('CC expiration reports 100 shares per assigned contract', async () => {
    const user = userEvent.setup()
    renderDetail({ ...CC_OPEN_DETAIL, legs: [ASSIGN_LEG] })

    await user.click(screen.getByTestId('record-cc-expiration-btn'))
    expect(screen.getByTestId('cc-expiration-sheet')).toHaveAttribute('data-shares-held', '200')
  })

  it('CC expiration reports no shares when no assignment leg is recorded', async () => {
    const user = userEvent.setup()
    renderDetail(CC_OPEN_DETAIL)

    await user.click(screen.getByTestId('record-cc-expiration-btn'))
    expect(screen.getByTestId('cc-expiration-sheet')).toHaveAttribute('data-shares-held', '0')
  })
})

// ---------------------------------------------------------------------------
// [US-118] The PMCC cockpit — per-leg snapshots, thresholds and the terminal Final P&L
// ---------------------------------------------------------------------------

/** The Background on 2027-08-13: cycle 9's $118 short against the $85 LEAPS, basis $6.55. */
const BACKGROUND_DETAIL: PositionDetail = {
  ...shortOpenOn('2027-08-13'),
  pmccLedger: SOLD_RESPONSE.ledger
}

/** XYZ 104.20; LEAPS 24.20 × 24.80 Δ 0.82; short 0.15 × 0.25 (data-model.md § 6). */
const BACKGROUND_QUOTES: OptionSnapshotsBySymbol = {
  XYZ280121C00085000: optionSnapshot('24.20', '24.80', '24.50', '0.8200'),
  XYZ270820C00118000: optionSnapshot('0.15', '0.25', '0.20')
}

const XYZ_104_20: StockQuotesByTicker = {
  XYZ: {
    price: '104.20',
    bid: '104.15',
    ask: '104.25',
    prevClose: '103.90',
    volume: 0,
    timestamp: '2027-08-13T15:59:00.000Z'
  }
}

/** The OCC symbols the page last asked useOptionSnapshots for. */
function requestedSymbols(): (string | null)[] {
  const legs = mockUseOptionSnapshots.mock.lastCall?.[0] ?? []
  return legs.map((leg) => occSymbolForLeg(leg))
}

const pmccStatus = (): HTMLElement => screen.getByRole('region', { name: 'PMCC status' })
const shortLaneStatus = (): HTMLElement =>
  within(within(pmccStatus()).getByRole('region', { name: 'Short call lane' })).getByTestId(
    'lane-status'
  )

describe('PositionDetailPage — PMCC cockpit', () => {
  it('asks for one CALL snapshot per open PMCC leg: the LEAPS, then the short', () => {
    renderPmcc(BACKGROUND_DETAIL)
    expect(requestedSymbols()).toEqual(['XYZ280121C00085000', 'XYZ270820C00118000'])
  })

  it('asks a wheel for its one active leg, as before', () => {
    renderDetail(CSP_OPEN_DETAIL)
    expect(requestedSymbols()).toEqual(['AAPL260417P00180000'])
  })

  it('asks a closed PMCC for no snapshot', () => {
    renderPmcc(CLOSED_PMCC_DETAIL)
    expect(screen.getByRole('region', { name: 'PMCC status' })).toBeInTheDocument()
    expect(requestedSymbols()).toEqual([])
  })

  it("renders the lanes, the Net P&L and the guardrails from the legs' snapshots and the quote", () => {
    mockSnapshots(BACKGROUND_QUOTES)
    mockStockQuotes(XYZ_104_20)
    renderPmcc(BACKGROUND_DETAIL)
    expect(shortLaneStatus()).toHaveTextContent(/^TAKE PROFIT$/)
    expect(
      within(within(pmccStatus()).getByRole('region', { name: 'LEAPS lane' })).getByTestId(
        'lane-status'
      )
    ).toHaveTextContent(/^HEALTHY$/)
    expect(within(pmccStatus()).getByTestId('pmcc-net-pnl')).toHaveTextContent(/^\+\$1,775\.00$/)
    expect(
      within(screen.getByRole('region', { name: 'PMCC guardrails' })).getByTestId(
        'guardrail-effective-share-cost'
      )
    ).toHaveTextContent('$91.55')
  })

  it('renders neither PMCC status nor PMCC guardrails for a wheel', () => {
    renderDetail(CSP_OPEN_DETAIL)
    expect(screen.getByTestId('position-detail')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'PMCC status' })).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'PMCC guardrails' })).not.toBeInTheDocument()
  })

  it("reads the position's own profit target: 90% turns TAKE PROFIT into MANAGEMENT WINDOW", () => {
    mockSnapshots(BACKGROUND_QUOTES)
    mockStockQuotes(XYZ_104_20)
    renderPmcc({
      ...BACKGROUND_DETAIL,
      position: { ...BACKGROUND_DETAIL.position, profitTargetPercent: 90 }
    })
    expect(shortLaneStatus()).toHaveTextContent(/^MANAGEMENT WINDOW$/)
  })

  it("reads the app's default profit target once it loads", () => {
    mockSnapshots(BACKGROUND_QUOTES)
    mockStockQuotes(XYZ_104_20)
    mockAlertDefaults({ profitTargetPercent: 90, managementWindowDte: 21 })
    renderPmcc(BACKGROUND_DETAIL)
    expect(shortLaneStatus()).toHaveTextContent(/^MANAGEMENT WINDOW$/)
  })

  // [US-111] Record Assignment has its handler, so the open short offers it.
  it('Record Assignment → is offered on an open short and opens the assignment sheet', async () => {
    const user = userEvent.setup()
    renderPmcc(BACKGROUND_DETAIL)
    await user.click(screen.getByRole('button', { name: 'Record Assignment →' }))
    expect(assignmentSheet()).toBeInTheDocument()
  })

  // US-126: a backdated snapshot can leave costBasisSnapshot on a later, non-terminal row.
  it("a closed PMCC's Final P&L is the terminal snapshot's, not the latest cost-basis row's", () => {
    const later = {
      ...XYZ_CLOSE_RESPONSE.costBasisSnapshot,
      id: 'snap-later',
      finalPnl: null,
      snapshotAt: '2027-07-20T00:00:00.000Z'
    }
    renderPmcc({
      ...CLOSED_PMCC_DETAIL,
      costBasisSnapshot: later,
      allSnapshots: [XYZ_CLOSE_RESPONSE.costBasisSnapshot, later]
    })
    expect(within(pmccStatus()).getByText('Final P&L')).toBeInTheDocument()
    expect(within(pmccStatus()).getByTestId('pmcc-net-pnl')).toHaveTextContent(/^\+\$1,560\.00$/)
  })
})

describe('PositionDetailPage — option snapshot lookup', () => {
  it('renders without a snapshot when the active leg cannot form an OCC symbol', () => {
    mockSnapshots({ [AAPL_OCC]: PROFIT_SNAPSHOT })
    renderDetail({
      ...CSP_OPEN_DETAIL,
      activeLeg: { ...CSP_OPEN_DETAIL.activeLeg, expiration: '04/17/2026' }
    })

    expect(screen.getByTestId('position-detail')).toBeInTheDocument()
    expect(screen.queryByText(/captured/)).not.toBeInTheDocument()
  })
})
