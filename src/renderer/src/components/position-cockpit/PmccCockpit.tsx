import type { PmccCockpitModel } from '../../lib/pmcc-cockpit-display'
import { PmccGuardrails } from './PmccGuardrails'
import { PmccHero } from './PmccHero'

type PmccCockpitProps = {
  ticker: string
  model: PmccCockpitModel
}

/** A PMCC's detail cockpit [US-118]: the two-lane hero over the guardrails strip. */
export function PmccCockpit({ ticker, model }: PmccCockpitProps): React.JSX.Element {
  return (
    <>
      <PmccHero ticker={ticker} model={model} />
      <PmccGuardrails cells={model.guardrails} />
    </>
  )
}
