// [US-129] The PMCC entry's step tabs, under Ticker / Contracts: each step's name and, once its
// leg is set, the pick (`Sep 17 '27 $90`). The current step is gold; a step not yet reachable is
// disabled; a step whose fields carry an error has a red mark.
import { PMCC_STEPS, STEP_NAME, type PickStep, type PmccStep } from '../lib/pmcc-entry-steps'
import { cn } from '../lib/utils'

type PmccStepTabsProps = {
  current: PmccStep
  reachable: readonly PmccStep[]
  /** Each pick step's label, `null` while its leg is unset. */
  picks: Record<PickStep, string | null>
  errors: Record<PmccStep, boolean>
  onStep: (step: PmccStep) => void
  /** Every step disabled, e.g. while a save is in flight. */
  disabled?: boolean
}

const pickOf = (picks: Record<PickStep, string | null>, step: PmccStep): string | null =>
  step === 'fills' ? null : picks[step]

export function PmccStepTabs({
  current,
  reachable,
  picks,
  errors,
  onStep,
  disabled = false
}: PmccStepTabsProps): React.JSX.Element {
  return (
    <nav aria-label="Steps" className="grid grid-cols-3 gap-2 font-wb-mono">
      {PMCC_STEPS.map((step) => {
        const pick = pickOf(picks, step)
        const isCurrent = step === current
        const label = [STEP_NAME[step], pick].filter(Boolean).join(' · ')
        return (
          <button
            key={step}
            type="button"
            aria-current={isCurrent ? 'step' : undefined}
            aria-label={errors[step] ? `${label}, has an error` : label}
            disabled={disabled || !reachable.includes(step)}
            onClick={() => onStep(step)}
            className={cn(
              'relative flex cursor-pointer flex-col items-start rounded-md border px-3 py-2 text-left disabled:cursor-not-allowed disabled:opacity-50',
              isCurrent ? 'border-wb-gold text-wb-gold' : 'border-wb-border text-wb-text-secondary'
            )}
          >
            <span className="text-xs font-semibold">{STEP_NAME[step]}</span>
            {pick ? <span className="text-[10px] text-wb-text-primary">{pick}</span> : null}
            {errors[step] ? (
              <span
                aria-hidden="true"
                className="absolute top-1.5 right-1.5 size-2 rounded-full bg-wb-red"
              />
            ) : null}
          </button>
        )
      })}
    </nav>
  )
}
