import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi } from 'vitest'
import type { PmccActionId } from '../../../main/core/pmcc-actions'
import type { WheelPhase } from '../../../main/core/types'
import { PositionDetailActions } from './PositionDetailActions'

/** A handler for every PMCC action, so each button the state offers is rendered. */
const PMCC_HANDLERS = {
  sellShort: vi.fn(),
  recordExpiration: vi.fn(),
  rollShort: vi.fn(),
  closeShortEarly: vi.fn(),
  recordAssignment: vi.fn(),
  rollLeaps: vi.fn(),
  closePosition: vi.fn()
} satisfies Record<PmccActionId, () => void>

const BASE_PROPS = {
  strategyType: 'WHEEL' as const,
  pmccCoverage: null,
  hasCostBasis: true,
  ccExpired: false,
  pmccShort: 'NONE' as const,
  pmccHandlers: PMCC_HANDLERS,
  onOpenCc: vi.fn(),
  onRecordAssignment: vi.fn(),
  onRecordExpiration: vi.fn(),
  onCloseCcEarly: vi.fn(),
  onRecordCallAway: vi.fn(),
  onRecordCcExpiration: vi.fn(),
  onRollCsp: vi.fn(),
  onRollCc: vi.fn()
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
  Object.values(PMCC_HANDLERS).forEach((handler) => handler.mockReset())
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
        pmccShort="OPEN"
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

  it('calls the rollShort handler when "Roll Short Call →" is clicked', async () => {
    const user = userEvent.setup()
    render(
      <PositionDetailActions
        {...BASE_PROPS}
        pmccCoverage={ONE_SHORT}
        pmccShort="OPEN"
        strategyType="PMCC"
        phase="PMCC_OPEN"
      />
    )
    await user.click(screen.getByTestId('roll-pmcc-short-btn'))
    expect(PMCC_HANDLERS.rollShort).toHaveBeenCalledOnce()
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
        pmccShort="OPEN"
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

  it('calls the rollLeaps handler when "Roll LEAPS →" is clicked', async () => {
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
    expect(PMCC_HANDLERS.rollLeaps).toHaveBeenCalledOnce()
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

  it('calls the sellShort handler when "Sell Short Call →" is clicked', async () => {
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
    expect(PMCC_HANDLERS.sellShort).toHaveBeenCalledOnce()
    expect(PMCC_HANDLERS.rollLeaps).not.toHaveBeenCalled()
  })

  it('PMCC with an open short reads "LEAPS + short call open" and offers no sell', () => {
    render(
      <PositionDetailActions
        {...BASE_PROPS}
        strategyType="PMCC"
        phase="PMCC_OPEN"
        pmccCoverage={ONE_SHORT}
        pmccShort="OPEN"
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
        pmccShort="OPEN"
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

  // [US-118] An expired short no longer offers Roll Short Call or Close Short Early.
  it('an open short past its expiration offers Record Expiration first, and no Roll or Close Short Early', () => {
    render(
      <PositionDetailActions
        {...BASE_PROPS}
        strategyType="PMCC"
        phase="PMCC_OPEN"
        pmccCoverage={ONE_SHORT}
        pmccShort="EXPIRED"
      />
    )
    expect(screen.getByRole('button', { name: 'Record Expiration →' })).toHaveAttribute(
      'data-testid',
      'record-pmcc-expiration-btn'
    )
    expect(screen.queryByRole('button', { name: 'Close Short Early →' })).not.toBeInTheDocument()
    expect(screen.queryByTestId('sell-pmcc-short-btn')).not.toBeInTheDocument()
  })

  it('an open short not yet past its expiration offers Close Short Early and no Record Expiration', () => {
    render(
      <PositionDetailActions
        {...BASE_PROPS}
        strategyType="PMCC"
        phase="PMCC_OPEN"
        pmccCoverage={ONE_SHORT}
        pmccShort="OPEN"
      />
    )
    expect(screen.getByRole('button', { name: 'Close Short Early →' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Record Expiration →' })).not.toBeInTheDocument()
  })

  it('calls the closeShortEarly handler when "Close Short Early →" is clicked', async () => {
    const user = userEvent.setup()
    render(
      <PositionDetailActions
        {...BASE_PROPS}
        strategyType="PMCC"
        phase="PMCC_OPEN"
        pmccCoverage={ONE_SHORT}
        pmccShort="OPEN"
      />
    )
    await user.click(screen.getByRole('button', { name: 'Close Short Early →' }))
    expect(PMCC_HANDLERS.closeShortEarly).toHaveBeenCalledOnce()
    expect(PMCC_HANDLERS.recordExpiration).not.toHaveBeenCalled()
  })

  it('calls the recordExpiration handler when "Record Expiration →" is clicked', async () => {
    const user = userEvent.setup()
    render(
      <PositionDetailActions
        {...BASE_PROPS}
        strategyType="PMCC"
        phase="PMCC_OPEN"
        pmccCoverage={ONE_SHORT}
        pmccShort="EXPIRED"
      />
    )
    await user.click(screen.getByRole('button', { name: 'Record Expiration →' }))
    expect(PMCC_HANDLERS.recordExpiration).toHaveBeenCalledOnce()
    expect(BASE_PROPS.onRecordExpiration).not.toHaveBeenCalled()
    expect(PMCC_HANDLERS.closeShortEarly).not.toHaveBeenCalled()
  })

  // A closed PMCC, as above: its last short still set, nothing left to retire.
  it('closed PMCC with its short still set offers neither retire action', () => {
    render(
      <PositionDetailActions
        {...BASE_PROPS}
        strategyType="PMCC"
        phase="PMCC_CLOSED"
        pmccCoverage={ONE_SHORT}
        pmccShort="EXPIRED"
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
        pmccShort="EXPIRED"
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

  it('calls the closePosition handler, and no other, when "Close Position →" is clicked', async () => {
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
    expect(PMCC_HANDLERS.closePosition).toHaveBeenCalledOnce()
    expect(PMCC_HANDLERS.rollLeaps).not.toHaveBeenCalled()
    expect(PMCC_HANDLERS.sellShort).not.toHaveBeenCalled()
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
        pmccShort="OPEN"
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
    ['its LEAPS still set', LEAPS_ONLY, 'NONE'],
    ['its last short still set and past expiration', ONE_SHORT, 'EXPIRED']
  ] as const)(
    'a closed PMCC with %s shows no button at all, only the PMCC Closed badge',
    (_case, coverage, pmccShort) => {
      render(
        <PositionDetailActions
          {...BASE_PROPS}
          strategyType="PMCC"
          phase="PMCC_CLOSED"
          pmccCoverage={coverage}
          pmccShort={pmccShort}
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
        pmccShort="OPEN"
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
        pmccShort="EXPIRED"
      />
    )
    expect(screen.getByTestId('record-pmcc-expiration-btn')).toHaveTextContent(
      'Record Expiration →'
    )
    expect(screen.getByTestId('record-pmcc-assignment-btn')).toHaveTextContent(
      'Record Assignment →'
    )
  })

  it('calls the recordAssignment handler, and no other, when it is clicked', async () => {
    const user = userEvent.setup()
    render(
      <PositionDetailActions
        {...BASE_PROPS}
        strategyType="PMCC"
        phase="PMCC_OPEN"
        pmccCoverage={ONE_SHORT}
        pmccShort="EXPIRED"
      />
    )
    await user.click(screen.getByTestId('record-pmcc-assignment-btn'))
    expect(PMCC_HANDLERS.recordAssignment).toHaveBeenCalledOnce()
    expect(BASE_PROPS.onRecordAssignment).not.toHaveBeenCalled()
    expect(PMCC_HANDLERS.recordExpiration).not.toHaveBeenCalled()
    expect(PMCC_HANDLERS.closeShortEarly).not.toHaveBeenCalled()
  })

  it.each([
    ['a LEAPS-only open PMCC', 'PMCC_OPEN', LEAPS_ONLY, 'NONE'],
    ['an open PMCC with no open LEAPS', 'PMCC_OPEN', null, 'NONE'],
    ['a closed PMCC with its last short still set', 'PMCC_CLOSED', ONE_SHORT, 'EXPIRED']
  ] as const)('%s offers no "Record Assignment →"', (_case, phase, coverage, pmccShort) => {
    render(
      <PositionDetailActions
        {...BASE_PROPS}
        strategyType="PMCC"
        phase={phase}
        pmccCoverage={coverage}
        pmccShort={pmccShort}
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
          pmccShort="EXPIRED"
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
    expect(PMCC_HANDLERS.recordAssignment).not.toHaveBeenCalled()
  })
})

// [US-118] The PMCC header renders `pmccActionsFor`'s actions, in its order, one button per
// action with a handler.
describe('PMCC header actions follow the position state', () => {
  const SHORT_STATES = [
    ['OPEN', ONE_SHORT],
    ['EXPIRED', ONE_SHORT],
    ['NONE', LEAPS_ONLY]
  ] as const

  it.each([
    [
      'OPEN',
      ['Roll Short Call →', 'Close Short Early →', 'Record Assignment →', 'Roll LEAPS →'],
      ONE_SHORT
    ],
    ['EXPIRED', ['Record Expiration →', 'Record Assignment →', 'Roll LEAPS →'], ONE_SHORT],
    ['NONE', ['Sell Short Call →', 'Roll LEAPS →', 'Close Position →'], LEAPS_ONLY]
  ] as const)('short state %s offers %j, in that order', (pmccShort, labels, coverage) => {
    render(
      <PositionDetailActions
        {...BASE_PROPS}
        strategyType="PMCC"
        phase="PMCC_OPEN"
        pmccCoverage={coverage}
        pmccShort={pmccShort}
      />
    )
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(labels)
  })

  it('an expired short offers neither Roll Short Call nor Close Short Early', () => {
    render(
      <PositionDetailActions
        {...BASE_PROPS}
        strategyType="PMCC"
        phase="PMCC_OPEN"
        pmccCoverage={ONE_SHORT}
        pmccShort="EXPIRED"
      />
    )
    expect(screen.getByRole('button', { name: 'Record Expiration →' })).toBeInTheDocument()
    expect(screen.queryByTestId('roll-pmcc-short-btn')).not.toBeInTheDocument()
    expect(screen.queryByTestId('close-pmcc-short-early-btn')).not.toBeInTheDocument()
  })

  it('an action with no handler has no button', () => {
    render(
      <PositionDetailActions
        {...BASE_PROPS}
        strategyType="PMCC"
        phase="PMCC_OPEN"
        pmccCoverage={ONE_SHORT}
        pmccShort="OPEN"
        pmccHandlers={{ rollShort: PMCC_HANDLERS.rollShort, rollLeaps: PMCC_HANDLERS.rollLeaps }}
      />
    )
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Roll Short Call →',
      'Roll LEAPS →'
    ])
  })

  it.each([
    ['PMCC_CLOSED', 'EXPIRED', ONE_SHORT],
    ['PMCC_CLOSED', 'NONE', LEAPS_ONLY],
    ['PMCC_ASSIGNED', 'OPEN', ONE_SHORT]
  ] as const)('phase %s with short state %s shows only the badge', (phase, pmccShort, coverage) => {
    const props = {
      ...BASE_PROPS,
      strategyType: 'PMCC' as const,
      pmccCoverage: coverage,
      pmccShort
    }
    const unlistedPhase: string = phase
    const { rerender } = render(
      <PositionDetailActions {...props} phase={unlistedPhase as WheelPhase} />
    )
    expect(screen.queryAllByRole('button')).toHaveLength(0)

    // Positive control: the same legs and handlers on an open PMCC do render buttons.
    rerender(<PositionDetailActions {...props} phase="PMCC_OPEN" />)
    expect(screen.getAllByRole('button').length).toBeGreaterThan(0)
  })

  it.each(SHORT_STATES)(
    'a PMCC with short state %s never renders a wheel button',
    (pmccShort, coverage) => {
      render(
        <PositionDetailActions
          {...BASE_PROPS}
          strategyType="PMCC"
          phase="PMCC_OPEN"
          pmccCoverage={coverage}
          pmccShort={pmccShort}
          hasCostBasis
          ccExpired
        />
      )
      expect(screen.getByRole('button', { name: 'Roll LEAPS →' })).toBeInTheDocument()
      WHEEL_TEST_IDS.forEach((testId) =>
        expect(screen.queryByTestId(testId)).not.toBeInTheDocument()
      )
    }
  )

  it.each([
    ['sellShort', 'NONE', LEAPS_ONLY, 'Sell Short Call →', 'sell-pmcc-short-btn'],
    ['recordExpiration', 'EXPIRED', ONE_SHORT, 'Record Expiration →', 'record-pmcc-expiration-btn'],
    ['rollShort', 'OPEN', ONE_SHORT, 'Roll Short Call →', 'roll-pmcc-short-btn'],
    ['closeShortEarly', 'OPEN', ONE_SHORT, 'Close Short Early →', 'close-pmcc-short-early-btn'],
    ['recordAssignment', 'EXPIRED', ONE_SHORT, 'Record Assignment →', 'record-pmcc-assignment-btn'],
    ['rollLeaps', 'OPEN', ONE_SHORT, 'Roll LEAPS →', 'roll-pmcc-leaps-btn'],
    ['closePosition', 'NONE', LEAPS_ONLY, 'Close Position →', 'close-pmcc-btn']
  ] as const)(
    '%s keeps its testid and calls only its own handler',
    async (id, pmccShort, coverage, label, testId) => {
      const user = userEvent.setup()
      render(
        <PositionDetailActions
          {...BASE_PROPS}
          strategyType="PMCC"
          phase="PMCC_OPEN"
          pmccCoverage={coverage}
          pmccShort={pmccShort}
        />
      )
      const button = screen.getByRole('button', { name: label })
      expect(button).toHaveAttribute('data-testid', testId)

      await user.click(button)

      Object.entries(PMCC_HANDLERS).forEach(([handlerId, handler]) =>
        expect(handler).toHaveBeenCalledTimes(handlerId === id ? 1 : 0)
      )
    }
  )
})
