// [US-120][US-111] The held LEAPS' quote, as the Close Position and Record Assignment sheets read
// it: the usable option snapshot for the LEAPS' OCC symbol, null while none is quoted (or none
// can be read, or the LEAPS has no OCC symbol).
import { useMemo } from 'react'
import { occSymbolForLeg } from '../../../shared/option-symbol'
import type { OptionSnapshot } from '../api/market-data'
import { usableSnapshot } from '../lib/option-mark'
import { useOptionSnapshots } from './useOptionSnapshots'

export function useLeapsSnapshot(
  ticker: string,
  { strike, expiration }: { strike: string; expiration: string }
): OptionSnapshot | null {
  const legs = useMemo(
    () => [{ ticker, expiration, strike, instrumentType: 'CALL' as const }],
    [ticker, expiration, strike]
  )
  const { data } = useOptionSnapshots(legs)
  const symbol = occSymbolForLeg(legs[0])
  return symbol === null ? null : usableSnapshot(data?.[symbol])
}
