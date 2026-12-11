// [US-129] The PMCC entry's step tabs: name and pick, the current step, unreachable steps
// disabled, and an error mark on a step whose fields carry an error.
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { PmccStep } from '../lib/pmcc-entry-steps'
import { PmccStepTabs } from './PmccStepTabs'

const NO_ERRORS = { leaps: false, short: false, fills: false }

function renderTabs(
  props: Partial<React.ComponentProps<typeof PmccStepTabs>> = {}
): ReturnType<typeof vi.fn<(step: PmccStep) => void>> {
  const onStep = vi.fn<(step: PmccStep) => void>()
  render(
    <PmccStepTabs
      current="leaps"
      reachable={['leaps']}
      picks={{ leaps: null, short: null }}
      errors={NO_ERRORS}
      onStep={onStep}
      {...props}
    />
  )
  return onStep
}

const tabs = (): HTMLElement[] =>
  within(screen.getByRole('navigation', { name: 'Steps' })).getAllByRole('button')

describe('PmccStepTabs', () => {
  it('names the three steps in order, marking only the current one', () => {
    renderTabs({ current: 'short', reachable: ['leaps', 'short'] })
    expect(tabs().map((t) => t.textContent)).toEqual(['1 · LEAPS', '2 · Short call', '3 · Fills'])
    expect(tabs().map((t) => t.getAttribute('aria-current'))).toEqual([null, 'step', null])
  })

  it('reads a set leg’s pick under its step name', () => {
    renderTabs({ picks: { leaps: "Sep 17 '27 $90", short: null } })
    expect(tabs()[0]).toHaveTextContent("1 · LEAPSSep 17 '27 $90")
    expect(tabs()[0]).toHaveAccessibleName("1 · LEAPS · Sep 17 '27 $90")
    expect(tabs()[1]).toHaveAccessibleName('2 · Short call')
  })

  it('disables every step while the form is busy', () => {
    renderTabs({ reachable: ['leaps', 'short', 'fills'], disabled: true })
    expect(tabs().map((t) => (t as HTMLButtonElement).disabled)).toEqual([true, true, true])
  })

  it('disables the steps not yet reachable and moves to a reachable one', async () => {
    const onStep = renderTabs({ reachable: ['leaps', 'short'] })
    expect(tabs().map((t) => (t as HTMLButtonElement).disabled)).toEqual([false, false, true])
    await userEvent.click(tabs()[1])
    expect(onStep).toHaveBeenCalledWith('short')
  })

  it('marks a step with an error', () => {
    renderTabs({ errors: { ...NO_ERRORS, short: true }, reachable: ['leaps', 'short'] })
    expect(tabs()[1]).toHaveAccessibleName('2 · Short call, has an error')
    expect(tabs()[0]).toHaveAccessibleName('1 · LEAPS')
  })
})
