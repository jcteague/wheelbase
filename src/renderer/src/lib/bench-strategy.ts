import { z } from 'zod'

// [US-110] Which lens the bench screens through. Session state only — never persisted.
export type BenchStrategy = 'WHEEL' | 'PMCC'

export const BENCH_STRATEGY_LABEL: Record<BenchStrategy, string> = {
  WHEEL: 'Wheel',
  PMCC: 'PMCC'
}

const benchFocusSchema = z.object({ strategy: z.enum(['WHEEL', 'PMCC']), ticker: z.string() })

/** [US-122] The lens and stock the bench reopens on when a trade review is closed. Travels as
 *  the history entry's state, so any other visit to the bench starts fresh on the wheel. */
export type BenchFocus = z.output<typeof benchFocusSchema>

export function readBenchFocus(historyState: unknown): BenchFocus | null {
  return benchFocusSchema.safeParse(historyState).data ?? null
}
