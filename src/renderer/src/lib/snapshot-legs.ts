import type { PositionListItem } from '../api/positions'
import type { OccLegInput } from '../../../shared/option-symbol'

/** A PMCC leg — the LEAPS or a short — is always quoted as a CALL. */
export function pmccCallLeg(
  ticker: string,
  { expiration, strike }: { expiration: string; strike: string }
): OccLegInput {
  return { ticker, expiration, strike, instrumentType: 'CALL' }
}

function legsForItem(item: PositionListItem): OccLegInput[] {
  if (item.strategyType === 'PMCC') {
    return item.pmcc.legs.map((leg) => pmccCallLeg(item.ticker, leg))
  }
  const { ticker, expiration, strike, instrumentType } = item
  return [{ ticker, expiration, strike, instrumentType }]
}

/** The option legs to quote for the list: a wheel's current leg, or every PMCC leg as a CALL. */
export function legsForSnapshots(items: readonly PositionListItem[]): OccLegInput[] {
  return items.flatMap(legsForItem)
}
