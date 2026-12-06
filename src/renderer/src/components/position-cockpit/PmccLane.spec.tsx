// [US-118] One lane of the PMCC hero: its title, facts, status pill and one-sentence reason.
import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import {
  LEAPS_LANE_STATUSES,
  SHORT_LANE_STATUSES,
  type LaneTone,
  type PmccLaneStatus
} from '../../../../main/core/pmcc-cockpit'
import { PmccLane } from './PmccLane'

/** Every tone the lane engine pairs with each status (pmcc-cockpit.property.test.ts). */
const STATUS_TONES: Record<PmccLaneStatus, readonly LaneTone[]> = {
  'BELOW BREAKEVEN': ['red'],
  'ASSIGNMENT RISK': ['red', 'gold'],
  'EXPIRED · RECORD IT': ['gold'],
  'TAKE PROFIT': ['gold'],
  EXPIRING: ['gold'],
  'MANAGEMENT WINDOW': ['gold'],
  HOLD: ['green'],
  'NO SHORT CALL': ['gold'],
  BROKEN: ['red'],
  'DELTA DECAYING': ['gold'],
  'ROLL WINDOW': ['gold'],
  HEALTHY: ['green'],
  CLOSED: ['muted']
}

const TONE_CLASS: Record<LaneTone, string> = {
  red: 'text-wb-red',
  gold: 'text-wb-gold',
  green: 'text-wb-green',
  muted: 'text-wb-text-muted'
}

const STATUS_TONE_PAIRS = [
  ...SHORT_LANE_STATUSES,
  ...LEAPS_LANE_STATUSES,
  'CLOSED' as const
].flatMap((status) => STATUS_TONES[status].map((tone) => [status, tone] as const))

describe('PmccLane', () => {
  it('renders its title, facts, status and reason inside a named region', () => {
    render(
      <PmccLane
        name="Short call lane"
        title="SHORT CALL · Cycle 9"
        facts="Cycle 9 · $118.00 · 7d"
        verdict={{
          status: 'TAKE PROFIT',
          tone: 'gold',
          reason: '89.7% of max captured · 11.7% below strike'
        }}
      />
    )
    const lane = screen.getByRole('region', { name: 'Short call lane' })
    expect(within(lane).getByText('SHORT CALL · Cycle 9')).toBeInTheDocument()
    expect(within(lane).getByText('Cycle 9 · $118.00 · 7d')).toBeInTheDocument()
    const status = within(lane).getByTestId('lane-status')
    expect(status).toHaveTextContent(/^TAKE PROFIT$/)
    expect(status).toHaveAttribute('data-tone', 'gold')
    expect(within(lane).getByTestId('lane-reason')).toHaveTextContent(
      /^89\.7% of max captured · 11\.7% below strike$/
    )
  })

  it.each(STATUS_TONE_PAIRS)('%s in %s carries its tone class', (status, tone) => {
    render(
      <PmccLane
        name="LEAPS lane"
        title="LEAPS"
        facts="$85.00"
        verdict={{ status, tone, reason: 'r' }}
      />
    )
    const pill = screen.getByTestId('lane-status')
    expect(pill).toHaveTextContent(status)
    expect(pill).toHaveAttribute('data-tone', tone)
    expect(pill).toHaveClass(TONE_CLASS[tone])
  })

  it('with no verdict, shows a muted dash in place of the status and dashes the facts', () => {
    render(<PmccLane name="LEAPS lane" title="LEAPS" facts="—" verdict={null} />)
    const lane = screen.getByRole('region', { name: 'LEAPS lane' })
    expect(within(lane).getByText('LEAPS')).toBeInTheDocument()
    const pill = within(lane).getByTestId('lane-status')
    expect(pill).toHaveTextContent(/^—$/)
    expect(pill).toHaveAttribute('data-tone', 'muted')
    expect(pill).toHaveClass('text-wb-text-muted')
    expect(within(lane).getByTestId('lane-reason')).toHaveTextContent(/^$/)
  })
})
