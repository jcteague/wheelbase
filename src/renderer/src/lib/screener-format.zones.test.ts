// [US-122] A quote's time is New York's wall clock on every host zone, never a fixed offset.
import { describe, expect, it } from 'vitest'
import { fmtQuoteTime } from './screener-format'

describe('fmtQuoteTime', () => {
  it.each([
    ['2026-09-18T14:42:15Z', '10:42:15'], // EDT, UTC−4
    ['2026-12-04T15:42:15Z', '10:42:15'], // EST, UTC−5: no fixed offset
    ['2026-08-07T16:00:02-04:00', '16:00:02'], // an instant carrying its own offset
    ['2026-09-18T04:00:05Z', '00:00:05'] // midnight reads 00, not 24
  ])('%s → %s', (timestamp, expected) => {
    expect(fmtQuoteTime(timestamp)).toBe(expected)
  })
})
