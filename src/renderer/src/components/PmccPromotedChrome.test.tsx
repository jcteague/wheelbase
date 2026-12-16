// [US-122] The promoted PMCC form's header: the provenance strip and the one banner slot, fed by
// one one-shot re-quote of both legs and the market status.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { OptionSnapshot } from '../api/market-data'
import { useMarketStatusDisplay } from '../hooks/useMarketStatusDisplay'
import type { PmccPromotedCandidate } from '../lib/pmcc-promote'
import type { MarketStatusDisplay } from './MarketStatusPill'
import { PmccPromotedChrome } from './PmccPromotedChrome'

vi.mock('../hooks/useMarketStatusDisplay')
const mockUseMarketStatusDisplay = vi.mocked(useMarketStatusDisplay)

const mockGetOptionSnapshots = vi.fn<Window['api']['getOptionSnapshots']>()

// Host-local instants (no `Z`), so the strip and banner read the same literal in every zone.
const XLF: PmccPromotedCandidate = {
  ticker: 'XLF',
  long: { strike: '42', expiration: '2028-01-21', mark: '10.30' },
  short: { strike: '53', expiration: '2026-10-23', mark: '0.64' },
  quotedAt: '2026-09-18T10:42:15'
}
const LEAPS = 'XLF280121C00042000'
const SHORT = 'XLF261023C00053000'
const FRESH_AT = '2026-09-18T10:58:40'

const snapshot = (mid: string): OptionSnapshot => ({
  bid: mid,
  ask: mid,
  mid,
  lastTrade: mid,
  openInterest: 100,
  volume: 10,
  greeks: { delta: '0.50', gamma: '0.01', theta: '-0.01', vega: '0.10' },
  impliedVolatility: '0.2000',
  timestamp: FRESH_AT
})

function setMarketDisplay(display: MarketStatusDisplay): void {
  mockUseMarketStatusDisplay.mockReturnValue({
    settingsQuery: {} as ReturnType<typeof useMarketStatusDisplay>['settingsQuery'],
    hasMarketData: true,
    statusQuery: {} as ReturnType<typeof useMarketStatusDisplay>['statusQuery'],
    display
  })
}

function renderChrome(): void {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <PmccPromotedChrome
        promoted={XLF}
        fills={{ long: '10.30', short: '0.64' }}
        stillPromoted={{ long: true, short: true }}
      />
    </QueryClientProvider>
  )
}

const strip = (): HTMLElement => screen.getByTestId('promote-provenance')
const banner = (): Promise<HTMLElement> => screen.findByTestId('promote-banner')

beforeEach(() => {
  mockGetOptionSnapshots.mockReset()
  setMarketDisplay('LIVE')
  Object.assign(window, {
    api: { ...(window.api ?? {}), getOptionSnapshots: mockGetOptionSnapshots }
  })
})

describe('PmccPromotedChrome', () => {
  it('shows the fresh quote time and a green match banner on an open market', async () => {
    mockGetOptionSnapshots.mockResolvedValue({
      ok: true,
      snapshots: { [LEAPS]: snapshot('10.60'), [SHORT]: snapshot('0.68') },
      unavailable: false
    })
    renderChrome()

    const notice = await banner()
    expect(notice).toHaveAttribute('data-tone', 'success')
    expect(notice).toHaveTextContent(
      '✓ Fresh quotes LEAPS $10.60 · short $0.68 — no material move from the promoted marks.'
    )
    expect(strip()).toHaveTextContent('⊞ Promoted from Screener · PMCCQuoted 10:58:40')
    expect(mockGetOptionSnapshots).toHaveBeenCalledWith({ symbols: [LEAPS, SHORT] })
  })

  it('flags a promoted contract the chain no longer lists', async () => {
    mockGetOptionSnapshots.mockResolvedValue({
      ok: true,
      snapshots: { [SHORT]: snapshot('0.64') },
      unavailable: false
    })
    renderChrome()

    const notice = await banner()
    expect(notice).toHaveAttribute('data-kind', 'missing')
    expect(notice).toHaveTextContent(
      "The $42.00 LEAPS expiring Jan 21, 2028 is no longer in XLF's chain — pre-filled from the 10:42:15 screener snapshot. Choose a contract or enter your fill manually."
    )
  })

  it('keeps the screener time and warns when the quotes cannot be fetched', async () => {
    mockGetOptionSnapshots.mockRejectedValue(new Error('provider down'))
    renderChrome()

    const notice = await banner()
    expect(notice).toHaveAttribute('data-kind', 'offline')
    expect(notice).toHaveTextContent(
      "Couldn't refresh quotes — showing screener snapshot from 10:42:15. Verify before recording."
    )
    expect(strip()).toHaveTextContent('Quoted 10:42:15')
  })

  it('warns that the marks are stale while the market is closed', async () => {
    setMarketDisplay('CLOSED')
    mockGetOptionSnapshots.mockResolvedValue({
      ok: true,
      snapshots: { [LEAPS]: snapshot('10.30'), [SHORT]: snapshot('0.64') },
      unavailable: false
    })
    renderChrome()

    expect(await banner()).toHaveTextContent(
      'Market closed — the pre-filled marks are stale after-hours snapshots (quoted 10:42:15). Verify before recording.'
    )
  })
})
