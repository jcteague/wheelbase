import { render, screen, fireEvent, within } from '@testing-library/react'
import { addDays, format, parseISO } from 'date-fns'
import { PositionCockpit } from './PositionCockpit'
import type { PositionDetail, LegDetail, PmccOpenLegs, SnapshotDetail } from '../../api/positions'
import type { OptionSnapshot } from '../../api/market-data'
import { SHARES_VERDICT } from '../../lib/verdict'
import { XYZ_TIMELINE } from './PmccLegTimeline.fixture'
import { BACKGROUND_MODEL } from './PmccCockpit.fixture'
import { NO_IV_CONTEXT } from '../../test-fixtures/ivr-pairs'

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

const baseLeg: LegDetail = {
  id: 'leg-1',
  positionId: 'pos-1',
  legRole: 'CSP_OPEN',
  action: 'SELL',
  instrumentType: 'PUT',
  strike: '180.00',
  expiration: daysFromToday(30),
  contracts: 1,
  premiumPerContract: '3.50',
  fillPrice: null,
  fillDate: '2024-01-15',
  rollChainId: null,
  fees: '0.0000',
  createdAt: '2024-01-15T00:00:00Z',
  updatedAt: '2024-01-15T00:00:00Z'
}

const baseSnapshot: SnapshotDetail = {
  id: 'snap-1',
  positionId: 'pos-1',
  basisPerShare: '176.50',
  totalPremiumCollected: '350.00',
  finalPnl: null,
  triggerEvent: 'CSP_OPEN',
  snapshotAt: '2024-01-15T00:00:00Z',
  createdAt: '2024-01-15T00:00:00Z'
}

const baseDetail: PositionDetail = {
  ...NO_IV_CONTEXT,
  position: {
    id: 'pos-1',
    ticker: 'AAPL',
    phase: 'CSP_OPEN',
    status: 'ACTIVE',
    strategyType: 'WHEEL',
    openedDate: '2024-01-15',
    closedDate: null,
    accountId: null,
    notes: null,
    thesis: null,
    tags: [],
    profitTargetPercent: null,
    managementWindowDteOverride: null,
    createdAt: '2024-01-15T00:00:00Z',
    updatedAt: '2024-01-15T00:00:00Z'
  },
  activeLeg: baseLeg,
  costBasisSnapshot: baseSnapshot,
  legs: [baseLeg],
  allSnapshots: [baseSnapshot],
  initialNetDebit: null,
  pmccLedger: null,
  pmccOpenLegs: null,
  pmccShortRetiredOn: null,
  pmccTimeline: null
}

const baseOptionSnapshot: OptionSnapshot = {
  bid: '1.70',
  ask: '1.80',
  mid: '1.75',
  lastTrade: '1.72',
  openInterest: 100,
  volume: 50,
  greeks: {
    delta: '-0.25',
    gamma: '0.02',
    theta: '-0.05',
    vega: '0.12'
  },
  impliedVolatility: '0.3000',
  timestamp: '2024-01-15T16:00:00Z'
}

const assignLeg: LegDetail = {
  ...baseLeg,
  id: 'leg-assign',
  legRole: 'ASSIGN',
  action: 'ASSIGN',
  instrumentType: 'STOCK',
  contracts: 1
}

const noActiveLegDetail: PositionDetail = {
  ...baseDetail,
  position: { ...baseDetail.position, phase: 'HOLDING_SHARES' },
  activeLeg: null,
  legs: [baseLeg, assignLeg]
}

const wheelCompleteDetail: PositionDetail = {
  ...noActiveLegDetail,
  position: {
    ...noActiveLegDetail.position,
    phase: 'WHEEL_COMPLETE',
    status: 'CLOSED',
    closedDate: '2024-03-01'
  }
}

describe('PositionCockpit', () => {
  it('renders VerdictBlock with ticker when active leg exists and snapshot present', () => {
    render(
      <PositionCockpit detail={baseDetail} snapshot={baseOptionSnapshot} underlyingPrice="185.00" />
    )
    expect(screen.getByText('AAPL')).toBeInTheDocument()
  })

  it('renders RiskSnapshot when snapshot and underlyingPrice are present', () => {
    render(
      <PositionCockpit detail={baseDetail} snapshot={baseOptionSnapshot} underlyingPrice="185.00" />
    )
    expect(screen.getByText('Risk snapshot')).toBeInTheDocument()
  })

  it('renders ContextStrip when snapshot with greeks is present', () => {
    render(
      <PositionCockpit detail={baseDetail} snapshot={baseOptionSnapshot} underlyingPrice="185.00" />
    )
    expect(screen.getByText('Context')).toBeInTheDocument()
  })

  it('renders "Leg reference" CollapsedDrawer when active leg exists', () => {
    render(
      <PositionCockpit detail={baseDetail} snapshot={baseOptionSnapshot} underlyingPrice="185.00" />
    )
    expect(screen.getByText(/Leg reference/i)).toBeInTheDocument()
  })

  it('renders "Cost basis & history" CollapsedDrawer when costBasisSnapshot is present', () => {
    render(
      <PositionCockpit detail={baseDetail} snapshot={baseOptionSnapshot} underlyingPrice="185.00" />
    )
    expect(screen.getByText(/Cost basis & history/i)).toBeInTheDocument()
  })

  it('"Cost basis & history" drawer header shows "3 fields" and Cycles label', () => {
    const calledAwayLeg: LegDetail = {
      ...baseLeg,
      id: 'leg-ca',
      legRole: 'CALLED_AWAY',
      action: 'EXERCISE',
      instrumentType: 'STOCK',
      contracts: 2 // distinct from cycles count so label-value pairs are unambiguous
    }
    const detailWithCycle: PositionDetail = {
      ...baseDetail,
      legs: [baseLeg, calledAwayLeg]
    }
    render(<PositionCockpit detail={detailWithCycle} underlyingPrice="185.00" />)
    // header shows "3 fields" (Effective Basis, Premium Collected, Cycles)
    expect(screen.getByText('3 fields')).toBeInTheDocument()
    // expand drawer to see Cycles
    const trigger = screen.getByRole('button', { name: /Cost basis & history/i })
    fireEvent.click(trigger)
    const cyclesLabel = screen.getByText('Cycles')
    expect(cyclesLabel).toBeInTheDocument()
    // 1 CALLED_AWAY leg → 1 cycle; scope to the same Stat block as the label
    const cyclesStat = cyclesLabel.parentElement
    expect(cyclesStat?.textContent).toContain('1')
  })

  it('"Cost basis & history" Cycles shows 0 when no CALLED_AWAY legs', () => {
    render(<PositionCockpit detail={baseDetail} underlyingPrice="185.00" />)
    const trigger = screen.getByRole('button', { name: /Cost basis & history/i })
    fireEvent.click(trigger)
    expect(screen.getByText('Cycles')).toBeInTheDocument()
    expect(screen.getByText('0')).toBeInTheDocument()
  })

  it('no-active-leg: renders VerdictBlock with NO ACTIVE LEG label', () => {
    render(<PositionCockpit detail={noActiveLegDetail} />)
    expect(screen.getByText('NO ACTIVE LEG')).toBeInTheDocument()
  })

  it('no-active-leg: does not render RiskSnapshot', () => {
    render(<PositionCockpit detail={noActiveLegDetail} />)
    expect(screen.queryByText('Risk snapshot')).not.toBeInTheDocument()
  })

  it('no-active-leg: does not render ContextStrip', () => {
    render(<PositionCockpit detail={noActiveLegDetail} />)
    expect(screen.queryByText('Context')).not.toBeInTheDocument()
  })

  it('no-active-leg: "Cost basis & history" drawer is open by default', () => {
    render(<PositionCockpit detail={noActiveLegDetail} />)
    const trigger = screen.getByRole('button', { name: /Cost basis & history/i })
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
  })

  it('HOLDING_SHARES: renders Position card with Shares/Avg Basis/Current/Unrealized', () => {
    // Use $182.00 so Current is distinct from strike $180.00 (which shows in the
    // collapsed Cost Basis drawer's leg history if expanded).
    render(<PositionCockpit detail={noActiveLegDetail} underlyingPrice="182.00" />)
    expect(screen.getByText('Shares')).toBeInTheDocument()
    expect(screen.getByText('Avg Basis')).toBeInTheDocument()
    expect(screen.getByText('Current')).toBeInTheDocument()
    expect(screen.getByText('Unrealized')).toBeInTheDocument()
    // ASSIGN leg has contracts=1 → 100 shares
    expect(screen.getByText('100')).toBeInTheDocument()
    // current $182.00
    expect(screen.getByText('$182.00')).toBeInTheDocument()
    // unrealized = (182 - 176.50) × 100 = $550.00
    expect(screen.getByText('+$550.00')).toBeInTheDocument()
  })

  it('HOLDING_SHARES: Position card hides Current and Unrealized when underlying is null', () => {
    render(<PositionCockpit detail={noActiveLegDetail} underlyingPrice={null} />)
    expect(screen.getByText('Shares')).toBeInTheDocument()
    expect(screen.queryByText('Current')).not.toBeInTheDocument()
    expect(screen.queryByText('Unrealized')).not.toBeInTheDocument()
  })

  it('WHEEL_COMPLETE: Position card is not rendered (shares called away)', () => {
    render(<PositionCockpit detail={wheelCompleteDetail} underlyingPrice="180.00" />)
    expect(screen.queryByText('Shares')).not.toBeInTheDocument()
    expect(screen.queryByText('Unrealized')).not.toBeInTheDocument()
  })

  it('snapshot-absent: renders cockpit without RiskSnapshot or ContextStrip', () => {
    render(<PositionCockpit detail={baseDetail} />)
    expect(screen.queryByText('Risk snapshot')).not.toBeInTheDocument()
    expect(screen.queryByText('Context')).not.toBeInTheDocument()
  })

  it('underlying price null: renders RiskSnapshot with Greeks but hides distance-to-strike cell', () => {
    render(
      <PositionCockpit detail={baseDetail} snapshot={baseOptionSnapshot} underlyingPrice={null} />
    )
    expect(screen.getByText('Risk snapshot')).toBeInTheDocument()
    expect(screen.queryByText('Distance to strike')).not.toBeInTheDocument()
  })

  it('forwards pnlStale to VerdictBlock so P&L panel dims when snapshot is stale', () => {
    render(
      <PositionCockpit
        detail={baseDetail}
        snapshot={baseOptionSnapshot}
        underlyingPrice="185.00"
        pnlStale
      />
    )
    expect(screen.getByTestId('pnl-summary')).toHaveClass('opacity-50')
  })

  it('leg history table appears inside "Cost basis & history" drawer content', () => {
    render(
      <PositionCockpit detail={baseDetail} snapshot={baseOptionSnapshot} underlyingPrice="185.00" />
    )
    const costBasisTrigger = screen.getByRole('button', { name: /Cost basis & history/i })
    fireEvent.click(costBasisTrigger)
    expect(screen.getByRole('table')).toBeInTheDocument()
  })

  // Branches the component already had but no test reached. Added to clear the 95%
  // changed-code coverage gate for US-117; the behaviour they pin is pre-existing.
  describe('untested existing branches', () => {
    it('omits the "Cost basis & history" drawer when there is no cost basis snapshot', () => {
      render(<PositionCockpit detail={{ ...noActiveLegDetail, costBasisSnapshot: null }} />)
      expect(screen.queryByText(/Cost basis & history/i)).not.toBeInTheDocument()
    })

    it('renders a loss on held shares with a minus sign, not a plus', () => {
      // basis $176.50, spot $170.00 → unrealized −$650.00 over 100 shares
      render(<PositionCockpit detail={noActiveLegDetail} underlyingPrice="170.00" />)
      expect(screen.getByText('−$650.00')).toHaveClass('text-wb-red')
    })

    it('throws when the active leg is not an option', () => {
      const stockLeg: LegDetail = { ...baseLeg, instrumentType: 'STOCK' }
      expect(() =>
        render(<PositionCockpit detail={{ ...baseDetail, activeLeg: stockLeg }} />)
      ).toThrow(/instrumentType must be PUT or CALL/)
    })
  })

  // [US-117] buildCockpitInput is where the defect lived: it read a `greeks.iv` no producer
  // fills, and `parseFloat(undefined)` is NaN, which passes ContextStrip's `!= null` guard.
  describe('implied volatility', () => {
    function renderWith(snapshot: OptionSnapshot | undefined): void {
      render(<PositionCockpit detail={baseDetail} snapshot={snapshot} underlyingPrice="185.00" />)
    }

    it('passes impliedVolatility from the snapshot into the cockpit input', () => {
      renderWith({ ...baseOptionSnapshot, impliedVolatility: '0.2840' })
      expect(screen.getByText('28.4%')).toBeInTheDocument()
    })

    it('sets impliedVolatility to null when the snapshot omits it', () => {
      const withoutIv: OptionSnapshot = { ...baseOptionSnapshot }
      delete withoutIv.impliedVolatility
      renderWith(withoutIv)
      expect(screen.getByText('—')).toBeInTheDocument()
      expect(document.body.textContent).not.toContain('NaN')
    })

    it("sets impliedVolatility to null when the snapshot carries 'NaN'", () => {
      renderWith({ ...baseOptionSnapshot, impliedVolatility: 'NaN' })
      expect(screen.getByText('—')).toBeInTheDocument()
      expect(document.body.textContent).not.toContain('NaN')
    })

    it('sets impliedVolatility to null when there is no snapshot at all', () => {
      // No snapshot means no greeks, so US-34's gate hides the strip entirely — the
      // assertion is that nothing broken is shown, not that a dashed cell exists.
      renderWith(undefined)
      expect(screen.queryByText('Context')).not.toBeInTheDocument()
      expect(document.body.textContent).not.toContain('NaN')
    })

    it('nulls the whole greeks block when one greek parses to NaN', () => {
      renderWith({
        ...baseOptionSnapshot,
        greeks: { ...baseOptionSnapshot.greeks!, vega: 'NaN' }
      })
      expect(screen.queryByText('Context')).not.toBeInTheDocument()
      expect(document.body.textContent).not.toContain('NaN')
    })

    it('keeps a zero-valued figure', () => {
      // `parseFloat(x) || null` would read a legitimate 0 delta as absent and hide the strip.
      renderWith({
        ...baseOptionSnapshot,
        greeks: { ...baseOptionSnapshot.greeks!, delta: '0' }
      })
      expect(screen.getByText('Context')).toBeInTheDocument()
    })
  })
})

describe('PMCC position', () => {
  const leapsLeg: PmccOpenLegs['long'] = {
    ...baseLeg,
    id: 'leg-leaps',
    legRole: 'LEAPS_OPEN',
    action: 'BUY',
    instrumentType: 'CALL',
    strike: '80.0000',
    expiration: daysFromToday(368),
    premiumPerContract: '25.0000'
  }
  const shortLeg: NonNullable<PmccOpenLegs['short']> = {
    ...leapsLeg,
    id: 'leg-short',
    legRole: 'SHORT_CALL_OPEN',
    action: 'SELL',
    strike: '110.0000',
    expiration: daysFromToday(32),
    premiumPerContract: '2.0000'
  }
  const pmccDetail: PositionDetail = {
    ...baseDetail,
    position: { ...baseDetail.position, ticker: 'XYZ', phase: 'PMCC_OPEN', strategyType: 'PMCC' },
    activeLeg: null,
    costBasisSnapshot: { ...baseSnapshot, basisPerShare: '23.0000' },
    legs: [leapsLeg, shortLeg],
    initialNetDebit: '2300.0000',
    pmccOpenLegs: { long: leapsLeg, short: shortLeg }
  }

  it('renders PmccLegReference instead of the no-active-leg verdict', () => {
    render(<PositionCockpit detail={pmccDetail} />)
    expect(screen.getByText('Buy LEAPS call')).toBeInTheDocument()
    expect(screen.getByText('Sell short call')).toBeInTheDocument()
    expect(screen.getByText('$2,300.00')).toBeInTheDocument()
    expect(screen.queryByText(SHARES_VERDICT.label)).not.toBeInTheDocument()
    expect(screen.queryByText(SHARES_VERDICT.sub)).not.toBeInTheDocument()
    expect(screen.queryByText('Cost basis & history')).not.toBeInTheDocument()
  })

  // [US-104] The leg reference follows the open legs: after a roll the short is the ROLL_TO,
  // while the opening SHORT_CALL_OPEN row is still in `legs`.
  it('passes detail.pmccOpenLegs to the leg reference', () => {
    const rolledShort = {
      ...shortLeg,
      id: 'leg-roll-to',
      legRole: 'ROLL_TO' as const,
      strike: '112.0000',
      premiumPerContract: '2.4000'
    }
    render(
      <PositionCockpit
        detail={{ ...pmccDetail, pmccOpenLegs: { long: leapsLeg, short: rolledShort } }}
      />
    )
    expect(screen.getByText('$112.00')).toBeInTheDocument()
    expect(screen.queryByText('$110.00')).not.toBeInTheDocument()
  })

  it('renders no leg reference when the PMCC has no open LEAPS', () => {
    render(<PositionCockpit detail={{ ...pmccDetail, pmccOpenLegs: null }} />)
    expect(screen.queryByText('Buy LEAPS call')).not.toBeInTheDocument()
    expect(screen.queryByText('Sell short call')).not.toBeInTheDocument()
    expect(screen.queryByText(SHARES_VERDICT.label)).not.toBeInTheDocument()
  })

  // [US-103] The cash-ledger drawer stacks beneath the leg reference cards.
  const pmccLedgerDetail: PositionDetail = {
    ...pmccDetail,
    pmccLedger: {
      basisPerShare: '21.8000',
      basisTotal: '2180.0000',
      leapsCostPerShare: '25.0000',
      leapsCostTotal: '2500.0000',
      shortCreditsPerShare: '3.2000',
      shortCreditsTotal: '320.0000',
      effectiveShareCost: '101.8000',
      premiumRecoveredPercent: '12.8000'
    }
  }

  it('renders the Cost basis drawer after the Buy LEAPS call card', () => {
    render(<PositionCockpit detail={pmccLedgerDetail} />)
    const leapsHeading = screen.getByText('Buy LEAPS call')
    const drawerButton = screen.getByRole('button', { name: /Cost basis\s*6 fields/ })
    expect(
      leapsHeading.compareDocumentPosition(drawerButton) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(screen.getByText('Cost basis / share')).toBeVisible()
    expect(screen.queryByText('Cost basis & history')).not.toBeInTheDocument()
  })

  // [US-120] A closed PMCC's drawer reads the basis it closed at.
  it('a closed PMCC labels the basis "Cost basis at close / share"', () => {
    render(
      <PositionCockpit
        detail={{
          ...pmccLedgerDetail,
          position: { ...pmccLedgerDetail.position, phase: 'PMCC_CLOSED', status: 'CLOSED' }
        }}
      />
    )
    expect(screen.getByText('Cost basis at close / share')).toBeVisible()
    expect(screen.queryByText('Cost basis / share')).not.toBeInTheDocument()
  })

  it('renders no Cost basis drawer when pmccLedger is null', () => {
    render(<PositionCockpit detail={pmccDetail} />)
    expect(screen.queryByRole('button', { name: /Cost basis\s*6 fields/ })).not.toBeInTheDocument()
    expect(screen.queryByText('Cost basis / share')).not.toBeInTheDocument()
  })

  // [US-109] The Timeline summary and Leg timeline drawers stack beneath the Cost basis drawer.
  describe('leg timeline drawers', () => {
    const timelineDetail: PositionDetail = { ...pmccLedgerDetail, pmccTimeline: XYZ_TIMELINE }

    const costBasisButton = (): HTMLElement =>
      screen.getByRole('button', { name: /Cost basis\s*6 fields/ })
    const summaryButton = (): HTMLElement =>
      screen.getByRole('button', { name: /Timeline summary/ })
    const legTimelineButton = (): HTMLElement =>
      screen.getByRole('button', { name: /Leg timeline/ })
    const leapsTrackHeading = (): HTMLElement | null =>
      screen.queryByRole('heading', { name: 'LEAPS track' })

    it('stacks leg reference, Cost basis, Timeline summary, then Leg timeline', () => {
      render(<PositionCockpit detail={timelineDetail} />)
      const inOrder = [
        screen.getByText('Buy LEAPS call'),
        costBasisButton(),
        summaryButton(),
        legTimelineButton()
      ]
      inOrder.slice(1).forEach((later, i) => {
        expect(
          inOrder[i].compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy()
      })
    })

    it('opens the Timeline summary by default', () => {
      render(<PositionCockpit detail={timelineDetail} />)
      expect(summaryButton()).toHaveAttribute('aria-expanded', 'true')
      expect(summaryButton()).toHaveTextContent('6 fields')
      expect(screen.getByText('US-109 · reconciles to the Cost basis drawer above')).toBeVisible()
    })

    it('collapses the Leg timeline with its cycles and uncovered days in the header', () => {
      render(<PositionCockpit detail={timelineDetail} />)
      expect(legTimelineButton()).toHaveAttribute('aria-expanded', 'false')
      expect(within(legTimelineButton()).getByText('9 cycles · 44d uncovered')).toBeVisible()
      expect(leapsTrackHeading()).not.toBeInTheDocument()
    })

    it('reveals the LEAPS track on click and hides it on a second click', () => {
      render(<PositionCockpit detail={timelineDetail} />)
      fireEvent.click(legTimelineButton())
      expect(leapsTrackHeading()).toBeVisible()
      fireEvent.click(legTimelineButton())
      expect(leapsTrackHeading()).not.toBeInTheDocument()
      expect(legTimelineButton()).toHaveAttribute('aria-expanded', 'false')
    })

    it('renders neither drawer when pmccTimeline is null', () => {
      render(<PositionCockpit detail={{ ...timelineDetail, pmccTimeline: null }} />)
      expect(costBasisButton()).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /Timeline summary/ })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /Leg timeline/ })).not.toBeInTheDocument()
    })
  })
  // [US-118] The cockpit sits above the drawers; it replaces the wheel's verdict pieces.
  describe('cockpit', () => {
    const cockpitDetail: PositionDetail = { ...pmccLedgerDetail, pmccTimeline: XYZ_TIMELINE }
    const hero = (): HTMLElement => screen.getByRole('region', { name: 'PMCC status' })

    it('renders PMCC status and PMCC guardrails before the leg reference', () => {
      render(<PositionCockpit detail={cockpitDetail} pmccCockpit={BACKGROUND_MODEL} />)
      const guardrails = screen.getByRole('region', { name: 'PMCC guardrails' })
      const legReference = screen.getByText('Buy LEAPS call')
      expect(
        hero().compareDocumentPosition(guardrails) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy()
      expect(
        guardrails.compareDocumentPosition(legReference) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy()
      expect(within(hero()).getByText('XYZ')).toBeInTheDocument()
    })

    it('renders none of the wheel verdict pieces, even with an option snapshot', () => {
      render(
        <PositionCockpit
          detail={cockpitDetail}
          pmccCockpit={BACKGROUND_MODEL}
          snapshot={baseOptionSnapshot}
          underlyingPrice="104.20"
        />
      )
      expect(within(hero()).getByTestId('pmcc-net-pnl')).toHaveTextContent('+$1,775.00')
      expect(screen.queryByTestId('pnl-summary')).not.toBeInTheDocument()
      expect(screen.queryByText('Risk snapshot')).not.toBeInTheDocument()
      expect(screen.queryByText('Context')).not.toBeInTheDocument()
      expect(document.body.textContent).not.toMatch(/% of max profit/)
    })

    it('renders no cockpit without a model, and keeps the drawers', () => {
      render(<PositionCockpit detail={cockpitDetail} />)
      expect(screen.getByText('Buy LEAPS call')).toBeInTheDocument()
      expect(screen.queryByRole('region', { name: 'PMCC status' })).not.toBeInTheDocument()
      expect(screen.queryByRole('region', { name: 'PMCC guardrails' })).not.toBeInTheDocument()
    })
  })
})

describe('wheel position never renders the PMCC cockpit', () => {
  it('keeps the VerdictBlock, Risk snapshot and Context with no PMCC status or guardrails', () => {
    render(
      <PositionCockpit
        detail={baseDetail}
        snapshot={baseOptionSnapshot}
        underlyingPrice="185.00"
        pmccCockpit={BACKGROUND_MODEL}
      />
    )
    expect(screen.getByTestId('pnl-summary')).toBeInTheDocument()
    expect(screen.getByText('Risk snapshot')).toBeInTheDocument()
    expect(screen.getByText('Context')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'PMCC status' })).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'PMCC guardrails' })).not.toBeInTheDocument()
  })
})

describe('wheel position never renders the PMCC leg timeline', () => {
  const ccLeg: LegDetail = {
    ...baseLeg,
    id: 'leg-cc',
    legRole: 'CC_OPEN',
    instrumentType: 'CALL',
    strike: '185.00',
    premiumPerContract: '2.10'
  }
  // A timeline on a wheel detail would be a main-process bug; the cockpit must still ignore it.
  const ccOpenDetail: PositionDetail = {
    ...noActiveLegDetail,
    position: { ...noActiveLegDetail.position, phase: 'CC_OPEN' },
    activeLeg: ccLeg,
    legs: [baseLeg, assignLeg, ccLeg],
    pmccTimeline: XYZ_TIMELINE
  }

  it('CC_OPEN keeps the Cost basis & history leg table and shows no timeline', () => {
    render(<PositionCockpit detail={ccOpenDetail} />)
    fireEvent.click(screen.getByRole('button', { name: /Cost basis & history/ }))
    expect(screen.getByRole('columnheader', { name: 'Running Basis / Share' })).toBeVisible()
    expect(screen.queryByRole('button', { name: /Timeline summary/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Leg timeline/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'LEAPS track' })).not.toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/uncovered/i)
  })
})

describe('wheel position never renders the PMCC ledger', () => {
  it.each([
    ['CSP_OPEN', baseDetail],
    ['HOLDING_SHARES', noActiveLegDetail],
    ['WHEEL_COMPLETE', wheelCompleteDetail]
  ])('%s shows neither Cost basis / share nor Effective share cost', (_phase, detail) => {
    render(<PositionCockpit detail={detail} />)
    expect(screen.queryByText('Cost basis / share')).not.toBeInTheDocument()
    expect(screen.queryByText('Effective share cost')).not.toBeInTheDocument()
  })
})

describe('[US-126] wheel leg table running basis follows recording order within a day', () => {
  // plans/us-126/data-model.md § 5.6: the CC open was recorded 2027-03-22 18:00 and the roll,
  // filled the same day, was recorded the next morning, so its snapshot_at reads 09:00.
  const leg = (id: string, fields: Partial<LegDetail>): LegDetail => ({
    ...baseLeg,
    id,
    createdAt: '2027-03-01T15:00:00.000Z',
    updatedAt: '2027-03-01T15:00:00.000Z',
    ...fields
  })
  const legs: LegDetail[] = [
    leg('leg-csp', { fillDate: '2027-03-01', expiration: '2027-03-19' }),
    leg('leg-assign', {
      legRole: 'ASSIGN',
      action: 'ASSIGN',
      instrumentType: 'STOCK',
      fillDate: '2027-03-19',
      expiration: '2027-03-19'
    }),
    leg('leg-cc', {
      legRole: 'CC_OPEN',
      instrumentType: 'CALL',
      strike: '182.0000',
      expiration: '2027-04-16',
      premiumPerContract: '2.3000',
      fillDate: '2027-03-22'
    }),
    leg('leg-roll-from', {
      legRole: 'ROLL_FROM',
      action: 'BUY',
      instrumentType: 'CALL',
      strike: '182.0000',
      expiration: '2027-04-16',
      premiumPerContract: '1.0000',
      fillDate: '2027-03-22',
      rollChainId: 'rc-1'
    }),
    leg('leg-roll-to', {
      legRole: 'ROLL_TO',
      instrumentType: 'CALL',
      strike: '185.0000',
      expiration: '2027-05-21',
      premiumPerContract: '2.8000',
      fillDate: '2027-03-22',
      rollChainId: 'rc-1'
    })
  ]
  const snapshot = (id: string, snapshotAt: string, basisPerShare: string): SnapshotDetail => ({
    ...baseSnapshot,
    id,
    snapshotAt,
    basisPerShare
  })
  // positions:get's allSnapshots order: trade date, then recording order.
  const allSnapshots: SnapshotDetail[] = [
    snapshot('snap-csp', '2027-03-01T10:00:00.000Z', '176.5000'),
    snapshot('snap-assign', '2027-03-19T16:30:00.000Z', '176.5000'),
    snapshot('snap-cc', '2027-03-22T18:00:00.000Z', '174.2000'),
    snapshot('snap-roll', '2027-03-22T09:00:00.000Z', '172.4000')
  ]
  const ccOpenDetail: PositionDetail = {
    ...baseDetail,
    position: { ...baseDetail.position, phase: 'CC_OPEN' },
    activeLeg: legs[4],
    costBasisSnapshot: allSnapshots[3],
    legs,
    allSnapshots
  }

  const runningBasisOf = (roleLabel: string): string => {
    const table = screen.getByRole('table')
    const row = within(table)
      .getAllByRole('row')
      .find((r) => within(r).queryAllByRole('cell')[0]?.textContent === roleLabel)
    if (!row) throw new Error(`no leg row labelled ${roleLabel}`)
    const cells = within(row).getAllByRole('cell')
    return cells[cells.length - 1].textContent ?? ''
  }

  it("shows the roll's $172.40 on the Roll row and the CC open's $174.20 on the CC Open row", () => {
    render(<PositionCockpit detail={ccOpenDetail} />)
    fireEvent.click(screen.getByRole('button', { name: /Cost basis & history/ }))
    expect(runningBasisOf('Roll')).toBe('$172.40')
    expect(runningBasisOf('CC Open')).toBe('$174.20')
  })
})
