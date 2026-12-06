import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi } from 'vitest'
import { PositionDetailActions } from './PositionDetailActions'

const BASE_PROPS = {
  strategyType: 'WHEEL' as const,
  pmccCoverage: null,
  hasCostBasis: true,
  ccExpired: false,
  pmccShortExpired: false,
  onOpenCc: vi.fn(),
  onRecordAssignment: vi.fn(),
  onRecordExpiration: vi.fn(),
  onCloseCcEarly: vi.fn(),
  onRecordCallAway: vi.fn(),
  onRecordCcExpiration: vi.fn(),
  onRollCsp: vi.fn(),
  onRollCc: vi.fn(),
  onRollPmccShort: vi.fn(),
  onRollPmccLeaps: vi.fn(),
  onSellPmccShort: vi.fn(),
  onClosePmccShortEarly: vi.fn(),
  onRecordPmccExpiration: vi.fn(),
  onClosePmcc: vi.fn(),
  onRecordPmccAssignment: vi.fn()
}

const LEAPS_ONLY = { leapsContracts: 1, shortContracts: [] }
const ONE_SHORT = { leapsContracts: 1, shortContracts: [1] }

const WHEEL_TEST_IDS = [
  'record-call-away-btn',
  'roll-cc-btn',
  'close-cc-early-btn',
  'record-cc-expiration-btn',
  'open-covered-call-btn',
  'roll-csp-btn',
  'record-assignment-btn',
  'record-expiration-btn'
]

beforeEach(() => {
  BASE_PROPS.onOpenCc.mockReset()
  BASE_PROPS.onRecordAssignment.mockReset()
  BASE_PROPS.onRecordExpiration.mockReset()
  BASE_PROPS.onCloseCcEarly.mockReset()
  BASE_PROPS.onRecordCallAway.mockReset()
  BASE_PROPS.onRecordCcExpiration.mockReset()
  BASE_PROPS.onRollCsp.mockReset()
  BASE_PROPS.onRollCc.mockReset()
  BASE_PROPS.onRollPmccShort.mockReset()
  BASE_PROPS.onRollPmccLeaps.mockReset()
  BASE_PROPS.onSellPmccShort.mockReset()
  BASE_PROPS.onClosePmccShortEarly.mockReset()
  BASE_PROPS.onRecordPmccExpiration.mockReset()
  BASE_PROPS.onClosePmcc.mockReset()
  BASE_PROPS.onRecordPmccAssignment.mockReset()
})

it('renders "Close CC Early →" button when phase=CC_OPEN', () => {
  render(<PositionDetailActions {...BASE_PROPS} phase="CC_OPEN" />)
  expect(screen.getByText(/Close CC Early/i)).toBeInTheDocument()
})

it('does not render "Close CC Early →" button when phase=HOLDING_SHARES', () => {
  render(<PositionDetailActions {...BASE_PROPS} phase="HOLDING_SHARES" />)
  expect(screen.queryByText(/Close CC Early/i)).not.toBeInTheDocument()
})

it('calls onCloseCcEarly when "Close CC Early →" button is clicked', async () => {
  const user = userEvent.setup()
  render(<PositionDetailActions {...BASE_PROPS} phase="CC_OPEN" />)
  await user.click(screen.getByText(/Close CC Early/i))
  expect(BASE_PROPS.onCloseCcEarly).toHaveBeenCalledOnce()
})

it('renders "Record Call-Away →" button when phase is CC_OPEN', () => {
  render(<PositionDetailActions {...BASE_PROPS} phase="CC_OPEN" />)
  expect(screen.getByTestId('record-call-away-btn')).toBeInTheDocument()
})

it('does not render "Record Call-Away →" button when phase is HOLDING_SHARES', () => {
  render(<PositionDetailActions {...BASE_PROPS} phase="HOLDING_SHARES" />)
  expect(screen.queryByTestId('record-call-away-btn')).not.toBeInTheDocument()
})

it('calls onRecordCallAway when the "Record Call-Away →" button is clicked', async () => {
  const user = userEvent.setup()
  render(<PositionDetailActions {...BASE_PROPS} phase="CC_OPEN" />)
  await user.click(screen.getByTestId('record-call-away-btn'))
  expect(BASE_PROPS.onRecordCallAway).toHaveBeenCalledOnce()
})

it('renders "Roll CSP →" button with data-testid="roll-csp-btn" when phase=CSP_OPEN', () => {
  render(<PositionDetailActions {...BASE_PROPS} phase="CSP_OPEN" />)
  const btn = screen.getByTestId('roll-csp-btn')
  expect(btn).toBeInTheDocument()
  expect(btn).toHaveTextContent('Roll CSP →')
})

it('does not render "Roll CSP →" button when phase=HOLDING_SHARES', () => {
  render(<PositionDetailActions {...BASE_PROPS} phase="HOLDING_SHARES" />)
  expect(screen.queryByTestId('roll-csp-btn')).not.toBeInTheDocument()
})

it('calls onRollCsp when "Roll CSP →" button is clicked', async () => {
  const user = userEvent.setup()
  render(<PositionDetailActions {...BASE_PROPS} phase="CSP_OPEN" />)
  await user.click(screen.getByTestId('roll-csp-btn'))
  expect(BASE_PROPS.onRollCsp).toHaveBeenCalledOnce()
})

it('PositionDetailActions: shows "Roll CC →" button when phase is CC_OPEN', () => {
  const onRollCc = vi.fn()
  render(<PositionDetailActions {...BASE_PROPS} phase="CC_OPEN" onRollCc={onRollCc} />)
  expect(screen.getByTestId('roll-cc-btn')).toBeInTheDocument()
})

it('PositionDetailActions: does not show "Roll CC →" button when phase is CSP_OPEN', () => {
  const onRollCc = vi.fn()
  render(<PositionDetailActions {...BASE_PROPS} phase="CSP_OPEN" onRollCc={onRollCc} />)
  expect(screen.queryByTestId('roll-cc-btn')).not.toBeInTheDocument()
})

describe('roll button visibility across all phases', () => {
  const ALL_PHASES = [
    'CSP_OPEN',
    'CSP_EXPIRED',
    'CSP_CLOSED_PROFIT',
    'CSP_CLOSED_LOSS',
    'HOLDING_SHARES',
    'CC_OPEN',
    'CC_EXPIRED',
    'CC_CLOSED_PROFIT',
    'CC_CLOSED_LOSS',
    'WHEEL_COMPLETE'
  ] as const

  it.each(ALL_PHASES)('phase=%s → roll-csp-btn visible only when CSP_OPEN', (phase) => {
    render(<PositionDetailActions {...BASE_PROPS} phase={phase} />)
    if (phase === 'CSP_OPEN') {
      expect(screen.getByTestId('roll-csp-btn')).toBeInTheDocument()
    } else {
      expect(screen.queryByTestId('roll-csp-btn')).not.toBeInTheDocument()
    }
  })

  it.each(ALL_PHASES)('phase=%s → roll-cc-btn visible only when CC_OPEN', (phase) => {
    render(<PositionDetailActions {...BASE_PROPS} phase={phase} />)
    if (phase === 'CC_OPEN') {
      expect(screen.getByTestId('roll-cc-btn')).toBeInTheDocument()
    } else {
      expect(screen.queryByTestId('roll-cc-btn')).not.toBeInTheDocument()
    }
  })
})

it('HOLDING_SHARES shows only phase-appropriate actions', () => {
  render(<PositionDetailActions {...BASE_PROPS} phase="HOLDING_SHARES" />)
  expect(screen.queryByTestId('roll-csp-btn')).not.toBeInTheDocument()
  expect(screen.queryByTestId('roll-cc-btn')).not.toBeInTheDocument()
  expect(screen.getByTestId('open-covered-call-btn')).toBeInTheDocument()
})

describe('terminal phases show no action buttons', () => {
  const TERMINAL_PHASES = [
    'CSP_CLOSED_PROFIT',
    'CSP_CLOSED_LOSS',
    'CC_CLOSED_PROFIT',
    'CC_CLOSED_LOSS',
    'WHEEL_COMPLETE',
    'CSP_EXPIRED',
    'CC_EXPIRED'
  ] as const

  it.each(TERMINAL_PHASES)('phase=%s → no action buttons rendered', (phase) => {
    render(<PositionDetailActions {...BASE_PROPS} phase={phase} />)
    expect(screen.queryByTestId('roll-csp-btn')).not.toBeInTheDocument()
    expect(screen.queryByTestId('roll-cc-btn')).not.toBeInTheDocument()
    expect(screen.queryByTestId('open-covered-call-btn')).not.toBeInTheDocument()
    expect(screen.queryByTestId('record-assignment-btn')).not.toBeInTheDocument()
    expect(screen.queryByTestId('record-expiration-btn')).not.toBeInTheDocument()
    expect(screen.queryByTestId('close-cc-early-btn')).not.toBeInTheDocument()
    expect(screen.queryByTestId('record-call-away-btn')).not.toBeInTheDocument()
    expect(screen.queryByTestId('record-cc-expiration-btn')).not.toBeInTheDocument()
  })
})

it('PMCC_OPEN renders only the phase badge', () => {
  render(<PositionDetailActions {...BASE_PROPS} phase="PMCC_OPEN" />)
  expect(screen.getByText('LEAPS + short call open')).toBeInTheDocument()
  expect(screen.queryAllByRole('button')).toHaveLength(0)
  ;[
    'record-call-away-btn',
    'roll-cc-btn',
    'open-covered-call-btn',
    'roll-csp-btn',
    'record-assignment-btn',
    'record-expiration-btn'
  ].forEach((testId) => expect(screen.queryByTestId(testId)).not.toBeInTheDocument())
})

// [US-104] Roll Short Call header action
describe('PMCC roll short call action', () => {
  it('PMCC with an open short call shows "Roll Short Call →" and no wheel buttons', () => {
    render(
      <PositionDetailActions
        {...BASE_PROPS}
        pmccCoverage={ONE_SHORT}
        strategyType="PMCC"
        phase="PMCC_OPEN"
      />
    )
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Roll Short Call →',
      'Close Short Early →',
      'Record Assignment →',
      'Roll LEAPS →'
    ])
    WHEEL_TEST_IDS.forEach((testId) => expect(screen.queryByTestId(testId)).not.toBeInTheDocument())
  })

  it('calls onRollPmccShort when "Roll Short Call →" is clicked', async () => {
    const user = userEvent.setup()
    render(
      <PositionDetailActions
        {...BASE_PROPS}
        pmccCoverage={ONE_SHORT}
        strategyType="PMCC"
        phase="PMCC_OPEN"
      />
    )
    await user.click(screen.getByTestId('roll-pmcc-short-btn'))
    expect(BASE_PROPS.onRollPmccShort).toHaveBeenCalledOnce()
  })

  it('PMCC without an open short call shows no roll button', () => {
    render(<PositionDetailActions {...BASE_PROPS} strategyType="PMCC" phase="PMCC_OPEN" />)
    expect(screen.queryByTestId('roll-pmcc-short-btn')).not.toBeInTheDocument()
    expect(screen.queryAllByRole('button')).toHaveLength(0)
  })

  it('WHEEL in CC_OPEN still shows roll-cc-btn and never roll-pmcc-short-btn', () => {
    render(
      <PositionDetailActions
        {...BASE_PROPS}
        pmccCoverage={ONE_SHORT}
        strategyType="WHEEL"
        phase="CC_OPEN"
      />
    )
    expect(screen.getByTestId('roll-cc-btn')).toBeInTheDocument()
    expect(screen.queryByTestId('roll-pmcc-short-btn')).not.toBeInTheDocument()
  })
})

// [US-105] Roll LEAPS header action
describe('PMCC roll LEAPS action', () => {
  it('PMCC with open LEAPS and short call shows both roll buttons, short first, and no wheel buttons', () => {
    render(
      <PositionDetailActions
        {...BASE_PROPS}
        pmccCoverage={ONE_SHORT}
        strategyType="PMCC"
        phase="PMCC_OPEN"
      />
    )
    expect(screen.getAllByRole('button').map((b) => b.dataset.testid)).toEqual([
      'roll-pmcc-short-btn',
      'close-pmcc-short-early-btn',
      'record-pmcc-assignment-btn',
      'roll-pmcc-leaps-btn'
    ])
    expect(screen.getByTestId('roll-pmcc-leaps-btn')).toHaveTextContent('Roll LEAPS →')
    WHEEL_TEST_IDS.forEach((testId) => expect(screen.queryByTestId(testId)).not.toBeInTheDocument())
  })

  it('PMCC with open LEAPS and no short call shows "Sell Short Call →", "Roll LEAPS →" then "Close Position →"', () => {
    render(
      <PositionDetailActions
        {...BASE_PROPS}
        strategyType="PMCC"
        phase="PMCC_OPEN"
        pmccCoverage={LEAPS_ONLY}
      />
    )
    expect(screen.getAllByRole('button').map((b) => b.dataset.testid)).toEqual([
      'sell-pmcc-short-btn',
      'roll-pmcc-leaps-btn',
      'close-pmcc-btn'
    ])
  })

  it('calls onRollPmccLeaps when "Roll LEAPS →" is clicked', async () => {
    const user = userEvent.setup()
    render(
      <PositionDetailActions
        {...BASE_PROPS}
        pmccCoverage={LEAPS_ONLY}
        strategyType="PMCC"
        phase="PMCC_OPEN"
      />
    )
    await user.click(screen.getByTestId('roll-pmcc-leaps-btn'))
    expect(BASE_PROPS.onRollPmccLeaps).toHaveBeenCalledOnce()
  })

  it('PMCC without open LEAPS shows no roll buttons', () => {
    render(<PositionDetailActions {...BASE_PROPS} strategyType="PMCC" phase="PMCC_OPEN" />)
    expect(screen.queryByTestId('roll-pmcc-leaps-btn')).not.toBeInTheDocument()
    expect(screen.queryByTestId('roll-pmcc-short-btn')).not.toBeInTheDocument()
    expect(screen.queryAllByRole('button')).toHaveLength(0)
  })

  it('WHEEL in CC_OPEN shows roll-cc-btn and neither PMCC roll button', () => {
    render(
      <PositionDetailActions
        {...BASE_PROPS}
        pmccCoverage={ONE_SHORT}
        strategyType="WHEEL"
        phase="CC_OPEN"
      />
    )
    expect(screen.getByTestId('roll-cc-btn')).toBeInTheDocument()
    expect(screen.queryByTestId('roll-pmcc-short-btn')).not.toBeInTheDocument()
    expect(screen.queryByTestId('roll-pmcc-leaps-btn')).not.toBeInTheDocument()
  })
})

// [US-115] Sell the next short call against an open LEAPS
describe('PMCC sell short call action and coverage badge', () => {
  it('LEAPS-only PMCC reads "LEAPS open · no short call" and offers "Sell Short Call →"', () => {
    render(
      <PositionDetailActions
        {...BASE_PROPS}
        strategyType="PMCC"
        phase="PMCC_OPEN"
        pmccCoverage={LEAPS_ONLY}
      />
    )
    expect(screen.getByText('LEAPS open · no short call')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sell Short Call →' })).toHaveAttribute(
      'data-testid',
      'sell-pmcc-short-btn'
    )
    expect(screen.getByRole('button', { name: 'Roll LEAPS →' })).toBeInTheDocument()
    expect(screen.queryByTestId('roll-pmcc-short-btn')).not.toBeInTheDocument()
  })

  it('calls onSellPmccShort when "Sell Short Call →" is clicked', async () => {
    const user = userEvent.setup()
    render(
      <PositionDetailActions
        {...BASE_PROPS}
        strategyType="PMCC"
        phase="PMCC_OPEN"
        pmccCoverage={LEAPS_ONLY}
      />
    )
    await user.click(screen.getByRole('button', { name: 'Sell Short Call →' }))
    expect(BASE_PROPS.onSellPmccShort).toHaveBeenCalledOnce()
    expect(BASE_PROPS.onRollPmccLeaps).not.toHaveBeenCalled()
  })

  it('PMCC with an open short reads "LEAPS + short call open" and offers no sell', () => {
    render(
      <PositionDetailActions
        {...BASE_PROPS}
        strategyType="PMCC"
        phase="PMCC_OPEN"
        pmccCoverage={ONE_SHORT}
      />
    )
    expect(screen.getByText('LEAPS + short call open')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Roll Short Call →' })).toBeInTheDocument()
    expect(screen.queryByTestId('sell-pmcc-short-btn')).not.toBeInTheDocument()
  })

  it('PMCC with a 1-contract short against 3 LEAPS contracts states 1 of 3 covered', () => {
    render(
      <PositionDetailActions
        {...BASE_PROPS}
        strategyType="PMCC"
        phase="PMCC_OPEN"
        pmccCoverage={{ leapsContracts: 3, shortContracts: [1] }}
      />
    )
    expect(screen.getByText('LEAPS + short call open · 1 of 3 covered')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Roll Short Call →' })).toBeInTheDocument()
    expect(screen.queryByTestId('sell-pmcc-short-btn')).not.toBeInTheDocument()
  })

  // A closed PMCC keeps `pmccOpenLegs` set [US-120].
  it('closed PMCC with its legs still set offers no sell and reads its phase label', () => {
    render(
      <PositionDetailActions
        {...BASE_PROPS}
        strategyType="PMCC"
        phase="PMCC_CLOSED"
        pmccCoverage={LEAPS_ONLY}
      />
    )
    expect(screen.getByText('PMCC Closed')).toBeInTheDocument()
    expect(screen.queryByText('LEAPS open · no short call')).not.toBeInTheDocument()
    expect(screen.queryByTestId('sell-pmcc-short-btn')).not.toBeInTheDocument()
  })

  it('PMCC with no open LEAPS offers no sell', () => {
    render(
      <PositionDetailActions
        {...BASE_PROPS}
        strategyType="PMCC"
        phase="PMCC_OPEN"
        pmccCoverage={null}
      />
    )
    expect(screen.getByText('LEAPS + short call open')).toBeInTheDocument()
    expect(screen.queryByTestId('sell-pmcc-short-btn')).not.toBeInTheDocument()
  })

  it('HOLDING_SHARES wheel offers "Open Covered Call →", no sell, and its phase label', () => {
    render(<PositionDetailActions {...BASE_PROPS} phase="HOLDING_SHARES" />)
    expect(screen.getByText('Holding Shares')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open Covered Call →' })).toBeInTheDocument()
    expect(screen.queryByTestId('sell-pmcc-short-btn')).not.toBeInTheDocument()
  })
})

// [US-119] Retire the open short call: buy it back early, or record its expiration once passed
describe('PMCC retire short call actions', () => {
  const PMCC_RETIRE_TEST_IDS = ['close-pmcc-short-early-btn', 'record-pmcc-expiration-btn']

  it('an open short past its expiration offers Record Expiration first, and keeps Roll and Close Short Early', () => {
    render(
      <PositionDetailActions
        {...BASE_PROPS}
        strategyType="PMCC"
        phase="PMCC_OPEN"
        pmccCoverage={ONE_SHORT}
        pmccShortExpired
      />
    )
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Record Expiration →',
      'Roll Short Call →',
      'Close Short Early →',
      'Record Assignment →',
      'Roll LEAPS →'
    ])
    expect(screen.getByRole('button', { name: 'Record Expiration →' })).toHaveAttribute(
      'data-testid',
      'record-pmcc-expiration-btn'
    )
    expect(screen.getByRole('button', { name: 'Close Short Early →' })).toHaveAttribute(
      'data-testid',
      'close-pmcc-short-early-btn'
    )
    expect(screen.queryByTestId('sell-pmcc-short-btn')).not.toBeInTheDocument()
  })

  it('an open short not yet past its expiration offers Close Short Early and no Record Expiration', () => {
    render(
      <PositionDetailActions
        {...BASE_PROPS}
        strategyType="PMCC"
        phase="PMCC_OPEN"
        pmccCoverage={ONE_SHORT}
      />
    )
    expect(screen.getByRole('button', { name: 'Close Short Early →' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Record Expiration →' })).not.toBeInTheDocument()
  })

  it('calls onClosePmccShortEarly when "Close Short Early →" is clicked', async () => {
    const user = userEvent.setup()
    render(
      <PositionDetailActions
        {...BASE_PROPS}
        strategyType="PMCC"
        phase="PMCC_OPEN"
        pmccCoverage={ONE_SHORT}
        pmccShortExpired
      />
    )
    await user.click(screen.getByRole('button', { name: 'Close Short Early →' }))
    expect(BASE_PROPS.onClosePmccShortEarly).toHaveBeenCalledOnce()
    expect(BASE_PROPS.onRecordPmccExpiration).not.toHaveBeenCalled()
  })

  it('calls onRecordPmccExpiration when "Record Expiration →" is clicked', async () => {
    const user = userEvent.setup()
    render(
      <PositionDetailActions
        {...BASE_PROPS}
        strategyType="PMCC"
        phase="PMCC_OPEN"
        pmccCoverage={ONE_SHORT}
        pmccShortExpired
      />
    )
    await user.click(screen.getByRole('button', { name: 'Record Expiration →' }))
    expect(BASE_PROPS.onRecordPmccExpiration).toHaveBeenCalledOnce()
    expect(BASE_PROPS.onRecordExpiration).not.toHaveBeenCalled()
    expect(BASE_PROPS.onClosePmccShortEarly).not.toHaveBeenCalled()
  })

  // A closed PMCC, as above: its last short still set, nothing left to retire.
  it('closed PMCC with its short still set offers neither retire action', () => {
    render(
      <PositionDetailActions
        {...BASE_PROPS}
        strategyType="PMCC"
        phase="PMCC_CLOSED"
        pmccCoverage={ONE_SHORT}
        pmccShortExpired
      />
    )
    expect(screen.getByText('PMCC Closed')).toBeInTheDocument()
    PMCC_RETIRE_TEST_IDS.forEach((testId) =>
      expect(screen.queryByTestId(testId)).not.toBeInTheDocument()
    )
  })

  it('WHEEL in CC_OPEN keeps its own close-early and expiration buttons and no PMCC retire action', () => {
    render(
      <PositionDetailActions
        {...BASE_PROPS}
        strategyType="WHEEL"
        phase="CC_OPEN"
        pmccCoverage={ONE_SHORT}
        ccExpired
        pmccShortExpired
      />
    )
    expect(screen.getByTestId('close-cc-early-btn')).toHaveTextContent('Close CC Early →')
    expect(screen.getByTestId('record-cc-expiration-btn')).toHaveTextContent('Record Expiration →')
    PMCC_RETIRE_TEST_IDS.forEach((testId) =>
      expect(screen.queryByTestId(testId)).not.toBeInTheDocument()
    )
  })
})

// [US-120] Close the PMCC by selling the LEAPS: offered only while the LEAPS is held alone
describe('PMCC close position action', () => {
  it('a LEAPS-only open PMCC offers "Close Position →" beside Roll LEAPS, and no Roll Short Call', () => {
    render(
      <PositionDetailActions
        {...BASE_PROPS}
        strategyType="PMCC"
        phase="PMCC_OPEN"
        pmccCoverage={LEAPS_ONLY}
      />
    )
    expect(screen.getByRole('button', { name: 'Close Position →' })).toHaveAttribute(
      'data-testid',
      'close-pmcc-btn'
    )
    expect(screen.getByTestId('roll-pmcc-leaps-btn')).toBeInTheDocument()
    expect(screen.queryByTestId('roll-pmcc-short-btn')).not.toBeInTheDocument()
    expect(screen.getByText('LEAPS open · no short call')).toBeInTheDocument()
    expect(screen.queryByText('LEAPS + short call open')).not.toBeInTheDocument()
  })

  it('calls onClosePmcc, and no other handler, when "Close Position →" is clicked', async () => {
    const user = userEvent.setup()
    render(
      <PositionDetailActions
        {...BASE_PROPS}
        strategyType="PMCC"
        phase="PMCC_OPEN"
        pmccCoverage={LEAPS_ONLY}
      />
    )
    await user.click(screen.getByTestId('close-pmcc-btn'))
    expect(BASE_PROPS.onClosePmcc).toHaveBeenCalledOnce()
    expect(BASE_PROPS.onRollPmccLeaps).not.toHaveBeenCalled()
    expect(BASE_PROPS.onSellPmccShort).not.toHaveBeenCalled()
  })

  it.each([
    ['a 1-contract short on 1 LEAPS contract', ONE_SHORT],
    ['a 1-contract short on 3 LEAPS contracts', { leapsContracts: 3, shortContracts: [1] }]
  ])('an open PMCC with %s offers no close; Roll Short Call is offered', (_case, coverage) => {
    render(
      <PositionDetailActions
        {...BASE_PROPS}
        strategyType="PMCC"
        phase="PMCC_OPEN"
        pmccCoverage={coverage}
      />
    )
    expect(screen.getByTestId('roll-pmcc-short-btn')).toBeInTheDocument()
    expect(screen.queryByTestId('close-pmcc-btn')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Close Position →' })).not.toBeInTheDocument()
  })

  it('an open PMCC with no open LEAPS offers no close', () => {
    render(
      <PositionDetailActions
        {...BASE_PROPS}
        strategyType="PMCC"
        phase="PMCC_OPEN"
        pmccCoverage={null}
      />
    )
    expect(screen.queryByTestId('close-pmcc-btn')).not.toBeInTheDocument()
  })

  it.each([
    ['its LEAPS still set', LEAPS_ONLY, false],
    ['its last short still set and past expiration', ONE_SHORT, true]
  ])(
    'a closed PMCC with %s shows no button at all, only the PMCC Closed badge',
    (_case, coverage, pmccShortExpired) => {
      render(
        <PositionDetailActions
          {...BASE_PROPS}
          strategyType="PMCC"
          phase="PMCC_CLOSED"
          pmccCoverage={coverage}
          pmccShortExpired={pmccShortExpired}
        />
      )
      expect(screen.getByText('PMCC Closed')).toBeInTheDocument()
      expect(screen.queryAllByRole('button')).toHaveLength(0)
    }
  )

  // The open control for the closed case above: the same legs on an open PMCC show buttons.
  it('the same LEAPS on an open PMCC shows buttons', () => {
    render(
      <PositionDetailActions
        {...BASE_PROPS}
        strategyType="PMCC"
        phase="PMCC_OPEN"
        pmccCoverage={LEAPS_ONLY}
      />
    )
    expect(screen.queryAllByRole('button')).toHaveLength(3)
  })

  it.each([
    ['CSP_OPEN', ['roll-csp-btn', 'record-assignment-btn', 'record-expiration-btn']],
    ['HOLDING_SHARES', ['open-covered-call-btn']],
    ['CC_OPEN', ['roll-cc-btn', 'close-cc-early-btn', 'record-call-away-btn']],
    ['WHEEL_COMPLETE', []]
  ] as const)('a WHEEL in %s offers no close and keeps its own buttons', (phase, testIds) => {
    render(
      <PositionDetailActions
        {...BASE_PROPS}
        strategyType="WHEEL"
        phase={phase}
        pmccCoverage={LEAPS_ONLY}
      />
    )
    expect(screen.queryByTestId('close-pmcc-btn')).not.toBeInTheDocument()
    expect(screen.queryAllByRole('button').map((b) => b.dataset.testid)).toEqual(testIds)
  })
})

// [US-111] Record the assignment of the open short call: offered whenever a short call is open
describe('PMCC record assignment action', () => {
  it('an open short offers "Record Assignment →" right after "Close Short Early →"', () => {
    render(
      <PositionDetailActions
        {...BASE_PROPS}
        strategyType="PMCC"
        phase="PMCC_OPEN"
        pmccCoverage={ONE_SHORT}
      />
    )
    expect(screen.getByRole('button', { name: 'Record Assignment →' })).toHaveAttribute(
      'data-testid',
      'record-pmcc-assignment-btn'
    )
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Roll Short Call →',
      'Close Short Early →',
      'Record Assignment →',
      'Roll LEAPS →'
    ])
  })

  it('an expired, unrecorded short offers it beside "Record Expiration →"', () => {
    render(
      <PositionDetailActions
        {...BASE_PROPS}
        strategyType="PMCC"
        phase="PMCC_OPEN"
        pmccCoverage={ONE_SHORT}
        pmccShortExpired
      />
    )
    expect(screen.getByTestId('record-pmcc-expiration-btn')).toHaveTextContent(
      'Record Expiration →'
    )
    expect(screen.getByTestId('record-pmcc-assignment-btn')).toHaveTextContent(
      'Record Assignment →'
    )
  })

  it('calls onRecordPmccAssignment, and no other handler, when it is clicked', async () => {
    const user = userEvent.setup()
    render(
      <PositionDetailActions
        {...BASE_PROPS}
        strategyType="PMCC"
        phase="PMCC_OPEN"
        pmccCoverage={ONE_SHORT}
        pmccShortExpired
      />
    )
    await user.click(screen.getByTestId('record-pmcc-assignment-btn'))
    expect(BASE_PROPS.onRecordPmccAssignment).toHaveBeenCalledOnce()
    expect(BASE_PROPS.onRecordAssignment).not.toHaveBeenCalled()
    expect(BASE_PROPS.onRecordPmccExpiration).not.toHaveBeenCalled()
    expect(BASE_PROPS.onClosePmccShortEarly).not.toHaveBeenCalled()
  })

  it.each([
    ['a LEAPS-only open PMCC', 'PMCC_OPEN', LEAPS_ONLY],
    ['an open PMCC with no open LEAPS', 'PMCC_OPEN', null],
    ['a closed PMCC with its last short still set', 'PMCC_CLOSED', ONE_SHORT]
  ] as const)('%s offers no "Record Assignment →"', (_case, phase, coverage) => {
    render(
      <PositionDetailActions
        {...BASE_PROPS}
        strategyType="PMCC"
        phase={phase}
        pmccCoverage={coverage}
        pmccShortExpired
      />
    )
    expect(screen.queryByTestId('record-pmcc-assignment-btn')).not.toBeInTheDocument()
  })

  it.each(['CSP_OPEN', 'HOLDING_SHARES', 'CC_OPEN', 'WHEEL_COMPLETE'] as const)(
    'a WHEEL in %s offers no PMCC assignment',
    (phase) => {
      render(
        <PositionDetailActions
          {...BASE_PROPS}
          strategyType="WHEEL"
          phase={phase}
          pmccCoverage={ONE_SHORT}
          ccExpired
          pmccShortExpired
        />
      )
      expect(screen.queryByTestId('record-pmcc-assignment-btn')).not.toBeInTheDocument()
    }
  )

  it("the wheel's CSP_OPEN keeps its own record-assignment-btn, wired to onRecordAssignment", async () => {
    const user = userEvent.setup()
    render(<PositionDetailActions {...BASE_PROPS} phase="CSP_OPEN" />)
    const button = screen.getByTestId('record-assignment-btn')
    expect(button).toHaveTextContent('Record Assignment →')
    await user.click(button)
    expect(BASE_PROPS.onRecordAssignment).toHaveBeenCalledOnce()
    expect(BASE_PROPS.onRecordPmccAssignment).not.toHaveBeenCalled()
  })
})
