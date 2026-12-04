// [US-120] useClosePmccPosition — the Close Position sheet's mutation: it records the LEAPS sale
// through the closePmcc adapter, refreshes the position, the positions list and the alert queue,
// then hands the result back; a rejection carries the IPC field errors for the form to route.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import { createElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CLOSE_PMCC_ID, XYZ_CLOSE_RESPONSE } from '../test-fixtures/pmcc-close'
import { positionQueryKeys } from './positionQueryKeys'
import { useClosePmccPosition } from './useClosePmccPosition'

const mockClosePmcc = vi.fn<typeof window.api.closePmcc>()

/** AC: the XYZ LEAPS sold at $24.10 on 2027-07-19, no fees. */
const PAYLOAD = {
  positionId: CLOSE_PMCC_ID,
  salePricePerShare: 24.1,
  fillDate: '2027-07-19',
  fees: 0
}

/** The cached queries a recorded close must mark stale. */
const REFRESHED_KEYS = [
  positionQueryKeys.detail(CLOSE_PMCC_ID),
  positionQueryKeys.all,
  ['alerts', 'queue']
] as const

function renderCloseHook(onSuccess = vi.fn()): {
  result: { current: ReturnType<typeof useClosePmccPosition> }
  queryClient: QueryClient
} {
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
  REFRESHED_KEYS.forEach((queryKey) => queryClient.setQueryData(queryKey, []))
  const { result } = renderHook(() => useClosePmccPosition({ onSuccess }), {
    wrapper: ({ children }) => createElement(QueryClientProvider, { client: queryClient }, children)
  })
  return { result, queryClient }
}

const invalidated = (queryClient: QueryClient): boolean[] =>
  REFRESHED_KEYS.map((queryKey) => queryClient.getQueryState(queryKey)?.isInvalidated ?? false)

async function rejectionOf(result: {
  current: ReturnType<typeof useClosePmccPosition>
}): Promise<unknown> {
  let rejection: unknown = 'not rejected'
  await act(async () => {
    rejection = await result.current.mutateAsync(PAYLOAD).catch((error: unknown) => error)
  })
  return rejection
}

beforeEach(() => {
  mockClosePmcc.mockReset()
  Object.assign(window, { api: { ...(window.api ?? {}), closePmcc: mockClosePmcc } })
})

describe('useClosePmccPosition', () => {
  it('records the sale, refreshes the position, the list and the alerts, and hands the result to onSuccess', async () => {
    mockClosePmcc.mockResolvedValue({ ok: true, ...XYZ_CLOSE_RESPONSE })
    const onSuccess = vi.fn()
    const { result, queryClient } = renderCloseHook(onSuccess)

    await act(() => result.current.mutateAsync(PAYLOAD))

    expect(mockClosePmcc).toHaveBeenCalledWith(PAYLOAD)
    expect(invalidated(queryClient)).toEqual([true, true, true])
    expect(onSuccess).toHaveBeenCalledWith(expect.objectContaining(XYZ_CLOSE_RESPONSE))
  })

  it('rejects with the mapped field error and neither refreshes nor calls onSuccess', async () => {
    const refusal = {
      field: 'fillDate',
      code: 'before_short_retired',
      message: 'Fill date cannot be before the last short call was retired (2027-07-16)'
    }
    mockClosePmcc.mockResolvedValue({ ok: false, errors: [refusal] })
    const onSuccess = vi.fn()
    const { result, queryClient } = renderCloseHook(onSuccess)

    expect(await rejectionOf(result)).toEqual({ status: 400, body: { detail: [refusal] } })
    expect(invalidated(queryClient)).toEqual([false, false, false])
    expect(onSuccess).not.toHaveBeenCalled()
  })

  it('rejects a storage failure with its internal_error, for the sheet to show as a save failure', async () => {
    const failure = {
      field: '__root__',
      code: 'internal_error',
      message: 'An unexpected error occurred'
    }
    mockClosePmcc.mockResolvedValue({ ok: false, errors: [failure] })
    const onSuccess = vi.fn()
    const { result, queryClient } = renderCloseHook(onSuccess)

    expect(await rejectionOf(result)).toEqual({ status: 400, body: { detail: [failure] } })
    expect(invalidated(queryClient)).toEqual([false, false, false])
    expect(onSuccess).not.toHaveBeenCalled()
  })
})
