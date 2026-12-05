// [US-111] useLeapsSnapshot — the held LEAPS' quote, extracted from US-120's Close Position sheet
// for the Record Assignment sheet too: the usable snapshot for the LEAPS' OCC symbol, or null
// when there is none to read.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import { createElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { XYZ_ASSIGNMENT_LEAPS_SNAPSHOT } from '../test-fixtures/pmcc-assignment'
import { useLeapsSnapshot } from './useLeapsSnapshot'

const mockGetOptionSnapshots = vi.fn<typeof window.api.getOptionSnapshots>()

/** The $85.00 · 2028-01-21 XYZ LEAPS and its OCC symbol. */
const XYZ_LEAPS = { strike: '85.0000', expiration: '2028-01-21' }
const XYZ_LEAPS_OCC = 'XYZ280121C00085000'

beforeEach(() => {
  mockGetOptionSnapshots.mockReset()
  Object.assign(window, {
    api: { ...(window.api ?? {}), getOptionSnapshots: mockGetOptionSnapshots }
  })
})

type Rendered = {
  result: { current: ReturnType<typeof useLeapsSnapshot> }
  /** Resolves once the quote request has settled. */
  settled: () => Promise<void>
}

function renderSnapshotHook(leaps: { strike: string; expiration: string } = XYZ_LEAPS): Rendered {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const { result } = renderHook(() => useLeapsSnapshot('XYZ', leaps), {
    wrapper: ({ children }) => createElement(QueryClientProvider, { client: queryClient }, children)
  })
  const settled = (): Promise<void> =>
    waitFor(() => {
      expect(mockGetOptionSnapshots).toHaveBeenCalledTimes(1)
      expect(queryClient.isFetching()).toBe(0)
    })
  return { result, settled }
}

describe('useLeapsSnapshot', () => {
  it("asks for the LEAPS' OCC symbol and returns its snapshot", async () => {
    mockGetOptionSnapshots.mockResolvedValue({
      ok: true,
      snapshots: { [XYZ_LEAPS_OCC]: XYZ_ASSIGNMENT_LEAPS_SNAPSHOT },
      unavailable: false
    })
    const { result } = renderSnapshotHook()

    await waitFor(() => expect(result.current).toEqual(XYZ_ASSIGNMENT_LEAPS_SNAPSHOT))
    expect(mockGetOptionSnapshots).toHaveBeenCalledWith({ symbols: [XYZ_LEAPS_OCC] })
  })

  it('is null while the quote is loading', () => {
    mockGetOptionSnapshots.mockReturnValue(new Promise(() => {}))
    const { result } = renderSnapshotHook()

    expect(mockGetOptionSnapshots).toHaveBeenCalledTimes(1)
    expect(result.current).toBeNull()
  })

  it('is null when the quote holds no snapshot for the LEAPS', async () => {
    mockGetOptionSnapshots.mockResolvedValue({ ok: true, snapshots: {}, unavailable: true })
    const { result, settled } = renderSnapshotHook()

    await settled()
    expect(result.current).toBeNull()
  })

  it('is null when the snapshot cannot be read (a non-numeric mid)', async () => {
    mockGetOptionSnapshots.mockResolvedValue({
      ok: true,
      snapshots: { [XYZ_LEAPS_OCC]: { ...XYZ_ASSIGNMENT_LEAPS_SNAPSHOT, mid: 'n/a' } },
      unavailable: false
    })
    const { result, settled } = renderSnapshotHook()

    await settled()
    expect(result.current).toBeNull()
  })

  it('asks for nothing and is null for a LEAPS with no OCC symbol', () => {
    const { result } = renderSnapshotHook({ ...XYZ_LEAPS, expiration: '2028-01-21T00:00:00' })

    expect(mockGetOptionSnapshots).not.toHaveBeenCalled()
    expect(result.current).toBeNull()
  })
})
