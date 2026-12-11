// Runs once per host time zone (vitest.config.ts zone projects): the earnings holding window
// starts on New York's calendar day, whatever zone the computer is in.
import { describe, expect, it } from 'vitest'
import { DEFAULT_SCREENING_CRITERIA, screenTicker, type TickerScreeningInput } from './screener'

const FLAG_MODE = { ...DEFAULT_SCREENING_CRITERIA, earningsHandling: 'flag' as const }

// A put expiring 2027-08-20 (35 DTE from 2027-07-16) with a print dated 2027-07-16.
const INPUT: TickerScreeningInput = {
  ticker: 'AAPL',
  strikes: [
    {
      contractId: 'AAPL270820P00180000',
      strike: '180.0000',
      expiration: '2027-08-20',
      bid: '2.65',
      ask: '2.75',
      mark: '2.70',
      delta: '-0.2800',
      openInterest: 1200,
      volume: 340,
      timestamp: '2027-07-16T15:30:00Z'
    }
  ],
  ivRank: null,
  underlyingPrice: null,
  earnings: { status: 'found', date: '2027-07-16' }
}

describe(`earnings holding window under TZ=${process.env.TZ}`, () => {
  it('flags a print dated today at 20:30 ET (already tomorrow in London and Tokyo)', () => {
    const evening = new Date('2027-07-17T00:30:00.000Z')

    expect(screenTicker(INPUT, FLAG_MODE, evening).best?.earnings).toEqual({
      status: 'flagged',
      date: '2027-07-16',
      daysBeforeExpiry: 35
    })
  })

  it('clears a print dated yesterday at 00:30 ET (still yesterday in Los Angeles and Chicago)', () => {
    const afterMidnight = new Date('2027-07-17T04:30:00.000Z')

    expect(screenTicker(INPUT, FLAG_MODE, afterMidnight).best?.earnings).toEqual({
      status: 'clear'
    })
  })
})
