import Decimal from 'decimal.js'
import type { OptionSnapshot } from '../api/market-data'
import type { PositionDetail } from '../api/positions'
import { CloseCspForm } from '../components/CloseCspForm'
import { PositionAlertOverridesForm } from '../components/PositionAlertOverridesForm'
import { Caption } from '../components/ui/Caption'
import { SectionCard } from '../components/ui/SectionCard'
import { PositionCockpit } from '../components/position-cockpit/PositionCockpit'
import type { PmccCockpitModel } from '../lib/pmcc-cockpit-display'
import { signedMoneyGrouped } from '../lib/money-format'

const DETAIL_OVERLAY_STYLE: React.CSSProperties = {
  filter: 'blur(1.5px)',
  opacity: 0.35,
  pointerEvents: 'none',
  userSelect: 'none'
}

type PositionDetailContentProps = {
  detail: PositionDetail
  overlayOpen: boolean
  snapshot?: OptionSnapshot
  underlyingPrice?: string | null
  pnlStale?: boolean
  /** [US-118] A PMCC's cockpit; a wheel has none. */
  pmccCockpit?: PmccCockpitModel
}

function NoteBlock({ label, text }: { label: string; text: string }): React.JSX.Element {
  return (
    <div>
      <div className="mb-1">
        <Caption>{label}</Caption>
      </div>
      <div className="font-wb-mono text-sm text-wb-text-primary">{text}</div>
    </div>
  )
}

/** [US-120] A closed PMCC's realized result, from its latest (terminal) snapshot; the wheel's
 *  banner states no figure. */
function pmccFinalPnl({ position, costBasisSnapshot }: PositionDetail): string | null {
  if (position.strategyType !== 'PMCC') return null
  return costBasisSnapshot?.finalPnl ?? null
}

function ClosedBanner({
  closedDate,
  finalPnl
}: {
  closedDate: string
  finalPnl: string | null
}): React.JSX.Element {
  const loss = finalPnl !== null && new Decimal(finalPnl).lt(0)
  return (
    <div
      data-testid="position-closed-banner"
      className={`py-2.5 px-4 rounded-md border text-wb-text-secondary text-sm font-wb-mono ${
        loss ? 'bg-wb-red-dim border-wb-red/25' : 'bg-wb-green-dim border-wb-green-border'
      }`}
    >
      Closed on {closedDate}
      {finalPnl !== null && (
        <>
          {' · Final P&L '}
          <span
            data-testid="position-closed-final-pnl"
            className={loss ? 'text-wb-red' : 'text-wb-green'}
          >
            {signedMoneyGrouped(finalPnl)}
          </span>
        </>
      )}
    </div>
  )
}

export function PositionDetailContent({
  detail,
  overlayOpen,
  snapshot,
  underlyingPrice,
  pnlStale,
  pmccCockpit
}: PositionDetailContentProps): React.JSX.Element {
  const { position, activeLeg } = detail

  return (
    <main
      data-testid="position-detail"
      className="flex-1 overflow-y-auto flex flex-col gap-4 p-6"
      style={overlayOpen ? DETAIL_OVERLAY_STYLE : undefined}
    >
      <PositionCockpit
        detail={detail}
        snapshot={snapshot}
        underlyingPrice={underlyingPrice}
        pnlStale={pnlStale}
        pmccCockpit={pmccCockpit}
      />

      {position.strategyType === 'WHEEL' && (
        <PositionAlertOverridesForm
          positionId={position.id}
          profitTargetPercent={position.profitTargetPercent}
          managementWindowDteOverride={position.managementWindowDteOverride}
        />
      )}

      {(position.thesis || position.notes) && (
        <SectionCard header="Notes">
          <div className="py-3.5 px-5 flex flex-col gap-2.5">
            {position.thesis && <NoteBlock label="Thesis" text={position.thesis} />}
            {position.notes && <NoteBlock label="Notes" text={position.notes} />}
          </div>
        </SectionCard>
      )}

      {position.phase !== 'CSP_OPEN' && position.closedDate && (
        <ClosedBanner closedDate={position.closedDate} finalPnl={pmccFinalPnl(detail)} />
      )}

      {position.phase === 'CSP_OPEN' && activeLeg && (
        <CloseCspForm
          positionId={position.id}
          openPremiumPerContract={activeLeg.premiumPerContract}
          contracts={activeLeg.contracts}
          openFillDate={activeLeg.fillDate}
          expiration={activeLeg.expiration}
        />
      )}
    </main>
  )
}
