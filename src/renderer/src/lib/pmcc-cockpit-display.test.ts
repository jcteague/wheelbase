// [US-118] The PMCC detail cockpit's view model: the two lanes, the Net P&L line and the four
// guardrails, folded from what positions:get returns plus the stock price and one snapshot per
// open leg. Figures are the literals of plans/us-118/data-model.md § 5.3 and § 6.
import { beforeAll, describe, expect, it } from 'vitest'
import {
  buildPmccTimeline,
  type PmccTimeline,
  type PmccTimelineInput
} from '../../../main/core/pmcc-timeline'
import {
  cycle9ExpiredEvent,
  leapsCloseEvent,
  leapsExercisedEvent,
  leapsOnlyInput,
  outlastingShortInput,
  withEvents,
  xyzBackground
} from '../../../main/core/test-fixtures/pmcc-timeline-events'
import { optionSnapshot } from '../test-fixtures/wheel-cards'
import {
  derivePmccCockpit,
  type CockpitLedger,
  type CockpitLeg,
  type GuardrailCell,
  type PmccCockpitInput
} from './pmcc-cockpit-display'

function timelineOf(input: PmccTimelineInput): PmccTimeline {
  const timeline = buildPmccTimeline(input)
  if (timeline === null) throw new Error('fixture has no LEAPS')
  return timeline
}

/** The $85 · 2028-01-21 LEAPS bought on the 2027-07-09 roll at $23.50. */
const LEAPS_85: CockpitLeg = {
  strike: '85.0000',
  expiration: '2028-01-21',
  contracts: 1,
  premiumPerContract: '23.5000'
}

/** Cycle 9: the $118 · 2027-08-20 short sold 2027-07-23 at $1.95. */
const SHORT_118: CockpitLeg = {
  strike: '118.0000',
  expiration: '2027-08-20',
  contracts: 1,
  premiumPerContract: '1.9500'
}

/** LEAPS cost $22.50, credits $15.95, basis $6.55 ($655.00). */
const BACKGROUND_LEDGER: CockpitLedger = {
  basisPerShare: '6.5500',
  basisTotal: '655.0000',
  leapsCostPerShare: '22.5000',
  shortCreditsPerShare: '15.9500',
  premiumRecoveredPercent: '70.8889'
}

/** XYZ 104.20; LEAPS 24.20 × 24.80 Δ 0.82; short 0.15 × 0.25. */
const BACKGROUND_SNAPSHOTS = {
  leaps: optionSnapshot('24.20', '24.80', '24.50', '0.8200'),
  short: optionSnapshot('0.15', '0.25', '0.20')
}

const NO_SNAPSHOTS = { leaps: null, short: null }

const NO_OVERRIDES = {
  overrides: { profitTargetPercent: null, managementWindowDteOverride: null }
}

let background: PmccCockpitInput

beforeAll(() => {
  background = {
    phase: 'PMCC_OPEN',
    ledger: BACKGROUND_LEDGER,
    openLegs: { long: LEAPS_85, short: SHORT_118 },
    timeline: timelineOf(xyzBackground()),
    terminalFinalPnl: null,
    price: '104.20',
    snapshots: BACKGROUND_SNAPSHOTS,
    thresholds: NO_OVERRIDES
  }
})

function openModel(
  input: PmccCockpitInput
): Extract<ReturnType<typeof derivePmccCockpit>, { kind: 'open' }> {
  const model = derivePmccCockpit(input)
  if (model.kind !== 'open') throw new Error(`expected an open model, got ${model.kind}`)
  return model
}

function closedModel(
  input: PmccCockpitInput
): Extract<ReturnType<typeof derivePmccCockpit>, { kind: 'closed' }> {
  const model = derivePmccCockpit(input)
  if (model.kind !== 'closed') throw new Error(`expected a closed model, got ${model.kind}`)
  return model
}

/** A cell less its meter, whose float fraction is asserted on its own. */
function withoutMeter({ label, value, sub, tone }: GuardrailCell): Omit<GuardrailCell, 'meter'> {
  return { label, value, sub, tone }
}

function cell(
  guardrails: GuardrailCell[],
  label: GuardrailCell['label']
): GuardrailCell | undefined {
  return guardrails.find((guardrail) => guardrail.label === label)
}

/** The Background's cells, the meter aside: its fraction is asserted to a float tolerance. */
const BACKGROUND_GUARDRAILS: Omit<GuardrailCell, 'meter'>[] = [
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
    tone: 'default'
  },
  {
    label: 'CYCLES',
    value: '9 · 8 closed · 1 open',
    sub: '+$1.75 avg net · 44d uncovered',
    tone: 'default'
  }
]

describe('derivePmccCockpit — the Background, 2027-08-13', () => {
  it('shows the short lane as cycle 9 at TAKE PROFIT', () => {
    expect(openModel(background).short).toEqual({
      title: 'SHORT CALL · Cycle 9',
      facts: 'Cycle 9 · $118.00 · 7d',
      verdict: {
        status: 'TAKE PROFIT',
        tone: 'gold',
        reason: '89.7% of max captured · 11.7% below strike'
      }
    })
  })

  it('shows the LEAPS lane HEALTHY with its strike, DTE and delta', () => {
    expect(openModel(background).leaps).toEqual({
      title: 'LEAPS',
      facts: '$85.00 · 161d · Δ 0.82',
      verdict: {
        status: 'HEALTHY',
        tone: 'green',
        reason: 'tracking as synthetic stock · 22.6% above strike'
      }
    })
  })

  it('tints the hero by the worse lane: gold over green', () => {
    expect(openModel(background).heroTone).toBe('gold')
  })

  it('values the Net P&L and adds the cost basis per share to its line', () => {
    // 2,450 − 20 − 655 = 1,775; 1,775 / 655 = 271.0%
    expect(openModel(background).pnl).toEqual({
      kind: 'valued',
      amount: '+$1,775.00',
      tone: 'gain',
      percentLine: '+271.0% of basis · cost basis $6.55 / share',
      wide: false
    })
  })

  it('reads the four guardrails from the ledger and the timeline', () => {
    const guardrails = openModel(background).guardrails
    expect(guardrails.map(withoutMeter)).toEqual(BACKGROUND_GUARDRAILS)
    const meter = cell(guardrails, 'PREMIUM RECOVERED')?.meter
    expect(meter?.tone).toBe('green')
    // 15.95 / 22.50, read from the ledger's 4-dp percent
    expect(meter?.fraction).toBeCloseTo(15.95 / 22.5, 5)
  })
})

describe('derivePmccCockpit — a short the timeline has no cycle for', () => {
  it('names the lane and its facts without a cycle number', () => {
    const model = openModel({
      ...background,
      openLegs: { long: LEAPS_85, short: { ...SHORT_118, strike: '119.0000' } }
    })
    expect(model.short).toMatchObject({ title: 'SHORT CALL', facts: '$119.00 · 7d' })
  })
})

describe('derivePmccCockpit — lanes that disagree', () => {
  it('tints the hero red when the short is in the money and the LEAPS is healthy', () => {
    // XYZ 121.40; LEAPS 37.00 × 37.40 Δ 0.90; short 3.50 × 3.70
    const model = openModel({
      ...background,
      price: '121.40',
      snapshots: {
        leaps: optionSnapshot('37.00', '37.40', '37.20', '0.9000'),
        short: optionSnapshot('3.50', '3.70', '3.60')
      }
    })
    expect(model.heroTone).toBe('red')
    expect(model.short.verdict).toMatchObject({ status: 'ASSIGNMENT RISK', tone: 'red' })
    expect(model.leaps.verdict).toMatchObject({ status: 'HEALTHY', tone: 'green' })
  })
})

describe('derivePmccCockpit — a short strike below the effective share cost', () => {
  it('turns the effective share cost red with the loss the call-away locks in', () => {
    // LEAPS $80 · 2028-01-21 at $21.20; one $99 · 2027-09-17 short at $1.55 → basis $19.65
    const timeline = timelineOf({
      valuationDate: '2027-08-13',
      closedDate: null,
      events: [
        {
          kind: 'LEAPS_OPEN',
          seq: 0,
          date: '2027-06-01',
          contracts: 1,
          contract: { strike: '80.0000', expiration: '2028-01-21', pricePerShare: '21.2000' },
          contribution: { side: 'LONG', cashPerShare: '21.2000', contracts: 1, fees: '0.0000' }
        },
        {
          kind: 'SHORT_OPEN',
          seq: 1,
          date: '2027-08-02',
          contracts: 1,
          contract: { strike: '99.0000', expiration: '2027-09-17', pricePerShare: '1.5500' },
          contribution: { side: 'SHORT', cashPerShare: '-1.5500', contracts: 1, fees: '0.0000' }
        }
      ]
    })
    const model = openModel({
      ...background,
      ledger: {
        basisPerShare: '19.6500',
        basisTotal: '1965.0000',
        leapsCostPerShare: '21.2000',
        shortCreditsPerShare: '1.5500',
        premiumRecoveredPercent: '7.3113'
      },
      openLegs: {
        long: {
          strike: '80.0000',
          expiration: '2028-01-21',
          contracts: 1,
          premiumPerContract: '21.2000'
        },
        short: {
          strike: '99.0000',
          expiration: '2027-09-17',
          contracts: 1,
          premiumPerContract: '1.5500'
        }
      },
      timeline,
      price: '99.40',
      snapshots: NO_SNAPSHOTS
    })
    expect(cell(model.guardrails, 'EFFECTIVE SHARE COST')).toEqual({
      label: 'EFFECTIVE SHARE COST',
      value: '$99.65',
      sub: 'short $99.00 is −$0.65 below · call-away locks in −$65.00',
      tone: 'red'
    })
  })
})

describe('derivePmccCockpit — a short strike at the effective share cost', () => {
  it('reads it as above, green: the call-away locks in nothing lost', () => {
    const model = openModel({
      ...background,
      openLegs: { long: LEAPS_85, short: { ...SHORT_118, strike: '91.5500' } }
    })
    expect(cell(model.guardrails, 'EFFECTIVE SHARE COST')).toMatchObject({
      sub: 'short $91.55 is +$0.00 above · call-away locks in +$0.00',
      tone: 'green'
    })
  })
})

describe('derivePmccCockpit — coverage', () => {
  /** IMPT: $90 · 2027-09-17 LEAPS at $20.00 and a $120 short at $1.50 → basis $18.50. */
  function outlasting(shortExpiration: string): PmccCockpitInput {
    return {
      ...background,
      ledger: {
        basisPerShare: '18.5000',
        basisTotal: '1850.0000',
        leapsCostPerShare: '20.0000',
        shortCreditsPerShare: '1.5000',
        premiumRecoveredPercent: '7.5000'
      },
      openLegs: {
        long: {
          strike: '90.0000',
          expiration: '2027-09-17',
          contracts: 1,
          premiumPerContract: '20.0000'
        },
        short: {
          strike: '120.0000',
          expiration: shortExpiration,
          contracts: 1,
          premiumPerContract: '1.5000'
        }
      },
      timeline: timelineOf(outlastingShortInput(shortExpiration)),
      price: '104.00',
      snapshots: { leaps: optionSnapshot('14.80', '15.20', '15.00', '0.8500'), short: null }
    }
  }

  it('reads a short that outlasts the LEAPS as −29 days, red', () => {
    expect(cell(openModel(outlasting('2027-10-16')).guardrails, 'COVERAGE')).toEqual({
      label: 'COVERAGE',
      value: '−29 days',
      sub: 'short outlasts the LEAPS · US-102 rejects new legs in this shape',
      tone: 'red'
    })
  })

  it('puts the 35-day LEAPS in its roll window', () => {
    expect(openModel(outlasting('2027-10-16')).leaps.verdict).toEqual({
      status: 'ROLL WINDOW',
      tone: 'gold',
      reason: '35d · roll while it still has time value to sell'
    })
  })

  it('reads a short expiring with the LEAPS as 0 days slack, green', () => {
    expect(cell(openModel(outlasting('2027-09-17')).guardrails, 'COVERAGE')).toMatchObject({
      value: '0 days slack',
      sub: 'short 2027-09-17 · LEAPS 2027-09-17',
      tone: 'green'
    })
  })

  it('reads a short one day past the LEAPS as −1 day, red', () => {
    expect(cell(openModel(outlasting('2027-09-18')).guardrails, 'COVERAGE')).toMatchObject({
      value: '−1 day',
      tone: 'red'
    })
  })
})

describe('derivePmccCockpit — LEAPS only, 2027-07-19', () => {
  let leapsOnly: PmccCockpitInput

  beforeAll(() => {
    // Cycle 9 not yet sold: cycle 8 expired 2027-07-16. Basis 22.50 − 14.00 = $8.50.
    const input = xyzBackground({ valuationDate: '2027-07-19' })
    leapsOnly = {
      ...background,
      ledger: {
        basisPerShare: '8.5000',
        basisTotal: '850.0000',
        leapsCostPerShare: '22.5000',
        shortCreditsPerShare: '14.0000',
        premiumRecoveredPercent: '62.2222'
      },
      openLegs: { long: LEAPS_85, short: null },
      timeline: timelineOf({ ...input, events: input.events.filter((event) => event.seq !== 19) }),
      snapshots: { leaps: optionSnapshot('23.90', '24.30', '24.10', '0.8000'), short: null }
    }
  })

  it('shows NO SHORT CALL with the days uncovered', () => {
    expect(openModel(leapsOnly).short).toEqual({
      title: 'SHORT CALL',
      facts: 'no short call open',
      verdict: {
        status: 'NO SHORT CALL',
        tone: 'gold',
        reason: '3 days uncovered · sell one to resume income'
      }
    })
  })

  it('values the Net P&L on the LEAPS alone', () => {
    // 2,410 − 850 = 1,560
    expect(openModel(leapsOnly).pnl).toMatchObject({ kind: 'valued', amount: '+$1,560.00' })
  })

  it('has nothing to cover', () => {
    expect(cell(openModel(leapsOnly).guardrails, 'COVERAGE')).toEqual({
      label: 'COVERAGE',
      value: '—',
      sub: 'LEAPS 2028-01-21 · nothing to cover',
      tone: 'default'
    })
  })

  it('states the effective share cost as strike plus basis', () => {
    expect(cell(openModel(leapsOnly).guardrails, 'EFFECTIVE SHARE COST')).toEqual({
      label: 'EFFECTIVE SHARE COST',
      value: '$93.50',
      sub: '$85.00 strike + $8.50 basis · no short call open',
      tone: 'default'
    })
  })
})

describe('derivePmccCockpit — an expired short, 2027-08-23', () => {
  let expired: PmccCockpitInput

  beforeAll(() => {
    expired = {
      ...background,
      timeline: timelineOf(xyzBackground({ valuationDate: '2027-08-23' })),
      snapshots: { leaps: BACKGROUND_SNAPSHOTS.leaps, short: null }
    }
  })

  it('reads the short facts as expired', () => {
    expect(openModel(expired).short.facts).toBe('Cycle 9 · $118.00 · expired')
  })

  it('cannot value the Net P&L without the short mark', () => {
    expect(openModel(expired).pnl).toEqual({
      kind: 'unavailable',
      amount: '—',
      percentLine: 'unavailable — a leg has no mark'
    })
  })
})

describe('derivePmccCockpit — no quotes at all', () => {
  let unquoted: PmccCockpitInput

  beforeAll(() => {
    unquoted = { ...background, price: null, snapshots: NO_SNAPSHOTS }
  })

  it('reads the Net P&L as unavailable', () => {
    expect(openModel(unquoted).pnl).toEqual({
      kind: 'unavailable',
      amount: '—',
      percentLine: 'unavailable — a leg has no mark'
    })
  })

  it('dashes the LEAPS delta', () => {
    expect(openModel(unquoted).leaps.facts).toBe('$85.00 · 161d · Δ —')
  })

  it('renders the guardrails with no quote: cell for cell the Background', () => {
    expect(openModel(unquoted).guardrails).toEqual(openModel(background).guardrails)
  })
})

describe('derivePmccCockpit — a wide LEAPS spread', () => {
  it('flags the Net P&L', () => {
    // 3.00 / 24.50 = 12.2% of the mid
    const model = openModel({
      ...background,
      snapshots: {
        ...BACKGROUND_SNAPSHOTS,
        leaps: optionSnapshot('23.00', '26.00', '24.50', '0.8200')
      }
    })
    expect(model.pnl).toMatchObject({ kind: 'valued', wide: true })
  })
})

describe('derivePmccCockpit — thresholds', () => {
  it('takes a per-position profit target of 90 past 89.7% captured: MANAGEMENT WINDOW', () => {
    const model = openModel({
      ...background,
      thresholds: { overrides: { profitTargetPercent: 90, managementWindowDteOverride: null } }
    })
    expect(model.short.verdict).toEqual({
      status: 'MANAGEMENT WINDOW',
      tone: 'gold',
      reason: '7d left · inside the 21-day management window'
    })
  })

  it('falls back to the default profit target when the position has none', () => {
    const model = openModel({
      ...background,
      thresholds: {
        ...NO_OVERRIDES,
        defaults: { profitTargetPercent: 90, managementWindowDte: 21 }
      }
    })
    expect(model.short.verdict.status).toBe('MANAGEMENT WINDOW')
  })

  it('falls back to the default management window when the position has none: 25 DTE inside 30', () => {
    // A 2027-09-07 short is 25 DTE on 2027-08-13; 23.1% captured stays short of the 50% target.
    // The built-in 21-day window would read HOLD.
    const model = openModel({
      ...background,
      openLegs: { long: LEAPS_85, short: { ...SHORT_118, expiration: '2027-09-07' } },
      snapshots: { ...BACKGROUND_SNAPSHOTS, short: optionSnapshot('1.45', '1.55', '1.50') },
      thresholds: {
        ...NO_OVERRIDES,
        defaults: { profitTargetPercent: 50, managementWindowDte: 30 }
      }
    })
    expect(model.short.verdict).toEqual({
      status: 'MANAGEMENT WINDOW',
      tone: 'gold',
      reason: '25d left · inside the 30-day management window'
    })
  })

  it('reaches the engine with a per-position management window', () => {
    // 7 DTE sits outside a 6-day window and short of a 90% target: HOLD
    const model = openModel({
      ...background,
      thresholds: { overrides: { profitTargetPercent: 90, managementWindowDteOverride: 6 } }
    })
    expect(model.short.verdict).toMatchObject({ status: 'HOLD', tone: 'green' })
  })
})

describe('derivePmccCockpit — closed', () => {
  let closed: PmccCockpitInput

  beforeAll(() => {
    // Cycle 9 expired and recorded 2027-08-20, the LEAPS sold at $33.80 on 2027-08-23 (US-120).
    closed = {
      ...background,
      phase: 'PMCC_CLOSED',
      openLegs: { long: LEAPS_85, short: null },
      timeline: timelineOf(
        withEvents(
          xyzBackground({ valuationDate: '2027-08-23', closedDate: '2027-08-23' }),
          cycle9ExpiredEvent(20),
          leapsCloseEvent(21, '2027-08-23', '33.8000')
        )
      ),
      terminalFinalPnl: '2725.0000',
      price: null,
      snapshots: NO_SNAPSHOTS
    }
  })

  it('shows both lanes CLOSED, muted', () => {
    const model = closedModel(closed)
    expect(model.short.verdict).toEqual({ status: 'CLOSED', tone: 'muted', reason: '' })
    expect(model.leaps.verdict).toEqual({ status: 'CLOSED', tone: 'muted', reason: '' })
  })

  it('names the lanes without live figures', () => {
    const model = closedModel(closed)
    expect(model.short).toMatchObject({ title: 'SHORT CALL', facts: 'position closed' })
    expect(model.leaps).toMatchObject({ title: 'LEAPS', facts: '$85.00 · closed' })
  })

  it('shows the terminal snapshot as the Final P&L', () => {
    expect(closedModel(closed).pnl).toEqual({
      kind: 'final',
      label: 'Final P&L',
      amount: '+$2,725.00',
      tone: 'gain'
    })
  })

  it('freezes the guardrails at the close', () => {
    expect(closedModel(closed).guardrails.map(withoutMeter)).toEqual([
      {
        label: 'EFFECTIVE SHARE COST',
        value: '$91.55',
        sub: '$85.00 strike + $6.55 basis · at close',
        tone: 'muted'
      },
      { label: 'COVERAGE', value: '—', sub: 'position closed', tone: 'muted' },
      { label: 'PREMIUM RECOVERED', value: '70.9%', sub: '$15.95 of $22.50', tone: 'muted' },
      {
        label: 'CYCLES',
        value: '9 · 9 closed · 0 open',
        // 15.95 / 9 = 1.77; covered to 2027-08-20, closed 2027-08-23: 44 + 3 uncovered
        sub: '+$1.77 avg net · 47d uncovered',
        tone: 'default'
      }
    ])
  })

  it('reads no live mark: snapshots and a price change nothing', () => {
    const live = { ...closed, price: '112.00', snapshots: BACKGROUND_SNAPSHOTS }
    expect(derivePmccCockpit(live)).toEqual(derivePmccCockpit(closed))
  })

  it('reads a final loss with the minus sign and the loss tone', () => {
    expect(closedModel({ ...closed, terminalFinalPnl: '-120.5000' }).pnl).toMatchObject({
      amount: '−$120.50',
      tone: 'loss'
    })
  })

  it('reads a break-even close as a gain', () => {
    expect(closedModel({ ...closed, terminalFinalPnl: '0.0000' }).pnl).toMatchObject({
      amount: '+$0.00',
      tone: 'gain'
    })
  })

  it('dashes a Final P&L the terminal snapshot does not carry', () => {
    expect(closedModel({ ...closed, terminalFinalPnl: null }).pnl).toEqual({
      kind: 'final',
      label: 'Final P&L',
      amount: '—',
      tone: null
    })
  })

  it('renders a PMCC closed by assignment (US-111) with its final P&L', () => {
    // Cycle 9 assigned 2027-08-20, the LEAPS exercised to deliver: 118 − 85 − 6.55 = 26.45 × 100
    const model = closedModel({
      ...closed,
      timeline: timelineOf(
        withEvents(
          xyzBackground({
            cycle9AssignedOn: '2027-08-20',
            valuationDate: '2027-08-20',
            closedDate: '2027-08-20'
          }),
          leapsExercisedEvent(21, '2027-08-20')
        )
      ),
      terminalFinalPnl: '2645.0000'
    })
    expect(model.pnl).toMatchObject({ kind: 'final', amount: '+$2,645.00', tone: 'gain' })
    expect(cell(model.guardrails, 'CYCLES')?.value).toBe('9 · 9 closed · 0 open')
  })
})

describe('derivePmccCockpit — a phase this build does not know', () => {
  it('is neutral, labelled with the raw phase, its guardrails frozen', () => {
    const model = derivePmccCockpit({ ...background, phase: 'PMCC_ASSIGNED' })
    expect(model.kind).toBe('neutral')
    if (model.kind !== 'neutral') return
    expect(model.phaseLabel).toBe('PMCC_ASSIGNED')
    expect(model.guardrails.map(withoutMeter)).toEqual([
      {
        label: 'EFFECTIVE SHARE COST',
        value: '$91.55',
        sub: '$85.00 strike + $6.55 basis · no live comparison',
        tone: 'muted'
      },
      { label: 'COVERAGE', value: '—', sub: 'no live comparison', tone: 'muted' },
      { label: 'PREMIUM RECOVERED', value: '70.9%', sub: '$15.95 of $22.50', tone: 'muted' },
      {
        label: 'CYCLES',
        value: '9 · 8 closed · 1 open',
        sub: '+$1.75 avg net · 44d uncovered',
        tone: 'default'
      }
    ])
  })

  it('is neutral, every cell dashed, for a PMCC with no LEAPS leg to read, its phase named', () => {
    const model = derivePmccCockpit({ ...background, ledger: null, openLegs: null, timeline: null })
    expect(model).toEqual({
      kind: 'neutral',
      phaseLabel: 'LEAPS + short call open',
      guardrails: [
        { label: 'EFFECTIVE SHARE COST', value: '—', sub: 'no live comparison', tone: 'muted' },
        { label: 'COVERAGE', value: '—', sub: 'no live comparison', tone: 'muted' },
        { label: 'PREMIUM RECOVERED', value: '—', sub: '—', tone: 'muted' },
        { label: 'CYCLES', value: '—', sub: '—', tone: 'muted' }
      ]
    })
  })
  it.each([
    ['PMCC_CLOSED', 'PMCC Closed'],
    ['PMCC_ASSIGNED', 'PMCC_ASSIGNED']
  ])('names %s as %s when there is no LEAPS leg to read', (phase, label) => {
    const model = derivePmccCockpit({
      ...background,
      phase,
      ledger: null,
      openLegs: null,
      timeline: null
    })
    expect(model).toMatchObject({ kind: 'neutral', phaseLabel: label })
  })
})

describe('derivePmccCockpit — cycles with none closed', () => {
  it('says no cycle has closed yet', () => {
    // $95 · 2028-06-16 LEAPS bought 2027-06-01, no short ever sold: 73 days uncovered
    const model = openModel({
      ...background,
      openLegs: {
        long: {
          strike: '95.0000',
          expiration: '2028-06-16',
          contracts: 1,
          premiumPerContract: '19.8000'
        },
        short: null
      },
      timeline: timelineOf(leapsOnlyInput()),
      snapshots: NO_SNAPSHOTS
    })
    expect(cell(model.guardrails, 'CYCLES')).toEqual({
      label: 'CYCLES',
      value: '0 · 0 closed · 0 open',
      sub: 'no closed cycle yet · 73d uncovered',
      tone: 'default'
    })
  })
})

describe('derivePmccCockpit — premium recovered past the LEAPS cost', () => {
  it('dashes premium recovered when the ledger has no percent, with no meter', () => {
    const model = openModel({
      ...background,
      ledger: { ...BACKGROUND_LEDGER, premiumRecoveredPercent: null }
    })
    expect(cell(model.guardrails, 'PREMIUM RECOVERED')).toEqual({
      label: 'PREMIUM RECOVERED',
      value: '—',
      sub: '$15.95 of $22.50',
      tone: 'default'
    })
  })

  it('fills the meter gold at 100% and beyond', () => {
    const model = openModel({
      ...background,
      ledger: {
        ...BACKGROUND_LEDGER,
        basisPerShare: '0.0000',
        basisTotal: '0.0000',
        shortCreditsPerShare: '22.5000',
        premiumRecoveredPercent: '100.0000'
      }
    })
    expect(cell(model.guardrails, 'PREMIUM RECOVERED')).toEqual({
      label: 'PREMIUM RECOVERED',
      value: '100.0%',
      sub: '$22.50 of $22.50',
      tone: 'gold',
      meter: { fraction: 1, tone: 'gold' }
    })
  })

  it('keeps the meter green just under 100%', () => {
    const model = openModel({
      ...background,
      ledger: { ...BACKGROUND_LEDGER, premiumRecoveredPercent: '99.9999' }
    })
    expect(cell(model.guardrails, 'PREMIUM RECOVERED')).toMatchObject({
      tone: 'default',
      meter: { tone: 'green' }
    })
  })

  it('reads a basis that is not positive in the Net P&L line', () => {
    const model = openModel({
      ...background,
      ledger: { ...BACKGROUND_LEDGER, basisPerShare: '0.0000', basisTotal: '0.0000' }
    })
    expect(model.pnl).toMatchObject({
      percentLine: 'basis not positive · cost basis $0.00 / share'
    })
  })
})
