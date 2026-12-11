import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { IvRankPair } from '../../api/ivr'
import { CONTEXT_TONE_CLASS, shortCallContext } from '../../lib/ivr-context'
import { ivrReading, NO_IVR } from '../../test-fixtures/ivr-pairs'
import { IvrRollContext } from './IvrRollContext'

// [US-114] Story Background: the open short expires 2026-11-20; the ages come from the
// "Only a usable reading gets a context sentence" outline.
const CURRENT_EXPIRATION = '2026-11-20'
const STALE_DAYS = 5
const EXPIRED_DAYS = 12

function renderContext({
  ivr = ivrReading('62'),
  nextEarnings = null,
  replacementExpiration = ''
}: {
  ivr?: IvRankPair
  nextEarnings?: string | null
  replacementExpiration?: string
} = {}): HTMLElement {
  render(
    <IvrRollContext
      ivr={ivr}
      nextEarnings={nextEarnings}
      currentExpiration={CURRENT_EXPIRATION}
      replacementExpiration={replacementExpiration}
    />
  )
  return screen.getByRole('region', { name: 'IV context' })
}

describe('IvrRollContext', () => {
  it('shows a fresh 62 as rich, in green, with the roll sentence', () => {
    const region = renderContext()

    expect(within(region).getByText('IVR')).toBeInTheDocument()
    expect(within(region).getByTestId('ivr-cell').textContent).toBe('62')
    expect(within(region).getByText('rich')).toHaveClass('text-wb-green')
    expect(within(region).getByText('RICH')).toHaveClass('text-wb-green')
    expect(
      within(region).getByText('premium is rich — a roll up-and-out collects more than usual')
    ).toBeInTheDocument()
  })

  describe('judges the earnings window against the expiration being sold', () => {
    it.each([
      ['', 'RICH'],
      ['2026-11-27', 'RICH'],
      ['2026-12-02', 'RICH · EVENT-DRIVEN'],
      ['2026-12-18', 'RICH · EVENT-DRIVEN'],
      ['2026-12-1', 'RICH']
    ])('replacement %j reads %s for a 2026-12-02 print', (replacementExpiration, status) => {
      const region = renderContext({ nextEarnings: '2026-12-02', replacementExpiration })

      expect(within(region).getByText(status)).toBeInTheDocument()
    })

    it('colours the face word gold once the print is inside the window', () => {
      const region = renderContext({
        nextEarnings: '2026-12-02',
        replacementExpiration: '2026-12-02'
      })

      expect(within(region).getByText('rich')).toHaveClass('text-wb-gold')
      expect(within(region).getByText('RICH · EVENT-DRIVEN')).toHaveClass('text-wb-gold')
    })

    it('qualifies the reading before any input when the print falls inside the current window', () => {
      const region = renderContext({ nextEarnings: '2026-11-18' })

      expect(within(region).getByText('RICH · EVENT-DRIVEN')).toBeInTheDocument()
      expect(
        within(region).getByText("IV re-prices after the 2026-11-18 print — don't anchor on it")
      ).toBeInTheDocument()
    })
  })

  describe('withholds a reading that is not usable', () => {
    it('shows a stale reading with its age, muted, and no zone word', () => {
      const region = renderContext({ ivr: ivrReading('62', 'stale', STALE_DAYS) })

      expect(within(region).getByTestId('ivr-cell').textContent).toBe('62 · 5d')
      expect(within(region).getByText('Stale')).toHaveClass('text-wb-text-muted')
      expect(within(region).getByText('Stale · —')).toHaveClass('text-wb-text-muted')
      expect(
        within(region).getByText('5 trading days old — collect a fresh reading before acting on it')
      ).toBeInTheDocument()
      expect(within(region).queryByText('rich')).not.toBeInTheDocument()
    })

    it('shows an expired reading as exp', () => {
      const region = renderContext({ ivr: ivrReading('62', 'expired', EXPIRED_DAYS) })

      expect(within(region).getByTestId('ivr-cell').textContent).toBe('exp')
      expect(within(region).getByText('Expired · —')).toBeInTheDocument()
    })

    it('shows a reading that predates the last print muted', () => {
      const region = renderContext({ ivr: ivrReading('62', 'predates_earnings') })

      expect(within(region).getByTestId('ivr-cell')).toHaveClass('text-wb-text-muted')
      expect(within(region).getByText('Predates earnings · —')).toBeInTheDocument()
    })

    it('reads n/a with the absence reason as the cell title when nothing was collected', () => {
      const region = renderContext({ ivr: NO_IVR })

      expect(within(region).getByTitle('No IV rank collected').textContent).toBe('n/a')
      expect(within(region).getByText('no IV rank collected')).toBeInTheDocument()
      // The cell, the face word and the status line each read n/a.
      expect(within(region).getAllByText('n/a')).toHaveLength(3)
    })

    it('says the rank is withheld when the 52-week window is flat', () => {
      const region = renderContext({ ivr: ivrReading(null) })

      expect(within(region).getByText('rank withheld — flat 52-week window')).toBeInTheDocument()
    })
  })

  it('carries exactly what the shared registry resolves, so the card cannot read differently', () => {
    const ivr = ivrReading('22')
    const expected = shortCallContext({
      ivr,
      hasShortCall: true,
      earningsBeforeShortExpiry: false,
      nextEarnings: null
    })

    const region = renderContext({ ivr })

    expect(within(region).getByText(expected.status)).toHaveClass(CONTEXT_TONE_CLASS[expected.tone])
    expect(within(region).getByText(expected.text)).toBeInTheDocument()
    expect(expected).toMatchObject({ status: 'THIN', tone: 'gold' })
  })
})
