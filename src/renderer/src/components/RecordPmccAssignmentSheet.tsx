// [US-111] The Record Assignment sheet: a 460px portal dialog owning the assignment form, the
// quotes its settlement and prices start at, the mutation, where a rejected assignment's server
// errors land, and the success state. Always mounted open: the page renders it with the context
// captured at open, so the success view outlives the assignment's refetch.
import { useEffect, useRef, useState } from 'react'
import {
  FormProvider,
  type FieldPath,
  type FieldPathValue,
  type UseFormReturn
} from 'react-hook-form'
import type { PmccAssignmentField } from '../../../main/core/pmcc-rules'
import type { AssignPmccShortResponse } from '../api/positions'
import { useAssignPmccForm } from '../hooks/useAssignPmccForm'
import { useAssignPmccShort } from '../hooks/useAssignPmccShort'
import { useLeapsSnapshot } from '../hooks/useLeapsSnapshot'
import { useRollSheetSubmit } from '../hooks/useRollSheetSubmit'
import { fieldTargetFrom } from '../lib/ipc-field-errors'
import {
  leapsMarkOf,
  preselectedSettlement,
  type PmccAssignmentContext
} from '../lib/pmcc-assignment-view'
import {
  assignPmccDefaults,
  toAssignPmccShortPayload,
  type AssignPmccFormValues
} from '../schemas/assign-pmcc-short'
import { PmccRollSheetDialog } from './PmccRollSheetDialog'
import { RecordPmccAssignmentForm } from './RecordPmccAssignmentForm'
import { RecordPmccAssignmentSuccess } from './RecordPmccAssignmentSuccess'

type RecordPmccAssignmentSheetProps = {
  /** What the sheet opened on (`pmccAssignmentContext`), captured at open. */
  context: PmccAssignmentContext
  /** The underlying's last price; `null` without a quote. */
  underlyingPrice: string | null
  onClose: () => void
  /** Cover and keep's success: close this sheet and open Sell Short Call. */
  onSellNextShort: () => void
}

const SAVE_FAILED = 'Could not record the assignment. Your entries are preserved. Try again.'

// The form's fields carry the payload's and the engine rule's names, so each lands on the field of
// the same name; keyed by `PmccAssignmentField` so a missing or misspelled field fails to compile.
// Any other field (`__root__`, `__phase__`) is the save alert.
const errorTarget = fieldTargetFrom<PmccAssignmentField, FieldPath<AssignPmccFormValues>>({
  assignmentDate: 'assignmentDate',
  settlementDate: 'settlementDate',
  salePricePerShare: 'salePricePerShare',
  sharePricePerShare: 'sharePricePerShare',
  leapsFees: 'leapsFees',
  shareFees: 'shareFees',
  settlement: 'settlement'
})

/**
 * Seeds a field once, when its source arrives after the form opened, unless the trader has
 * already changed it. Later polls never move it. `setValue`, not `resetField`: a price input the
 * selected settlement hides is not registered, and `resetField` skips an unregistered field.
 */
function useSeedField<N extends 'settlement' | 'salePricePerShare' | 'sharePricePerShare'>(
  methods: UseFormReturn<AssignPmccFormValues>,
  name: N,
  seed: FieldPathValue<AssignPmccFormValues, N> | null
): void {
  const seeded = useRef(seed !== null)
  useEffect(() => {
    if (seeded.current || seed === null) return
    seeded.current = true
    if (methods.getFieldState(name).isDirty) return
    methods.setValue(name, seed)
  }, [methods, name, seed])
}

export function RecordPmccAssignmentSheet({
  context,
  underlyingPrice,
  onClose,
  onSellNextShort
}: RecordPmccAssignmentSheetProps): React.JSX.Element {
  const [recorded, setRecorded] = useState<AssignPmccShortResponse | null>(null)
  const snapshot = useLeapsSnapshot(context.ticker, context.leaps)
  const mark = leapsMarkOf(snapshot ?? undefined, underlyingPrice)
  const seed = {
    settlement: preselectedSettlement(context, mark),
    mid: snapshot?.mid ?? null,
    underlyingPrice
  }
  const { methods, schema } = useAssignPmccForm(context, seed)
  // The seeded values, each to the form's own precision.
  const seededValues = assignPmccDefaults({
    expiration: context.openShort.expiration,
    today: context.today,
    ...seed
  })
  useSeedField(methods, 'settlement', mark === null ? null : seed.settlement)
  useSeedField(
    methods,
    'salePricePerShare',
    seed.mid === null ? null : seededValues.salePricePerShare
  )
  useSeedField(
    methods,
    'sharePricePerShare',
    underlyingPrice === null ? null : seededValues.sharePricePerShare
  )
  const mutation = useAssignPmccShort({ onSuccess: setRecorded })
  const onSubmit = useRollSheetSubmit({
    methods,
    mutation,
    toPayload: (values) => toAssignPmccShortPayload(values, context.positionId),
    errorRouting: { target: errorTarget, saveMessage: SAVE_FAILED, showUnplacedMessages: true }
  })

  return (
    <PmccRollSheetDialog label="Record Assignment" width={460} onClose={onClose}>
      <div data-testid="pmcc-assignment-sheet" className="flex h-full min-h-0 flex-1 flex-col">
        {recorded ? (
          <RecordPmccAssignmentSuccess
            response={recorded}
            onSellNextShort={onSellNextShort}
            onClose={onClose}
          />
        ) : (
          <FormProvider {...methods}>
            <RecordPmccAssignmentForm
              schema={schema}
              ctx={context}
              snapshot={snapshot}
              underlyingPrice={underlyingPrice}
              isPending={mutation.isPending}
              onSubmit={onSubmit}
              onClose={onClose}
            />
          </FormProvider>
        )}
      </div>
    </PmccRollSheetDialog>
  )
}
