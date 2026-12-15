// [US-112] One number, two readings: for any usable rank the short call and the LEAPS read it in
// opposite directions — rich is green for the leg sold and gold for the leg bought, thin the
// reverse, fair neutral in both. Checked against the thresholds directly, not through ivrZone.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { ivrReading } from '../test-fixtures/ivr-pairs'
import { leapsContext, shortCallContext } from './ivr-context'

/** A 4-dp rank in 0..100, as the collector would publish it. */
const rank = fc.integer({ min: 0, max: 1_000_000 }).map((n) => (n / 10_000).toFixed(4))

/** The expected pair of tones, from the story's 30 / 60 edges. */
function oppositeTones(value: string): { short: string; leaps: string } {
  const n = Number(value)
  if (n < 30) return { short: 'gold', leaps: 'green' }
  if (n > 60) return { short: 'green', leaps: 'gold' }
  return { short: 'neutral', leaps: 'neutral' }
}

describe('shortCallContext and leapsContext', () => {
  it('read every usable rank in opposite tones when no print is inside the short window', () => {
    fc.assert(
      fc.property(rank, fc.boolean(), fc.boolean(), (value, leapsInRollWindow, hasShortCall) => {
        const ivr = ivrReading(value)
        const short = shortCallContext({
          ivr,
          hasShortCall,
          earningsBeforeShortExpiry: false,
          nextEarnings: null
        })
        const leaps = leapsContext({ ivr, leapsInRollWindow })

        expect({ short: short.tone, leaps: leaps.tone }).toEqual(oppositeTones(value))
      })
    )
  })
})
