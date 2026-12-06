// [US-118] The renderer binding for the PMCC header action map: the label and testid of each
// action's button. Which actions a PMCC offers is decided by `pmccActionsFor` in core; a sibling
// story plugs in by supplying a handler, and an action with none has no button.
import type { PmccActionId } from '../../../main/core/pmcc-actions'

export const PMCC_ACTION_BUTTONS: Record<PmccActionId, { label: string; testId: string }> = {
  sellShort: { label: 'Sell Short Call →', testId: 'sell-pmcc-short-btn' },
  recordExpiration: { label: 'Record Expiration →', testId: 'record-pmcc-expiration-btn' },
  rollShort: { label: 'Roll Short Call →', testId: 'roll-pmcc-short-btn' },
  closeShortEarly: { label: 'Close Short Early →', testId: 'close-pmcc-short-early-btn' },
  recordAssignment: { label: 'Record Assignment →', testId: 'record-pmcc-assignment-btn' },
  rollLeaps: { label: 'Roll LEAPS →', testId: 'roll-pmcc-leaps-btn' },
  closePosition: { label: 'Close Position →', testId: 'close-pmcc-btn' }
}

export type PmccActionHandlers = Partial<Record<PmccActionId, () => void>>

export interface PmccButton {
  id: PmccActionId
  label: string
  testId: string
  onClick: () => void
}

/** One button per offered id that has a handler, in the order of `ids`. */
export function pmccButtons(
  ids: readonly PmccActionId[],
  handlers: PmccActionHandlers
): PmccButton[] {
  return ids.flatMap((id) => {
    const onClick = handlers[id]
    return onClick ? [{ id, ...PMCC_ACTION_BUTTONS[id], onClick }] : []
  })
}
