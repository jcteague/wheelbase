// [US-111] The decided terms are derived from the IPC payload, so a field added to a payload
// member must be decided too: `assignmentTerms` stops compiling until it is.
import { describe, expectTypeOf, it } from 'vitest'
import type { AssignmentTerms } from './pmcc-assignment-legs'

describe('AssignmentTerms', () => {
  it('holds each settlement payload with dates decided and money as 4-dp strings', () => {
    expectTypeOf<Extract<AssignmentTerms, { settlement: 'EXERCISE' }>>().toEqualTypeOf<{
      settlement: 'EXERCISE'
      assignmentDate: string
      settlementDate: string
      leapsFees: string
    }>()
    expectTypeOf<Extract<AssignmentTerms, { settlement: 'SELL_AND_COVER' }>>().toEqualTypeOf<{
      settlement: 'SELL_AND_COVER'
      assignmentDate: string
      settlementDate: string
      salePricePerShare: string
      sharePricePerShare: string
      leapsFees: string
      shareFees: string
    }>()
    expectTypeOf<Extract<AssignmentTerms, { settlement: 'COVER_AND_KEEP' }>>().toEqualTypeOf<{
      settlement: 'COVER_AND_KEEP'
      assignmentDate: string
      settlementDate: string
      sharePricePerShare: string
      shareFees: string
    }>()
  })
})
