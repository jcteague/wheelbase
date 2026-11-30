// [US-119] The Close Short Early sheet's mutation: records the buyback through the
// closePmccShortEarly adapter, refreshes every position query and the alert queue (the retired
// short no longer carries its alerts), then hands the result back.
import type { ClosePmccShortEarlyPayload, ClosePmccShortEarlyResponse } from '../api/positions'
import { closePmccShortEarly } from '../api/positions'
import { alertQueryKeys } from './alertQueryKeys'
import { usePositionMutation } from './usePositionMutation'

export function useClosePmccShortEarly(options?: {
  onSuccess?: (data: ClosePmccShortEarlyResponse) => void
}): ReturnType<
  typeof usePositionMutation<ClosePmccShortEarlyResponse, ClosePmccShortEarlyPayload>
> {
  return usePositionMutation<ClosePmccShortEarlyResponse, ClosePmccShortEarlyPayload>(
    closePmccShortEarly,
    { ...options, alsoInvalidates: [alertQueryKeys.queue] }
  )
}
