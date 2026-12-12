// [US-113] A quote's time is New York's wall clock on every host zone, never a fixed offset.
import { describe, expect, it } from 'vitest'
import { quoteTimeEt } from './iv-term-structure'

describe('quoteTimeEt', () => {
  it.each([
    ['2026-09-14T14:12:00Z', '10:12 ET'], // EDT, UTC−4
    ['2026-12-05T14:42:00Z', '09:42 ET'], // EST, UTC−5: no fixed offset
    ['2026-09-14T03:05:00Z', '23:05 ET'] // the previous New York day
  ])('%s → %s', (timestamp, expected) => {
    expect(quoteTimeEt(timestamp)).toBe(expected)
  })
})
