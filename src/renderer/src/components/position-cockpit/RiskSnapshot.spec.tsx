import { render, screen } from '@testing-library/react'
import { addDays, format, parseISO } from 'date-fns'
import { RiskSnapshot } from './RiskSnapshot'
import { MANAGEMENT_RULES } from '../../lib/verdict'
import type { CockpitInput, Distance } from '../../lib/verdict'

// [US-128] The app clock is pinned to noon Eastern on TODAY, so DTE never depends on the run date.
const TODAY = '2027-07-14'

function daysFromToday(n: number): string {
  return format(addDays(parseISO(TODAY), n), 'yyyy-MM-dd')
}

beforeEach(() => {
  vi.stubGlobal('api', { testClockNow: () => '2027-07-14T16:00:00.000Z' })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const TIGHT_DTE = MANAGEMENT_RULES.tightDte - 2 // well inside tight window
const NORMAL_DTE = MANAGEMENT_RULES.tightDte + 10 // well outside tight window

// delta well below warning threshold → 'normal' severity
const SAFE_DELTA = -(MANAGEMENT_RULES.cspWarningDelta - 0.05)
// delta above danger threshold → 'danger' severity
const DANGER_DELTA = -(MANAGEMENT_RULES.cspDangerDelta + 0.07)

const baseGreeks = { delta: SAFE_DELTA, theta: -0.05, gamma: 0.01, vega: 0.12 }

function makeInput(overrides: Partial<CockpitInput> = {}): CockpitInput {
  return {
    instrument: 'PUT',
    expiration: daysFromToday(NORMAL_DTE),
    strike: 180,
    contracts: 1,
    premiumPerContract: 3.5,
    currentMid: 1.75,
    underlying: 185,
    greeks: baseGreeks,
    impliedVolatility: 0.3,
    ...overrides
  }
}

const normalDist: Distance = {
  dollars: 5,
  pct: 2.78,
  severity: 'normal',
  isITM: false
}

describe('RiskSnapshot', () => {
  it('renders null when greeks are absent', () => {
    const { container } = render(
      <RiskSnapshot input={makeInput({ greeks: null })} dist={normalDist} />
    )
    expect(container.firstChild).toBeNull()
  })

  it('renders "Assignment probability" label for CSP (SELL PUT)', () => {
    render(<RiskSnapshot input={makeInput({ instrument: 'PUT' })} dist={normalDist} />)
    expect(screen.getByText('Assignment probability')).toBeInTheDocument()
  })

  it('renders "Call-away probability" label for CC (SELL CALL)', () => {
    render(<RiskSnapshot input={makeInput({ instrument: 'CALL' })} dist={normalDist} />)
    expect(screen.getByText('Call-away probability')).toBeInTheDocument()
  })

  it('delta gauge label reads "DELTA" without TIGHT when dte > tightDte', () => {
    render(
      <RiskSnapshot
        input={makeInput({ expiration: daysFromToday(NORMAL_DTE) })}
        dist={normalDist}
      />
    )
    expect(screen.getByText('DELTA')).toBeInTheDocument()
    expect(screen.queryByText(/TIGHT/)).not.toBeInTheDocument()
  })

  it('delta gauge label reads "DELTA · TIGHT" when dte ≤ tightDte', () => {
    render(
      <RiskSnapshot input={makeInput({ expiration: daysFromToday(TIGHT_DTE) })} dist={normalDist} />
    )
    expect(screen.getByText('DELTA · TIGHT')).toBeInTheDocument()
  })

  // [US-128] 20:30 ET on 2027-07-16 is already the 17th in UTC. Expiring 2027-07-24 is 8 DTE on
  // New York's day — outside the 7-day tight window — but the UTC count read 7 and showed TIGHT.
  it('counts DTE from the New York day of the app clock: no TIGHT at 8 DTE the evening before', () => {
    vi.stubGlobal('api', { testClockNow: () => '2027-07-17T00:30:00.000Z' })
    render(<RiskSnapshot input={makeInput({ expiration: '2027-07-24' })} dist={normalDist} />)
    expect(screen.getByText('DELTA')).toBeInTheDocument()
  })

  it('distance headline shows signed dollar amount and percentage', () => {
    const dist: Distance = { dollars: 5, pct: 2.8, severity: 'normal', isITM: false }
    render(<RiskSnapshot input={makeInput()} dist={dist} />)
    expect(screen.getByText(/\+\$5\.00/)).toBeInTheDocument()
    expect(screen.getByText(/\+2\.8%/)).toBeInTheDocument()
  })

  it('OTM reading shows "Low — comfortably out of the money"', () => {
    render(
      <RiskSnapshot
        input={makeInput({ greeks: { ...baseGreeks, delta: SAFE_DELTA } })}
        dist={normalDist}
      />
    )
    expect(screen.getByText(/Low — comfortably out of the money/)).toBeInTheDocument()
  })

  it('right pane shows "<underlying> vs <strike>" sublabel when distance is present', () => {
    render(<RiskSnapshot input={makeInput({ underlying: 185, strike: 180 })} dist={normalDist} />)
    expect(screen.getByText(/\$185\.00 vs \$180\.00/)).toBeInTheDocument()
  })

  it('danger reading shows "High — strike likely breached"', () => {
    render(
      <RiskSnapshot
        input={makeInput({ greeks: { ...baseGreeks, delta: DANGER_DELTA } })}
        dist={normalDist}
      />
    )
    expect(screen.getByText(/High — strike likely breached/)).toBeInTheDocument()
  })
})
