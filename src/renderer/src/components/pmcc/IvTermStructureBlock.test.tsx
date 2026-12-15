import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { TermLeg, TermQuoteState } from '../../lib/iv-term-structure'
import { PmccCashFlows } from '../PmccCashFlows'
import { IvTermStructureBlock } from './IvTermStructureBlock'

// [US-113] OPT-21 Background: both quotes taken at 10:12 ET on 2026-09-14.
const QUOTED_AT = '2026-09-14T14:12:00Z'

const chain = (impliedVolatility?: string): TermLeg => ({
  source: 'chain',
  quote: { impliedVolatility, timestamp: QUOTED_AT }
})
const MANUAL: TermLeg = { source: 'manual' }

const FRONT_RICH_TEXT =
  "the short call is quoted at richer IV than the LEAPS — you are selling vol dearer than you are buying it, the diagonal's edge"

function renderBlock(
  short: TermLeg,
  leaps: TermLeg,
  quoteState: TermQuoteState = 'ok'
): HTMLElement {
  render(<IvTermStructureBlock short={short} leaps={leaps} quoteState={quoteState} />)
  return screen.getByRole('region', { name: 'IV term structure' })
}

/** The figure directly under a caption: `Short-call IV` → its `34.0%`. */
function figureUnder(region: HTMLElement, caption: string): Element {
  const figure = within(region).getByText(caption).nextElementSibling
  if (figure === null) throw new Error(`no figure under ${caption}`)
  return figure
}

describe('IvTermStructureBlock', () => {
  it('reads 34.0% against 28.0% as BACKWARDATION · FRONT RICH in green', () => {
    const region = renderBlock(chain('0.3400'), chain('0.2800'))

    expect(within(region).getByText('IV term structure')).toBeInTheDocument()
    expect(
      within(region).getByText('short-call IV vs LEAPS IV, the contracts you selected')
    ).toBeInTheDocument()
    expect(figureUnder(region, 'Short-call IV')).toHaveTextContent('34.0%')
    expect(figureUnder(region, 'Short-call IV')).toHaveClass('text-wb-text-primary')
    expect(figureUnder(region, 'LEAPS IV')).toHaveTextContent('28.0%')
    expect(within(region).getAllByText('quoted 10:12 ET')).toHaveLength(2)
    expect(figureUnder(region, 'Spread')).toHaveTextContent('+6.0 pts')
    expect(figureUnder(region, 'Ratio')).toHaveTextContent('1.21')
    expect(within(region).getByText('BACKWARDATION · FRONT RICH')).toHaveClass('text-wb-green')
    expect(within(region).getByText(FRONT_RICH_TEXT)).toBeInTheDocument()

    const block = screen.getByTestId('pmcc-iv-term-structure')
    expect(block).toHaveAttribute('data-shape', 'BACKWARDATION')
    expect(block).toHaveAttribute('data-status', 'FRONT RICH')
    expect(block).toHaveAttribute('data-tone', 'green')
  })

  it('shows the short-call IV before the LEAPS IV', () => {
    const region = renderBlock(chain('0.3400'), chain('0.2800'))
    const shortCaption = within(region).getByText('Short-call IV')
    const leapsCaption = within(region).getByText('LEAPS IV')

    expect(
      shortCaption.compareDocumentPosition(leapsCaption) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
  })

  it.each([
    ['0.2800', '0.3400', 'CONTANGO · FRONT THIN', 'text-wb-gold'],
    ['0.3000', '0.2900', 'FLAT · FLAT', 'text-wb-text-secondary']
  ])('short %s against LEAPS %s reads %s in %s', (shortIv, leapsIv, read, toneClass) => {
    const region = renderBlock(chain(shortIv), chain(leapsIv))

    expect(within(region).getByText(read)).toHaveClass(toneClass)
  })

  it('a stale quote keeps both figures muted, dashes Spread and Ratio, and gives no read', () => {
    const region = renderBlock(chain('0.3400'), chain('0.2800'), 'stale')

    expect(figureUnder(region, 'Short-call IV')).toHaveTextContent('34.0%')
    expect(figureUnder(region, 'Short-call IV')).toHaveClass('text-wb-text-muted')
    expect(figureUnder(region, 'LEAPS IV')).toHaveTextContent('28.0%')
    expect(figureUnder(region, 'LEAPS IV')).toHaveClass('text-wb-text-muted')
    expect(figureUnder(region, 'Spread')).toHaveTextContent('—')
    expect(figureUnder(region, 'Ratio')).toHaveTextContent('—')
    expect(within(region).getByText('Stale · —')).toHaveClass('text-wb-text-muted')
    expect(
      within(region).getByText('a quote is stale — verify against a live quote before reading it')
    ).toBeInTheDocument()
    expect(within(region).queryByText(/BACKWARDATION/)).not.toBeInTheDocument()
    const block = screen.getByTestId('pmcc-iv-term-structure')
    expect(block).not.toHaveAttribute('data-shape')
    expect(block).toHaveAttribute('data-tone', 'muted')
  })

  it('quotes unavailable with both legs manual shows dashes and no quote time', () => {
    const region = renderBlock(MANUAL, MANUAL, 'unavailable')

    expect(figureUnder(region, 'Short-call IV')).toHaveTextContent('—')
    expect(figureUnder(region, 'LEAPS IV')).toHaveTextContent('—')
    expect(within(region).queryByText(/quoted/)).not.toBeInTheDocument()
    expect(within(region).getByText('Quotes unavailable · —')).toBeInTheDocument()
    expect(within(region).getByText('no live quote to read IV from')).toBeInTheDocument()
  })

  it('a manual LEAPS reads — with no quote time, beside the quoted short call', () => {
    const region = renderBlock(chain('0.3400'), MANUAL)

    expect(figureUnder(region, 'LEAPS IV')).toHaveTextContent('—')
    expect(figureUnder(region, 'Short-call IV')).toHaveTextContent('34.0%')
    expect(figureUnder(region, 'Short-call IV')).toHaveClass('text-wb-text-muted')
    expect(within(region).getAllByText('quoted 10:12 ET')).toHaveLength(1)
    expect(within(region).getByText('n/a')).toBeInTheDocument()
    expect(
      within(region).getByText('manual entry — no quote to read the LEAPS IV')
    ).toBeInTheDocument()
  })

  it('a quote with no IV reads — and still shows its quote time', () => {
    const region = renderBlock(chain(undefined), chain('0.2800'))

    expect(figureUnder(region, 'Short-call IV')).toHaveTextContent('—')
    expect(figureUnder(region, 'LEAPS IV')).toHaveTextContent('28.0%')
    expect(figureUnder(region, 'LEAPS IV')).toHaveClass('text-wb-text-muted')
    expect(within(region).getAllByText('quoted 10:12 ET')).toHaveLength(2)
    expect(within(region).getByText('IV not quoted for the short call')).toBeInTheDocument()
  })

  it('uses the Opening cash flows frame and heading, on the elevated background', () => {
    const region = renderBlock(chain('0.3400'), chain('0.2800'))
    render(<PmccCashFlows debit={null} />)
    const cashFlowsHeading = screen.getByText('Opening cash flows')

    expect(region).toHaveClass('bg-wb-bg-elevated')
    expect(region.className).toBe(cashFlowsHeading.parentElement?.className)
    expect(within(region).getByText('IV term structure').className).toBe(cashFlowsHeading.className)
  })

  it('holds no form control', () => {
    const region = renderBlock(chain('0.3400'), chain('0.2800'))

    expect(within(region).getByText('IV term structure')).toBeInTheDocument()
    expect(within(region).queryAllByRole('textbox')).toEqual([])
    expect(within(region).queryAllByRole('button')).toEqual([])
  })
})
