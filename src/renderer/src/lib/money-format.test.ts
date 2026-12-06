// [US-118] The grouped-money helpers live in `src/shared/money-text.ts` so core lane reasons can
// use them; the renderer keeps importing them from here. Their cases are in `money-text.test.ts`.
import { describe, expect, it } from 'vitest'
import * as shared from '../../../shared/money-text'
import { minusMoneyGrouped, signedMoneyGrouped } from './money-format'

describe('money-format re-exports', () => {
  it('re-exports the shared signed and minus formatters', () => {
    expect(signedMoneyGrouped).toBe(shared.signedMoneyGrouped)
    expect(minusMoneyGrouped).toBe(shared.minusMoneyGrouped)
  })
})
