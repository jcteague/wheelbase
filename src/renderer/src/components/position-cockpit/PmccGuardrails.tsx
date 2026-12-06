import type { GuardrailCell } from '../../lib/pmcc-cockpit-display'
import { SectionCard } from '../ui/SectionCard'
import { GUARDRAIL_SUB_TONE, GUARDRAIL_VALUE_TONE } from './pmcc-cockpit-tones'

type PmccGuardrailsProps = { cells: GuardrailCell[] }

type MeterTone = NonNullable<GuardrailCell['meter']>['tone']

const SLUG: Record<GuardrailCell['label'], string> = {
  'EFFECTIVE SHARE COST': 'effective-share-cost',
  COVERAGE: 'coverage',
  'PREMIUM RECOVERED': 'premium-recovered',
  CYCLES: 'cycles'
}

const METER_FILL: Record<MeterTone, string> = { green: 'bg-wb-green', gold: 'bg-wb-gold' }

type MeterProps = NonNullable<GuardrailCell['meter']> & {
  /** The cell's displayed percent (`70.9%`): the meter reads it, so the two never disagree. */
  value: string
}

/**
 * The recovered share of the LEAPS cost. Its accessible value is the cell's own figure, which
 * can run past 100%; only the bar stops at full, drawn from the clamped fraction.
 */
function Meter({ fraction, tone, value }: MeterProps): React.JSX.Element {
  const percent = Number.parseFloat(value)
  return (
    <div
      role="meter"
      aria-label="Premium recovered"
      aria-valuenow={percent}
      aria-valuemin={0}
      aria-valuemax={Math.max(100, percent)}
      aria-valuetext={value}
      data-tone={tone}
      className="h-[3px] w-full rounded bg-wb-bg-elevated"
    >
      <div
        className={`h-[3px] rounded ${METER_FILL[tone]}`}
        style={{ width: `${Math.min(100, fraction * 100)}%` }}
      />
    </div>
  )
}

/**
 * The four guardrails under the PMCC hero [US-118]: effective share cost, coverage, premium
 * recovered and cycles. Labels are upper-case in the DOM text and no cell is a named region, so
 * the drawers' own `Coverage` and `Effective share cost` lookups stay unique.
 */
export function PmccGuardrails({ cells }: PmccGuardrailsProps): React.JSX.Element {
  return (
    <SectionCard header="Guardrails" aria-label="PMCC guardrails">
      <div className="grid grid-cols-4 gap-px bg-wb-border">
        {cells.map(({ label, value, sub, tone, meter }) => (
          <div
            key={label}
            data-testid={`guardrail-${SLUG[label]}`}
            data-tone={tone}
            className="flex flex-col gap-1 bg-wb-bg-surface px-4 py-3.5"
          >
            <span className="font-wb-mono text-[9.5px] font-semibold tracking-[0.12em] text-wb-text-muted">
              {label}
            </span>
            <span className={`font-wb-mono text-sm font-semibold ${GUARDRAIL_VALUE_TONE[tone]}`}>
              {value}
            </span>
            {meter && <Meter fraction={meter.fraction} tone={meter.tone} value={value} />}
            <span className={`font-wb-mono text-[10px] ${GUARDRAIL_SUB_TONE[tone]}`}>{sub}</span>
          </div>
        ))}
      </div>
    </SectionCard>
  )
}
