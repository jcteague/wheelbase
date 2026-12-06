// [US-111] useAssignPmccShort — the Record Assignment sheet's mutation: it records the settlement
// through the assignPmccShort adapter, refreshes the position, the positions list and the alert
// queue (the assignment resolves US-106's assignment-risk alert), then hands the result back; a
// rejection reaches the caller with the IPC field errors for the form to route.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import { createElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  XYZ_ASSIGNMENT_CONTEXT,
  XYZ_SELL_AND_COVER_RESPONSE
} from '../test-fixtures/pmcc-assignment'
import { positionQueryKeys } from './positionQueryKeys'
import { useAssignPmccShort } from './useAssignPmccShort'

const mockAssignPmccShort = vi.fn<typeof window.api.assignPmccShort>()

const POSITION_ID = XYZ_ASSIGNMENT_CONTEXT.positionId

/** AC: sell the LEAPS at $37.20 and buy 100 shares at $121.40, settled 2027-08-23, no fees. */
const PAYLOAD = {
  positionId: POSITION_ID,
  settlement: 'SELL_AND_COVER',
  assignmentDate: '2027-08-20',
  settlementDate: '2027-08-23',
  salePricePerShare: 37.2,
  sharePricePerShare: 121.4,
  leapsFees: 0,
  shareFees: 0
} as const

/** The cached queries a recorded assignment must mark stale. */
const REFRESHED_KEYS = [
  positionQueryKeys.detail(POSITION_ID),
  positionQueryKeys.all,
  ['alerts', 'queue']
] as const

function renderAssignHook(onSuccess = vi.fn()): {
  result: { current: ReturnType<typeof useAssignPmccShort> }
  queryClient: QueryClient
} {
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
  REFRESHED_KEYS.forEach((queryKey) => queryClient.setQueryData(queryKey, []))
  const { result } = renderHook(() => useAssignPmccShort({ onSuccess }), {
    wrapper: ({ children }) => createElement(QueryClientProvider, { client: queryClient }, children)
  })
  return { result, queryClient }
}

const invalidated = (queryClient: QueryClient): boolean[] =>
  REFRESHED_KEYS.map((queryKey) => queryClient.getQueryState(queryKey)?.isInvalidated ?? false)

async function rejectionOf(result: {
  current: ReturnType<typeof useAssignPmccShort>
}): Promise<unknown> {
  let rejection: unknown = 'not rejected'
  await act(async () => {
    rejection = await result.current.mutateAsync(PAYLOAD).catch((error: unknown) => error)
  })
  return rejection
}

beforeEach(() => {
  mockAssignPmccShort.mockReset()
  Object.assign(window, { api: { ...(window.api ?? {}), assignPmccShort: mockAssignPmccShort } })
})

describe('useAssignPmccShort', () => {
  it('records the settlement, refreshes the position, the list and the alerts, and hands the result to onSuccess', async () => {
    mockAssignPmccShort.mockResolvedValue({ ok: true, ...XYZ_SELL_AND_COVER_RESPONSE })
    const onSuccess = vi.fn()
    const { result, queryClient } = renderAssignHook(onSuccess)

    await act(() => result.current.mutateAsync(PAYLOAD))

    expect(mockAssignPmccShort).toHaveBeenCalledWith(PAYLOAD)
    expect(invalidated(queryClient)).toEqual([true, true, true])
    expect(onSuccess).toHaveBeenCalledWith(expect.objectContaining(XYZ_SELL_AND_COVER_RESPONSE))
  })

  it('hands an ok: false rejection to the caller with its field error, and neither refreshes nor calls onSuccess', async () => {
    const refusal = {
      field: 'salePricePerShare',
      code: 'must_be_positive',
      message: 'LEAPS sale price must be greater than zero'
    }
    mockAssignPmccShort.mockResolvedValue({ ok: false, errors: [refusal] })
    const onSuccess = vi.fn()
    const { result, queryClient } = renderAssignHook(onSuccess)

    expect(await rejectionOf(result)).toEqual({ status: 400, body: { detail: [refusal] } })
    expect(invalidated(queryClient)).toEqual([false, false, false])
    expect(onSuccess).not.toHaveBeenCalled()
  })

  it('hands a storage failure to the caller as its internal_error, for the sheet to show as a save failure', async () => {
    const failure = {
      field: '__root__',
      code: 'internal_error',
      message: 'An unexpected error occurred'
    }
    mockAssignPmccShort.mockResolvedValue({ ok: false, errors: [failure] })
    const onSuccess = vi.fn()
    const { result, queryClient } = renderAssignHook(onSuccess)

    expect(await rejectionOf(result)).toEqual({ status: 400, body: { detail: [failure] } })
    expect(invalidated(queryClient)).toEqual([false, false, false])
    expect(onSuccess).not.toHaveBeenCalled()
  })
})
