// [US-114] A reading that lands while the Roll Short Call sheet is open refreshes its IV
// context without closing the sheet or touching what the trader typed. Real query client,
// real usePosition and real sheet; only market-data hooks and the IPC bridge are stubbed.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { act } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PositionDetail } from '../api/positions'
import { XYZ_TIMELINE } from '../components/position-cockpit/PmccLegTimeline.fixture'
import { useOptionSnapshots } from '../hooks/useOptionSnapshots'
import { useAlertDefaults } from '../hooks/useSettings'
import { useStockQuotes } from '../hooks/useStockQuotes'
import { ivrReading, NO_IVR } from '../test-fixtures/ivr-pairs'
import { OPEN_LEAPS, OPEN_LEGS, OPEN_SHORT, PMCC_ID } from '../test-fixtures/pmcc-roll'
import { positionRecord } from '../test-fixtures/position-records'
import { PositionDetailPage } from './PositionDetailPage'

vi.mock('../hooks/useOptionSnapshots')
vi.mock('../hooks/useStockQuotes')
vi.mock('../hooks/useSettings')
vi.mock('wouter', () => ({
  useParams: () => ({ id: PMCC_ID }),
  useLocation: () => ['/', vi.fn()]
}))
vi.mock('@/components/ui/date-picker', () => ({
  DatePicker: ({
    id,
    value,
    onChange
  }: {
    id?: string
    value?: string
    onChange: (value: string) => void
  }) => <input id={id} value={value ?? ''} onChange={(event) => onChange(event.target.value)} />
}))

const PMCC_DETAIL: PositionDetail = {
  position: positionRecord({
    id: PMCC_ID,
    ticker: 'XYZ',
    phase: 'PMCC_OPEN',
    strategyType: 'PMCC'
  }),
  activeLeg: null,
  costBasisSnapshot: null,
  legs: [OPEN_LEAPS, OPEN_SHORT],
  allSnapshots: [],
  initialNetDebit: '2300.0000',
  pmccLedger: {
    basisPerShare: '21.2000',
    basisTotal: '2120.0000',
    leapsCostPerShare: '25.0000',
    leapsCostTotal: '2500.0000',
    shortCreditsPerShare: '3.8000',
    shortCreditsTotal: '380.0000',
    effectiveShareCost: '101.2000',
    premiumRecoveredPercent: '15.2000'
  },
  pmccOpenLegs: OPEN_LEGS,
  pmccShortRetiredOn: null,
  pmccTimeline: { ...XYZ_TIMELINE, valuationDate: '2026-11-13' },
  ivr: NO_IVR,
  nextEarnings: null
}

let snapshotUpdated: ((event: { ticker: string | null }) => void) | null = null
const getPosition = vi.fn<Window['api']['getPosition']>()

beforeEach(() => {
  vi.mocked(useOptionSnapshots).mockReturnValue({
    data: undefined,
    isLoading: false,
    isError: false,
    error: null,
    fetchStatus: 'idle'
  } as unknown as ReturnType<typeof useOptionSnapshots>)
  vi.mocked(useStockQuotes).mockReturnValue({
    data: undefined,
    isLoading: false,
    isError: false,
    error: null,
    streamError: null,
    stale: false,
    minutesAgo: 0,
    fetchStatus: 'idle'
  } as unknown as ReturnType<typeof useStockQuotes>)
  vi.mocked(useAlertDefaults).mockReturnValue({
    data: undefined
  } as unknown as ReturnType<typeof useAlertDefaults>)

  snapshotUpdated = null
  getPosition.mockReset()
  Object.assign(window, {
    api: {
      ...window.api,
      getPosition,
      ivr: {
        ...window.api?.ivr,
        onSnapshotUpdated: (cb: (event: { ticker: string | null }) => void) => {
          snapshotUpdated = cb
          return () => undefined
        }
      }
    }
  })
})

describe('PositionDetailPage — IV context refresh (US-114)', () => {
  it('refreshes the open sheet when a reading lands, keeping the typed cost to close', async () => {
    getPosition
      .mockResolvedValueOnce({ ok: true, ...PMCC_DETAIL })
      .mockResolvedValue({ ok: true, ...PMCC_DETAIL, ivr: ivrReading('62') })
    const user = userEvent.setup()
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <PositionDetailPage />
      </QueryClientProvider>
    )

    await user.click(await screen.findByTestId('roll-pmcc-short-btn'))
    const context = screen.getByRole('region', { name: 'IV context' })
    expect(within(context).getByText('no IV rank collected')).toBeInTheDocument()
    const costToClose = screen.getByLabelText('Cost to close / share')
    await user.type(costToClose, '3.00')

    act(() => snapshotUpdated?.({ ticker: 'XYZ' }))

    await waitFor(() =>
      expect(
        within(screen.getByRole('region', { name: 'IV context' })).getByText('RICH')
      ).toBeInTheDocument()
    )
    expect(screen.getByTestId('ivr-cell').textContent).toBe('62')
    expect(screen.getByLabelText('Cost to close / share')).toHaveValue('3.00')
  })
})
