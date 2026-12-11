import { describe, expect, expectTypeOf, it } from 'vitest'
import type { PmccRetiredCycle } from './core/pmcc-cycle'
import {
  AssignCspPayloadSchema,
  PMCC_ASSIGNMENT_SETTLEMENT,
  PmccAssignmentSettlement,
  PmccTriggerEvent,
  type PmccTerminalTriggerEvent,
  ClosePmccShortPayloadSchema,
  CollectIvrNowBatchSchema,
  CreatePmccPositionPayloadSchema,
  ExpirePmccShortPayloadSchema,
  GetOptionSnapshotsPayloadSchema,
  GetStockClosePayloadSchema,
  GetStockQuotesPayloadSchema,
  OpenCcPayloadSchema,
  RollCcPayloadSchema,
  RollCspPayloadSchema,
  SavePmccScreeningCriteriaPayloadSchema,
  SellPmccShortPayloadSchema,
  SetStockQuoteTickersPayloadSchema,
  WatchlistEntryPayloadSchema,
  WatchlistRemovePayloadSchema,
  type AssignPmccShortPositionResult,
  type ClosePmccShortResult,
  type ExpirePmccShortResult,
  type SellPmccShortResult,
  type StockCloseResult
} from './schemas'

const VALID_POSITION_ID = '11111111-1111-4111-8111-111111111111'

describe('AssignCspPayloadSchema', () => {
  it('parses a valid assignment payload', () => {
    expect(
      AssignCspPayloadSchema.parse({
        positionId: VALID_POSITION_ID,
        assignmentDate: '2026-01-17'
      })
    ).toEqual({
      positionId: VALID_POSITION_ID,
      assignmentDate: '2026-01-17'
    })
  })

  it('rejects a non-UUID positionId', () => {
    expect(() =>
      AssignCspPayloadSchema.parse({
        positionId: 'not-a-uuid',
        assignmentDate: '2026-01-17'
      })
    ).toThrow()
  })

  it('rejects a missing assignmentDate', () => {
    expect(() =>
      AssignCspPayloadSchema.parse({
        positionId: VALID_POSITION_ID
      })
    ).toThrow()
  })

  it('rejects an empty payload', () => {
    expect(() => AssignCspPayloadSchema.parse({})).toThrow()
  })
})

const VALID_CC_PAYLOAD = {
  positionId: '11111111-1111-4111-8111-111111111111',
  strike: 182,
  expiration: '2026-02-21',
  contracts: 1,
  premiumPerContract: 2.3
}

describe('OpenCcPayloadSchema', () => {
  it('parses valid payload', () => {
    const result = OpenCcPayloadSchema.parse(VALID_CC_PAYLOAD)
    expect(result.positionId).toBe(VALID_CC_PAYLOAD.positionId)
    expect(result.strike).toBe(182)
    expect(result.contracts).toBe(1)
  })

  it('rejects missing positionId', () => {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { positionId, ...rest } = VALID_CC_PAYLOAD
    expect(() => OpenCcPayloadSchema.parse(rest)).toThrow()
  })

  it('rejects non-positive strike', () => {
    expect(() => OpenCcPayloadSchema.parse({ ...VALID_CC_PAYLOAD, strike: 0 })).toThrow()
  })

  it('rejects non-integer contracts', () => {
    expect(() => OpenCcPayloadSchema.parse({ ...VALID_CC_PAYLOAD, contracts: 1.5 })).toThrow()
  })

  it('accepts optional fillDate when present', () => {
    const result = OpenCcPayloadSchema.parse({ ...VALID_CC_PAYLOAD, fillDate: '2026-01-20' })
    expect(result.fillDate).toBe('2026-01-20')
  })

  it('accepts missing fillDate', () => {
    const result = OpenCcPayloadSchema.parse(VALID_CC_PAYLOAD)
    expect(result.fillDate).toBeUndefined()
  })
})

const VALID_ROLL_CSP_PAYLOAD = {
  positionId: '11111111-1111-4111-8111-111111111111',
  costToClosePerContract: 1.2,
  newPremiumPerContract: 2.8,
  newExpiration: '2026-05-16',
  newStrike: 175
}

describe('RollCspPayloadSchema', () => {
  it('parses a valid roll CSP payload', () => {
    const result = RollCspPayloadSchema.parse(VALID_ROLL_CSP_PAYLOAD)
    expect(result.newExpiration).toBe('2026-05-16')
  })

  it('rejects newExpiration that is not YYYY-MM-DD format', () => {
    expect(() =>
      RollCspPayloadSchema.parse({ ...VALID_ROLL_CSP_PAYLOAD, newExpiration: 'May 16, 2026' })
    ).toThrow()
  })

  it('rejects newExpiration with slashes instead of dashes', () => {
    expect(() =>
      RollCspPayloadSchema.parse({ ...VALID_ROLL_CSP_PAYLOAD, newExpiration: '2026/05/16' })
    ).toThrow()
  })

  it('rejects empty string for newExpiration', () => {
    expect(() =>
      RollCspPayloadSchema.parse({ ...VALID_ROLL_CSP_PAYLOAD, newExpiration: '' })
    ).toThrow()
  })

  // [US-127] tightened only the covered-call roll's fill date; the CSP roll's is unchanged.
  it('still accepts a fillDate that is not YYYY-MM-DD', () => {
    const result = RollCspPayloadSchema.parse({ ...VALID_ROLL_CSP_PAYLOAD, fillDate: '3/19/2027' })
    expect(result.fillDate).toBe('3/19/2027')
  })
})

const VALID_ROLL_CC_PAYLOAD = {
  positionId: '11111111-1111-4111-8111-111111111111',
  costToClosePerContract: 2.5,
  newPremiumPerContract: 3.0,
  newExpiration: '2026-05-16',
  newStrike: 190,
  fillDate: '2026-04-13'
}

describe('RollCcPayloadSchema', () => {
  it('parses valid payload with all fields', () => {
    const result = RollCcPayloadSchema.parse(VALID_ROLL_CC_PAYLOAD)
    expect(result).toEqual(VALID_ROLL_CC_PAYLOAD)
  })

  it('parses valid payload without optional newStrike and fillDate', () => {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { newStrike, fillDate, ...rest } = VALID_ROLL_CC_PAYLOAD
    const result = RollCcPayloadSchema.parse(rest)
    expect(result.positionId).toBe(VALID_ROLL_CC_PAYLOAD.positionId)
    expect(result.newStrike).toBeUndefined()
    expect(result.fillDate).toBeUndefined()
  })

  it('rejects non-UUID positionId', () => {
    expect(
      RollCcPayloadSchema.safeParse({ ...VALID_ROLL_CC_PAYLOAD, positionId: 'not-a-uuid' }).success
    ).toBe(false)
  })

  it('rejects non-positive costToClosePerContract', () => {
    expect(
      RollCcPayloadSchema.safeParse({ ...VALID_ROLL_CC_PAYLOAD, costToClosePerContract: -1 })
        .success
    ).toBe(false)
  })

  it('rejects invalid date format for newExpiration', () => {
    expect(
      RollCcPayloadSchema.safeParse({ ...VALID_ROLL_CC_PAYLOAD, newExpiration: '04/13/2026' })
        .success
    ).toBe(false)
  })

  // [US-127] The fill-date floor compares ISO days as strings, so the fill date must be one.
  it('rejects a fillDate that is not YYYY-MM-DD, on fillDate', () => {
    const result = RollCcPayloadSchema.safeParse({
      ...VALID_ROLL_CC_PAYLOAD,
      fillDate: '3/19/2027'
    })
    expect(result.success).toBe(false)
    expect(result.error?.issues).toEqual([
      expect.objectContaining({ path: ['fillDate'], message: 'Must be a valid date (YYYY-MM-DD)' })
    ])
  })
})

describe('GetStockQuotesPayloadSchema', () => {
  it('accepts a non-empty ticker array', () => {
    expect(() => GetStockQuotesPayloadSchema.parse({ tickers: ['AAPL', 'MSFT'] })).not.toThrow()
  })

  it('accepts an empty ticker array', () => {
    expect(() => GetStockQuotesPayloadSchema.parse({ tickers: [] })).not.toThrow()
  })

  it('rejects a string for tickers', () => {
    const result = GetStockQuotesPayloadSchema.safeParse({ tickers: 'AAPL' })
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.issues.some((i) => i.path.includes('tickers'))).toBe(true)
    }
  })

  it('rejects empty-string ticker entry', () => {
    const result = GetStockQuotesPayloadSchema.safeParse({ tickers: [''] })
    expect(result.success).toBe(false)
  })

  it('rejects ticker longer than 10 chars', () => {
    const result = GetStockQuotesPayloadSchema.safeParse({ tickers: ['ABCDEFGHIJK'] })
    expect(result.success).toBe(false)
  })

  it('rejects array longer than 50', () => {
    const result = GetStockQuotesPayloadSchema.safeParse({ tickers: Array(51).fill('A') })
    expect(result.success).toBe(false)
  })
})

// [US-119] The underlying's close on the short call's expiration day, for the assignment advisory.
describe('GetStockClosePayloadSchema', () => {
  it('parses a ticker and ISO date unchanged', () => {
    expect(GetStockClosePayloadSchema.parse({ ticker: 'XYZ', date: '2027-07-16' })).toEqual({
      ticker: 'XYZ',
      date: '2027-07-16'
    })
  })

  it.each(['X', 'ABCDEFGHIJ'])('accepts a ticker of %s (1 and 10 characters)', (ticker) => {
    expect(GetStockClosePayloadSchema.safeParse({ ticker, date: '2027-07-16' }).success).toBe(true)
  })

  it.each([
    ['', 'too_small'],
    ['ABCDEFGHIJK', 'too_big']
  ])('rejects ticker %j at ticker with %s', (ticker, code) => {
    const result = GetStockClosePayloadSchema.safeParse({ ticker, date: '2027-07-16' })
    expect(result.error?.issues).toHaveLength(1)
    expect(result.error?.issues[0]).toMatchObject({ path: ['ticker'], code })
  })

  it('rejects a US-format date at date with the shared ISO-date message', () => {
    const result = GetStockClosePayloadSchema.safeParse({ ticker: 'XYZ', date: '07/16/2027' })
    expect(result.error?.issues).toHaveLength(1)
    expect(result.error?.issues[0]).toMatchObject({
      path: ['date'],
      code: 'invalid_format',
      message: 'Must be a valid date (YYYY-MM-DD)'
    })
  })

  it('types the result as a 4-dp close or null', () => {
    expectTypeOf<StockCloseResult>().toEqualTypeOf<{ close: string | null }>()
  })
})

describe('SetStockQuoteTickersPayloadSchema', () => {
  it('accepts a non-empty ticker array', () => {
    expect(() =>
      SetStockQuoteTickersPayloadSchema.parse({ tickers: ['AAPL', 'MSFT'] })
    ).not.toThrow()
  })

  it('accepts an empty ticker array', () => {
    expect(() => SetStockQuoteTickersPayloadSchema.parse({ tickers: [] })).not.toThrow()
  })

  it('rejects a string for tickers', () => {
    const result = SetStockQuoteTickersPayloadSchema.safeParse({ tickers: 'AAPL' })
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.issues.some((i) => i.path.includes('tickers'))).toBe(true)
    }
  })

  it('rejects empty-string ticker entry', () => {
    const result = SetStockQuoteTickersPayloadSchema.safeParse({ tickers: [''] })
    expect(result.success).toBe(false)
  })

  it('rejects ticker longer than 10 chars', () => {
    const result = SetStockQuoteTickersPayloadSchema.safeParse({ tickers: ['ABCDEFGHIJK'] })
    expect(result.success).toBe(false)
  })

  it('rejects array longer than 50', () => {
    const result = SetStockQuoteTickersPayloadSchema.safeParse({ tickers: Array(51).fill('A') })
    expect(result.success).toBe(false)
  })
})

describe('GetOptionSnapshotsPayloadSchema', () => {
  it('accepts a non-empty symbol array', () => {
    expect(GetOptionSnapshotsPayloadSchema.parse({ symbols: ['AAPL260516P00180000'] })).toEqual({
      symbols: ['AAPL260516P00180000']
    })
  })

  it('accepts an empty symbol array', () => {
    expect(() => GetOptionSnapshotsPayloadSchema.parse({ symbols: [] })).not.toThrow()
  })

  it('rejects a string for symbols', () => {
    const result = GetOptionSnapshotsPayloadSchema.safeParse({ symbols: 'AAPL260516P00180000' })
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.issues.some((i) => i.path.includes('symbols'))).toBe(true)
    }
  })

  it('rejects empty-string symbol entry', () => {
    const result = GetOptionSnapshotsPayloadSchema.safeParse({ symbols: [''] })
    expect(result.success).toBe(false)
  })

  it('rejects symbol entry longer than 25 chars', () => {
    const result = GetOptionSnapshotsPayloadSchema.safeParse({ symbols: ['A'.repeat(26)] })
    expect(result.success).toBe(false)
  })

  it('rejects array longer than 50', () => {
    const result = GetOptionSnapshotsPayloadSchema.safeParse({
      symbols: Array(51).fill('AAPL260516P00180000')
    })
    expect(result.success).toBe(false)
  })
})

describe('WatchlistEntryPayloadSchema', () => {
  it('accepts a full payload', () => {
    const result = WatchlistEntryPayloadSchema.parse({
      ticker: 'AAPL',
      notes: 'Would own below $180',
      ownBelowPrice: 180,
      ivrTrigger: 50,
      postEarningsOnly: true,
      coreHolding: true
    })
    expect(result).toEqual({
      ticker: 'AAPL',
      notes: 'Would own below $180',
      ownBelowPrice: 180,
      ivrTrigger: 50,
      postEarningsOnly: true,
      coreHolding: true
    })
  })

  it('accepts a ticker-only payload with boolean defaults', () => {
    const result = WatchlistEntryPayloadSchema.parse({ ticker: 'AAPL' })
    expect(result.ticker).toBe('AAPL')
    expect(result.postEarningsOnly).toBe(false)
    expect(result.coreHolding).toBe(false)
  })

  it('uppercases and trims the ticker', () => {
    const result = WatchlistEntryPayloadSchema.parse({ ticker: ' nvda ' })
    expect(result.ticker).toBe('NVDA')
  })

  it('rejects ownBelowPrice <= 0', () => {
    expect(
      WatchlistEntryPayloadSchema.safeParse({ ticker: 'AAPL', ownBelowPrice: 0 }).success
    ).toBe(false)
    expect(
      WatchlistEntryPayloadSchema.safeParse({ ticker: 'AAPL', ownBelowPrice: -5 }).success
    ).toBe(false)
  })

  it('rejects ivrTrigger outside 0-100', () => {
    expect(WatchlistEntryPayloadSchema.safeParse({ ticker: 'AAPL', ivrTrigger: -1 }).success).toBe(
      false
    )
    expect(WatchlistEntryPayloadSchema.safeParse({ ticker: 'AAPL', ivrTrigger: 150 }).success).toBe(
      false
    )
  })

  it('rejects a non-integer ivrTrigger', () => {
    expect(
      WatchlistEntryPayloadSchema.safeParse({ ticker: 'AAPL', ivrTrigger: 50.5 }).success
    ).toBe(false)
  })

  it('rejects notes longer than 500 chars', () => {
    const result = WatchlistEntryPayloadSchema.safeParse({ ticker: 'AAPL', notes: 'a'.repeat(501) })
    expect(result.success).toBe(false)
    expect(result.error?.issues[0]?.message).toBe('Note must be 500 characters or fewer')
  })
})

// Add and update parse through this one schema, so these cases cover both channels.
describe('WatchlistEntryPayloadSchema (update cases)', () => {
  it('accepts a full payload and uppercases the ticker', () => {
    const result = WatchlistEntryPayloadSchema.parse({
      ticker: 'aapl',
      notes: 'x',
      ownBelowPrice: 165,
      ivrTrigger: 50,
      postEarningsOnly: true,
      coreHolding: false
    })
    expect(result).toEqual({
      ticker: 'AAPL',
      notes: 'x',
      ownBelowPrice: 165,
      ivrTrigger: 50,
      postEarningsOnly: true,
      coreHolding: false
    })
  })

  it('accepts a cleared entry and defaults the omitted booleans', () => {
    const result = WatchlistEntryPayloadSchema.parse({
      ticker: 'AAPL',
      notes: null,
      ownBelowPrice: null,
      ivrTrigger: null
    })
    expect(result).toEqual({
      ticker: 'AAPL',
      notes: null,
      ownBelowPrice: null,
      ivrTrigger: null,
      postEarningsOnly: false,
      coreHolding: false
    })
  })

  it('rejects notes longer than 500 chars', () => {
    const result = WatchlistEntryPayloadSchema.safeParse({
      ticker: 'AAPL',
      notes: 'a'.repeat(501)
    })
    expect(result.success).toBe(false)
    expect(result.error?.issues[0]?.path[0]).toBe('notes')
    expect(result.error?.issues[0]?.message).toBe('Note must be 500 characters or fewer')
  })

  it('rejects a malformed ticker', () => {
    const result = WatchlistEntryPayloadSchema.safeParse({ ticker: '12345' })
    expect(result.success).toBe(false)
    expect(result.error?.issues[0]?.message).toBe('Enter a valid ticker symbol')
  })

  it('rejects an out-of-bounds condition value', () => {
    expect(
      WatchlistEntryPayloadSchema.safeParse({ ticker: 'AAPL', ownBelowPrice: 0 }).success
    ).toBe(false)
    expect(WatchlistEntryPayloadSchema.safeParse({ ticker: 'AAPL', ivrTrigger: 101 }).success).toBe(
      false
    )
    expect(
      WatchlistEntryPayloadSchema.safeParse({ ticker: 'AAPL', ivrTrigger: 50.5 }).success
    ).toBe(false)
  })
})

describe('WatchlistRemovePayloadSchema', () => {
  it('accepts { ticker } and normalizes it', () => {
    const result = WatchlistRemovePayloadSchema.parse({ ticker: ' nvda ' })
    expect(result.ticker).toBe('NVDA')
  })
})

// [US-121] The closed-day guard is gone; the one skip left is a run with no market-data credentials.
describe('CollectIvrNowBatchSchema', () => {
  const batch = { successCount: 0, errorCount: 0, skippedCount: 0 }

  it('accepts market_data_unavailable and null', () => {
    expect(
      CollectIvrNowBatchSchema.parse({ ...batch, skippedReason: 'market_data_unavailable' })
        .skippedReason
    ).toBe('market_data_unavailable')
    expect(CollectIvrNowBatchSchema.parse({ ...batch, skippedReason: null }).skippedReason).toBe(
      null
    )
  })

  it.each(['barchart_down', 'market_closed'])('rejects %s', (skippedReason) => {
    expect(CollectIvrNowBatchSchema.safeParse({ ...batch, skippedReason }).success).toBe(false)
  })
})

const PMCC_FIXTURE = {
  strategy: 'PMCC',
  ticker: 'XYZ',
  long: {
    underlying: 'XYZ',
    instrumentType: 'CALL',
    deliverableShares: 100,
    strike: 80,
    expiration: '2027-09-17',
    contracts: 1,
    fillPrice: 25.0,
    fillDate: '2026-09-14',
    fees: 0
  },
  short: {
    underlying: 'XYZ',
    instrumentType: 'CALL',
    deliverableShares: 100,
    strike: 110,
    expiration: '2026-10-16',
    contracts: 1,
    fillPrice: 2.0,
    fillDate: '2026-09-14',
    fees: 0
  }
}

describe('CreatePmccPositionPayloadSchema', () => {
  it('parses the contract fixture payload', () => {
    const result = CreatePmccPositionPayloadSchema.parse(PMCC_FIXTURE)
    expect(result.long.fillPrice).toBe(25)
    expect(result.short.strike).toBe(110)
  })

  it('rejects a non-PMCC strategy', () => {
    const result = CreatePmccPositionPayloadSchema.safeParse({ ...PMCC_FIXTURE, strategy: 'WHEEL' })
    expect(result.success).toBe(false)
    expect(result.error?.issues[0].path).toEqual(['strategy'])
  })

  it('reports a missing LEAPS fill price at long.fillPrice with the LEAPS message', () => {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { fillPrice, ...long } = PMCC_FIXTURE.long
    const result = CreatePmccPositionPayloadSchema.safeParse({ ...PMCC_FIXTURE, long })
    expect(result.error?.issues).toHaveLength(1)
    expect(result.error?.issues[0].path).toEqual(['long', 'fillPrice'])
    expect(result.error?.issues[0].message).toBe('Enter the actual LEAPS fill price.')
  })

  it('reports a missing short-call fill price at short.fillPrice with the short-call message', () => {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { fillPrice, ...short } = PMCC_FIXTURE.short
    const result = CreatePmccPositionPayloadSchema.safeParse({ ...PMCC_FIXTURE, short })
    expect(result.error?.issues).toHaveLength(1)
    expect(result.error?.issues[0].path).toEqual(['short', 'fillPrice'])
    expect(result.error?.issues[0].message).toBe('Enter the actual short-call fill price.')
  })

  it('rejects a malformed short expiration with the shared ISO-date message', () => {
    const result = CreatePmccPositionPayloadSchema.safeParse({
      ...PMCC_FIXTURE,
      short: { ...PMCC_FIXTURE.short, expiration: '10/16/2026' }
    })
    expect(result.error?.issues).toHaveLength(1)
    expect(result.error?.issues[0].path).toEqual(['short', 'expiration'])
    expect(result.error?.issues[0].message).toBe('Must be a valid date (YYYY-MM-DD)')
  })

  it.each([
    ['fees', -1],
    ['contracts', 0],
    ['strike', 0],
    ['deliverableShares', 50]
  ])('leaves %s = %s to the engine (passes Zod)', (field, value) => {
    const result = CreatePmccPositionPayloadSchema.safeParse({
      ...PMCC_FIXTURE,
      long: { ...PMCC_FIXTURE.long, [field]: value }
    })
    expect(result.success).toBe(true)
  })

  it('does not require deliverableShares to be an integer', () => {
    const result = CreatePmccPositionPayloadSchema.safeParse({
      ...PMCC_FIXTURE,
      short: { ...PMCC_FIXTURE.short, deliverableShares: 100.5 }
    })
    expect(result.success).toBe(true)
  })
})

// [US-115] The Background sale: $118.00 · 2027-08-20 · $1.95 · 1 contract · fill 2027-07-23,
// with the data-model's $1.00 fees row.
const SELL_PMCC_SHORT_FIXTURE = {
  positionId: VALID_POSITION_ID,
  strike: 118,
  expiration: '2027-08-20',
  contracts: 1,
  fillPrice: 1.95,
  fillDate: '2027-07-23',
  fees: 1
}

describe('SellPmccShortPayloadSchema', () => {
  it('parses a full payload unchanged', () => {
    expect(SellPmccShortPayloadSchema.parse(SELL_PMCC_SHORT_FIXTURE)).toEqual({
      positionId: VALID_POSITION_ID,
      strike: 118,
      expiration: '2027-08-20',
      contracts: 1,
      fillPrice: 1.95,
      fillDate: '2027-07-23',
      fees: 1
    })
  })

  it('defaults omitted fees to 0', () => {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { fees, ...payload } = SELL_PMCC_SHORT_FIXTURE
    expect(SellPmccShortPayloadSchema.parse(payload).fees).toBe(0)
  })

  it('leaves an omitted fill date undefined for the service to default', () => {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { fillDate, ...payload } = SELL_PMCC_SHORT_FIXTURE
    expect(SellPmccShortPayloadSchema.parse(payload).fillDate).toBeUndefined()
  })

  it.each([
    ['contracts', 0],
    ['fillPrice', 0],
    ['strike', 80]
  ] as const)('leaves %s = %s to the engine (passes Zod)', (field, value) => {
    const result = SellPmccShortPayloadSchema.safeParse({
      ...SELL_PMCC_SHORT_FIXTURE,
      [field]: value
    })
    expect(result.success).toBe(true)
    expect(result.data?.[field]).toBe(value)
  })

  it('rejects a malformed expiration at expiration with the shared ISO-date message', () => {
    const result = SellPmccShortPayloadSchema.safeParse({
      ...SELL_PMCC_SHORT_FIXTURE,
      expiration: '08/20/2027'
    })
    expect(result.error?.issues).toHaveLength(1)
    expect(result.error?.issues[0].path).toEqual(['expiration'])
    expect(result.error?.issues[0].message).toBe('Must be a valid date (YYYY-MM-DD)')
  })

  it('rejects a missing strike at strike', () => {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { strike, ...payload } = SELL_PMCC_SHORT_FIXTURE
    const result = SellPmccShortPayloadSchema.safeParse(payload)
    expect(result.error?.issues).toHaveLength(1)
    expect(result.error?.issues[0].path).toEqual(['strike'])
    expect(result.error?.issues[0].code).toBe('invalid_type')
  })
})

describe('SellPmccShortResult', () => {
  it('narrows the snapshot trigger event to PMCC_SHORT_OPEN', () => {
    expectTypeOf<
      SellPmccShortResult['snapshot']['triggerEvent']
    >().toEqualTypeOf<'PMCC_SHORT_OPEN'>()
  })
})

// [US-119] Retire the open PMCC short call: expire it worthless, or buy it back early. Zod
// checks shape and ISO dates only; every range (cost > 0, fees ≥ 0, fill-date window) is the
// engine's rule, so a bypass still gets the domain message.
describe('ExpirePmccShortPayloadSchema', () => {
  it('parses a position id unchanged', () => {
    expect(ExpirePmccShortPayloadSchema.parse({ positionId: VALID_POSITION_ID })).toEqual({
      positionId: VALID_POSITION_ID
    })
  })

  it('drops a fill date the caller sends — the expiration is fixed to the contract', () => {
    expect(
      ExpirePmccShortPayloadSchema.parse({ positionId: VALID_POSITION_ID, fillDate: '2027-07-10' })
    ).toEqual({ positionId: VALID_POSITION_ID })
  })

  it('rejects a non-UUID position id at positionId with invalid_format', () => {
    const result = ExpirePmccShortPayloadSchema.safeParse({ positionId: 'not-a-uuid' })
    expect(result.error?.issues).toHaveLength(1)
    expect(result.error?.issues[0]).toMatchObject({ path: ['positionId'], code: 'invalid_format' })
  })
})

const CLOSE_PMCC_SHORT_FIXTURE = {
  positionId: VALID_POSITION_ID,
  costToClosePerContract: 0.55,
  fillDate: '2027-04-02',
  fees: 1
}

describe('ClosePmccShortPayloadSchema', () => {
  it('parses a full payload unchanged', () => {
    expect(ClosePmccShortPayloadSchema.parse(CLOSE_PMCC_SHORT_FIXTURE)).toEqual({
      positionId: VALID_POSITION_ID,
      costToClosePerContract: 0.55,
      fillDate: '2027-04-02',
      fees: 1
    })
  })

  it('leaves an omitted fill date and fees undefined for the service to default', () => {
    const parsed = ClosePmccShortPayloadSchema.parse({
      positionId: VALID_POSITION_ID,
      costToClosePerContract: 0.55
    })
    expect(parsed).toStrictEqual({ positionId: VALID_POSITION_ID, costToClosePerContract: 0.55 })
  })

  it.each([
    ['costToClosePerContract', 0],
    ['fees', -1]
  ] as const)('leaves %s = %s to the engine (passes Zod)', (field, value) => {
    const result = ClosePmccShortPayloadSchema.safeParse({
      ...CLOSE_PMCC_SHORT_FIXTURE,
      [field]: value
    })
    expect(result.success).toBe(true)
    expect(result.data?.[field]).toBe(value)
  })

  it('rejects a non-UUID position id at positionId with invalid_format', () => {
    const result = ClosePmccShortPayloadSchema.safeParse({
      ...CLOSE_PMCC_SHORT_FIXTURE,
      positionId: 'not-a-uuid'
    })
    expect(result.error?.issues).toHaveLength(1)
    expect(result.error?.issues[0]).toMatchObject({ path: ['positionId'], code: 'invalid_format' })
  })

  it('rejects a string cost at costToClosePerContract with invalid_type', () => {
    const result = ClosePmccShortPayloadSchema.safeParse({
      ...CLOSE_PMCC_SHORT_FIXTURE,
      costToClosePerContract: '0.55'
    })
    expect(result.error?.issues).toHaveLength(1)
    expect(result.error?.issues[0]).toMatchObject({
      path: ['costToClosePerContract'],
      code: 'invalid_type'
    })
  })

  it('rejects a missing cost at costToClosePerContract with invalid_type', () => {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { costToClosePerContract, ...payload } = CLOSE_PMCC_SHORT_FIXTURE
    const result = ClosePmccShortPayloadSchema.safeParse(payload)
    expect(result.error?.issues).toHaveLength(1)
    expect(result.error?.issues[0]).toMatchObject({
      path: ['costToClosePerContract'],
      code: 'invalid_type'
    })
  })

  it('rejects a US-format fill date at fillDate with the shared ISO-date message', () => {
    const result = ClosePmccShortPayloadSchema.safeParse({
      ...CLOSE_PMCC_SHORT_FIXTURE,
      fillDate: '04/02/2027'
    })
    expect(result.error?.issues).toHaveLength(1)
    expect(result.error?.issues[0]).toMatchObject({
      path: ['fillDate'],
      code: 'invalid_format',
      message: 'Must be a valid date (YYYY-MM-DD)'
    })
  })

  it('rejects a string fees value at fees with invalid_type', () => {
    const result = ClosePmccShortPayloadSchema.safeParse({ ...CLOSE_PMCC_SHORT_FIXTURE, fees: '1' })
    expect(result.error?.issues).toHaveLength(1)
    expect(result.error?.issues[0]).toMatchObject({ path: ['fees'], code: 'invalid_type' })
  })
})

describe('retire PMCC short result types', () => {
  it('pins the expiration result to an EXPIRE leg, a PMCC_SHORT_EXPIRED snapshot and an EXPIRED cycle', () => {
    expectTypeOf<ExpirePmccShortResult['leg']['legRole']>().toEqualTypeOf<'SHORT_CALL_EXPIRED'>()
    expectTypeOf<ExpirePmccShortResult['leg']['action']>().toEqualTypeOf<'EXPIRE'>()
    expectTypeOf<
      ExpirePmccShortResult['snapshot']['triggerEvent']
    >().toEqualTypeOf<'PMCC_SHORT_EXPIRED'>()
    expectTypeOf<
      ExpirePmccShortResult['cycle']
    >().toEqualTypeOf<PmccRetiredCycle<'EXPIRED'> | null>()
  })

  it('pins the close-early result to a BUY leg, a PMCC_SHORT_CLOSED snapshot and a CLOSED cycle', () => {
    expectTypeOf<ClosePmccShortResult['leg']['legRole']>().toEqualTypeOf<'SHORT_CALL_CLOSE'>()
    expectTypeOf<ClosePmccShortResult['leg']['action']>().toEqualTypeOf<'BUY'>()
    expectTypeOf<
      ClosePmccShortResult['snapshot']['triggerEvent']
    >().toEqualTypeOf<'PMCC_SHORT_CLOSED'>()
    expectTypeOf<ClosePmccShortResult['cycle']>().toEqualTypeOf<PmccRetiredCycle<'CLOSED'> | null>()
  })

  it('keeps both results in PMCC_OPEN with a null final P&L', () => {
    expectTypeOf<ExpirePmccShortResult['position']['phase']>().toEqualTypeOf<'PMCC_OPEN'>()
    expectTypeOf<ClosePmccShortResult['position']['phase']>().toEqualTypeOf<'PMCC_OPEN'>()
    expectTypeOf<ExpirePmccShortResult['snapshot']['finalPnl']>().toEqualTypeOf<null>()
    expectTypeOf<ClosePmccShortResult['snapshot']['finalPnl']>().toEqualTypeOf<null>()
  })
})

// [US-110] The PMCC save payload — the document minus maxSpreadAbsolute; per-field
// bounds only, the cross-field rules are the service's.
const PMCC_CRITERIA_PAYLOAD = {
  longDeltaMin: '0.70',
  longDeltaMax: '0.85',
  longDteMin: 180,
  longDteMax: 540,
  shortDeltaMin: '0.25',
  shortDeltaMax: '0.35',
  shortDteMin: 20,
  shortDteMax: 45,
  maxDebitToWidthPercent: '90',
  minOpenInterest: 200,
  maxSpreadPercent: '10',
  minIvRank: '30',
  maxIvRank: '55',
  earningsHandling: 'exclude'
}

describe('SavePmccScreeningCriteriaPayloadSchema', () => {
  it('parses a full payload unchanged', () => {
    expect(SavePmccScreeningCriteriaPayloadSchema.parse(PMCC_CRITERIA_PAYLOAD)).toEqual(
      PMCC_CRITERIA_PAYLOAD
    )
  })

  it('accepts both IV-rank ends disabled as null', () => {
    const result = SavePmccScreeningCriteriaPayloadSchema.safeParse({
      ...PMCC_CRITERIA_PAYLOAD,
      minIvRank: null,
      maxIvRank: null
    })
    expect(result.data).toMatchObject({ minIvRank: null, maxIvRank: null })
  })

  it('strips an extra maxSpreadAbsolute key, as the wheel schema does', () => {
    const result = SavePmccScreeningCriteriaPayloadSchema.safeParse({
      ...PMCC_CRITERIA_PAYLOAD,
      maxSpreadAbsolute: '0.50'
    })
    expect(result.data).toEqual(PMCC_CRITERIA_PAYLOAD)
  })

  it.each([
    ['maxIvRank', '120', 'IV rank ceiling must be between 0 and 100'],
    ['minIvRank', '101', 'IV rank floor must be between 0 and 100'],
    ['longDteMax', 731, 'LEAPS DTE must be at most 730'],
    ['longDteMin', 0, 'DTE must be at least 1'],
    ['shortDteMax', 366, 'DTE must be at most 365'],
    ['maxDebitToWidthPercent', '0', 'Max debit / width must be between 1% and 100%'],
    ['longDeltaMax', '1.5', 'Delta must be between 0.01 and 0.99'],
    ['maxSpreadPercent', '51', 'Max spread must be between 1% and 50%'],
    ['minOpenInterest', -1, 'Open interest floor cannot be negative']
  ])('rejects %s = %j at that path with %j', (field, value, message) => {
    const result = SavePmccScreeningCriteriaPayloadSchema.safeParse({
      ...PMCC_CRITERIA_PAYLOAD,
      [field]: value
    })
    expect(result.error?.issues).toHaveLength(1)
    expect(result.error?.issues[0]).toMatchObject({ path: [field], message })
  })

  it('accepts a LEAPS DTE maximum of exactly 730', () => {
    const result = SavePmccScreeningCriteriaPayloadSchema.safeParse({
      ...PMCC_CRITERIA_PAYLOAD,
      longDteMax: 730
    })
    expect(result.data).toMatchObject({ longDteMax: 730 })
  })

  it('leaves an overlapping window to the service', () => {
    const result = SavePmccScreeningCriteriaPayloadSchema.safeParse({
      ...PMCC_CRITERIA_PAYLOAD,
      longDteMin: 40
    })
    expect(result.data).toMatchObject({ longDteMin: 40, shortDteMax: 45 })
  })
})

describe('PmccTriggerEvent — assignment triggers', () => {
  it.each(['PMCC_ASSIGNMENT_CLOSED', 'PMCC_SHORT_ASSIGNED'] as const)(
    'contains %s exactly once',
    (trigger) => {
      expect(PmccTriggerEvent.options.filter((t) => t === trigger)).toHaveLength(1)
    }
  )

  it('makes both closing triggers terminal', () => {
    expectTypeOf<PmccTerminalTriggerEvent>().toEqualTypeOf<
      'PMCC_LEAPS_CLOSED' | 'PMCC_ASSIGNMENT_CLOSED'
    >()
  })
})

describe('PMCC_ASSIGNMENT_SETTLEMENT', () => {
  it('names the three settlements', () => {
    expect(PmccAssignmentSettlement.options).toEqual([
      'EXERCISE',
      'SELL_AND_COVER',
      'COVER_AND_KEEP'
    ])
  })

  it('closes the position when the LEAPS is exercised', () => {
    expect(PMCC_ASSIGNMENT_SETTLEMENT.EXERCISE).toEqual({
      closes: true,
      phase: 'PMCC_CLOSED',
      triggerEvent: 'PMCC_ASSIGNMENT_CLOSED',
      leapsRole: 'LEAPS_EXERCISED'
    })
  })

  it('closes the position when the LEAPS is sold and shares are bought', () => {
    expect(PMCC_ASSIGNMENT_SETTLEMENT.SELL_AND_COVER).toEqual({
      closes: true,
      phase: 'PMCC_CLOSED',
      triggerEvent: 'PMCC_ASSIGNMENT_CLOSED',
      leapsRole: 'LEAPS_CLOSE'
    })
  })

  it('keeps the position open when the trader covers and keeps the LEAPS', () => {
    expect(PMCC_ASSIGNMENT_SETTLEMENT.COVER_AND_KEEP).toEqual({
      closes: false,
      phase: 'PMCC_OPEN',
      triggerEvent: 'PMCC_SHORT_ASSIGNED',
      leapsRole: null
    })
  })
})

describe('AssignPmccShortPositionResult', () => {
  it('narrowing on the settlement narrows the figures with it', () => {
    type Exercised = Extract<AssignPmccShortPositionResult, { settlement: 'EXERCISE' }>
    type Sold = Extract<AssignPmccShortPositionResult, { settlement: 'SELL_AND_COVER' }>
    expectTypeOf<Exercised['figures']['settlement']>().toEqualTypeOf<'EXERCISE'>()
    expectTypeOf<Sold['figures']['settlement']>().toEqualTypeOf<'SELL_AND_COVER'>()
  })
})
