// [US-118] Cockpit view models for the PMCC cockpit's component specs: the literals of
// plans/us-118/data-model.md § 5.3 and § 6, written out as `derivePmccCockpit` returns them.
import type { GuardrailCell, NetPnlView, PmccCockpitModel } from '../../lib/pmcc-cockpit-display'

type OpenModel = Extract<PmccCockpitModel, { kind: 'open' }>

/** The Background's Net P&L: 2,450 − 20 − 655 = +$1,775.00, 271.0% of the $655.00 basis. */
export const BACKGROUND_PNL: Extract<NetPnlView, { kind: 'valued' }> = {
  kind: 'valued',
  amount: '+$1,775.00',
  tone: 'gain',
  percentLine: '+271.0% of basis · cost basis $6.55 / share',
  wide: false
}

/** The Background's four cells on 2027-08-13: cycle 9's $118 short against the $85 LEAPS. */
export const BACKGROUND_GUARDRAILS: GuardrailCell[] = [
  {
    label: 'EFFECTIVE SHARE COST',
    value: '$91.55',
    sub: 'short $118.00 is +$26.45 above · call-away locks in +$2,645.00',
    tone: 'green'
  },
  {
    label: 'COVERAGE',
    value: '154 days slack',
    sub: 'short 2027-08-20 · LEAPS 2028-01-21',
    tone: 'green'
  },
  {
    label: 'PREMIUM RECOVERED',
    value: '70.9%',
    sub: '$15.95 of $22.50',
    tone: 'default',
    meter: { fraction: 0.708889, tone: 'green' }
  },
  {
    label: 'CYCLES',
    value: '9 · 8 closed · 1 open',
    sub: '+$1.75 avg net · 44d uncovered',
    tone: 'default'
  }
]

/** XYZ 104.20: the short at TAKE PROFIT, the LEAPS HEALTHY, Net P&L +$1,775.00. */
export const BACKGROUND_MODEL: OpenModel = {
  kind: 'open',
  short: {
    title: 'SHORT CALL · Cycle 9',
    facts: 'Cycle 9 · $118.00 · 7d',
    verdict: {
      status: 'TAKE PROFIT',
      tone: 'gold',
      reason: '89.7% of max captured · 11.7% below strike'
    }
  },
  leaps: {
    title: 'LEAPS',
    facts: '$85.00 · 161d · Δ 0.82',
    verdict: {
      status: 'HEALTHY',
      tone: 'green',
      reason: 'tracking as synthetic stock · 22.6% above strike'
    }
  },
  heroTone: 'gold',
  pnl: BACKGROUND_PNL,
  guardrails: BACKGROUND_GUARDRAILS
}

/** XYZ 121.40: the short in the money (red) while the LEAPS stays HEALTHY (green). */
export const DISAGREE_MODEL: OpenModel = {
  ...BACKGROUND_MODEL,
  short: {
    ...BACKGROUND_MODEL.short,
    verdict: {
      status: 'ASSIGNMENT RISK',
      tone: 'red',
      reason: 'in the money by $3.40 · −84.6% of max · LEAPS would have to cover'
    }
  },
  heroTone: 'red',
  pnl: {
    kind: 'valued',
    amount: '+$2,705.00',
    tone: 'gain',
    percentLine: '+413.0% of basis · cost basis $6.55 / share',
    wide: false
  }
}

/** Closed via US-120 at $33.80 on 2027-08-23: both lanes CLOSED, Final P&L +$2,725.00. */
export const CLOSED_MODEL: Extract<PmccCockpitModel, { kind: 'closed' }> = {
  kind: 'closed',
  short: {
    title: 'SHORT CALL',
    facts: 'position closed',
    verdict: { status: 'CLOSED', tone: 'muted', reason: '' }
  },
  leaps: {
    title: 'LEAPS',
    facts: '$85.00 · closed',
    verdict: { status: 'CLOSED', tone: 'muted', reason: '' }
  },
  pnl: { kind: 'final', label: 'Final P&L', amount: '+$2,725.00', tone: 'gain' },
  guardrails: [
    {
      label: 'EFFECTIVE SHARE COST',
      value: '$91.55',
      sub: '$85.00 strike + $6.55 basis · at close',
      tone: 'muted'
    },
    { label: 'COVERAGE', value: '—', sub: 'position closed', tone: 'muted' },
    {
      label: 'PREMIUM RECOVERED',
      value: '70.9%',
      sub: '$15.95 of $22.50',
      tone: 'muted',
      meter: { fraction: 0.708889, tone: 'green' }
    },
    {
      label: 'CYCLES',
      value: '9 · 9 closed · 0 open',
      sub: '+$1.77 avg net · 44d uncovered',
      tone: 'default'
    }
  ]
}

/** A phase this build does not know: no lanes, frozen guardrails. */
export const NEUTRAL_MODEL: Extract<PmccCockpitModel, { kind: 'neutral' }> = {
  kind: 'neutral',
  phaseLabel: 'PMCC_ASSIGNED',
  guardrails: CLOSED_MODEL.guardrails
}
