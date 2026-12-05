// [US-111] The Record Assignment sheet's mutation: records the settlement through the
// assignPmccShort adapter, refreshes every position query and the alert queue (the assigned short
// no longer carries US-106's assignment-risk alert), then hands the result back.
import type { AssignPmccShortPayload, AssignPmccShortResponse } from '../api/positions'
import { assignPmccShort } from '../api/positions'
import { alertQueryKeys } from './alertQueryKeys'
import { usePositionMutation } from './usePositionMutation'

export function useAssignPmccShort(options?: {
  onSuccess?: (data: AssignPmccShortResponse) => void
}): ReturnType<typeof usePositionMutation<AssignPmccShortResponse, AssignPmccShortPayload>> {
  return usePositionMutation<AssignPmccShortResponse, AssignPmccShortPayload>(assignPmccShort, {
    ...options,
    alsoInvalidates: [alertQueryKeys.queue]
  })
}
