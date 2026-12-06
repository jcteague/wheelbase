// [US-118] The PMCC detail cockpit's view model, folded from positions:get, the open legs'
// snapshots, the stock price and the alert thresholds (the position's overrides over the app's
// defaults, which are undefined while they load). A wheel has no PMCC cockpit.
import { useMemo } from 'react'
import type { OptionSnapshotsBySymbol } from '../api/market-data'
import type { PositionDetail } from '../api/positions'
import { useAlertDefaults } from '../hooks/useSettings'
import { derivePmccCockpit, type PmccCockpitModel } from '../lib/pmcc-cockpit-display'
import { pmccLegSnapshots } from '../lib/pmcc-detail-snapshots'

/**
 * A closed PMCC's realized result: the last snapshot that carries one. Not `costBasisSnapshot`,
 * which a backdated snapshot can leave on a later, non-terminal row (US-126).
 */
function terminalFinalPnl({ allSnapshots }: PositionDetail): string | null {
  return allSnapshots.findLast((snapshot) => snapshot.finalPnl !== null)?.finalPnl ?? null
}

export function usePmccCockpit(
  detail: PositionDetail | undefined,
  snapshotsBySymbol: OptionSnapshotsBySymbol | undefined,
  price: string | null
): PmccCockpitModel | undefined {
  const defaults = useAlertDefaults().data
  return useMemo(() => {
    if (detail?.position.strategyType !== 'PMCC') return undefined
    const { position } = detail
    return derivePmccCockpit({
      phase: position.phase,
      ledger: detail.pmccLedger,
      openLegs: detail.pmccOpenLegs,
      timeline: detail.pmccTimeline,
      terminalFinalPnl: terminalFinalPnl(detail),
      price,
      snapshots: pmccLegSnapshots(detail, snapshotsBySymbol),
      thresholds: {
        overrides: {
          profitTargetPercent: position.profitTargetPercent,
          managementWindowDteOverride: position.managementWindowDteOverride
        },
        defaults
      }
    })
  }, [detail, snapshotsBySymbol, price, defaults])
}
