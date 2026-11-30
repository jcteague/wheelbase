// [US-119] useStockClose — the underlying's close on the short call's expiration day, read only
// when the expiration sheet asks; a failed lookup reads as no close.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import { createElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useStockClose } from './useStockClose'

const mockStockClose = vi.fn<typeof window.api.marketData.stockClose>()

function renderStockClose(enabled: boolean): {
  current: ReturnType<typeof useStockClose>
} {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return renderHook(() => useStockClose('XYZ', '2027-07-16', { enabled }), {
    wrapper: ({ children }) => createElement(QueryClientProvider, { client: queryClient }, children)
  }).result
}

beforeEach(() => {
  mockStockClose.mockReset()
  Object.assign(window, {
    api: {
      ...(window.api ?? {}),
      marketData: { ...(window.api?.marketData ?? {}), stockClose: mockStockClose }
    }
  })
})

describe('useStockClose', () => {
  it('reads the close for the ticker on the expiration date', async () => {
    mockStockClose.mockResolvedValue({ ok: true, close: '114.3000' })

    const result = renderStockClose(true)

    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data).toBe('114.3000')
    expect(mockStockClose).toHaveBeenCalledWith({ ticker: 'XYZ', date: '2027-07-16' })
  })

  it('returns null on an ok:false envelope', async () => {
    mockStockClose.mockResolvedValue({
      ok: false,
      errors: [
        { field: '__root__', code: 'internal_error', message: 'An unexpected error occurred' }
      ]
    })

    const result = renderStockClose(true)

    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data).toBeNull()
  })

  it('asks for nothing while disabled', () => {
    const result = renderStockClose(false)

    expect(result.current.fetchStatus).toBe('idle')
    expect(mockStockClose).not.toHaveBeenCalled()
  })
})
