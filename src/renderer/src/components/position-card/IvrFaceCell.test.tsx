// [US-112] The PMCC card face's IV-rank cell: the eyebrow, the bench's IvrCell and one word
// from the short-call reading — the zone in its tone, or the withheld tier muted.
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { IvRankPair } from '../../api/ivr'
import { shortCallContext, type ContextReading } from '../../lib/ivr-context'
import { ivrReading, NO_IVR } from '../../test-fixtures/ivr-pairs'
import { IvrFaceCell } from './IvrFaceCell'

function readingFor(ivr: IvRankPair, earningsBeforeShortExpiry = false): ContextReading {
  return shortCallContext({
    ivr,
    hasShortCall: true,
    earningsBeforeShortExpiry,
    nextEarnings: earningsBeforeShortExpiry ? '2026-11-18' : null
  })
}

function renderFace(
  ivr: IvRankPair,
  reading: ContextReading | null = readingFor(ivr)
): HTMLElement {
  render(<IvrFaceCell ivr={ivr} reading={reading} />)
  return screen.getByRole('group', { name: 'IV rank' })
}

/** The one-word sub-line under the numeral. */
function subLine(face: HTMLElement): HTMLElement {
  const sub = face.lastElementChild
  if (!(sub instanceof HTMLElement)) throw new Error('no sub-line')
  return sub
}

describe('IvrFaceCell', () => {
  it('shows a fresh 62 under the IVR eyebrow with its ring, and the word rich in green', () => {
    const face = renderFace(ivrReading('62'))

    expect(face).toHaveAttribute('data-testid', 'pmcc-ivr-face')
    expect(face).toHaveAttribute('data-zone', 'rich')
    expect(within(face).getByText('IVR')).toBeInTheDocument()
    const cell = within(face).getByTestId('ivr-cell')
    expect(cell).toHaveTextContent(/^62$/)
    expect(cell).toHaveAttribute('data-ivr-state', 'fresh')
    expect(within(cell).getByTestId('freshness-ring')).toBeInTheDocument()
    expect(subLine(face)).toHaveTextContent(/^rich$/)
    expect(subLine(face)).toHaveClass('text-wb-green')
  })

  it.each([
    ['22', 'thin', 'text-wb-gold'],
    ['45', 'fair', 'text-wb-text-secondary']
  ])('reads %s as %s in %s', (value, zone, toneClass) => {
    const face = renderFace(ivrReading(value))

    expect(face).toHaveAttribute('data-zone', zone)
    expect(subLine(face)).toHaveTextContent(new RegExp(`^${zone}$`))
    expect(subLine(face)).toHaveClass(toneClass)
  })

  it('turns the word gold when the rich reading is event-driven', () => {
    const ivr = ivrReading('62')
    const face = renderFace(ivr, readingFor(ivr, true))

    expect(subLine(face)).toHaveTextContent(/^rich$/)
    expect(subLine(face)).toHaveClass('text-wb-gold')
  })

  it('shows an aging reading with its age and keeps the zone word', () => {
    const face = renderFace(ivrReading('62', 'aging', 2))

    expect(within(face).getByTestId('ivr-cell')).toHaveTextContent(/^62 · 2d$/)
    expect(subLine(face)).toHaveTextContent(/^rich$/)
    expect(face).toHaveAttribute('data-zone', 'rich')
  })

  it.each([
    [ivrReading('62', 'stale', 5), /^62 · 5d$/, 'Stale'],
    [ivrReading('62', 'expired', 12), /^exp$/, 'Expired'],
    [ivrReading('62', 'predates_earnings'), /^62$/, 'Predates earnings']
  ])('withholds the word for an unusable reading: %#', (ivr, numeral, title) => {
    const face = renderFace(ivr)

    expect(within(face).getByTestId('ivr-cell')).toHaveTextContent(numeral)
    expect(subLine(face)).toHaveTextContent(new RegExp(`^${title}$`))
    expect(subLine(face)).toHaveClass('text-wb-text-muted')
    expect(face).toHaveAttribute('data-zone', 'none')
  })

  it('reads n/a with no ring when no IV rank was collected', () => {
    const face = renderFace(NO_IVR)

    const [numeral, sub] = within(face).getAllByText('n/a')
    expect(numeral).toHaveAttribute('title', 'No IV rank collected')
    expect(sub).toBe(subLine(face))
    expect(sub).toHaveClass('text-wb-text-muted')
    expect(within(face).queryByTestId('freshness-ring')).not.toBeInTheDocument()
    expect(face).toHaveAttribute('data-zone', 'none')
  })

  it('reads a dash with no numeral and no word on a closed card', () => {
    const face = renderFace(ivrReading('62'), null)

    expect(within(face).getByText('IVR')).toBeInTheDocument()
    expect(face).toHaveTextContent(/^IVR—$/)
    expect(within(face).queryByTestId('ivr-cell')).not.toBeInTheDocument()
    expect(face).toHaveAttribute('data-zone', 'none')
  })

  it('opens the existing freshness tooltip on the numeral', async () => {
    const user = userEvent.setup()
    const face = renderFace(ivrReading('62'))

    await user.hover(within(face).getByTestId('ivr-cell'))

    expect(await screen.findByTestId('ivr-tooltip')).toHaveTextContent(/^Fresh/)
  })
})
