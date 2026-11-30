// [US-119] useExpirePmccShort — the Record Expiration sheet's mutation: it records through the
// expirePmccShort adapter, refreshes the position, the positions list and the alert queue, then
// hands the result back.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import { createElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CYCLE_8_EXPIRE_RESPONSE, RETIRE_PMCC_ID } from '../test-fixtures/pmcc-retire'
import { positionQueryKeys } from './positionQueryKeys'
import { useExpirePmccShort } from './useExpirePmccShort'

const mockExpirePmccShort = vi.fn<typeof window.api.expirePmccShort>()

const PAYLOAD = { positionId: RETIRE_PMCC_ID }

/** The cached queries a recorded expiration must mark stale. */
const REFRESHED_KEYS = [
  positionQueryKeys.detail(RETIRE_PMCC_ID),
  positionQueryKeys.all,
  ['alerts', 'queue']
] as const

function renderExpireHook(onSuccess = vi.fn()): {
  result: { current: ReturnType<typeof useExpirePmccShort> }
  queryClient: QueryClient
} {
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
  REFRESHED_KEYS.forEach((queryKey) => queryClient.setQueryData(queryKey, []))
  const { result } = renderHook(() => useExpirePmccShort({ onSuccess }), {
    wrapper: ({ children }) => createElement(QueryClientProvider, { client: queryClient }, children)
  })
  return { result, queryClient }
}

const invalidated = (queryClient: QueryClient): boolean[] =>
  REFRESHED_KEYS.map((queryKey) => queryClient.getQueryState(queryKey)?.isInvalidated ?? false)

beforeEach(() => {
  mockExpirePmccShort.mockReset()
  Object.assign(window, { api: { ...(window.api ?? {}), expirePmccShort: mockExpirePmccShort } })
})

describe('useExpirePmccShort', () => {
  it('records the expiration, refreshes the position, the list and the alerts, and hands the result to onSuccess', async () => {
    mockExpirePmccShort.mockResolvedValue({ ok: true, ...CYCLE_8_EXPIRE_RESPONSE })
    const onSuccess = vi.fn()
    const { result, queryClient } = renderExpireHook(onSuccess)

    await act(() => result.current.mutateAsync(PAYLOAD))

    expect(mockExpirePmccShort).toHaveBeenCalledWith(PAYLOAD)
    expect(invalidated(queryClient)).toEqual([true, true, true])
    expect(onSuccess).toHaveBeenCalledWith(expect.objectContaining(CYCLE_8_EXPIRE_RESPONSE))
  })

  it('rejects with the mapped error and neither refreshes nor calls onSuccess when too early', async () => {
    const refusal = {
      field: 'expiration',
      code: 'too_early',
      message: 'Cannot record expiration until after the expiration date (2027-07-16)'
    }
    mockExpirePmccShort.mockResolvedValue({ ok: false, errors: [refusal] })
    const onSuccess = vi.fn()
    const { result, queryClient } = renderExpireHook(onSuccess)

    let rejection: unknown = 'not rejected'
    await act(async () => {
      rejection = await result.current.mutateAsync(PAYLOAD).catch((error: unknown) => error)
    })

    expect(rejection).toEqual({ status: 400, body: { detail: [refusal] } })
    expect(invalidated(queryClient)).toEqual([false, false, false])
    expect(onSuccess).not.toHaveBeenCalled()
  })
})
