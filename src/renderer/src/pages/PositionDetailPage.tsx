import { useMemo } from 'react'
import { useParams } from 'wouter'
import { AssignmentSheet } from '../components/AssignmentSheet'
import { CallAwaySheet } from '../components/CallAwaySheet'
import { CcExpirationSheet } from '../components/CcExpirationSheet'
import { CloseCcEarlySheet } from '../components/CloseCcEarlySheet'
import { ClosePmccSheet } from '../components/ClosePmccSheet'
import { ClosePmccShortEarlySheet } from '../components/ClosePmccShortEarlySheet'
import { ExpirationSheet } from '../components/ExpirationSheet'
import { OpenCoveredCallSheet } from '../components/OpenCoveredCallSheet'
import { PmccExpirationSheet } from '../components/PmccExpirationSheet'
import { RecordPmccAssignmentSheet } from '../components/RecordPmccAssignmentSheet'
import { RollCcSheet } from '../components/RollCcSheet'
import { RollCspSheet } from '../components/RollCspSheet'
import { PmccRollRecordedBanner } from '../components/PmccRollRecordedBanner'
import { RollPmccLeapsSheet } from '../components/RollPmccLeapsSheet'
import { RollPmccShortCallSheet } from '../components/RollPmccShortCallSheet'
import { SellPmccShortSheet } from '../components/SellPmccShortSheet'
import { PageHeader, PageLayout } from '../components/PageLayout'
import { PositionDetailActions } from '../components/PositionDetailActions'
import { Breadcrumb } from '../components/ui/Breadcrumb'
import { ErrorAlert } from '../components/ui/ErrorAlert'
import { LoadingState } from '../components/ui/LoadingState'
import { useIvrSnapshotUpdates } from '../hooks/useIvrSnapshotUpdates'
import { usePosition } from '../hooks/usePosition'
import { useOptionSnapshots, type ActiveLegSummary } from '../hooks/useOptionSnapshots'
import { useStockQuotes } from '../hooks/useStockQuotes'
import { openCoveredCallLeg } from '../../../shared/covered-call-leg'
import { buildOccSymbol } from '../../../shared/option-symbol'
import { pmccShortState } from '../../../main/core/pmcc-actions'
import { latestFillDate } from '../../../main/core/pmcc-rules'
import { isOptionInstrument } from '../../../main/core/types'
import { computeDte, fmtDate } from '../lib/format'
import type { PmccActionHandlers } from '../lib/pmcc-action-buttons'
import { pmccSnapshotLegs } from '../lib/pmcc-detail-snapshots'
import { isShortExpirationPassed } from '../lib/pmcc-retire'
import { pmccLeapsLedger } from '../lib/pmcc-roll'
import { lastEndedCycle } from '../lib/pmcc-sell-short'
import { PositionDetailContent } from './PositionDetailContent'
import { usePmccCockpit } from './usePmccCockpit'
import { usePositionDetailSheets } from './usePositionDetailSheets'

const SNAPSHOT_STALE_THRESHOLD_MS = 5 * 60 * 1000

function isSnapshotStale(timestamp: string | undefined): boolean {
  if (!timestamp) return false
  const age = Date.now() - new Date(timestamp).getTime()
  return Number.isFinite(age) && age > SNAPSHOT_STALE_THRESHOLD_MS
}

function activeLegToSummary(detail: ReturnType<typeof usePosition>['data']): ActiveLegSummary[] {
  if (!detail?.activeLeg) return []
  const leg = detail.activeLeg
  if (!isOptionInstrument(leg.instrumentType)) return []
  const instrumentType = leg.instrumentType
  return [
    {
      ticker: detail.position.ticker,
      expiration: leg.expiration,
      strike: leg.strike,
      instrumentType
    }
  ]
}

export function PositionDetailPage(): React.JSX.Element {
  const { id } = useParams<{ id: string }>()
  const { isLoading, isError, data } = usePosition(id)
  // [US-114] A reading that lands refetches this detail, so an open roll sheet's IV context
  // updates in place.
  useIvrSnapshotUpdates()

  // A PMCC quotes each open leg (US-118); a wheel its one active leg.
  const legSummaries = useMemo(
    () =>
      data?.position.strategyType === 'PMCC' ? pmccSnapshotLegs(data) : activeLegToSummary(data),
    [data]
  )
  const optionSnapshotsQuery = useOptionSnapshots(legSummaries)
  const stockQuotesQuery = useStockQuotes(data ? [data.position.ticker] : [])
  const underlyingPrice = data
    ? (stockQuotesQuery.data?.[data.position.ticker]?.price ?? null)
    : null
  const pmccCockpit = usePmccCockpit(data, optionSnapshotsQuery.data, underlyingPrice)

  const activeSnapshot = useMemo(() => {
    if (!data?.activeLeg) return undefined
    const leg = data.activeLeg
    if (!optionSnapshotsQuery.data) return undefined
    try {
      const occ = buildOccSymbol({
        ticker: data.position.ticker,
        expiration: leg.expiration,
        strike: leg.strike,
        instrumentType: leg.instrumentType
      })
      return optionSnapshotsQuery.data[occ]
    } catch {
      return undefined
    }
  }, [data, optionSnapshotsQuery.data])

  const {
    assignmentWaterfall,
    overlayOpen,
    expirationCtx,
    assignmentCtx,
    openCcCtx,
    closeCcCtx,
    callAwayCtx,
    ccExpirationCtx,
    handleOpenCc,
    handleRecordAssignment,
    handleRecordExpiration,
    handleCloseCcEarly,
    handleRecordCallAway,
    handleRecordCcExpiration,
    handleCloseExpiration,
    handleCloseAssignment,
    handleCloseOpenCc,
    handleCloseCloseCcEarly,
    handleCloseCallAway,
    handleCloseCcExpiration,
    handleOpenCoveredCallFromAssignment,
    rollCspOpen,
    handleRollCsp,
    handleCloseRollCsp,
    rollCcOpen,
    handleRollCc,
    handleCloseRollCc,
    rollPmccShortOpen,
    handleRollPmccShort,
    handleCloseRollPmccShort,
    rollPmccLeapsOpen,
    handleRollPmccLeaps,
    handleCloseRollPmccLeaps,
    pmccSellShortOpen,
    handleSellPmccShort,
    handleCloseSellPmccShort,
    pmccSellShortRecorded,
    handlePmccShortSold,
    pmccRollRecorded,
    handlePmccShortRollRecorded,
    handlePmccLeapsRollRecorded,
    pmccRetireSheet,
    pmccRetireContext: retireCtx,
    handleRecordPmccExpiration,
    handleClosePmccShortEarly,
    handleClosePmccRetire,
    handleSellNextPmccShort,
    closePmccContext,
    handleClosePmcc,
    handleCloseClosePmcc,
    pmccAssignContext,
    handleRecordPmccAssignment,
    handleClosePmccAssign
  } = usePositionDetailSheets(data)

  if (isLoading) {
    return <LoadingState message="Loading position..." />
  }

  if (isError || !data) {
    return (
      <div className="my-4 mx-6">
        <ErrorAlert message="Failed to load position." />
      </div>
    )
  }

  const { position, activeLeg, costBasisSnapshot, legs, pmccOpenLegs, pmccLedger } = data
  const ccExpired =
    position.phase === 'CC_OPEN' && activeLeg ? computeDte(activeLeg.expiration) <= 0 : false
  const assignLeg = legs.find((leg) => leg.legRole === 'ASSIGN')
  // [US-127] The call a roll buys back: the CC_OPEN, or the ROLL_TO of an earlier roll.
  const openCall = openCoveredCallLeg(activeLeg)
  const leapsLedger = pmccLeapsLedger(pmccLedger)
  // Only an open PMCC with its LEAPS and no short call sells one — except that the sheet's own
  // sale opens the short, and the sheet then stays on its success view until it is closed.
  const sellPmccShortShown =
    pmccSellShortOpen &&
    position.phase === 'PMCC_OPEN' &&
    pmccOpenLegs !== null &&
    pmccLedger !== null &&
    (pmccOpenLegs.short === null || pmccSellShortRecorded)
  // A PMCC's timeline carries its valuation date; a wheel, or a PMCC with no LEAPS, has none.
  const pmccShort = data.pmccTimeline
    ? pmccShortState(pmccOpenLegs?.short ?? null, data.pmccTimeline.valuationDate)
    : 'NONE'
  const pmccHandlers: PmccActionHandlers = {
    sellShort: handleSellPmccShort,
    recordExpiration: handleRecordPmccExpiration,
    rollShort: handleRollPmccShort,
    closeShortEarly: handleClosePmccShortEarly,
    recordAssignment: handleRecordPmccAssignment,
    rollLeaps: handleRollPmccLeaps,
    closePosition: handleClosePmcc
  }

  return (
    <PageLayout
      header={
        <PageHeader
          left={<Breadcrumb backTo="#/" backLabel="Positions" current={position.ticker} />}
          right={
            <PositionDetailActions
              strategyType={position.strategyType}
              phase={position.phase}
              pmccCoverage={
                pmccOpenLegs
                  ? {
                      leapsContracts: pmccOpenLegs.long.contracts,
                      shortContracts: pmccOpenLegs.short ? [pmccOpenLegs.short.contracts] : []
                    }
                  : null
              }
              hasCostBasis={Boolean(costBasisSnapshot)}
              ccExpired={ccExpired}
              pmccShort={pmccShort}
              pmccHandlers={pmccHandlers}
              onOpenCc={handleOpenCc}
              onRecordAssignment={handleRecordAssignment}
              onRecordExpiration={handleRecordExpiration}
              onCloseCcEarly={handleCloseCcEarly}
              onRecordCallAway={handleRecordCallAway}
              onRecordCcExpiration={handleRecordCcExpiration}
              onRollCsp={handleRollCsp}
              onRollCc={handleRollCc}
            />
          }
        />
      }
    >
      {pmccRollRecorded && (
        <div className="px-6 pt-6">
          <PmccRollRecordedBanner recorded={pmccRollRecorded} />
        </div>
      )}
      <PositionDetailContent
        detail={data}
        overlayOpen={overlayOpen}
        snapshot={activeSnapshot}
        underlyingPrice={underlyingPrice}
        pnlStale={isSnapshotStale(activeSnapshot?.timestamp)}
        pmccCockpit={pmccCockpit}
      />
      {expirationCtx?.activeLeg && expirationCtx.snapshot && (
        <ExpirationSheet
          open
          positionId={position.id}
          ticker={position.ticker}
          strike={expirationCtx.activeLeg.strike}
          expiration={expirationCtx.activeLeg.expiration}
          contracts={expirationCtx.activeLeg.contracts}
          totalPremiumCollected={expirationCtx.snapshot.totalPremiumCollected}
          onClose={handleCloseExpiration}
        />
      )}
      {assignmentCtx?.activeLeg && assignmentCtx.snapshot && (
        <AssignmentSheet
          open
          positionId={position.id}
          ticker={position.ticker}
          strike={assignmentCtx.activeLeg.strike}
          expiration={assignmentCtx.activeLeg.expiration}
          contracts={assignmentCtx.activeLeg.contracts}
          openFillDate={assignmentCtx.activeLeg.fillDate}
          premiumWaterfall={assignmentWaterfall}
          projectedBasisPerShare={assignmentCtx.snapshot.basisPerShare}
          onClose={handleCloseAssignment}
          onOpenCoveredCall={handleOpenCoveredCallFromAssignment}
        />
      )}
      {openCcCtx && (
        <OpenCoveredCallSheet
          open
          positionId={position.id}
          ticker={position.ticker}
          basisPerShare={openCcCtx.basisPerShare}
          totalPremiumCollected={openCcCtx.totalPremiumCollected}
          contracts={openCcCtx.contracts}
          assignmentDate={openCcCtx.assignmentDate}
          onClose={handleCloseOpenCc}
        />
      )}
      {closeCcCtx && (
        <CloseCcEarlySheet
          open
          positionId={position.id}
          ticker={position.ticker}
          contracts={closeCcCtx.contracts}
          openPremium={closeCcCtx.openPremium}
          ccOpenFillDate={closeCcCtx.ccOpenFillDate}
          ccExpiration={closeCcCtx.ccExpiration}
          strike={closeCcCtx.strike}
          basisPerShare={closeCcCtx.basisPerShare}
          onClose={handleCloseCloseCcEarly}
        />
      )}
      {callAwayCtx && (
        <CallAwaySheet
          open
          positionId={position.id}
          ticker={position.ticker}
          ccStrike={callAwayCtx.ccStrike}
          ccExpiration={callAwayCtx.ccExpiration}
          contracts={callAwayCtx.contracts}
          basisPerShare={callAwayCtx.basisPerShare}
          positionOpenedDate={callAwayCtx.positionOpenedDate}
          onClose={handleCloseCallAway}
        />
      )}
      {ccExpirationCtx?.activeLeg && (
        <CcExpirationSheet
          open
          positionId={position.id}
          ticker={position.ticker}
          strike={ccExpirationCtx.activeLeg.strike}
          expiration={ccExpirationCtx.activeLeg.expiration}
          expirationDisplay={fmtDate(ccExpirationCtx.activeLeg.expiration)}
          contracts={ccExpirationCtx.activeLeg.contracts}
          premiumPerContract={ccExpirationCtx.activeLeg.premiumPerContract}
          sharesHeld={assignLeg?.contracts ? assignLeg.contracts * 100 : 0}
          onClose={handleCloseCcExpiration}
        />
      )}
      {rollCspOpen && activeLeg && costBasisSnapshot && (
        <RollCspSheet
          open
          positionId={position.id}
          ticker={position.ticker}
          strike={activeLeg.strike}
          expiration={activeLeg.expiration}
          contracts={activeLeg.contracts}
          premiumPerContract={activeLeg.premiumPerContract}
          basisPerShare={costBasisSnapshot.basisPerShare}
          totalPremiumCollected={costBasisSnapshot.totalPremiumCollected}
          onClose={handleCloseRollCsp}
        />
      )}
      {rollCcOpen && openCall && costBasisSnapshot && (
        <RollCcSheet
          open
          positionId={position.id}
          ticker={position.ticker}
          strike={openCall.strike}
          expiration={openCall.expiration}
          contracts={openCall.contracts}
          premiumPerContract={openCall.premiumPerContract}
          ccOpenFillDate={openCall.fillDate}
          basisPerShare={costBasisSnapshot.basisPerShare}
          totalPremiumCollected={costBasisSnapshot.totalPremiumCollected}
          onClose={handleCloseRollCc}
        />
      )}
      {rollPmccShortOpen && pmccOpenLegs?.short && leapsLedger && (
        <RollPmccShortCallSheet
          positionId={position.id}
          ticker={position.ticker}
          openShort={pmccOpenLegs.short}
          leaps={pmccOpenLegs.long}
          basisPerShare={leapsLedger.basisPerShare}
          effectiveShareCost={leapsLedger.effectiveShareCost}
          ivr={data.ivr}
          nextEarnings={data.nextEarnings}
          onClose={handleCloseRollPmccShort}
          onRecorded={handlePmccShortRollRecorded}
        />
      )}
      {rollPmccLeapsOpen && pmccOpenLegs && leapsLedger && (
        <RollPmccLeapsSheet
          positionId={position.id}
          ticker={position.ticker}
          leaps={pmccOpenLegs.long}
          openShort={pmccOpenLegs.short}
          lastEventDate={latestFillDate(legs)}
          ledger={leapsLedger}
          onClose={handleCloseRollPmccLeaps}
          onRecorded={handlePmccLeapsRollRecorded}
        />
      )}
      {sellPmccShortShown && (
        <SellPmccShortSheet
          positionId={position.id}
          ticker={position.ticker}
          leaps={pmccOpenLegs.long}
          ledger={pmccLedger}
          previousCycle={lastEndedCycle(data.pmccTimeline)}
          previousShortRetiredOn={data.pmccShortRetiredOn}
          onClose={handleCloseSellPmccShort}
          onRecorded={handlePmccShortSold}
        />
      )}
      {/* The expiration sheet asks for the expiration-day close on mount: only once it has passed. */}
      {pmccRetireSheet === 'expire' &&
        retireCtx &&
        isShortExpirationPassed(retireCtx.openShort.expiration, retireCtx.today) && (
          <PmccExpirationSheet
            positionId={position.id}
            ticker={position.ticker}
            openShort={retireCtx.openShort}
            leaps={retireCtx.leaps}
            cycle={retireCtx.cycle}
            today={retireCtx.today}
            onClose={handleClosePmccRetire}
            onSellNextShort={handleSellNextPmccShort}
          />
        )}
      {pmccRetireSheet === 'close' && retireCtx && (
        <ClosePmccShortEarlySheet
          positionId={position.id}
          ticker={position.ticker}
          openShort={retireCtx.openShort}
          leaps={retireCtx.leaps}
          ledger={retireCtx.ledger}
          cycle={retireCtx.cycle}
          today={retireCtx.today}
          onClose={handleClosePmccRetire}
          onSellNextShort={handleSellNextPmccShort}
        />
      )}
      {/* Rendered from the context captured at open: it stays on its success view once closed. */}
      {closePmccContext && (
        <ClosePmccSheet
          positionId={position.id}
          ticker={position.ticker}
          leaps={closePmccContext.leaps}
          ledger={closePmccContext.ledger}
          timeline={closePmccContext.timeline}
          previousShortRetiredOn={closePmccContext.previousShortRetiredOn}
          underlyingPrice={underlyingPrice}
          today={closePmccContext.today}
          onClose={handleCloseClosePmcc}
        />
      )}
      {/* [US-111] From the context captured at open, like Close Position: its success view
          outlives the refetch; cover-and-keep's next step is the US-115 sell sheet. */}
      {pmccAssignContext && (
        <RecordPmccAssignmentSheet
          context={pmccAssignContext}
          underlyingPrice={underlyingPrice}
          onClose={handleClosePmccAssign}
          onSellNextShort={handleSellNextPmccShort}
        />
      )}
    </PageLayout>
  )
}
