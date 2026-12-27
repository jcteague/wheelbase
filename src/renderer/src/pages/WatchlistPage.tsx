import { useState } from 'react'
import { useLocation } from 'wouter'

import { firstErrorMessage } from '../api/error'
import type { PmccScreenerCandidate } from '../api/pmcc-screener'
import type { ScreenerCandidate } from '../api/screener'
import { BenchGrid, type BenchGridLens } from '../components/BenchGrid'
import { BenchHeader } from '../components/BenchHeader'
import { EmptyGuidance, SavedBanner } from '../components/BenchNotices'
import { MarketDataOutage } from '../components/MarketDataOutage'
import { PageLayout } from '../components/PageLayout'
import { ScreeningCriteriaSheet } from '../components/ScreeningCriteriaSheet'
import { WatchlistEntryForm } from '../components/WatchlistEntryForm'
import { ErrorAlert } from '../components/ui/ErrorAlert'
import { LoadingState } from '../components/ui/LoadingState'
import { useIvrSnapshotUpdates } from '../hooks/useIvrSnapshotUpdates'
import { useMarketStatusDisplay } from '../hooks/useMarketStatusDisplay'
import { usePmccScreenerResults } from '../hooks/usePmccScreenerResults'
import { usePmccScreeningCriteria } from '../hooks/usePmccScreeningCriteria'
import { useRemoveFromWatchlist } from '../hooks/useRemoveFromWatchlist'
import { useScreenerResults } from '../hooks/useScreenerResults'
import { useScreeningCriteria } from '../hooks/useScreeningCriteria'
import { useSettingsStatus } from '../hooks/useSettings'
import { useWatchlistSnapshot } from '../hooks/useWatchlistSnapshot'
import { buildBench } from '../lib/bench'
import { readBenchFocus, type BenchStrategy } from '../lib/bench-strategy'
import { buildPmccPromoteSearch } from '../lib/pmcc-promote'
import { buildPromoteSearch } from '../lib/promote'
import { fmtCriteriaSummary, fmtPmccCriteriaSummary, fmtQuoteTime } from '../lib/screener-format'

// [US-96] One live bench. The watchlist and the screener answer halves of the same
// question — "what am I watching?" and "what is worth selling today?" — so they share
// one page: two sections of cards on the left, the selected stock's detail on the right.
//
// The page itself only holds the sheet/add/selection/editing state and decides which of
// the bench's states to show; the header, the grid and the outage state each own their
// own markup and copy.
//
// [US-69] One entry form at a time. Opening either form closes the other, and leaving a
// stock — by selecting another or removing it — closes the edit rather than leaving it
// pointing at something the trader is no longer looking at.
//
// [US-110] Two lenses on one bench. Both lenses' queries stay mounted, but only the active
// one is enabled, so the hidden lens never fetches. The lens is plain page state: the
// bench opens on the wheel, except when a closed trade review returns to its stock ([US-122]).

export const WATCHLIST_PAGE_TITLE = 'Watchlist'

const FOOTER_COPY =
  'Meets criteria = saved stock conditions pass on a usable IV reading + a qualifying contract for the selected strategy. Aging readings (2–3 sessions) still count; a stale, earnings-predating, or missing reading is unknown and never satisfies a condition. Stocks without personal conditions use screening defaults.'

export function WatchlistPage(): React.JSX.Element {
  const [focus] = useState(() => readBenchFocus(window.history.state))
  const [strategy, setStrategy] = useState<BenchStrategy>(focus?.strategy ?? 'WHEEL')
  const wheel = strategy === 'WHEEL'
  const snapshotQuery = useWatchlistSnapshot()
  const wheelResults = useScreenerResults({ enabled: wheel })
  const pmccResults = usePmccScreenerResults({ enabled: !wheel })
  useIvrSnapshotUpdates()
  const wheelCriteria = useScreeningCriteria({ enabled: wheel })
  const pmccCriteria = usePmccScreeningCriteria({ enabled: !wheel })
  const { data: credentialStatus } = useSettingsStatus()
  const { display } = useMarketStatusDisplay()
  const removeMutation = useRemoveFromWatchlist()
  const [, navigate] = useLocation()

  const [sheetOpen, setSheetOpen] = useState(false)
  const [savedConfirmed, setSavedConfirmed] = useState(false)
  const [addOpen, setAddOpen] = useState(false)
  const [selected, setSelected] = useState<string | null>(focus?.ticker ?? null)
  const [editing, setEditing] = useState<string | null>(null)

  const snapshot = snapshotQuery.data
  const rows = snapshot?.rows ?? []
  // The active lens's pair. The two envelopes share a shape, so everything that reads
  // only the envelope — loading, errors, status, quote time, refetch — reads it here.
  const screenerQuery = wheel ? wheelResults : pmccResults
  const criteriaQuery = wheel ? wheelCriteria : pmccCriteria
  const results = screenerQuery.data
  const lens: BenchGridLens = wheel
    ? {
        strategy: 'WHEEL',
        bench: snapshot ? buildBench(snapshot, wheelResults.data) : { meets: [], waiting: [] },
        onReview: handleReview
      }
    : {
        strategy: 'PMCC',
        bench: snapshot ? buildBench(snapshot, pmccResults.data) : { meets: [], waiting: [] },
        onReview: handlePmccReview
      }
  const bench = lens.bench
  const criteriaChips = wheel
    ? wheelCriteria.data && fmtCriteriaSummary(wheelCriteria.data)
    : pmccCriteria.data && fmtPmccCriteriaSummary(pmccCriteria.data)

  // Both conditions, not just the flag: a query that has succeeded once keeps serving its
  // data when a later refetch fails, so `isError` alone would call usable criteria
  // unloadable and disable every entry point into the sheet.
  const criteriaUnloadable = criteriaQuery.isError && criteriaQuery.data === undefined
  // `!== 'missing'`, not `=== 'configured'`: an unresolved status must not claim the trader
  // has no credentials, since that swaps a usable Retry for a pointless trip to Settings.
  const marketDataConfigured = credentialStatus?.marketData !== 'missing'
  // Marks are only badged stale when the market is closed and something was actually marked.
  const staleQuoteTime =
    display === 'CLOSED' && bench.meets.length > 0 && results?.quoteTimestamp
      ? fmtQuoteTime(results.quoteTimestamp)
      : null

  // Every entry point opens the same sheet, and re-opening it retires the confirmation
  // from the previous edit session.
  function openSheet(): void {
    setSavedConfirmed(false)
    setSheetOpen(true)
  }

  // A confirmation belongs to the lens it was saved through.
  function handleStrategyChange(next: BenchStrategy): void {
    setStrategy(next)
    setSavedConfirmed(false)
  }

  function handleEdit(ticker: string): void {
    // Editing a stock selects it. The Edit button is reachable on the stock the bench
    // defaulted to, which the trader never clicked — leaving `selected` null there would
    // let a background refetch that re-sections the bench move the default elsewhere and
    // unmount the open form, discarding what was typed without saying so.
    setSelected(ticker)
    setEditing(ticker)
    setAddOpen(false)
  }

  function handleEditDone(): void {
    setEditing(null)
  }

  function handleToggleAdd(): void {
    setAddOpen((open) => !open)
    setEditing(null)
  }

  function handleSelect(ticker: string): void {
    setSelected(ticker)
    setEditing(null)
  }

  function handleRemove(ticker: string): void {
    removeMutation.mutate(ticker)
    // Not redundant with the panel deriving its content from `editing === current.ticker`:
    // the mutation is async, so the card stays on the bench for the whole IPC + refetch
    // round trip. Without this the form would sit open over a stock already being deleted.
    if (editing === ticker) setEditing(null)
  }

  function refreshBench(): void {
    void snapshotQuery.refetch()
    void screenerQuery.refetch()
  }

  // Saving re-screens through the criteria mutation's own invalidation; the snapshot is
  // refetched here because its verdicts are read against the same refreshed marks.
  function handleSaved(): void {
    setSavedConfirmed(true)
    void snapshotQuery.refetch()
  }

  /** The stock's watchlist note, carried into the entry form as its thesis. */
  function noteFor(ticker: string): string | null | undefined {
    return rows.find((row) => row.entry.ticker === ticker)?.entry.notes
  }

  function handleReview(candidate: ScreenerCandidate): void {
    navigate(`/new?${buildPromoteSearch(candidate, noteFor(candidate.ticker))}`)
  }

  // [US-122] The diagonal's handoff: both legs into the PMCC entry form.
  function handlePmccReview(candidate: PmccScreenerCandidate): void {
    navigate(`/new?${buildPmccPromoteSearch(candidate, noteFor(candidate.ticker))}`)
  }

  const sheet = {
    open: sheetOpen,
    watchlistCount: rows.length,
    onClose: () => setSheetOpen(false),
    onSaved: handleSaved
  }

  return (
    <PageLayout
      header={
        <BenchHeader
          title={WATCHLIST_PAGE_TITLE}
          watchlistCount={rows.length}
          strategy={strategy}
          onStrategyChange={handleStrategyChange}
          criteriaChips={criteriaChips}
          criteriaLabel={wheel ? 'Criteria' : 'PMCC criteria'}
          criteriaUnloadable={criteriaUnloadable}
          staleQuoteTime={staleQuoteTime}
          marketStatus={display}
          addOpen={addOpen}
          onOpenCriteria={openSheet}
          onRefresh={refreshBench}
          onToggleAdd={handleToggleAdd}
        />
      }
    >
      <div className="flex flex-col gap-5 p-6">
        {savedConfirmed && <SavedBanner />}

        {(addOpen || rows.length === 0) && <WatchlistEntryForm />}

        {criteriaUnloadable && (
          <ErrorAlert message="Failed to load your screening criteria — the criteria sheet can't be opened until they load." />
        )}

        {(snapshotQuery.isLoading || screenerQuery.isLoading) && (
          <LoadingState message="Loading watchlist…" />
        )}

        {snapshotQuery.isError && (
          <ErrorAlert message="Failed to load the watchlist — check that the database is accessible." />
        )}

        {screenerQuery.isError && (
          <ErrorAlert message="Failed to screen the watchlist — check that market data is reachable." />
        )}

        {removeMutation.isError && (
          <ErrorAlert
            message={firstErrorMessage(
              removeMutation.error,
              'Failed to remove the ticker — please try again.'
            )}
          />
        )}

        {results?.status === 'provider_unavailable' && (
          <MarketDataOutage
            marketDataConfigured={marketDataConfigured}
            onRetry={() => void screenerQuery.refetch()}
            onOpenSettings={() => navigate('/settings')}
          />
        )}

        {rows.length === 0 && snapshot !== undefined && <EmptyGuidance />}

        {rows.length > 0 && (
          <BenchGrid
            {...lens}
            selected={selected}
            onSelect={handleSelect}
            onRemove={handleRemove}
            editing={editing}
            onEdit={handleEdit}
            onEditDone={handleEditDone}
            onAdjustCriteria={openSheet}
            criteriaUnloadable={criteriaUnloadable}
            screened={results?.status === 'ok'}
          />
        )}
      </div>

      <footer className="border-t border-wb-border px-6 py-3 text-xs text-wb-text-muted">
        {FOOTER_COPY}
      </footer>

      {wheel && wheelCriteria.data && (
        <ScreeningCriteriaSheet {...sheet} strategy="WHEEL" criteria={wheelCriteria.data} />
      )}
      {!wheel && pmccCriteria.data && (
        <ScreeningCriteriaSheet {...sheet} strategy="PMCC" pmccCriteria={pmccCriteria.data} />
      )}
    </PageLayout>
  )
}
