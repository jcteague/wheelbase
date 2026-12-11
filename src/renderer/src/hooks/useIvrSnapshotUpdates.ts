import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { positionQueryKeys } from './positionQueryKeys'
import { screenerQueryKeys } from './screenerQueryKeys'
import { watchlistQueryKeys } from './watchlistQueryKeys'

/**
 * [US-100] Refetches the surfaces that render IV rank when a reading lands out of
 * band — an on-add collection finishes after the add response has already returned,
 * so without this push the bench would read `n/a` until the next manual reload.
 * The name mirrors the `ivr:snapshot-updated` channel, which predates US-121's IV history.
 *
 * [US-114] Positions too: the detail carries the reading the Roll Short Call sheet shows,
 * and the detail page mounts this hook so an open sheet refreshes in place.
 */
export function useIvrSnapshotUpdates(): void {
  const queryClient = useQueryClient()

  useEffect(() => {
    return window.api.ivr.onSnapshotUpdated(() => {
      void queryClient.invalidateQueries({ queryKey: watchlistQueryKeys.snapshot })
      void queryClient.invalidateQueries({ queryKey: screenerQueryKeys.results })
      void queryClient.invalidateQueries({ queryKey: screenerQueryKeys.pmccResults })
      void queryClient.invalidateQueries({ queryKey: positionQueryKeys.all })
    })
  }, [queryClient])
}
