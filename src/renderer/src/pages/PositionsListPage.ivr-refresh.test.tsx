// [US-112] The dashboard's IV rank: a reading that lands out of band refreshes the PMCC card in
// place, and a wheel card renders none of it. Real query client, real usePositions and real
// cards; only the market-data, settings and queue hooks and the IPC bridge are stubbed.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import { act } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PositionListItem } from '../api/positions'
import { usePendingAssignments } from '../api/assignments'
import { useDismissAlert } from '../hooks/useDismissAlert'
import { useManagementQueue } from '../hooks/useManagementQueue'
import { useMarketStatus } from '../hooks/useMarketStatus'
import { useOptionSnapshots } from '../hooks/useOptionSnapshots'
import { useAlertDefaults, useSettingsStatus } from '../hooks/useSettings'
import { useStockQuotes } from '../hooks/useStockQuotes'
import { ivrReading, NO_IVR } from '../test-fixtures/ivr-pairs'
import { MSFT, XYZ_BACKGROUND } from '../test-fixtures/wheel-cards'
import { PositionsListPage } from './PositionsListPage'

vi.mock('../hooks/useStockQuotes')
vi.mock('../hooks/useMarketStatus')
vi.mock('../hooks/useOptionSnapshots')
vi.mock('../hooks/useSettings')
vi.mock('../hooks/useManagementQueue')
vi.mock('../hooks/useDismissAlert')
vi.mock('../api/assignments')
vi.mock('wouter', () => ({
  useLocation: () => ['/', vi.fn()],
  useSearch: () => ''
}))

let snapshotUpdated: ((event: { ticker: string | null }) => void) | null = null
const unsubscribe = vi.fn()
const onSnapshotUpdated = vi.fn((cb: (event: { ticker: string | null }) => void) => {
  snapshotUpdated = cb
  return unsubscribe
})
const listPositions = vi.fn<() => Promise<PositionListItem[]>>()

function stub<T>(value: unknown): T {
  return value as T
}

beforeEach(() => {
  vi.mocked(useStockQuotes).mockReturnValue(
    stub({ data: {}, streamError: null, stale: false, minutesAgo: 0, isLoading: false })
  )
  vi.mocked(useMarketStatus).mockReturnValue(stub({ data: undefined, isLoading: false }))
  vi.mocked(useOptionSnapshots).mockReturnValue(stub({ data: {}, unavailable: false }))
  vi.mocked(useSettingsStatus).mockReturnValue(stub({ data: undefined, isLoading: false }))
  vi.mocked(useAlertDefaults).mockReturnValue(stub({ data: undefined }))
  vi.mocked(useManagementQueue).mockReturnValue(stub({ data: [] }))
  vi.mocked(useDismissAlert).mockReturnValue(stub({ mutate: vi.fn(), isPending: false }))
  vi.mocked(usePendingAssignments).mockReturnValue(stub({ data: [], isLoading: false }))

  snapshotUpdated = null
  unsubscribe.mockReset()
  onSnapshotUpdated.mockClear()
  listPositions.mockReset()
  Object.assign(window, {
    api: { ...window.api, listPositions, ivr: { ...window.api?.ivr, onSnapshotUpdated } }
  })
})

function renderPage(): ReturnType<typeof render> {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <PositionsListPage />
    </QueryClientProvider>
  )
}

/** The card whose ticker link reads `ticker`. */
async function cardFor(ticker: string): Promise<HTMLElement> {
  const link = await screen.findByRole('link', { name: ticker })
  const card = link.closest<HTMLElement>('[data-testid^="position-card"]')
  if (card === null) throw new Error(`no card for ${ticker}`)
  return card
}

describe('PositionsListPage — IV rank (US-112)', () => {
  it('refreshes the PMCC card when a reading lands, without a reload', async () => {
    listPositions
      .mockResolvedValueOnce([{ ...XYZ_BACKGROUND, ivr: NO_IVR }])
      .mockResolvedValue([{ ...XYZ_BACKGROUND, ivr: ivrReading('62') }])
    const { unmount } = renderPage()

    const face = within(await cardFor('XYZ')).getByRole('group', { name: 'IV rank' })
    expect(face).toHaveAttribute('data-zone', 'none')
    expect(onSnapshotUpdated).toHaveBeenCalledTimes(1)

    act(() => snapshotUpdated?.({ ticker: 'XYZ' }))

    await waitFor(async () =>
      expect(within(await cardFor('XYZ')).getByTestId('ivr-cell')).toHaveTextContent(/^62$/)
    )
    expect(listPositions).toHaveBeenCalledTimes(2)

    unmount()
    expect(unsubscribe).toHaveBeenCalledTimes(1)
  })

  it('renders no IV rank on a wheel card whose item carries a reading', async () => {
    listPositions.mockResolvedValue([
      { ...MSFT, ivr: ivrReading('62') },
      { ...XYZ_BACKGROUND, ivr: ivrReading('62') }
    ])
    renderPage()

    const xyz = await cardFor('XYZ')
    expect(within(xyz).getByTestId('pmcc-ivr-face')).toBeInTheDocument()
    const msft = await cardFor('MSFT')
    expect(within(msft).queryByTestId('pmcc-ivr-face')).not.toBeInTheDocument()
    expect(within(msft).queryByTestId('ivr-cell')).not.toBeInTheDocument()
    expect(within(msft).queryByText('IVR')).not.toBeInTheDocument()
  })
})
