// [US-119] useClosePmccShortEarly — the Close Short Early sheet's mutation: it records through the
// closePmccShortEarly adapter, refreshes the position, the positions list and the alert queue,
// then hands the result back.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import { createElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CYCLE_5_CLOSE_RESPONSE, RETIRE_PMCC_ID } from '../test-fixtures/pmcc-retire'
import { positionQueryKeys } from './positionQueryKeys'
import { useClosePmccShortEarly } from './useClosePmccShortEarly'

const mockClosePmccShortEarly = vi.fn<typeof window.api.closePmccShortEarly>()

/** AC: bought back at $0.55 on 2027-04-02, no fees. */
const PAYLOAD = {
  positionId: RETIRE_PMCC_ID,
  costToClosePerContract: 0.55,
  fillDate: '2027-04-02',
  fees: 0
}

/** The cached queries a recorded buyback must mark stale. */
const REFRESHED_KEYS = [
  positionQueryKeys.detail(RETIRE_PMCC_ID),
  positionQueryKeys.all,
  ['alerts', 'queue']
] as const

function renderCloseHook(onSuccess = vi.fn()): {
  result: { current: ReturnType<typeof useClosePmccShortEarly> }
  queryClient: QueryClient
} {
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
  REFRESHED_KEYS.forEach((queryKey) => queryClient.setQueryData(queryKey, []))
  const { result } = renderHook(() => useClosePmccShortEarly({ onSuccess }), {
    wrapper: ({ children }) => createElement(QueryClientProvider, { client: queryClient }, children)
  })
  return { result, queryClient }
}

const invalidated = (queryClient: QueryClient): boolean[] =>
  REFRESHED_KEYS.map((queryKey) => queryClient.getQueryState(queryKey)?.isInvalidated ?? false)

beforeEach(() => {
  mockClosePmccShortEarly.mockReset()
  Object.assign(window, {
    api: { ...(window.api ?? {}), closePmccShortEarly: mockClosePmccShortEarly }
  })
})

describe('useClosePmccShortEarly', () => {
  it('records the buyback, refreshes the position, the list and the alerts, and hands the result to onSuccess', async () => {
    mockClosePmccShortEarly.mockResolvedValue({ ok: true, ...CYCLE_5_CLOSE_RESPONSE })
    const onSuccess = vi.fn()
    const { result, queryClient } = renderCloseHook(onSuccess)

    await act(() => result.current.mutateAsync(PAYLOAD))

    expect(mockClosePmccShortEarly).toHaveBeenCalledWith(PAYLOAD)
    expect(invalidated(queryClient)).toEqual([true, true, true])
    expect(onSuccess).toHaveBeenCalledWith(expect.objectContaining(CYCLE_5_CLOSE_RESPONSE))
  })

  it('rejects with the mapped error and neither refreshes nor calls onSuccess on a zero cost', async () => {
    const refusal = {
      field: 'costToClosePerContract',
      code: 'must_be_positive',
      message: 'Cost to close must be greater than zero'
    }
    mockClosePmccShortEarly.mockResolvedValue({ ok: false, errors: [refusal] })
    const onSuccess = vi.fn()
    const { result, queryClient } = renderCloseHook(onSuccess)

    let rejection: unknown = 'not rejected'
    await act(async () => {
      rejection = await result.current.mutateAsync(PAYLOAD).catch((error: unknown) => error)
    })

    expect(rejection).toEqual({ status: 400, body: { detail: [refusal] } })
    expect(invalidated(queryClient)).toEqual([false, false, false])
    expect(onSuccess).not.toHaveBeenCalled()
  })
})
