import { describe, expect, expectTypeOf, it } from 'vitest'
import {
  NO_SHORT_ORDER_DTE,
  pmccNextDecisionDte,
  sortPositionsByDte,
  type PmccOrderLeg,
  type PmccOrderLegs,
  type PositionOrderInput
} from './position-order'

describe('pmccNextDecisionDte', () => {
  it('takes a non-empty legs tuple, so a PMCC with no legs is a type error', () => {
    expectTypeOf<[]>().not.toExtend<Parameters<typeof pmccNextDecisionDte>[0]>()
    expectTypeOf<[PmccOrderLeg]>().toExtend<Parameters<typeof pmccNextDecisionDte>[0]>()
  })

  it('is the short call DTE while a short call is open', () => {
    const legs: PmccOrderLegs = [
      { side: 'LONG', dte: 315 },
      { side: 'SHORT', dte: 14 }
    ]

    expect(pmccNextDecisionDte(legs)).toBe(14)
  })

  it('is the LEAPS DTE while no short call is open', () => {
    expect(pmccNextDecisionDte([{ side: 'LONG', dte: 333 }])).toBe(333)
  })

  it.each([
    ['nearer short first', [14, 42]],
    ['nearer short last', [42, 14]]
  ])('is the nearest of two short calls (%s)', (_order, shortDtes) => {
    const legs: PmccOrderLegs = [
      { side: 'LONG', dte: 315 },
      ...shortDtes.map((dte): PmccOrderLeg => ({ side: 'SHORT', dte }))
    ]

    expect(pmccNextDecisionDte(legs)).toBe(14)
  })

  it('takes the short call over a LEAPS that expires sooner', () => {
    const legs: PmccOrderLegs = [
      { side: 'LONG', dte: 10 },
      { side: 'SHORT', dte: 14 }
    ]

    expect(pmccNextDecisionDte(legs)).toBe(14)
  })
})

describe('sortPositionsByDte', () => {
  it('orders by DTE ascending with null DTE last', () => {
    const items = [
      { id: 'c', dte: null, status: 'ACTIVE' },
      { id: 'a', dte: 40, status: 'ACTIVE' },
      { id: 'b', dte: 5, status: 'ACTIVE' },
      { id: 'd', dte: null, status: 'ACTIVE' }
    ] satisfies (PositionOrderInput & { id: string })[]

    expect(sortPositionsByDte(items).map((i) => i.id)).toEqual(['b', 'a', 'c', 'd'])
  })

  it('returns a new array and leaves the input untouched', () => {
    const items = [
      { id: 'a', dte: 40, status: 'ACTIVE' },
      { id: 'b', dte: 5, status: 'ACTIVE' }
    ] satisfies (PositionOrderInput & { id: string })[]

    const sorted = sortPositionsByDte(items)

    expect(sorted).not.toBe(items)
    expect(items.map((i) => i.id)).toEqual(['a', 'b'])
  })

  it('orders a PMCC by its nearest short call, among the dated wheel rows', () => {
    const items = [
      { id: 'AAPL', dte: 30, status: 'ACTIVE', pmcc: null },
      {
        id: 'XYZ',
        dte: null,
        status: 'ACTIVE',
        pmcc: {
          legs: [
            { side: 'LONG', dte: 315 },
            { side: 'SHORT', dte: 14 }
          ]
        }
      },
      { id: 'MSFT', dte: 10, status: 'ACTIVE', pmcc: null }
    ] satisfies (PositionOrderInput & { id: string })[]

    expect(sortPositionsByDte(items).map((i) => i.id)).toEqual(['MSFT', 'XYZ', 'AAPL'])
  })

  it('orders an active PMCC with only its LEAPS open as DTE 0, ahead of every dated row', () => {
    const items = [
      { id: 'SHARES', dte: null, status: 'ACTIVE', pmcc: null },
      { id: 'XYZ', dte: null, status: 'ACTIVE', pmcc: { legs: [{ side: 'LONG', dte: 333 }] } },
      { id: 'AAPL', dte: 30, status: 'ACTIVE', pmcc: null },
      { id: 'MSFT', dte: 10, status: 'ACTIVE', pmcc: null }
    ] satisfies (PositionOrderInput & { id: string })[]

    expect(sortPositionsByDte(items).map((i) => i.id)).toEqual(['XYZ', 'MSFT', 'AAPL', 'SHARES'])
  })

  it('keeps the relative order of equal DTEs (stable)', () => {
    const items = [
      { id: 'a', dte: 7, status: 'ACTIVE' },
      { id: 'b', dte: 7, status: 'ACTIVE' },
      { id: 'c', dte: 7, status: 'ACTIVE' }
    ] satisfies (PositionOrderInput & { id: string })[]

    expect(sortPositionsByDte(items).map((i) => i.id)).toEqual(['a', 'b', 'c'])
  })

  it('requires a status, so a row cannot omit it and read as an idle PMCC', () => {
    expectTypeOf<{ dte: number | null }>().not.toExtend<PositionOrderInput>()
    expectTypeOf<{ dte: number | null; status: 'ACTIVE' }>().toExtend<PositionOrderInput>()
  })
})

// [US-123] A PMCC with no open short call is ordered as DTE 0, whatever its LEAPS DTE
describe('sortPositionsByDte — PMCC with no open short call (US-123)', () => {
  type Row = PositionOrderInput & { id: string }

  const wheel = (id: string, dte: number | null): Row => ({ id, dte, status: 'ACTIVE', pmcc: null })
  const pmcc = (id: string, legs: PmccOrderLegs, status: Row['status'] = 'ACTIVE'): Row => ({
    id,
    dte: null,
    status,
    pmcc: { legs }
  })
  const idleXyz = (): Row => pmcc('XYZ', [{ side: 'LONG', dte: 287 }])
  const ids = (rows: Row[]): string[] => sortPositionsByDte(rows).map((r) => r.id)

  it('names the order key of an idle PMCC', () => {
    expect(NO_SHORT_ORDER_DTE).toBe(0)
  })

  it('puts the idle PMCC ahead of a 7 DTE wheel and a PMCC whose short is at 12 DTE (story example)', () => {
    const rows = [
      wheel('MSFT', 7),
      pmcc('ABC', [
        { side: 'LONG', dte: 287 },
        { side: 'SHORT', dte: 12 }
      ]),
      idleXyz(),
      wheel('AAPL', null)
    ]

    expect(ids(rows)).toEqual(['XYZ', 'MSFT', 'ABC', 'AAPL'])
  })

  it('orders a wheel at -1 DTE ahead of the idle PMCC and one at 1 DTE after it', () => {
    expect(ids([wheel('ONE', 1), idleXyz(), wheel('PAST', -1)])).toEqual(['PAST', 'XYZ', 'ONE'])
  })

  it.each([
    ['before', [wheel('ZERO', 0), idleXyz()], ['ZERO', 'XYZ']],
    ['after', [idleXyz(), wheel('ZERO', 0)], ['XYZ', 'ZERO']]
  ])(
    'keeps a wheel at 0 DTE listed %s the idle PMCC in its place (stable tie)',
    (_where, rows, expected) => {
      expect(ids(rows)).toEqual(expected)
    }
  )

  it('orders a PMCC whose expired short is still recorded by that short, ahead of an idle PMCC', () => {
    const lapsed = pmcc('LAPSED', [
      { side: 'LONG', dte: 287 },
      { side: 'SHORT', dte: -3 }
    ])

    expect(ids([idleXyz(), lapsed])).toEqual(['LAPSED', 'XYZ'])
  })

  it('orders a closed PMCC by its LEAPS DTE, after a wheel at 30 DTE', () => {
    const closed = pmcc('CLOSED', [{ side: 'LONG', dte: 287 }], 'CLOSED')

    expect(ids([closed, wheel('AAPL', 30)])).toEqual(['AAPL', 'CLOSED'])
  })

  it('leaves the card subline on the LEAPS DTE', () => {
    expect(pmccNextDecisionDte([{ side: 'LONG', dte: 333 }])).toBe(333)
  })
})
