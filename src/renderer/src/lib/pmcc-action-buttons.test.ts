// [US-118] The renderer binding for the PMCC header action map: one label and testid per action
// id, and a button only for an action with a handler (plans/us-118/data-model.md § 4).
import { describe, expect, it, vi } from 'vitest'
import { PMCC_ACTION_BUTTONS, pmccButtons } from './pmcc-action-buttons'

describe('PMCC_ACTION_BUTTONS', () => {
  it.each([
    ['sellShort', 'Sell Short Call →', 'sell-pmcc-short-btn'],
    ['recordExpiration', 'Record Expiration →', 'record-pmcc-expiration-btn'],
    ['rollShort', 'Roll Short Call →', 'roll-pmcc-short-btn'],
    ['closeShortEarly', 'Close Short Early →', 'close-pmcc-short-early-btn'],
    ['recordAssignment', 'Record Assignment →', 'record-pmcc-assignment-btn'],
    ['rollLeaps', 'Roll LEAPS →', 'roll-pmcc-leaps-btn'],
    ['closePosition', 'Close Position →', 'close-pmcc-btn']
  ] as const)('%s reads "%s" with testid %s', (id, label, testId) => {
    expect(PMCC_ACTION_BUTTONS[id]).toEqual({ label, testId })
  })
})

describe('pmccButtons', () => {
  it('drops an action with no handler and keeps the rest in the given order', () => {
    const rollShort = vi.fn()
    const rollLeaps = vi.fn()

    const buttons = pmccButtons(['rollShort', 'recordAssignment', 'rollLeaps'], {
      rollShort,
      rollLeaps
    })

    expect(buttons).toEqual([
      {
        id: 'rollShort',
        label: 'Roll Short Call →',
        testId: 'roll-pmcc-short-btn',
        onClick: rollShort
      },
      { id: 'rollLeaps', label: 'Roll LEAPS →', testId: 'roll-pmcc-leaps-btn', onClick: rollLeaps }
    ])
  })

  it('returns no button when no id is offered, whatever handlers exist', () => {
    expect(pmccButtons([], { rollShort: vi.fn(), sellShort: vi.fn() })).toEqual([])
  })
})
