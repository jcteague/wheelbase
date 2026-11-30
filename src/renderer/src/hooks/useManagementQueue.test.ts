// The management queue query: listed under the key a retirement invalidates, refreshed every 30s.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockUseQuery } = vi.hoisted(() => ({ mockUseQuery: vi.fn() }))

vi.mock('@tanstack/react-query', () => ({ useQuery: mockUseQuery }))

vi.mock('../api/alerts', () => ({ listManagementQueue: vi.fn() }))

import { listManagementQueue } from '../api/alerts'
import { useManagementQueue } from './useManagementQueue'

describe('useManagementQueue', () => {
  beforeEach(() => {
    mockUseQuery.mockReset()
  })

  it('lists the queue under ["alerts","queue"], refreshed every 30 seconds', () => {
    useManagementQueue()

    expect(mockUseQuery).toHaveBeenCalledExactlyOnceWith({
      queryKey: ['alerts', 'queue'],
      queryFn: listManagementQueue,
      refetchInterval: 30_000
    })
  })

  it('returns the query', () => {
    const query = { data: [], isPending: false }
    mockUseQuery.mockReturnValue(query)

    expect(useManagementQueue()).toBe(query)
  })
})
