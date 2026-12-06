// [US-118] The PMCC hero: the ticker and PMCC pill, the SHORT CALL and LEAPS lanes, and the
// Net P&L line, tinted by the worse lane.
import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import {
  BACKGROUND_MODEL,
  BACKGROUND_PNL,
  CLOSED_MODEL,
  DISAGREE_MODEL,
  NEUTRAL_MODEL
} from './PmccCockpit.fixture'
import { PmccHero } from './PmccHero'

const hero = (): HTMLElement => screen.getByRole('region', { name: 'PMCC status' })
const lane = (name: 'Short call lane' | 'LEAPS lane'): HTMLElement =>
  within(hero()).getByRole('region', { name })

describe('PmccHero — open', () => {
  it('shows the ticker with a PMCC pill', () => {
    render(<PmccHero ticker="XYZ" model={BACKGROUND_MODEL} />)
    expect(within(hero()).getByText('XYZ')).toBeInTheDocument()
    expect(within(hero()).getByText('PMCC')).toBeInTheDocument()
  })

  it('renders the short lane at TAKE PROFIT (gold) and the LEAPS lane HEALTHY (green)', () => {
    render(<PmccHero ticker="XYZ" model={BACKGROUND_MODEL} />)
    const short = lane('Short call lane')
    expect(within(short).getByText('SHORT CALL · Cycle 9')).toBeInTheDocument()
    expect(within(short).getByTestId('lane-status')).toHaveTextContent(/^TAKE PROFIT$/)
    expect(within(short).getByTestId('lane-status')).toHaveAttribute('data-tone', 'gold')
    expect(within(short).getByTestId('lane-reason')).toHaveTextContent(
      '89.7% of max captured · 11.7% below strike'
    )
    const leaps = lane('LEAPS lane')
    expect(within(leaps).getByText('$85.00 · 161d · Δ 0.82')).toBeInTheDocument()
    expect(within(leaps).getByTestId('lane-status')).toHaveTextContent(/^HEALTHY$/)
    expect(within(leaps).getByTestId('lane-status')).toHaveAttribute('data-tone', 'green')
  })

  it('tints the hero by the worse lane', () => {
    render(<PmccHero ticker="XYZ" model={BACKGROUND_MODEL} />)
    expect(hero()).toHaveAttribute('data-tone', 'gold')
  })

  it('shows the Net P&L in green with its percent line', () => {
    render(<PmccHero ticker="XYZ" model={BACKGROUND_MODEL} />)
    expect(within(hero()).getByText('Net P&L')).toBeInTheDocument()
    const amount = within(hero()).getByTestId('pmcc-net-pnl')
    expect(amount).toHaveTextContent(/^\+\$1,775\.00$/)
    expect(amount).toHaveClass('text-wb-green')
    expect(within(hero()).getByTestId('pmcc-net-pnl-line')).toHaveTextContent(
      /^\+271\.0% of basis · cost basis \$6\.55 \/ share$/
    )
  })

  it('shows a loss in red', () => {
    render(
      <PmccHero
        ticker="XYZ"
        model={{
          ...BACKGROUND_MODEL,
          pnl: { ...BACKGROUND_PNL, amount: '−$120.00', tone: 'loss' }
        }}
      />
    )
    expect(within(hero()).getByTestId('pmcc-net-pnl')).toHaveClass('text-wb-red')
  })

  it('renders none of the wheel verdict pieces', () => {
    render(<PmccHero ticker="XYZ" model={BACKGROUND_MODEL} />)
    expect(within(hero()).getByTestId('pmcc-net-pnl')).toBeInTheDocument()
    expect(screen.queryByTestId('pnl-summary')).not.toBeInTheDocument()
    expect(screen.queryByText('Risk snapshot')).not.toBeInTheDocument()
    expect(screen.queryByText('Context')).not.toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/% of max profit/)
  })

  it('shows red and green lanes in one render when they disagree, the hero red', () => {
    render(<PmccHero ticker="XYZ" model={DISAGREE_MODEL} />)
    expect(within(lane('Short call lane')).getByTestId('lane-status')).toHaveAttribute(
      'data-tone',
      'red'
    )
    expect(within(lane('LEAPS lane')).getByTestId('lane-status')).toHaveAttribute(
      'data-tone',
      'green'
    )
    expect(hero()).toHaveAttribute('data-tone', 'red')
  })

  it('flags a wide LEAPS spread with a ⚠ carrying the wide-spread tooltip', () => {
    render(
      <PmccHero
        ticker="XYZ"
        model={{
          ...BACKGROUND_MODEL,
          pnl: { ...BACKGROUND_PNL, wide: true }
        }}
      />
    )
    expect(
      within(hero()).getByTitle('Wide spread — the LEAPS spread makes this P&L unreliable')
    ).toHaveTextContent('⚠')
  })

  it('shows no ⚠ on a P&L the spread does not flag', () => {
    render(<PmccHero ticker="XYZ" model={BACKGROUND_MODEL} />)
    expect(within(hero()).getByTestId('pmcc-net-pnl')).toBeInTheDocument()
    expect(within(hero()).queryByText('⚠')).not.toBeInTheDocument()
  })

  it('dashes an unavailable P&L and says why', () => {
    render(
      <PmccHero
        ticker="XYZ"
        model={{
          ...BACKGROUND_MODEL,
          pnl: {
            kind: 'unavailable',
            amount: '—',
            percentLine: 'unavailable — a leg has no mark'
          }
        }}
      />
    )
    const amount = within(hero()).getByTestId('pmcc-net-pnl')
    expect(amount).toHaveTextContent(/^—$/)
    expect(amount).toHaveClass('text-wb-text-muted')
    expect(within(hero()).getByTestId('pmcc-net-pnl-line')).toHaveTextContent(
      /^unavailable — a leg has no mark$/
    )
  })
})

describe('PmccHero — closed', () => {
  it('labels the P&L Final P&L and reads the terminal figure', () => {
    render(<PmccHero ticker="XYZ" model={CLOSED_MODEL} />)
    expect(within(hero()).getByText('Final P&L')).toBeInTheDocument()
    expect(within(hero()).queryByText('Net P&L')).not.toBeInTheDocument()
    expect(within(hero()).getByTestId('pmcc-net-pnl')).toHaveTextContent(/^\+\$2,725\.00$/)
    expect(within(hero()).getByTestId('pmcc-net-pnl')).toHaveClass('text-wb-green')
  })

  it('shows both lanes CLOSED and muted, and a muted hero', () => {
    render(<PmccHero ticker="XYZ" model={CLOSED_MODEL} />)
    for (const name of ['Short call lane', 'LEAPS lane'] as const) {
      const status = within(lane(name)).getByTestId('lane-status')
      expect(status).toHaveTextContent(/^CLOSED$/)
      expect(status).toHaveAttribute('data-tone', 'muted')
    }
    expect(hero()).toHaveAttribute('data-tone', 'muted')
  })

  it('dashes a Final P&L the terminal snapshot does not carry', () => {
    render(
      <PmccHero
        ticker="XYZ"
        model={{
          ...CLOSED_MODEL,
          pnl: { kind: 'final', label: 'Final P&L', amount: '—', tone: null }
        }}
      />
    )
    const amount = within(hero()).getByTestId('pmcc-net-pnl')
    expect(amount).toHaveTextContent(/^—$/)
    expect(amount).toHaveClass('text-wb-text-muted')
  })
})

describe('PmccHero — a phase this build does not know', () => {
  it('shows the raw phase beside the PMCC pill', () => {
    render(<PmccHero ticker="XYZ" model={NEUTRAL_MODEL} />)
    expect(within(hero()).getByText('PMCC')).toBeInTheDocument()
    expect(within(hero()).getByText('PMCC_ASSIGNED')).toBeInTheDocument()
  })

  it('dashes both lanes and the P&L, with no wheel P&L summary', () => {
    render(<PmccHero ticker="XYZ" model={NEUTRAL_MODEL} />)
    for (const name of ['Short call lane', 'LEAPS lane'] as const) {
      const status = within(lane(name)).getByTestId('lane-status')
      expect(status).toHaveTextContent(/^—$/)
      expect(status).toHaveAttribute('data-tone', 'muted')
    }
    expect(within(hero()).getByTestId('pmcc-net-pnl')).toHaveTextContent(/^—$/)
    expect(screen.queryByTestId('pnl-summary')).not.toBeInTheDocument()
    expect(hero()).toHaveAttribute('data-tone', 'muted')
  })

  it('shows no phase label on a known phase', () => {
    render(<PmccHero ticker="XYZ" model={BACKGROUND_MODEL} />)
    expect(within(hero()).getByText('PMCC')).toBeInTheDocument()
    expect(within(hero()).queryByText('PMCC_ASSIGNED')).not.toBeInTheDocument()
  })
})
