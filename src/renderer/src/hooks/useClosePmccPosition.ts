// [US-120] The Close Position sheet's mutation: records the LEAPS sale through the closePmcc
// adapter, refreshes every position query and the alert queue (a closed PMCC carries no alerts),
// then hands the result back.
import type { ClosePmccPayload, ClosePmccResponse } from '../api/positions'
import { closePmcc } from '../api/positions'
import { alertQueryKeys } from './alertQueryKeys'
import { usePositionMutation } from './usePositionMutation'

export function useClosePmccPosition(options?: {
  onSuccess?: (data: ClosePmccResponse) => void
}): ReturnType<typeof usePositionMutation<ClosePmccResponse, ClosePmccPayload>> {
  return usePositionMutation<ClosePmccResponse, ClosePmccPayload>(closePmcc, {
    ...options,
    alsoInvalidates: [alertQueryKeys.queue]
  })
}
