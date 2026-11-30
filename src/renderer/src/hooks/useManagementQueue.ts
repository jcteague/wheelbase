import { useQuery, type UseQueryResult } from '@tanstack/react-query'
import { listManagementQueue } from '../api/alerts'
import { alertQueryKeys } from './alertQueryKeys'

export function useManagementQueue(): UseQueryResult<ManagementQueueItem[]> {
  return useQuery({
    queryKey: alertQueryKeys.queue,
    queryFn: listManagementQueue,
    refetchInterval: 30_000
  })
}
