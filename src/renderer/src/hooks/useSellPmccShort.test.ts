// [US-115] useSellPmccShort — the Sell Short Call sheet's mutation: it records through the
// sellPmccShort adapter, refreshes every position query, then hands the result back.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import { createElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SellPmccShortPayload } from '../api/positions'
import { SELL_PMCC_ID, SOLD_RESPONSE } from '../test-fixtures/pmcc-sell-short'
import { positionQueryKeys } from './positionQueryKeys'
import { useSellPmccShort } from './useSellPmccShort'

const mockSellPmccShort = vi.fn<typeof window.api.sellPmccShort>()

const PAYLOAD: SellPmccShortPayload = {
  positionId: SELL_PMCC_ID,
  strike: 118,
  expiration: '2027-08-20',
  contracts: 1,
  fillPrice: 1.95,
  fillDate: '2027-07-23',
  fees: 0
}

function renderSellHook(onSuccess = vi.fn()): {
  result: { current: ReturnType<typeof useSellPmccShort> }
  queryClient: QueryClient
} {
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
  // A cached position query the sale must mark stale.
  queryClient.setQueryData([...positionQueryKeys.all, 'list'], [])
  const { result } = renderHook(() => useSellPmccShort({ onSuccess }), {
    wrapper: ({ children }) => createElement(QueryClientProvider, { client: queryClient }, children)
  })
  return { result, queryClient }
}

beforeEach(() => {
  mockSellPmccShort.mockReset()
  Object.assign(window, { api: { ...(window.api ?? {}), sellPmccShort: mockSellPmccShort } })
})

describe('useSellPmccShort', () => {
  it('records the sale, marks every position query stale and hands the result to onSuccess', async () => {
    mockSellPmccShort.mockResolvedValue({ ok: true, ...SOLD_RESPONSE })
    const onSuccess = vi.fn()
    const { result, queryClient } = renderSellHook(onSuccess)

    await act(() => result.current.mutateAsync(PAYLOAD))

    expect(mockSellPmccShort).toHaveBeenCalledWith(PAYLOAD)
    expect(queryClient.getQueryState([...positionQueryKeys.all, 'list'])?.isInvalidated).toBe(true)
    expect(onSuccess).toHaveBeenCalledWith(expect.objectContaining(SOLD_RESPONSE))
  })

  it('rejects with the mapped error and neither refreshes nor calls onSuccess on a refused sale', async () => {
    const refusal = {
      field: '__phase__',
      code: 'short_call_already_open',
      message: 'This PMCC already has an open short call — roll it instead.'
    }
    mockSellPmccShort.mockResolvedValue({ ok: false, errors: [refusal] })
    const onSuccess = vi.fn()
    const { result, queryClient } = renderSellHook(onSuccess)

    let rejection: unknown = 'not rejected'
    await act(async () => {
      rejection = await result.current.mutateAsync(PAYLOAD).catch((error: unknown) => error)
    })

    expect(rejection).toEqual({ status: 400, body: { detail: [refusal] } })
    expect(queryClient.getQueryState([...positionQueryKeys.all, 'list'])?.isInvalidated).toBe(false)
    expect(onSuccess).not.toHaveBeenCalled()
  })
})
