import type { StrategyType, WheelPhase } from '../../../main/core/types'
import { pmccCoverageLabel, type PmccCoverageCounts } from '../lib/pmcc-coverage'
import { PhaseBadge } from './PhaseBadge'

type PositionDetailActionsProps = {
  strategyType: StrategyType
  phase: WheelPhase
  /** The PMCC's open legs; `null` with no open LEAPS. The badge and every PMCC action read it. */
  pmccCoverage: PmccCoverageCounts | null
  hasCostBasis: boolean
  ccExpired: boolean
  /** The open PMCC short's expiration date has passed (`isShortExpirationPassed`). */
  pmccShortExpired: boolean
  onOpenCc: () => void
  onRollCc: () => void
  onCloseCcEarly: () => void
  onRecordCallAway: () => void
  onRecordCcExpiration: () => void
  onRollCsp: () => void
  onRecordAssignment: () => void
  onRecordExpiration: () => void
  onRollPmccShort: () => void
  onRollPmccLeaps: () => void
  onSellPmccShort: () => void
  onClosePmccShortEarly: () => void
  onRecordPmccExpiration: () => void
  /** [US-120] `Close Position →`: sell the LEAPS and end the PMCC. */
  onClosePmcc: () => void
  /** [US-111] `Record Assignment →`: the open short call was assigned. */
  onRecordPmccAssignment: () => void
}

type ActionButtonProps = {
  testId: string
  label: string
  onClick: () => void
}

function ActionButton({ testId, label, onClick }: ActionButtonProps): React.JSX.Element {
  return (
    <button
      data-testid={testId}
      className="wb-teal-button inline-flex items-center gap-1 px-3 py-1 rounded text-[0.7rem] font-medium font-wb-mono text-wb-teal cursor-pointer focus:outline-none focus-visible:outline-none"
      onClick={onClick}
    >
      {label}
    </button>
  )
}

export function PositionDetailActions({
  strategyType,
  phase,
  pmccCoverage,
  hasCostBasis,
  ccExpired,
  pmccShortExpired,
  onOpenCc,
  onRollCc,
  onCloseCcEarly,
  onRecordCallAway,
  onRecordCcExpiration,
  onRollCsp,
  onRecordAssignment,
  onRecordExpiration,
  onRollPmccShort,
  onRollPmccLeaps,
  onSellPmccShort,
  onClosePmccShortEarly,
  onRecordPmccExpiration,
  onClosePmcc,
  onRecordPmccAssignment
}: PositionDetailActionsProps): React.JSX.Element {
  const openPmcc = strategyType === 'PMCC' && phase === 'PMCC_OPEN'
  const hasOpenLeaps = pmccCoverage !== null
  const hasOpenShortCall = (pmccCoverage?.shortContracts.length ?? 0) > 0
  // Only the LEAPS is held: a short call can be sold, or the position closed by selling it.
  const leapsOnly = hasOpenLeaps && !hasOpenShortCall
  // An open PMCC's badge reads its coverage from the open legs; every other phase keeps
  // PHASE_LABEL (the positions list still reads PHASE_LABEL.PMCC_OPEN).
  const coverageLabel = openPmcc && pmccCoverage ? pmccCoverageLabel(pmccCoverage) : undefined
  return (
    <div className="flex items-center gap-2.5">
      <PhaseBadge phase={phase} label={coverageLabel} />
      <div className="w-px h-4 bg-wb-border mx-1" />
      {/* Every PMCC action needs an open PMCC: a closed one keeps its legs set [US-120]. */}
      {openPmcc && (
        <>
          {leapsOnly && (
            <ActionButton
              testId="sell-pmcc-short-btn"
              label="Sell Short Call →"
              onClick={onSellPmccShort}
            />
          )}
          {hasOpenShortCall && pmccShortExpired && (
            <ActionButton
              testId="record-pmcc-expiration-btn"
              label="Record Expiration →"
              onClick={onRecordPmccExpiration}
            />
          )}
          {hasOpenShortCall && (
            <>
              <ActionButton
                testId="roll-pmcc-short-btn"
                label="Roll Short Call →"
                onClick={onRollPmccShort}
              />
              <ActionButton
                testId="close-pmcc-short-early-btn"
                label="Close Short Early →"
                onClick={onClosePmccShortEarly}
              />
              {/* [US-111] Until US-118 lands; its `pmccActionsFor` absorbs this button. */}
              <ActionButton
                testId="record-pmcc-assignment-btn"
                label="Record Assignment →"
                onClick={onRecordPmccAssignment}
              />
            </>
          )}
          {hasOpenLeaps && (
            <ActionButton
              testId="roll-pmcc-leaps-btn"
              label="Roll LEAPS →"
              onClick={onRollPmccLeaps}
            />
          )}
          {leapsOnly && (
            <ActionButton testId="close-pmcc-btn" label="Close Position →" onClick={onClosePmcc} />
          )}
        </>
      )}
      {phase === 'CC_OPEN' && (
        <>
          <ActionButton testId="roll-cc-btn" label="Roll CC →" onClick={onRollCc} />
          <ActionButton
            testId="close-cc-early-btn"
            label="Close CC Early →"
            onClick={onCloseCcEarly}
          />
          <ActionButton
            testId="record-call-away-btn"
            label="Record Call-Away →"
            onClick={onRecordCallAway}
          />
        </>
      )}
      {phase === 'CC_OPEN' && ccExpired && (
        <ActionButton
          testId="record-cc-expiration-btn"
          label="Record Expiration →"
          onClick={onRecordCcExpiration}
        />
      )}
      {phase === 'HOLDING_SHARES' && hasCostBasis && (
        <ActionButton
          testId="open-covered-call-btn"
          label="Open Covered Call →"
          onClick={onOpenCc}
        />
      )}
      {phase === 'CSP_OPEN' && (
        <>
          <ActionButton testId="roll-csp-btn" label="Roll CSP →" onClick={onRollCsp} />
          <ActionButton
            testId="record-assignment-btn"
            label="Record Assignment →"
            onClick={onRecordAssignment}
          />
          <ActionButton
            testId="record-expiration-btn"
            label="Record Expiration →"
            onClick={onRecordExpiration}
          />
        </>
      )}
    </div>
  )
}
