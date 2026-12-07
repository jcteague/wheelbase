import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import {
  pmccNextDecisionDte,
  sortPositionsByDte,
  type PmccOrderLeg,
  type PmccOrderLegs
} from './position-order'

const dteValue = fc.integer({ min: -30, max: 1200 })

// A PMCC holds at least one LEAPS and any number of short calls, in no particular order.
const pmccLegs: fc.Arbitrary<PmccOrderLegs> = fc
  .tuple(fc.array(dteValue, { minLength: 1, maxLength: 2 }), fc.array(dteValue, { maxLength: 3 }))
  .chain(([longDtes, shortDtes]) => {
    const legs: PmccOrderLeg[] = [
      ...longDtes.map((dte): PmccOrderLeg => ({ side: 'LONG', dte })),
      ...shortDtes.map((dte): PmccOrderLeg => ({ side: 'SHORT', dte }))
    ]
    // At least one LEAPS above, so the shuffle always has a head.
    return fc
      .shuffledSubarray(legs, { minLength: legs.length, maxLength: legs.length })
      .map(([head, ...tail]): PmccOrderLegs => [head, ...tail])
  })

const status = fc.constantFrom<'ACTIVE' | 'CLOSED'>('ACTIVE', 'CLOSED')

// A wheel row carries its own DTE (null once shares are held); a PMCC row carries none and
// is ordered by its legs.
const item = fc.oneof(
  fc.record({
    id: fc.uuid(),
    dte: fc.option(dteValue, { nil: null }),
    status,
    pmcc: fc.constant(null)
  }),
  fc.record({ id: fc.uuid(), dte: fc.constant(null), status, pmcc: fc.record({ legs: pmccLegs }) })
)

type Item = {
  id: string
  dte: number | null
  status: 'ACTIVE' | 'CLOSED'
  pmcc: { legs: PmccOrderLegs } | null
}

const dtesOf = (legs: readonly PmccOrderLeg[], side: PmccOrderLeg['side']): number[] =>
  legs.filter((l) => l.side === side).map((l) => l.dte)

// Independent statement of the order key, written from the list's documented rule: the
// nearest short call, or the nearest LEAPS while no short call is open.
function nextDecisionOracle(legs: readonly PmccOrderLeg[]): number {
  const shorts = dtesOf(legs, 'SHORT')
  return Math.min(...(shorts.length > 0 ? shorts : dtesOf(legs, 'LONG')))
}

const isIdlePmcc = (i: Item): boolean =>
  i.pmcc !== null && i.status === 'ACTIVE' && dtesOf(i.pmcc.legs, 'SHORT').length === 0

// The story's rule [US-123]: an active PMCC with no short call open sorts as if its DTE were 0.
const orderDte = (i: Item): number | null => {
  if (i.pmcc === null) return i.dte
  return isIdlePmcc(i) ? 0 : nextDecisionOracle(i.pmcc.legs)
}

/** An active PMCC holding only LEAPS legs, at any LEAPS DTEs. */
const idlePmcc = fc.record({
  id: fc.uuid(),
  dte: fc.constant(null),
  status: fc.constant<'ACTIVE'>('ACTIVE'),
  pmcc: fc.record({
    legs: fc
      .array(dteValue, { minLength: 1, maxLength: 2 })
      .map(
        ([head, ...tail]): PmccOrderLegs => [
          { side: 'LONG', dte: head },
          ...tail.map((dte): PmccOrderLeg => ({ side: 'LONG', dte }))
        ]
      )
  })
})

describe('pmccNextDecisionDte — properties', () => {
  it('is the smallest short call DTE when any short is open, else the smallest LEAPS DTE', () => {
    fc.assert(
      fc.property(pmccLegs, (legs) => {
        expect(pmccNextDecisionDte(legs)).toBe(nextDecisionOracle(legs))
      })
    )
  })
})

describe('sortPositionsByDte — properties', () => {
  it('is a permutation of its input', () => {
    fc.assert(
      fc.property(fc.array(item), (items) => {
        const sorted = sortPositionsByDte(items)
        expect(sorted).toHaveLength(items.length)
        expect([...sorted].sort((a, b) => a.id.localeCompare(b.id))).toEqual(
          [...items].sort((a, b) => a.id.localeCompare(b.id))
        )
      })
    )
  })

  it('places every undated row after every dated one, and dated rows non-decreasing', () => {
    fc.assert(
      fc.property(fc.array(item), (items) => {
        const keys = sortPositionsByDte(items).map(orderDte)
        const firstNull = keys.indexOf(null)
        const dated = firstNull === -1 ? keys : keys.slice(0, firstNull)
        expect(keys.slice(dated.length).every((k) => k === null)).toBe(true)
        dated.forEach((cur, idx) => {
          if (idx === 0) return
          expect(cur!).toBeGreaterThanOrEqual(dated[idx - 1]!)
        })
      })
    )
  })

  it('is idempotent', () => {
    fc.assert(
      fc.property(fc.array(item), (items) => {
        const once = sortPositionsByDte(items)
        expect(sortPositionsByDte(once)).toEqual(once)
      })
    )
  })
})

describe('sortPositionsByDte — PMCC with no open short call (US-123) — properties', () => {
  it('places every active no-short PMCC ahead of every row whose key is above 0', () => {
    fc.assert(
      fc.property(
        fc.array(item),
        fc.array(idlePmcc, { minLength: 1, maxLength: 3 }),
        (rows, idle) => {
          const sorted = sortPositionsByDte([...rows, ...idle])
          const idleIds = new Set(idle.map((i) => i.id))
          const lastIdle = Math.max(...sorted.flatMap((r, idx) => (idleIds.has(r.id) ? [idx] : [])))
          sorted.forEach((row, idx) => {
            const key = orderDte(row)
            if (key === null || key > 0) expect(idx).toBeGreaterThan(lastIdle)
          })
        }
      )
    )
  })

  it('does not depend on the LEAPS DTE of an active no-short PMCC', () => {
    fc.assert(
      fc.property(fc.array(item), idlePmcc, dteValue, (rows, idle, otherDte) => {
        const moved: Item = { ...idle, pmcc: { legs: [{ side: 'LONG', dte: otherDte }] } }
        const ids = (list: Item[]): string[] => sortPositionsByDte(list).map((r) => r.id)
        expect(ids([...rows, moved])).toEqual(ids([...rows, idle]))
      })
    )
  })
})
