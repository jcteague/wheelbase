import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi } from 'vitest'
import { apiError } from '../api/error'
import type { RollCcResponse } from '../api/positions'
import { useRollCc } from '../hooks/useRollCc'
import { RollCcSheet } from './RollCcSheet'
import { legRecord, snapshotRecord } from '../test-fixtures/position-records'

vi.mock('../hooks/useRollCc')
vi.mock('@/components/ui/date-picker', () => ({
  DatePicker: ({
    id,
    value,
    onChange,
    'aria-label': ariaLabel,
    'aria-describedby': ariaDescribedBy,
    'data-testid': dataTestId
  }: {
    id?: string
    value?: string
    onChange: (value: string) => void
    'aria-label'?: string
    'aria-describedby'?: string
    'data-testid'?: string
  }) => (
    <input
      id={id}
      aria-label={ariaLabel}
      aria-describedby={ariaDescribedBy}
      data-testid={dataTestId}
      value={value ?? ''}
      onChange={(event) => onChange(event.target.value)}
    />
  )
}))

const mockMutate = vi.fn()
const mockUseRollCc = vi.mocked(useRollCc)

const DEFAULT_PROPS = {
  open: true,
  positionId: 'pos-cc-1',
  ticker: 'NVDA',
  strike: '190.0000',
  expiration: '2026-04-18',
  contracts: 1,
  premiumPerContract: '4.5000',
  basisPerShare: '176.5000',
  totalPremiumCollected: '450.0000',
  ccOpenFillDate: '2026-03-20',
  today: '2026-04-13',
  onClose: vi.fn()
}

const SUCCESS_RESPONSE: RollCcResponse = {
  position: { id: 'pos-cc-1', ticker: 'NVDA', phase: 'CC_OPEN', status: 'ACTIVE' },
  rollFromLeg: legRecord({
    id: 'leg-from-1',
    legRole: 'ROLL_FROM',
    action: 'BUY',
    instrumentType: 'CALL',
    strike: '190.0000',
    expiration: '2026-04-18',
    contracts: 1,
    premiumPerContract: '1.2000',
    fillDate: '2026-04-13'
  }),
  rollToLeg: legRecord({
    id: 'leg-to-1',
    legRole: 'ROLL_TO',
    action: 'SELL',
    instrumentType: 'CALL',
    strike: '195.0000',
    expiration: '2026-05-16',
    contracts: 1,
    premiumPerContract: '2.8000',
    fillDate: '2026-04-13'
  }),
  rollChainId: 'chain-uuid-abcd',
  costBasisSnapshot: snapshotRecord({
    id: 'snap-1',
    positionId: 'pos-cc-1',
    basisPerShare: '174.9000',
    totalPremiumCollected: '610.0000',
    finalPnl: null,
    snapshotAt: '2026-04-13T00:00:00.000Z',
    createdAt: '2026-04-13T00:00:00.000Z'
  })
}

beforeEach(() => {
  mockMutate.mockReset()
  DEFAULT_PROPS.onClose.mockReset()
  mockUseRollCc.mockReturnValue({
    mutate: mockMutate,
    isPending: false,
    isSuccess: false,
    isError: false,
    data: undefined,
    error: null
  } as unknown as ReturnType<typeof useRollCc>)
})

it('renders nothing when open=false', () => {
  render(<RollCcSheet {...DEFAULT_PROPS} open={false} />)
  expect(screen.queryByText('Roll Covered Call')).not.toBeInTheDocument()
})

it('renders RollCcForm when open=true', () => {
  render(<RollCcSheet {...DEFAULT_PROPS} />)
  expect(screen.getByText('Roll Covered Call')).toBeInTheDocument()
})

it('schema validation — rejects empty new expiration', async () => {
  const user = userEvent.setup()
  render(<RollCcSheet {...DEFAULT_PROPS} />)

  const costInput = screen.getByLabelText(/cost to close/i)
  await user.clear(costInput)
  await user.type(costInput, '1.20')

  const premiumInput = screen.getByLabelText('Premium / Share')
  await user.clear(premiumInput)
  await user.type(premiumInput, '2.80')

  await user.click(screen.getByRole('button', { name: /confirm roll/i }))

  await waitFor(() => {
    expect(screen.getByText(/new expiration is required/i)).toBeInTheDocument()
  })
})

it('schema validation — rejects new expiration before current expiration', async () => {
  const user = userEvent.setup()
  render(<RollCcSheet {...DEFAULT_PROPS} />)

  const costInput = screen.getByLabelText(/cost to close/i)
  await user.clear(costInput)
  await user.type(costInput, '1.20')

  const premiumInput = screen.getByLabelText('Premium / Share')
  await user.clear(premiumInput)
  await user.type(premiumInput, '2.80')

  const expInput = screen.getByLabelText(/new expiration/i)
  await user.clear(expInput)
  await user.type(expInput, '2026-04-11')

  await user.click(screen.getByRole('button', { name: /confirm roll/i }))

  await waitFor(() => {
    expect(screen.getByText(/on or after/i)).toBeInTheDocument()
  })
})

it('schema validation — rejects zero cost to close', async () => {
  const user = userEvent.setup()
  render(<RollCcSheet {...DEFAULT_PROPS} />)

  await user.click(screen.getByRole('button', { name: /confirm roll/i }))

  await waitFor(() => {
    expect(screen.getByText(/cost to close must be greater than zero/i)).toBeInTheDocument()
  })
})

it('schema validation — rejects zero new premium', async () => {
  const user = userEvent.setup()
  render(<RollCcSheet {...DEFAULT_PROPS} />)

  const costInput = screen.getByLabelText(/cost to close/i)
  await user.clear(costInput)
  await user.type(costInput, '1.20')

  await user.click(screen.getByRole('button', { name: /confirm roll/i }))

  await waitFor(() => {
    expect(screen.getByText(/new premium must be greater than zero/i)).toBeInTheDocument()
  })
})

it('transitions to RollCcSuccess when mutation resolves', async () => {
  let capturedOnSuccess: ((data: RollCcResponse) => void) | undefined

  mockUseRollCc.mockImplementation(
    ({ onSuccess }: { onSuccess?: (data: RollCcResponse) => void } = {}) => {
      capturedOnSuccess = onSuccess
      return {
        mutate: mockMutate,
        isPending: false,
        isSuccess: false,
        isError: false,
        data: undefined,
        error: null
      } as unknown as ReturnType<typeof useRollCc>
    }
  )

  render(<RollCcSheet {...DEFAULT_PROPS} />)
  await act(async () => {
    capturedOnSuccess?.(SUCCESS_RESPONSE)
  })

  expect(screen.getByText(/CC Rolled Successfully/)).toBeInTheDocument()
})

it('success screen shows pre-roll basis even when basisPerShare prop updates after mutation', async () => {
  let capturedOnSuccess: ((data: RollCcResponse) => void) | undefined
  const user = userEvent.setup()

  mockUseRollCc.mockImplementation(
    ({ onSuccess }: { onSuccess?: (data: RollCcResponse) => void } = {}) => {
      capturedOnSuccess = onSuccess
      return {
        mutate: mockMutate,
        isPending: false,
        isSuccess: false,
        isError: false,
        data: undefined,
        error: null
      } as unknown as ReturnType<typeof useRollCc>
    }
  )

  const { rerender } = render(<RollCcSheet {...DEFAULT_PROPS} basisPerShare="176.5000" />)

  // fill required fields and submit to capture prevBasis
  await user.type(screen.getByLabelText(/cost to close/i), '1.20')
  await user.type(screen.getByLabelText('Premium / Share'), '2.80')
  await user.type(screen.getByLabelText(/new expiration/i), '2026-05-16')
  await user.click(screen.getByRole('button', { name: /confirm roll/i }))

  // simulate props updating (React Query refetch) before success renders
  await act(async () => {
    capturedOnSuccess?.(SUCCESS_RESPONSE)
    rerender(<RollCcSheet {...DEFAULT_PROPS} basisPerShare="174.9000" />)
  })

  // prevBasis should be the value at submit time (176.5000), not the updated prop (174.9000)
  expect(screen.getByText(/\$176\.50.*\$174\.90/)).toBeInTheDocument()
})

// [US-127] The AAPL call: $182.00 · 2027-04-16, sold 2027-03-22; today is 2027-04-19.
describe('[US-127] fill date', () => {
  const AAPL_PROPS = {
    ...DEFAULT_PROPS,
    ticker: 'AAPL',
    strike: '182.0000',
    expiration: '2027-04-16',
    ccOpenFillDate: '2027-03-22',
    today: '2027-04-19'
  }
  const BEFORE_SALE = 'Fill date cannot be before the call being rolled was sold (2027-03-22)'
  const AFTER_EXPIRY = 'Fill date cannot be after the call being rolled expired (2027-04-16)'

  async function pickFillDate(
    user: ReturnType<typeof userEvent.setup>,
    day: string
  ): Promise<void> {
    const input = screen.getByLabelText('Fill Date')
    await user.clear(input)
    await user.type(input, day)
  }

  /** Every field but the fill date: the $185.00 · 2027-05-21 call, $1.00 to close, $2.80 new. */
  async function fillValidRoll(user: ReturnType<typeof userEvent.setup>): Promise<void> {
    await user.clear(screen.getByLabelText('New Strike'))
    await user.type(screen.getByLabelText('New Strike'), '185')
    await user.type(screen.getByLabelText('New Expiration'), '2027-05-21')
    await user.type(screen.getByLabelText('Cost to Close'), '1.00')
    await user.type(screen.getByLabelText('Premium / Share'), '2.80')
  }

  const confirmRoll = (): HTMLElement => screen.getByRole('button', { name: 'Confirm Roll' })

  it('shows the before-sale message as the date is picked and disables Confirm Roll', async () => {
    const user = userEvent.setup()
    render(<RollCcSheet {...AAPL_PROPS} />)

    await pickFillDate(user, '2027-03-19')

    await waitFor(() =>
      expect(screen.getByLabelText('Fill Date')).toHaveAccessibleDescription(BEFORE_SALE)
    )
    expect(confirmRoll()).toBeDisabled()
  })

  it('clears the message and enables Confirm Roll once the sale date is picked', async () => {
    const user = userEvent.setup()
    render(<RollCcSheet {...AAPL_PROPS} />)
    await pickFillDate(user, '2027-03-19')
    expect(await screen.findByText(BEFORE_SALE)).toBeInTheDocument()

    await pickFillDate(user, '2027-03-22')

    await waitFor(() => expect(screen.queryByText(BEFORE_SALE)).not.toBeInTheDocument())
    expect(confirmRoll()).toBeEnabled()
  })

  it('shows the after-expiry message for a date after the call expired', async () => {
    const user = userEvent.setup()
    render(<RollCcSheet {...AAPL_PROPS} />)

    await pickFillDate(user, '2027-04-19')

    expect(await screen.findByText(AFTER_EXPIRY)).toBeInTheDocument()
  })

  it('shows the future message for a date after today', async () => {
    const user = userEvent.setup()
    render(<RollCcSheet {...AAPL_PROPS} today="2027-04-01" />)

    await pickFillDate(user, '2027-04-02')

    expect(await screen.findByText('Fill date cannot be in the future')).toBeInTheDocument()
  })

  it('opens on an expired call with the blank fill date already refused and Confirm Roll disabled', () => {
    render(<RollCcSheet {...AAPL_PROPS} />)

    expect(screen.getByLabelText('Fill Date')).toHaveAccessibleDescription(AFTER_EXPIRY)
    expect(confirmRoll()).toBeDisabled()
  })

  it('opens with Confirm Roll enabled when today is inside the window', () => {
    render(<RollCcSheet {...AAPL_PROPS} today="2027-04-10" />)

    expect(screen.getByLabelText('Fill Date')).not.toHaveAccessibleDescription()
    expect(confirmRoll()).toBeEnabled()
  })

  it('sends a blank fill date as omitted when today is inside the window', async () => {
    const user = userEvent.setup()
    render(<RollCcSheet {...AAPL_PROPS} today="2027-04-10" />)
    await fillValidRoll(user)

    await user.click(confirmRoll())

    await waitFor(() => expect(mockMutate).toHaveBeenCalledTimes(1))
    expect(mockMutate.mock.calls[0][0]).toEqual({
      positionId: 'pos-cc-1',
      costToClosePerContract: 1,
      newPremiumPerContract: 2.8,
      newExpiration: '2027-05-21',
      newStrike: 185,
      fillDate: undefined
    })
  })

  function rejectWith(error: { field: string; code: string; message: string }): void {
    mockMutate.mockImplementation(
      (_payload: unknown, options?: { onError?: (e: ReturnType<typeof apiError>) => void }) =>
        options?.onError?.(apiError(400, { detail: [error] }))
    )
  }

  it('shows a server refusal of the fill date on the Fill Date field', async () => {
    rejectWith({
      field: 'fillDate',
      code: 'cannot_be_future',
      message: 'Fill date cannot be in the future'
    })
    const user = userEvent.setup()
    render(<RollCcSheet {...AAPL_PROPS} today="2027-04-10" />)
    await fillValidRoll(user)

    await user.click(confirmRoll())

    await waitFor(() =>
      expect(screen.getByLabelText('Fill Date')).toHaveAccessibleDescription(
        'Fill date cannot be in the future'
      )
    )
    expect(confirmRoll()).toBeDisabled()
  })

  it('shows a server refusal with no field in an alert', async () => {
    rejectWith({
      field: '__phase__',
      code: 'invalid_phase',
      message: 'No open covered call on this position'
    })
    const user = userEvent.setup()
    render(<RollCcSheet {...AAPL_PROPS} today="2027-04-10" />)
    await fillValidRoll(user)

    await user.click(confirmRoll())

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'No open covered call on this position'
    )
  })
})
