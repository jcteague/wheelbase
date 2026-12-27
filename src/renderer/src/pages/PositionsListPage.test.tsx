import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect } from 'react'
import { beforeEach, vi } from 'vitest'
import type { PositionListItem, WheelListItem } from '../api/positions'
import type { OptionSnapshot, StockQuote } from '../api/market-data'
import { usePositions } from '../hooks/usePositions'
import { useMarketStatus } from '../hooks/useMarketStatus'
import { useStockQuotes } from '../hooks/useStockQuotes'
import { useOptionSnapshots } from '../hooks/useOptionSnapshots'
import { useAlertDefaults, useSettingsStatus } from '../hooks/useSettings'
import { useManagementQueue } from '../hooks/useManagementQueue'
import { useDismissAlert } from '../hooks/useDismissAlert'
import type { PmccCardProps } from '../components/position-card/PmccCard'
import type { WheelCardProps } from '../components/position-card/WheelCard'
import { AAPL, AAPL_QUOTE as STORY_AAPL_QUOTE, MSFT, NVDA, XYZ } from '../test-fixtures/wheel-cards'
import { occSymbolForLeg } from '../../../shared/option-symbol'
import { PositionsListPage } from './PositionsListPage'
import { NO_IVR } from '../test-fixtures/ivr-pairs'

vi.mock('../hooks/usePositions')
vi.mock('../hooks/useStockQuotes')
vi.mock('../hooks/useMarketStatus')
vi.mock('../hooks/useOptionSnapshots')
vi.mock('../hooks/useSettings')
vi.mock('../hooks/useManagementQueue')
vi.mock('../hooks/useDismissAlert')
// [US-112] The IV-rank push is exercised against the real hook in PositionsListPage.ivr-refresh.
vi.mock('../hooks/useIvrSnapshotUpdates')

// [US-101] `/` and `/new` are the same page: the location only decides whether the
// New position sheet is open. `pageMounts` counts mounts of a child the page always
// renders, so a remount on the hash flip would show up as 2.
const { routing, pageMounts } = vi.hoisted(() => ({
  routing: { location: '/', search: '', navigate: vi.fn() },
  pageMounts: vi.fn()
}))
// The list is kept current by the create hooks' optimistic cache insert, never by a refetch.
const { queryClient } = vi.hoisted(() => ({
  queryClient: { refetchQueries: vi.fn(), invalidateQueries: vi.fn() }
}))
vi.mock('@tanstack/react-query', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-query')>()),
  useQueryClient: () => queryClient
}))
vi.mock('wouter', () => ({
  useLocation: () => [routing.location, routing.navigate],
  useSearch: () => routing.search
}))
vi.mock('../components/AssignmentNotificationBanner', () => ({
  AssignmentNotificationBanner: function MountSpy() {
    useEffect(() => pageMounts(), [])
    return null
  }
}))
// The Standard form renders for real (its field ids are the contract the e2e specs
// drive); only its mutation is stubbed. The PMCC form is exercised in its own test —
// here it only has to be able to report a recorded position.
vi.mock('../hooks/useCreatePosition', () => ({
  useCreatePosition: () => ({
    mutate: vi.fn(),
    isPending: false,
    isSuccess: false,
    isError: false,
    data: undefined,
    error: null
  })
}))
// A promoted Standard form re-quotes its contract on open; the banner has its own tests.
vi.mock('../hooks/usePromotedQuote', () => ({ usePromotedQuote: () => ({ quote: 'pending' }) }))
vi.mock('../components/PmccEntryForm', () => ({
  PmccEntryForm: ({ onRecorded }: { onRecorded: (r: { id: string; ticker: string }) => void }) => (
    <button type="button" onClick={() => onRecorded({ id: 'pmcc-1', ticker: 'XYZ' })}>
      fake record PMCC
    </button>
  )
}))

const { mockUsePendingAssignments } = vi.hoisted(() => ({
  mockUsePendingAssignments: vi.fn()
}))
vi.mock('../api/assignments', () => ({
  usePendingAssignments: mockUsePendingAssignments
}))
vi.mock('../components/position-card/WheelCard', () => ({
  WheelCard: ({
    item,
    actions,
    isClosed,
    quote,
    snapshot,
    hasPendingAssignment
  }: WheelCardProps) => (
    <div
      data-testid={isClosed ? 'position-card-closed' : 'position-card'}
      data-ticker={item.ticker}
      data-kind="wheel"
    >
      <span>
        {item.ticker}
        {hasPendingAssignment && (
          <span
            data-testid={`pending-assignment-indicator-${item.id}`}
            className="inline-block w-2 h-2 rounded-full bg-wb-gold animate-wb-pulse"
            aria-label="Assignment pending"
          />
        )}
      </span>
      <span data-testid={`mock-quote-${item.ticker}`}>{quote?.price ?? 'NO_QUOTE'}</span>
      <span data-testid={`mock-snapshot-${item.ticker}`}>{snapshot?.mid ?? 'NO_SNAPSHOT'}</span>
      <span data-testid={`mock-actions-${item.ticker}`}>
        {actions.length > 0
          ? actions.map((a) => `${a.statusWord} (${a.tone})`).join(' | ')
          : 'NO_ACTIONS'}
      </span>
    </div>
  )
}))
vi.mock('../components/position-card/PmccCard', () => ({
  PmccCard: (props: PmccCardProps) => (
    <div
      data-testid={props.isClosed ? 'position-card-closed' : 'position-card'}
      data-ticker={props.item.ticker}
      data-kind="pmcc"
      data-target={props.profitTargetDefault}
    >
      <span>{props.item.ticker}</span>
      <span data-testid={`mock-quote-${props.item.ticker}`}>
        {props.quote?.price ?? 'NO_QUOTE'}
      </span>
      <span data-testid={`mock-snapshots-${props.item.ticker}`}>
        {props.snapshots ? Object.keys(props.snapshots).join(' ') : 'NO_SNAPSHOTS'}
      </span>
      {'actions' in props && <span data-testid={`mock-pmcc-actions-${props.item.ticker}`} />}
    </div>
  )
}))

const mockUsePositions = vi.mocked(usePositions)
const mockUseStockQuotes = vi.mocked(useStockQuotes)
const mockUseMarketStatus = vi.mocked(useMarketStatus)
const mockUseOptionSnapshots = vi.mocked(useOptionSnapshots)
const mockUseSettingsStatus = vi.mocked(useSettingsStatus)
const mockUseAlertDefaults = vi.mocked(useAlertDefaults)
const mockUseManagementQueue = vi.mocked(useManagementQueue)
const mockUseDismissAlert = vi.mocked(useDismissAlert)

function makeQueueResult(items: ManagementQueueItem[]): ReturnType<typeof useManagementQueue> {
  return { data: items } as unknown as ReturnType<typeof useManagementQueue>
}

function makeDismissMutationResult(): ReturnType<typeof useDismissAlert> {
  return {
    mutate: vi.fn(),
    mutateAsync: vi.fn(),
    reset: vi.fn(),
    isPending: false,
    isSuccess: false,
    isError: false,
    error: null,
    data: undefined
  } as unknown as ReturnType<typeof useDismissAlert>
}

const QUEUE_ITEM: ManagementQueueItem = {
  alertId: 'q1',
  positionId: 'aaa',
  ticker: 'AAPL',
  phase: 'CSP_OPEN',
  ruleCode: 'EXPIRATION_IMMINENT',
  urgency: 'high',
  summary: 'Expires in 3 days at $180.00 strike',
  quickAction: 'Review position',
  triggeredAt: '2026-06-25T12:00:00.000Z'
}

const AAPL_QUOTE: StockQuote = {
  price: '182.45',
  bid: '182.44',
  ask: '182.46',
  prevClose: '181.00',
  volume: 10000,
  timestamp: '2026-04-28T10:00:00Z'
}

const MSFT_QUOTE: StockQuote = {
  price: '418.30',
  bid: '418.28',
  ask: '418.32',
  prevClose: '420.00',
  volume: 5000,
  timestamp: '2026-04-28T10:00:00Z'
}

const ITEM_1: PositionListItem = {
  id: 'aaa',
  ticker: 'AAPL',
  phase: 'CSP_OPEN',
  status: 'ACTIVE',
  strategyType: 'WHEEL',
  pmcc: null,
  strike: '180.0000',
  expiration: '2026-04-17',
  dte: 40,
  instrumentType: 'PUT',
  contracts: 1,
  entryPremiumPerContract: '3.5000',
  premiumCollected: '250.0000',
  effectiveCostBasis: '177.5000',
  profitTargetPercent: null,
  nextEarnings: null,
  ivr: NO_IVR
}

const ITEM_2: PositionListItem = {
  id: 'bbb',
  ticker: 'MSFT',
  phase: 'CSP_OPEN',
  status: 'ACTIVE',
  strategyType: 'WHEEL',
  pmcc: null,
  strike: '400.0000',
  expiration: '2026-04-04',
  dte: 27,
  instrumentType: 'PUT',
  contracts: 1,
  entryPremiumPerContract: '5.0000',
  premiumCollected: '300.0000',
  effectiveCostBasis: '397.0000',
  profitTargetPercent: null,
  nextEarnings: null,
  ivr: NO_IVR
}

const CLOSED_ITEM: PositionListItem = {
  id: 'ccc',
  ticker: 'BBB',
  phase: 'WHEEL_COMPLETE',
  status: 'CLOSED',
  strategyType: 'WHEEL',
  pmcc: null,
  strike: null,
  expiration: null,
  dte: null,
  instrumentType: null,
  contracts: null,
  entryPremiumPerContract: null,
  premiumCollected: '250.0000',
  effectiveCostBasis: '177.5000',
  profitTargetPercent: null,
  nextEarnings: null,
  ivr: NO_IVR
}

const TSLA_ITEM: PositionListItem = {
  id: 'ddd',
  ticker: 'TSLA',
  phase: 'CSP_OPEN',
  status: 'ACTIVE',
  strategyType: 'WHEEL',
  pmcc: null,
  strike: '200.0000',
  expiration: '2026-04-17',
  dte: 40,
  instrumentType: 'PUT',
  contracts: 1,
  entryPremiumPerContract: '4.0000',
  premiumCollected: '100.0000',
  effectiveCostBasis: '198.0000',
  profitTargetPercent: null,
  nextEarnings: null,
  ivr: NO_IVR
}

const HOLDING_ITEM: PositionListItem = {
  id: 'hhh',
  ticker: 'NVDA',
  phase: 'HOLDING_SHARES',
  status: 'ACTIVE',
  strategyType: 'WHEEL',
  pmcc: null,
  strike: null,
  expiration: null,
  dte: null,
  instrumentType: null,
  contracts: null,
  entryPremiumPerContract: null,
  premiumCollected: '500.0000',
  effectiveCostBasis: '450.0000',
  profitTargetPercent: null,
  nextEarnings: null,
  ivr: NO_IVR
}

function makeOptionSnapshot(mid: string): OptionSnapshot {
  return {
    bid: mid,
    ask: mid,
    mid,
    lastTrade: mid,
    openInterest: 100,
    volume: 50,
    greeks: { delta: '-0.30', gamma: '0.02', theta: '-0.05', vega: '0.10' },
    impliedVolatility: '0.2500',
    timestamp: '2026-04-28T10:00:00Z'
  }
}

function makePositionsResult(items: PositionListItem[]): ReturnType<typeof usePositions> {
  return {
    isLoading: false,
    data: items,
    isError: false,
    error: null
  } as unknown as ReturnType<typeof usePositions>
}

function makeStockQuotesResult(
  overrides: Partial<{
    data: Record<string, StockQuote> | undefined
    streamError: IpcStreamErrorEvent | null
    dataUpdatedAt: number
    stale: boolean
    minutesAgo: number
  }> = {}
): ReturnType<typeof useStockQuotes> {
  return {
    data: { AAPL: AAPL_QUOTE, MSFT: MSFT_QUOTE },
    streamError: null,
    dataUpdatedAt: Date.now(),
    stale: false,
    minutesAgo: 0,
    isLoading: false,
    isError: false,
    error: null,
    ...overrides
  } as unknown as ReturnType<typeof useStockQuotes>
}

function makeMarketStatusResult(
  session: 'regular' | 'pre' | 'post' | 'closed' = 'regular'
): ReturnType<typeof useMarketStatus> {
  return {
    data: {
      isOpen: session === 'regular',
      nextOpen: '2026-04-29T09:30:00Z',
      nextClose: '2026-04-28T16:00:00Z',
      session
    },
    isLoading: false,
    isError: false,
    error: null
  } as unknown as ReturnType<typeof useMarketStatus>
}

function makeOptionSnapshotsResult(
  data: Record<string, OptionSnapshot> = {},
  { unavailable = false }: { unavailable?: boolean } = {}
): ReturnType<typeof useOptionSnapshots> {
  return {
    data,
    unavailable,
    isLoading: false,
    isError: false,
    error: null
  } as unknown as ReturnType<typeof useOptionSnapshots>
}

beforeEach(() => {
  routing.location = '/'
  routing.search = ''
  routing.navigate.mockReset()
  pageMounts.mockReset()
  queryClient.refetchQueries.mockReset()
  queryClient.invalidateQueries.mockReset()
  mockUseStockQuotes.mockReturnValue(makeStockQuotesResult())
  mockUseMarketStatus.mockReturnValue(makeMarketStatusResult())
  mockUseOptionSnapshots.mockReturnValue(makeOptionSnapshotsResult())
  mockUsePendingAssignments.mockReturnValue({ data: [], isLoading: false, isError: false })
  mockUseManagementQueue.mockReturnValue(makeQueueResult([]))
  mockUseDismissAlert.mockReturnValue(makeDismissMutationResult())
  mockUseSettingsStatus.mockReturnValue({
    data: {
      marketData: 'configured',
      alpacaPaper: 'configured',
      alpacaLive: 'missing',
      activeBrokerEnv: 'paper',
      alpacaPaperAccountNumberMasked: 'PA…ABC',
      alpacaLiveAccountNumberMasked: null
    },
    isLoading: false,
    isError: false,
    error: null
  } as ReturnType<typeof useSettingsStatus>)
  mockUseAlertDefaults.mockReturnValue({
    data: { profitTargetPercent: 50, managementWindowDte: 21 },
    isLoading: false,
    isError: false,
    error: null
  } as ReturnType<typeof useAlertDefaults>)
})

it('renders a new wheel button in the header', () => {
  mockUsePositions.mockReturnValue({
    isLoading: false,
    data: [],
    isError: false,
    error: null
  } as unknown as ReturnType<typeof usePositions>)

  render(<PositionsListPage />)
  expect(screen.getByRole('link', { name: /\+ new wheel/i })).toHaveAttribute('href', '#/new')
})

it('renders loading state', () => {
  mockUsePositions.mockReturnValue({
    isLoading: true,
    data: undefined,
    isError: false,
    error: null
  } as unknown as ReturnType<typeof usePositions>)

  render(<PositionsListPage />)
  expect(screen.getByText(/loading/i)).toBeInTheDocument()
})

it('renders empty state when no positions', () => {
  mockUsePositions.mockReturnValue({
    isLoading: false,
    data: [],
    isError: false,
    error: null
  } as unknown as ReturnType<typeof usePositions>)

  render(<PositionsListPage />)
  expect(screen.getByText(/no positions yet/i)).toBeInTheDocument()
  expect(screen.getByRole('link', { name: /open your first wheel/i })).toHaveAttribute(
    'href',
    '#/new'
  )
})

it('renders a card for each position', () => {
  mockUsePositions.mockReturnValue({
    isLoading: false,
    data: [ITEM_1, ITEM_2],
    isError: false,
    error: null
  } as unknown as ReturnType<typeof usePositions>)

  render(<PositionsListPage />)
  expect(screen.getAllByTestId('position-card')).toHaveLength(2)
})

it('renders all expected tickers when populated', () => {
  mockUsePositions.mockReturnValue({
    isLoading: false,
    data: [ITEM_1, ITEM_2],
    isError: false,
    error: null
  } as unknown as ReturnType<typeof usePositions>)

  render(<PositionsListPage />)
  expect(screen.getByText('AAPL')).toBeInTheDocument()
  expect(screen.getByText('MSFT')).toBeInTheDocument()
})

it('renders Active section header above active positions', () => {
  mockUsePositions.mockReturnValue({
    isLoading: false,
    data: [ITEM_1, CLOSED_ITEM],
    isError: false,
    error: null
  } as unknown as ReturnType<typeof usePositions>)

  render(<PositionsListPage />)
  expect(screen.getByText(/^Active$/i)).toBeInTheDocument()
})

it('renders Closed section header when closed positions exist', () => {
  mockUsePositions.mockReturnValue({
    isLoading: false,
    data: [ITEM_1, CLOSED_ITEM],
    isError: false,
    error: null
  } as unknown as ReturnType<typeof usePositions>)

  render(<PositionsListPage />)
  expect(screen.getByText(/^Closed$/i)).toBeInTheDocument()
})

it('does not render Closed section header when no closed positions', () => {
  mockUsePositions.mockReturnValue({
    isLoading: false,
    data: [ITEM_1, ITEM_2],
    isError: false,
    error: null
  } as unknown as ReturnType<typeof usePositions>)

  render(<PositionsListPage />)
  expect(screen.queryByText(/^Closed$/i)).not.toBeInTheDocument()
})

it('renders closed position card with isClosed testid', () => {
  mockUsePositions.mockReturnValue({
    isLoading: false,
    data: [ITEM_1, CLOSED_ITEM],
    isError: false,
    error: null
  } as unknown as ReturnType<typeof usePositions>)

  render(<PositionsListPage />)
  expect(screen.getByTestId('position-card-closed')).toBeInTheDocument()
})

// ── Area 13: market status pill ──────────────────────────────────────────────

it('shows MarketStatusPill with state LIVE during regular session', () => {
  mockUsePositions.mockReturnValue(makePositionsResult([ITEM_1]))
  mockUseMarketStatus.mockReturnValue(makeMarketStatusResult('regular'))

  render(<PositionsListPage />)
  expect(screen.getByTestId('market-status-pill')).toHaveTextContent('LIVE')
})

it('shows MarketStatusPill with state EXT during pre session', () => {
  mockUsePositions.mockReturnValue(makePositionsResult([ITEM_1]))
  mockUseMarketStatus.mockReturnValue(makeMarketStatusResult('pre'))

  render(<PositionsListPage />)
  expect(screen.getByTestId('market-status-pill')).toHaveTextContent('EXT')
})

it('shows MarketStatusPill with state EXT during post session', () => {
  mockUsePositions.mockReturnValue(makePositionsResult([ITEM_1]))
  mockUseMarketStatus.mockReturnValue(makeMarketStatusResult('post'))

  render(<PositionsListPage />)
  expect(screen.getByTestId('market-status-pill')).toHaveTextContent('EXT')
})

it('shows MarketStatusPill with state CLOSED when session is closed', () => {
  mockUsePositions.mockReturnValue(makePositionsResult([ITEM_1]))
  mockUseMarketStatus.mockReturnValue(makeMarketStatusResult('closed'))

  render(<PositionsListPage />)
  expect(screen.getByTestId('market-status-pill')).toHaveTextContent('CLOSED')
})

it('shows MarketStatusPill with state DELAYED when stale flag is true', () => {
  mockUsePositions.mockReturnValue(makePositionsResult([ITEM_1]))
  mockUseStockQuotes.mockReturnValue(makeStockQuotesResult({ stale: true, minutesAgo: 6 }))
  mockUseMarketStatus.mockReturnValue(makeMarketStatusResult('regular'))

  render(<PositionsListPage />)
  expect(screen.getByTestId('market-status-pill')).toHaveTextContent('DELAYED')
})

it('shows MarketStatusPill with state LIVE when streamError is set but data is fresh', () => {
  mockUsePositions.mockReturnValue(makePositionsResult([ITEM_1]))
  mockUseStockQuotes.mockReturnValue(
    makeStockQuotesResult({
      streamError: {
        feed: 'stockQuotes',
        code: 'stream_disconnected',
        message: 'Lost connection',
        reconnectable: true
      }
    })
  )
  mockUseMarketStatus.mockReturnValue(makeMarketStatusResult('regular'))

  render(<PositionsListPage />)
  expect(screen.getByTestId('market-status-pill')).toHaveTextContent('LIVE')
})

// ── Area 13: stale data banner ───────────────────────────────────────────────

it('renders StaleDataBanner with correct minutesAgo when stale', () => {
  mockUsePositions.mockReturnValue(makePositionsResult([ITEM_1]))
  mockUseStockQuotes.mockReturnValue(makeStockQuotesResult({ stale: true, minutesAgo: 6 }))

  render(<PositionsListPage />)
  const banner = screen.getByTestId('stale-data-banner')
  expect(banner).toBeInTheDocument()
  expect(banner).toHaveTextContent('last updated 6m ago')
})

it('does not render StaleDataBanner when not stale', () => {
  mockUsePositions.mockReturnValue(makePositionsResult([ITEM_1]))
  mockUseStockQuotes.mockReturnValue(makeStockQuotesResult({ stale: false, minutesAgo: 0 }))

  render(<PositionsListPage />)
  expect(screen.queryByTestId('stale-data-banner')).not.toBeInTheDocument()
})

// ── Area 13: quote passing ───────────────────────────────────────────────────

it('passes quote to each card', () => {
  mockUsePositions.mockReturnValue(makePositionsResult([ITEM_1, ITEM_2]))
  mockUseStockQuotes.mockReturnValue(
    makeStockQuotesResult({ data: { AAPL: AAPL_QUOTE, MSFT: MSFT_QUOTE } })
  )

  render(<PositionsListPage />)
  expect(screen.getByTestId('mock-quote-AAPL')).toHaveTextContent('182.45')
  expect(screen.getByTestId('mock-quote-MSFT')).toHaveTextContent('418.30')
})

it('passes undefined quote when ticker missing from quotes', () => {
  mockUsePositions.mockReturnValue(makePositionsResult([ITEM_1, TSLA_ITEM]))
  mockUseStockQuotes.mockReturnValue(makeStockQuotesResult({ data: { AAPL: AAPL_QUOTE } }))

  render(<PositionsListPage />)
  expect(screen.getByTestId('mock-quote-AAPL')).toHaveTextContent('182.45')
  expect(screen.getByTestId('mock-quote-TSLA')).toHaveTextContent('NO_QUOTE')
})

it('derives ticker list from active positions only', () => {
  mockUsePositions.mockReturnValue(makePositionsResult([ITEM_1, CLOSED_ITEM]))

  render(<PositionsListPage />)
  expect(mockUseStockQuotes).toHaveBeenCalledWith(['AAPL'])
})

// ── US-18: the list is a card grid ─────────────────────────────────────────────

it('renders the positions as cards with no table column headers', () => {
  mockUsePositions.mockReturnValue(makePositionsResult([ITEM_1, ITEM_2]))

  render(<PositionsListPage />)
  expect(screen.getAllByTestId('position-card')).toHaveLength(2)
  expect(screen.queryByRole('columnheader')).not.toBeInTheDocument()
})

it('keeps the list order, a PMCC card included', () => {
  mockUsePositions.mockReturnValue(makePositionsResult([MSFT, AAPL, XYZ, NVDA]))

  render(<PositionsListPage />)
  expect(screen.getAllByTestId('position-card').map((c) => c.dataset.ticker)).toEqual([
    'MSFT',
    'AAPL',
    'XYZ',
    'NVDA'
  ])
})

// ── US-18: queue rows reach their wheel card ─────────────────────────────────

function queueRow(
  item: PositionListItem,
  ruleCode: ManagementQueueItem['ruleCode'],
  summary: string
): ManagementQueueItem {
  return {
    ...QUEUE_ITEM,
    alertId: `${item.id}-${ruleCode}`,
    positionId: item.id,
    ticker: item.ticker,
    ruleCode,
    summary
  }
}

it('hands each wheel card its own queue rows as actions, without PROFIT_TARGET', () => {
  mockUsePositions.mockReturnValue(makePositionsResult([MSFT, AAPL, NVDA]))
  mockUseManagementQueue.mockReturnValue(
    makeQueueResult([
      queueRow(AAPL, 'MANAGEMENT_WINDOW', '30 DTE remaining — review for roll or close'),
      queueRow(AAPL, 'PROFIT_TARGET', '52.0% of max profit captured — consider closing'),
      queueRow(MSFT, 'EXPIRATION_IMMINENT', 'Expires in 10 days at $430.00 strike')
    ])
  )

  render(<PositionsListPage />)
  expect(screen.getByTestId('mock-actions-AAPL')).toHaveTextContent(/^MANAGEMENT WINDOW \(gold\)$/)
  expect(screen.getByTestId('mock-actions-MSFT')).toHaveTextContent(/^EXPIRING \(gold\)$/)
  expect(screen.getByTestId('mock-actions-NVDA')).toHaveTextContent(/^NO_ACTIONS$/)
})

it("tones STRIKE_PROXIMITY by each position's live price against its own strike", () => {
  // STRIKE_PROXIMITY only fires on CSP_OPEN, within 1% of the put strike: AAPL $181.20 sits
  // just above its $180 put, and a MSFT $430 put with the stock at $427.00 just below it.
  const msftPut: WheelListItem = { ...MSFT, phase: 'CSP_OPEN', instrumentType: 'PUT' }
  mockUsePositions.mockReturnValue(makePositionsResult([AAPL, msftPut]))
  mockUseStockQuotes.mockReturnValue(
    makeStockQuotesResult({
      data: {
        AAPL: { ...STORY_AAPL_QUOTE, price: '181.20' },
        MSFT: { ...STORY_AAPL_QUOTE, price: '427.00' }
      }
    })
  )
  mockUseManagementQueue.mockReturnValue(
    makeQueueResult([
      queueRow(AAPL, 'STRIKE_PROXIMITY', 'Stock is 0.7% above the $180.00 put strike'),
      queueRow(
        msftPut,
        'STRIKE_PROXIMITY',
        'Stock is 0.7% below the $430.00 put strike — now in the money'
      )
    ])
  )

  render(<PositionsListPage />)
  expect(screen.getByTestId('mock-actions-AAPL')).toHaveTextContent(/^STRIKE PROXIMITY \(gold\)$/)
  expect(screen.getByTestId('mock-actions-MSFT')).toHaveTextContent(/^STRIKE PROXIMITY \(red\)$/)
})

it('gives closed cards no actions', () => {
  mockUsePositions.mockReturnValue(makePositionsResult([ITEM_1, CLOSED_ITEM]))
  mockUseManagementQueue.mockReturnValue(
    makeQueueResult([
      queueRow(ITEM_1, 'MANAGEMENT_WINDOW', '21 DTE remaining — review for roll or close'),
      queueRow(CLOSED_ITEM, 'MANAGEMENT_WINDOW', '21 DTE remaining — review for roll or close')
    ])
  )

  render(<PositionsListPage />)
  expect(screen.getByTestId('mock-actions-AAPL')).toHaveTextContent(/^MANAGEMENT WINDOW \(gold\)$/)
  expect(screen.getByTestId('mock-actions-BBB')).toHaveTextContent(/^NO_ACTIONS$/)
})

// ── Area 14: derive ActiveLegSummary[] from active positions ────────────────

it('derives ActiveLegSummary[] from active positions and passes to useOptionSnapshots', () => {
  mockUsePositions.mockReturnValue(makePositionsResult([ITEM_1, ITEM_2, CLOSED_ITEM]))

  render(<PositionsListPage />)
  // Last call should have received exactly the two active legs
  const calls = mockUseOptionSnapshots.mock.calls
  const lastCall = calls[calls.length - 1]
  const legsArg = lastCall[0]
  expect(legsArg).toEqual([
    { ticker: 'AAPL', expiration: '2026-04-17', strike: '180.0000', instrumentType: 'PUT' },
    { ticker: 'MSFT', expiration: '2026-04-04', strike: '400.0000', instrumentType: 'PUT' }
  ])
})

// ── US-108: both PMCC legs are quoted ───────────────────────────────────────

it('asks useOptionSnapshots for the wheel leg and one CALL per PMCC leg', () => {
  mockUsePositions.mockReturnValue(makePositionsResult([AAPL, XYZ]))

  render(<PositionsListPage />)
  const legsArg = mockUseOptionSnapshots.mock.calls.at(-1)?.[0]
  expect(legsArg).toEqual([
    { ticker: 'AAPL', expiration: '2027-09-12', strike: '180.0000', instrumentType: 'PUT' },
    { ticker: 'XYZ', expiration: '2028-01-21', strike: '80.0000', instrumentType: 'CALL' },
    { ticker: 'XYZ', expiration: '2027-08-20', strike: '118.0000', instrumentType: 'CALL' }
  ])
  expect(legsArg?.map(occSymbolForLeg)).toEqual([
    'AAPL270912P00180000',
    'XYZ280121C00080000',
    'XYZ270820C00118000'
  ])
})

it('hands the PMCC card the snapshot map and the profit-target default', () => {
  mockUsePositions.mockReturnValue(makePositionsResult([AAPL, XYZ]))
  mockUseOptionSnapshots.mockReturnValue(
    makeOptionSnapshotsResult({
      AAPL270912P00180000: makeOptionSnapshot('1.30'),
      XYZ280121C00080000: makeOptionSnapshot('26.10')
    })
  )

  render(<PositionsListPage />)
  expect(screen.getByTestId('mock-snapshots-XYZ')).toHaveTextContent(
    /^AAPL270912P00180000 XYZ280121C00080000$/
  )
  const xyz = screen.getAllByTestId('position-card')[1]
  expect(xyz).toHaveAttribute('data-kind', 'pmcc')
  expect(xyz).toHaveAttribute('data-target', '50')
})

it('never routes a PMCC queue row to a wheel card or to the PMCC card as actions', () => {
  mockUsePositions.mockReturnValue(makePositionsResult([AAPL, XYZ]))
  mockUseManagementQueue.mockReturnValue(
    makeQueueResult([
      {
        ...queueRow(XYZ, 'MANAGEMENT_WINDOW', '14 DTE remaining — review for roll or close'),
        phase: 'PMCC_OPEN'
      },
      queueRow(AAPL, 'MANAGEMENT_WINDOW', '30 DTE remaining — review for roll or close')
    ])
  )

  render(<PositionsListPage />)
  const cards = screen.getAllByTestId('position-card')
  expect(cards.map((c) => [c.dataset.ticker, c.dataset.kind])).toEqual([
    ['AAPL', 'wheel'],
    ['XYZ', 'pmcc']
  ])
  expect(screen.getByTestId('mock-actions-AAPL')).toHaveTextContent(/^MANAGEMENT WINDOW \(gold\)$/)
  expect(screen.queryByTestId('mock-actions-XYZ')).not.toBeInTheDocument()
  expect(screen.queryByTestId('mock-pmcc-actions-XYZ')).not.toBeInTheDocument()
})

it('passes session to useOptionSnapshots so polling stops when market is closed', () => {
  mockUsePositions.mockReturnValue(makePositionsResult([ITEM_1]))
  mockUseMarketStatus.mockReturnValue(makeMarketStatusResult('closed'))

  render(<PositionsListPage />)
  const calls = mockUseOptionSnapshots.mock.calls
  const lastCall = calls[calls.length - 1]
  expect(lastCall[1]).toEqual({ session: 'closed' })
})

// ── Area 14: snapshots route to matching rows ───────────────────────────────

it('passes the matching snapshot to each row keyed by OCC symbol', () => {
  mockUsePositions.mockReturnValue(makePositionsResult([ITEM_1, ITEM_2]))
  // AAPL OCC symbol for 2026-04-17 / $180 / PUT: AAPL260417P00180000
  mockUseOptionSnapshots.mockReturnValue(
    makeOptionSnapshotsResult({ AAPL260417P00180000: makeOptionSnapshot('1.30') })
  )

  render(<PositionsListPage />)
  expect(screen.getByTestId('mock-snapshot-AAPL')).toHaveTextContent('1.30')
  expect(screen.getByTestId('mock-snapshot-MSFT')).toHaveTextContent('NO_SNAPSHOT')
})

it('passes undefined snapshot to closed positions', () => {
  mockUsePositions.mockReturnValue(makePositionsResult([ITEM_1, CLOSED_ITEM]))
  mockUseOptionSnapshots.mockReturnValue(
    makeOptionSnapshotsResult({ AAPL260417P00180000: makeOptionSnapshot('1.30') })
  )

  render(<PositionsListPage />)
  expect(screen.getByTestId('mock-snapshot-BBB')).toHaveTextContent('NO_SNAPSHOT')
})

it('passes undefined snapshot for HOLDING_SHARES row', () => {
  mockUsePositions.mockReturnValue(makePositionsResult([HOLDING_ITEM]))
  mockUseOptionSnapshots.mockReturnValue(makeOptionSnapshotsResult({}))

  render(<PositionsListPage />)
  expect(screen.getByTestId('mock-snapshot-NVDA')).toHaveTextContent('NO_SNAPSHOT')
})

// ── Area 15: options unavailable notice ─────────────────────────────────────

it('shows options unavailable notice when snapshotsQuery.unavailable is true', () => {
  mockUsePositions.mockReturnValue(makePositionsResult([ITEM_1]))
  mockUseOptionSnapshots.mockReturnValue(makeOptionSnapshotsResult({}, { unavailable: true }))

  render(<PositionsListPage />)
  expect(screen.getByText(/Options data unavailable/)).toBeInTheDocument()
})

it('does not show options unavailable notice when snapshotsQuery.unavailable is false', () => {
  mockUsePositions.mockReturnValue(makePositionsResult([ITEM_1]))
  mockUseOptionSnapshots.mockReturnValue(makeOptionSnapshotsResult({}, { unavailable: false }))

  render(<PositionsListPage />)
  expect(screen.queryByText(/Options data unavailable/)).not.toBeInTheDocument()
})

// ── US-35: pulsing amber indicator on rows with a pending assignment ─────────

it('renders a pulsing amber indicator on a position row that has a pending assignment', () => {
  mockUsePositions.mockReturnValue(makePositionsResult([ITEM_1, ITEM_2]))
  mockUsePendingAssignments.mockReturnValue({
    data: [
      {
        id: 1,
        ticker: 'AAPL',
        strike: '180.00',
        expiration: '2026-04-17',
        contractType: 'put',
        qty: 1,
        transactionTime: '2026-04-17T16:00:00Z',
        positionId: ITEM_1.id
      }
    ],
    isLoading: false,
    isError: false
  })

  render(<PositionsListPage />)

  const indicator = screen.getByTestId(`pending-assignment-indicator-${ITEM_1.id}`)
  expect(indicator).toBeInTheDocument()
  expect(indicator.className).toMatch(/animate-wb-pulse/)
  expect(indicator.className).toMatch(/bg-wb-gold/)

  // Position rows without a pending assignment must NOT show the indicator.
  expect(screen.queryByTestId(`pending-assignment-indicator-${ITEM_2.id}`)).not.toBeInTheDocument()
})

it('does not render a pulsing indicator on any row when there are no pending assignments', () => {
  mockUsePositions.mockReturnValue(makePositionsResult([ITEM_1, ITEM_2]))
  mockUsePendingAssignments.mockReturnValue({ data: [], isLoading: false, isError: false })

  render(<PositionsListPage />)

  expect(screen.queryByTestId(`pending-assignment-indicator-${ITEM_1.id}`)).not.toBeInTheDocument()
  expect(screen.queryByTestId(`pending-assignment-indicator-${ITEM_2.id}`)).not.toBeInTheDocument()
})

// ── US-37: settings + auth banners ───────────────────────────────────────────

it('shows the Connect Alpaca banner and no legacy vendor copy when no broker is active', () => {
  mockUsePositions.mockReturnValue(makePositionsResult([ITEM_1]))
  mockUseSettingsStatus.mockReturnValue({
    data: {
      marketData: 'missing',
      alpacaPaper: 'missing',
      alpacaLive: 'missing',
      activeBrokerEnv: 'none',
      alpacaPaperAccountNumberMasked: null,
      alpacaLiveAccountNumberMasked: null
    },
    isLoading: false,
    isError: false,
    error: null
  } as ReturnType<typeof useSettingsStatus>)
  mockUseStockQuotes.mockReturnValue(makeStockQuotesResult({ data: undefined }))

  render(<PositionsListPage />)

  expect(
    screen.getByText(/connect alpaca to enable market data, broker activity and buying power\./i)
  ).toBeInTheDocument()
  expect(screen.queryByText(/app-provided/i)).not.toBeInTheDocument()
  expect(screen.getByRole('link', { name: /alpaca setup/i })).toHaveAttribute('href', '#/settings')
})

it('shows the Connect Alpaca banner even when there are no positions yet', () => {
  mockUsePositions.mockReturnValue(makePositionsResult([]))
  mockUseSettingsStatus.mockReturnValue({
    data: {
      marketData: 'missing',
      alpacaPaper: 'missing',
      alpacaLive: 'missing',
      activeBrokerEnv: 'none',
      alpacaPaperAccountNumberMasked: null,
      alpacaLiveAccountNumberMasked: null
    },
    isLoading: false,
    isError: false,
    error: null
  } as ReturnType<typeof useSettingsStatus>)

  render(<PositionsListPage />)

  expect(screen.getByText(/no positions yet/i)).toBeInTheDocument()
  expect(screen.queryByText(/app-provided/i)).not.toBeInTheDocument()
  expect(
    screen.getByText(/connect alpaca to enable market data, broker activity and buying power\./i)
  ).toBeInTheDocument()
})

it('shows a single Alpaca auth prompt when both market data and the broker reject the keys', () => {
  mockUsePositions.mockReturnValue(makePositionsResult([]))
  mockUseStockQuotes.mockReturnValue(
    makeStockQuotesResult({
      data: undefined,
      streamError: { code: 'auth_failed', message: 'nope' } as IpcStreamErrorEvent
    })
  )
  mockUseMarketStatus.mockReturnValue({
    data: undefined,
    isLoading: false,
    isError: true,
    error: {
      body: { detail: [{ code: 'auth_failed' }] }
    } as unknown,
    refetch: vi.fn()
  } as unknown as ReturnType<typeof useMarketStatus>)

  render(<PositionsListPage />)

  expect(
    screen.getAllByText('Alpaca authentication failed — check your key in Settings')
  ).toHaveLength(1)
  expect(screen.queryByText(/app-provided/i)).not.toBeInTheDocument()
})

it('continues to render live prices and mids when no Alpaca credentials are configured', () => {
  mockUsePositions.mockReturnValue(makePositionsResult([ITEM_1]))
  mockUseSettingsStatus.mockReturnValue({
    data: {
      marketData: 'configured',
      alpacaPaper: 'missing',
      alpacaLive: 'missing',
      activeBrokerEnv: 'none',
      alpacaPaperAccountNumberMasked: null,
      alpacaLiveAccountNumberMasked: null
    },
    isLoading: false,
    isError: false,
    error: null
  } as ReturnType<typeof useSettingsStatus>)
  mockUseOptionSnapshots.mockReturnValue(
    makeOptionSnapshotsResult({ AAPL260417P00180000: makeOptionSnapshot('1.30') })
  )

  render(<PositionsListPage />)

  expect(screen.getByTestId('mock-quote-AAPL')).toHaveTextContent('182.45')
  expect(screen.getByTestId('mock-snapshot-AAPL')).toHaveTextContent('1.30')
  expect(
    screen.getByText(/connect alpaca to enable market data, broker activity and buying power\./i)
  ).toBeInTheDocument()
})

// ── US-51: management queue placement ─────────────────────────────────────────

it('renders the management queue above the positions grid', () => {
  mockUsePositions.mockReturnValue(makePositionsResult([ITEM_1, ITEM_2]))
  mockUseManagementQueue.mockReturnValue(makeQueueResult([QUEUE_ITEM]))

  render(<PositionsListPage />)

  const queueHeading = screen.getByText('What Needs Attention First')
  const firstCard = screen.getAllByTestId('position-card')[0]

  expect(queueHeading.compareDocumentPosition(firstCard) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
    Node.DOCUMENT_POSITION_FOLLOWING
  )
})

it('renders the management queue even when there are no positions', () => {
  mockUsePositions.mockReturnValue(makePositionsResult([]))
  mockUseManagementQueue.mockReturnValue(makeQueueResult([]))

  render(<PositionsListPage />)

  expect(screen.getByText('No positions need attention right now')).toBeInTheDocument()
})

// ── error state, broker-only auth failures, snapshot lookups ─────────────────

const AUTH_PROMPT = 'Alpaca authentication failed — check your key in Settings'

function makeBrokerErrorResult(error: unknown): ReturnType<typeof useMarketStatus> {
  return {
    data: undefined,
    isLoading: false,
    isError: true,
    error,
    refetch: vi.fn()
  } as unknown as ReturnType<typeof useMarketStatus>
}

it('shows an error alert when the positions query fails', () => {
  mockUsePositions.mockReturnValue({
    isLoading: false,
    data: undefined,
    isError: true,
    error: new Error('db locked')
  } as unknown as ReturnType<typeof usePositions>)

  render(<PositionsListPage />)

  expect(
    screen.getByText('Failed to load positions — check that the database is accessible.')
  ).toBeInTheDocument()
})

it('prompts to check the Alpaca key when only the broker status call rejects the credentials', () => {
  mockUsePositions.mockReturnValue(makePositionsResult([]))
  mockUseMarketStatus.mockReturnValue(
    makeBrokerErrorResult({ body: { detail: [{ code: 'auth_failed' }] } })
  )

  render(<PositionsListPage />)

  expect(screen.getAllByText(AUTH_PROMPT)).toHaveLength(1)
})

it('does not show the auth prompt for broker errors without an auth_failed detail', () => {
  mockUsePositions.mockReturnValue(makePositionsResult([]))
  mockUseMarketStatus.mockReturnValue(makeBrokerErrorResult(new Error('offline')))

  const { rerender } = render(<PositionsListPage />)
  expect(screen.queryByText(AUTH_PROMPT)).not.toBeInTheDocument()

  mockUseMarketStatus.mockReturnValue(makeBrokerErrorResult({ body: { detail: [] } }))
  rerender(<PositionsListPage />)
  expect(screen.queryByText(AUTH_PROMPT)).not.toBeInTheDocument()
})

it('renders rows without option mids while snapshots have not loaded', () => {
  mockUsePositions.mockReturnValue(makePositionsResult([ITEM_1]))
  mockUseOptionSnapshots.mockReturnValue({
    data: undefined,
    unavailable: false,
    isLoading: true,
    isError: false,
    error: null
  } as unknown as ReturnType<typeof useOptionSnapshots>)

  render(<PositionsListPage />)

  expect(screen.getByTestId('mock-snapshot-AAPL')).toHaveTextContent('NO_SNAPSHOT')
})

it('skips the snapshot lookup for option legs missing an expiration', () => {
  mockUsePositions.mockReturnValue(makePositionsResult([{ ...ITEM_1, expiration: null }]))
  mockUseOptionSnapshots.mockReturnValue(
    makeOptionSnapshotsResult({ AAPL260417P00180000: makeOptionSnapshot('1.30') })
  )

  render(<PositionsListPage />)

  expect(screen.getByTestId('mock-snapshot-AAPL')).toHaveTextContent('NO_SNAPSHOT')
})

it('renders without pending-assignment indicators while pending assignments are loading', () => {
  mockUsePositions.mockReturnValue(makePositionsResult([ITEM_1]))
  mockUsePendingAssignments.mockReturnValue({ data: undefined, isLoading: true, isError: false })

  render(<PositionsListPage />)

  expect(screen.queryByTestId('pending-assignment-indicator-aaa')).not.toBeInTheDocument()
})

// [US-101] `#/new` is the positions list with the New position sheet open over it.
describe('PositionsListPage — New position sheet', () => {
  const renderAt = (location: string): ReturnType<typeof render> => {
    routing.location = location
    mockUsePositions.mockReturnValue(makePositionsResult([ITEM_1, ITEM_2]))
    return render(<PositionsListPage />)
  }

  it('shows no dialog at /', () => {
    renderAt('/')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('opens the sheet over the list at /new, in Standard, with the wheel fields', () => {
    renderAt('/new')

    const dialog = screen.getByRole('dialog', { name: 'New position' })
    expect(within(dialog).getByRole('group', { name: 'Position strategy' })).toBeInTheDocument()
    expect(
      within(dialog).getByRole('button', { name: 'Standard', pressed: true })
    ).toBeInTheDocument()
    ;['ticker', 'strike', 'contracts', 'premiumPerContract', 'expiration'].forEach((id) =>
      expect(dialog.querySelector(`#${id}`)).not.toBeNull()
    )
    expect(within(dialog).getByRole('button', { name: 'Open wheel' })).toBeInTheDocument()
    expect(screen.getAllByTestId('position-card')).toHaveLength(2)
  })

  it('pre-fills the ticker from the /new search', () => {
    routing.search = 'ticker=AAPL'
    renderAt('/new')

    expect(document.getElementById('ticker')).toHaveValue('AAPL')
  })

  // `CallAwaySuccess` sets `#/new?ticker=` directly, so the query arrives in the location.
  it('opens the sheet pre-filled from a query carried in the hash itself', () => {
    renderAt('/new?ticker=SPY')

    expect(screen.getByRole('dialog', { name: 'New position' })).toBeInTheDocument()
    expect(document.getElementById('ticker')).toHaveValue('SPY')
  })

  it('closes the sheet on /new → / without remounting the page', () => {
    const { rerender } = renderAt('/new')
    expect(screen.getByRole('dialog')).toBeInTheDocument()

    routing.location = '/'
    rerender(<PositionsListPage />)

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getAllByTestId('position-card')).toHaveLength(2)
    expect(pageMounts).toHaveBeenCalledOnce()
  })

  // The create hooks insert the recorded row into the cached list, so closing the sheet must
  // not trigger a refetch — with 100+ positions that is a full list query for nothing.
  it('never refetches queries when the sheet opens or closes', () => {
    const { rerender } = renderAt('/new')
    routing.location = '/'
    rerender(<PositionsListPage />)
    rerender(<PositionsListPage />)

    expect(queryClient.refetchQueries).not.toHaveBeenCalled()
    expect(queryClient.invalidateQueries).not.toHaveBeenCalled()
  })

  it('navigates back to / (replacing history) and refocuses + New Wheel on Cancel', async () => {
    renderAt('/new')

    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(routing.navigate).toHaveBeenCalledWith('/', { replace: true })
  })

  it('closes back to the watchlist when that is where the sheet was opened from', async () => {
    routing.location = '/new'
    mockUsePositions.mockReturnValue(makePositionsResult([ITEM_1]))
    render(<PositionsListPage returnTo="/watchlist" />)

    await userEvent.click(screen.getByLabelText('Close sheet'))

    expect(routing.navigate).toHaveBeenCalledExactlyOnceWith('/watchlist', { replace: true })
  })

  // [US-122] The bench reads the state back, so it reopens on the reviewed stock.
  it('closes a review back to its stock on the watchlist', async () => {
    routing.search =
      'promoted=1&ticker=AAPL&strike=180&expiration=2026-08-21&premium=2.70&quotedAt=2026-08-07T20:00:02Z'
    renderAt('/new')

    await userEvent.click(screen.getByLabelText('Close sheet'))

    expect(routing.navigate).toHaveBeenCalledExactlyOnceWith('/watchlist', {
      replace: true,
      state: { strategy: 'WHEEL', ticker: 'AAPL' }
    })
  })

  it('returns focus to + New Wheel when the sheet closes', () => {
    const { rerender } = renderAt('/new')

    routing.location = '/'
    rerender(<PositionsListPage />)

    expect(screen.getByRole('link', { name: /\+ new wheel/i })).toHaveFocus()
  })

  it('announces a recorded PMCC above the list and closes the sheet', async () => {
    const { rerender } = renderAt('/new')

    await userEvent.click(screen.getByRole('button', { name: 'PMCC' }))
    await userEvent.click(screen.getByRole('button', { name: 'fake record PMCC' }))
    expect(routing.navigate).toHaveBeenCalledWith('/', { replace: true })
    routing.location = '/'
    rerender(<PositionsListPage />)

    const banner = screen.getByRole('status')
    expect(banner).toHaveTextContent('PMCC recorded — XYZ · LEAPS + short call open')
    expect(within(banner).getByRole('link', { name: 'View position →' })).toHaveAttribute(
      'href',
      '#/positions/pmcc-1'
    )
  })

  // The PMCC form is stubbed here, so its shared-fields handle is never attached:
  // switching back finds nothing to carry and must leave the wheel draft alone.
  it('keeps the typed wheel ticker when toggling to PMCC and back with no PMCC handle', async () => {
    renderAt('/new')
    const ticker = (): HTMLElement | null => document.getElementById('ticker')
    await userEvent.type(ticker()!, 'QQQ')

    await userEvent.click(screen.getByRole('button', { name: 'PMCC' }))
    await userEvent.click(screen.getByRole('button', { name: 'Standard' }))

    expect(screen.getByRole('button', { name: 'Standard', pressed: true })).toBeInTheDocument()
    expect(ticker()).toHaveValue('QQQ')
  })

  it('clears the recorded banner on the next open', async () => {
    const { rerender } = renderAt('/new')
    await userEvent.click(screen.getByRole('button', { name: 'PMCC' }))
    await userEvent.click(screen.getByRole('button', { name: 'fake record PMCC' }))
    routing.location = '/'
    rerender(<PositionsListPage />)
    expect(screen.getByText(/PMCC recorded/)).toBeInTheDocument()

    routing.location = '/new'
    rerender(<PositionsListPage />)

    expect(screen.queryByText(/PMCC recorded/)).not.toBeInTheDocument()
  })
})
