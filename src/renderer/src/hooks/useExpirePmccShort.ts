// [US-119] The Record Expiration sheet's mutation: records the expiration through the
// expirePmccShort adapter, refreshes every position query and the alert queue (the retired short
// no longer carries its alerts), then hands the result back.
import type { ExpirePmccShortPayload, ExpirePmccShortResponse } from '../api/positions'
import { expirePmccShort } from '../api/positions'
import { alertQueryKeys } from './alertQueryKeys'
import { usePositionMutation } from './usePositionMutation'

export function useExpirePmccShort(options?: {
  onSuccess?: (data: ExpirePmccShortResponse) => void
}): ReturnType<typeof usePositionMutation<ExpirePmccShortResponse, ExpirePmccShortPayload>> {
  return usePositionMutation<ExpirePmccShortResponse, ExpirePmccShortPayload>(expirePmccShort, {
    ...options,
    alsoInvalidates: [alertQueryKeys.queue]
  })
}
