// Property tests: [US-118] the PMCC header action map is a duplicate-free subsequence of one
// global order, offers each action only in the short state it belongs to, offers nothing outside
// PMCC_OPEN, and reads a short as expired exactly once the valuation date is past its expiration.
import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import { differenceInCalendarDays, parseISO } from 'date-fns'
import {
  PMCC_ACTION_ORDER,
  pmccActionsFor,
  pmccShortState,
  type PmccActionId,
  type PmccShortState
} from './pmcc-actions'
import { isoDay, wheelPhase } from './test-fixtures/arbitraries'

const shortState = fc.constantFrom<PmccShortState>('NONE', 'OPEN', 'EXPIRED')
/** Any phase string: every stored phase plus arbitrary text an unknown future phase might be. */
const anyPhase = fc.oneof(wheelPhase, fc.constant('PMCC_ASSIGNED'), fc.string())

/** Each action and the one short state it may appear in, or `null` when it may appear in several. */
const ONLY_WHEN: Record<PmccActionId, PmccShortState | null> = {
  sellShort: 'NONE',
  closePosition: 'NONE',
  recordExpiration: 'EXPIRED',
  rollShort: 'OPEN',
  closeShortEarly: 'OPEN',
  recordAssignment: null,
  rollLeaps: null
}

describe('pmccActionsFor properties', () => {
  it('is a duplicate-free subsequence of PMCC_ACTION_ORDER', () => {
    fc.assert(
      fc.property(anyPhase, shortState, (phase, short) => {
        const actions = pmccActionsFor({ phase, short })
        expect(new Set(actions).size).toBe(actions.length)
        expect(actions).toEqual(PMCC_ACTION_ORDER.filter((id) => actions.includes(id)))
      })
    )
  })

  it('offers each state-bound action only in its own short state', () => {
    fc.assert(
      fc.property(shortState, (short) => {
        const misplaced = pmccActionsFor({ phase: 'PMCC_OPEN', short }).filter(
          (id) => ONLY_WHEN[id] !== null && ONLY_WHEN[id] !== short
        )
        expect(misplaced).toEqual([])
      })
    )
  })

  it('always offers Roll LEAPS on an open PMCC', () => {
    fc.assert(
      fc.property(shortState, (short) => {
        expect(pmccActionsFor({ phase: 'PMCC_OPEN', short })).toContain('rollLeaps')
      })
    )
  })

  it('offers nothing for any phase but PMCC_OPEN', () => {
    fc.assert(
      fc.property(
        anyPhase.filter((phase) => phase !== 'PMCC_OPEN'),
        shortState,
        (phase, short) => {
          expect(pmccActionsFor({ phase, short })).toEqual([])
        }
      )
    )
  })
})

describe('pmccShortState properties', () => {
  it('is EXPIRED exactly when the valuation date is past the expiration, else OPEN', () => {
    fc.assert(
      fc.property(isoDay, isoDay, (expiration, valuationDate) => {
        const daysLeft = differenceInCalendarDays(parseISO(expiration), parseISO(valuationDate))
        expect(pmccShortState({ expiration }, valuationDate)).toBe(
          daysLeft < 0 ? 'EXPIRED' : 'OPEN'
        )
      })
    )
  })
})
