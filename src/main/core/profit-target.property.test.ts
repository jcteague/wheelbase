// Property tests: [US-118] the profit-target comparison is monotonic in the captured percent and
// fires exactly at or above the target.
import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import Decimal from 'decimal.js'
import { isProfitTargetReached } from './profit-target'
import { signedMoney } from './test-fixtures/arbitraries'

const targetPercent = fc.integer({ min: 0, max: 100 })

describe('isProfitTargetReached properties', () => {
  it('once reached, a larger captured percent still reaches it', () => {
    fc.assert(
      fc.property(signedMoney(200), signedMoney(200), targetPercent, (a, b, target) => {
        const [low, high] = new Decimal(a).lte(b) ? [a, b] : [b, a]
        if (isProfitTargetReached(new Decimal(low), target)) {
          expect(isProfitTargetReached(new Decimal(high), target)).toBe(true)
        }
      })
    )
  })

  it('is reached iff the captured percent is at least the target', () => {
    fc.assert(
      fc.property(signedMoney(200), targetPercent, (captured, target) => {
        expect(isProfitTargetReached(new Decimal(captured), target)).toBe(
          Number(captured) >= target
        )
      })
    )
  })
})
