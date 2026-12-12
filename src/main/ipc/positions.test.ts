import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GetPositionResult } from '../schemas'
import { ValidationError } from '../core/lifecycle'
import { createIvRunState, type IvRunState } from '../services/iv-run-state'

const assignCspPosition = vi.fn()
const createPosition = vi.fn()
const createPmccPosition = vi.fn()
const closeCspPosition = vi.fn()
const closeCoveredCallPosition = vi.fn()
const expireCcPosition = vi.fn()
const expireCspPosition = vi.fn()
const getPositionDetail = vi.fn()
const listPositions = vi.fn()
const openCoveredCallPosition = vi.fn()
const recordCallAwayPosition = vi.fn()
const rollCspPosition = vi.fn()
const rollCcPosition = vi.fn()
const rollPmccShortCallPosition = vi.fn()
const rollPmccLeapsPosition = vi.fn()
const savePositionAlertOverrides = vi.fn()

vi.mock('electron', () => ({
  ipcMain: {
    handle: vi.fn()
  }
}))

vi.mock('../logger', () => ({
  logger: {
    error: vi.fn()
  }
}))

vi.mock('../services/positions', () => ({
  assignCspPosition,
  createPosition,
  createPmccPosition,
  closeCspPosition,
  expireCcPosition,
  expireCspPosition,
  getPositionDetail,
  listPositions,
  openCoveredCallPosition
}))

vi.mock('../services/close-covered-call-position', () => ({
  closeCoveredCallPosition
}))

vi.mock('../services/record-call-away-position', () => ({
  recordCallAwayPosition
}))

vi.mock('../services/roll-csp-position', () => ({
  rollCspPosition
}))

vi.mock('../services/roll-cc-position', () => ({
  rollCcPosition
}))

vi.mock('../services/roll-pmcc-short-call-position', () => ({
  rollPmccShortCallPosition
}))

vi.mock('../services/roll-pmcc-leaps-position', () => ({
  rollPmccLeapsPosition
}))

vi.mock('../services/save-position-alert-overrides', () => ({
  savePositionAlertOverrides
}))

const POSITION_ID = '6f1c2d3e-4a5b-4c6d-8e7f-9a0b1c2d3e4f'

// [US-128] 00:30 on 2027-07-17 in New York — still the 16th in Chicago. Every action is handed
// the Eastern day of the injected clock, and the list counts DTE from the same clock.
const LATE_NIGHT_ET = (): Date => new Date('2027-07-17T04:30:00.000Z')
const LATE_NIGHT_TODAY = { today: '2027-07-17' }

function getRegisteredHandler(
  calls: Array<[string, (...args: unknown[]) => unknown]>,
  channel: string
): ((...args: unknown[]) => unknown) | undefined {
  return calls.find(([registeredChannel]) => registeredChannel === channel)?.[1]
}

type IpcHandler = (...args: unknown[]) => unknown

type HandlerDeps = {
  ivrOnDemand?: { collect: () => Promise<void> }
  getCurrentDate?: () => Date
  runState?: IvRunState
}

async function registerAndGetChannelHandler(
  channel: string,
  db: never,
  deps: HandlerDeps = {}
): Promise<IpcHandler | undefined> {
  const { ipcMain } = await import('electron')
  const { registerPositionsHandlers } = await import('./positions')
  registerPositionsHandlers(db, deps)
  return getRegisteredHandler(
    vi.mocked(ipcMain.handle).mock.calls as Array<[string, IpcHandler]>,
    channel
  )
}

describe('registerPositionsHandlers', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    assignCspPosition.mockReset()
    createPosition.mockReset()
    createPmccPosition.mockReset()
    closeCspPosition.mockReset()
    closeCoveredCallPosition.mockReset()
    expireCcPosition.mockReset()
    expireCspPosition.mockReset()
    getPositionDetail.mockReset()
    listPositions.mockReset()
    openCoveredCallPosition.mockReset()
    recordCallAwayPosition.mockReset()
    rollCspPosition.mockReset()
    rollCcPosition.mockReset()
    rollPmccShortCallPosition.mockReset()
    rollPmccLeapsPosition.mockReset()
    savePositionAlertOverrides.mockReset()
  })

  it('registers a positions:assign-csp handler', async () => {
    const { ipcMain } = await import('electron')
    const { registerPositionsHandlers } = await import('./positions')

    registerPositionsHandlers({} as never)

    expect(vi.mocked(ipcMain.handle)).toHaveBeenCalledWith(
      'positions:assign-csp',
      expect.any(Function)
    )
  })

  it('positions:assign-csp returns ok:true and a HOLDING_SHARES position for valid payloads', async () => {
    const { ipcMain } = await import('electron')
    const { registerPositionsHandlers } = await import('./positions')
    const db = {} as never

    assignCspPosition.mockReturnValue({
      position: {
        id: 'position-1',
        ticker: 'AAPL',
        phase: 'HOLDING_SHARES',
        status: 'ACTIVE',
        closedDate: null
      }
    })

    registerPositionsHandlers(db, { getCurrentDate: LATE_NIGHT_ET })

    const handler = getRegisteredHandler(
      vi.mocked(ipcMain.handle).mock.calls as Array<[string, (...args: unknown[]) => unknown]>,
      'positions:assign-csp'
    )

    const result = await handler?.(null, {
      positionId: '11111111-1111-4111-8111-111111111111',
      assignmentDate: '2026-01-17'
    })

    expect(assignCspPosition).toHaveBeenCalledWith(
      db,
      '11111111-1111-4111-8111-111111111111',
      {
        positionId: '11111111-1111-4111-8111-111111111111',
        assignmentDate: '2026-01-17'
      },
      LATE_NIGHT_TODAY
    )
    expect(result).toMatchObject({
      ok: true,
      position: { phase: 'HOLDING_SHARES' }
    })
  })

  it('positions:assign-csp returns ok:false when assignmentDate is missing', async () => {
    const { ipcMain } = await import('electron')
    const { registerPositionsHandlers } = await import('./positions')

    registerPositionsHandlers({} as never)

    const handler = getRegisteredHandler(
      vi.mocked(ipcMain.handle).mock.calls as Array<[string, (...args: unknown[]) => unknown]>,
      'positions:assign-csp'
    )

    const result = await handler?.(null, {
      positionId: '11111111-1111-4111-8111-111111111111'
    })

    expect(result).toMatchObject({
      ok: false,
      errors: [expect.objectContaining({ field: 'assignmentDate' })]
    })
  })

  it('positions:assign-csp returns ok:false when positionId is not a UUID', async () => {
    const { ipcMain } = await import('electron')
    const { registerPositionsHandlers } = await import('./positions')

    registerPositionsHandlers({} as never)

    const handler = getRegisteredHandler(
      vi.mocked(ipcMain.handle).mock.calls as Array<[string, (...args: unknown[]) => unknown]>,
      'positions:assign-csp'
    )

    const result = await handler?.(null, {
      positionId: 'not-a-uuid',
      assignmentDate: '2026-01-17'
    })

    expect(result).toMatchObject({
      ok: false,
      errors: [expect.objectContaining({ field: 'positionId' })]
    })
  })

  it('registers a positions:open-cc handler', async () => {
    const { ipcMain } = await import('electron')
    const { registerPositionsHandlers } = await import('./positions')

    registerPositionsHandlers({} as never)

    expect(vi.mocked(ipcMain.handle)).toHaveBeenCalledWith(
      'positions:open-cc',
      expect.any(Function)
    )
  })

  it('positions:open-cc returns ok:true with position, leg, and snapshot on success', async () => {
    const { ipcMain } = await import('electron')
    const { registerPositionsHandlers } = await import('./positions')
    const db = {} as never

    openCoveredCallPosition.mockReturnValue({
      position: {
        id: 'position-1',
        ticker: 'AAPL',
        phase: 'CC_OPEN',
        status: 'ACTIVE',
        closedDate: null
      },
      leg: { legRole: 'CC_OPEN', action: 'SELL', instrumentType: 'CALL' },
      costBasisSnapshot: { basisPerShare: '174.2000', totalPremiumCollected: '580.0000' }
    })

    registerPositionsHandlers(db)

    const handler = getRegisteredHandler(
      vi.mocked(ipcMain.handle).mock.calls as Array<[string, (...args: unknown[]) => unknown]>,
      'positions:open-cc'
    )

    const result = await handler?.(null, {
      positionId: '11111111-1111-4111-8111-111111111111',
      strike: 182,
      expiration: '2026-02-21',
      contracts: 1,
      premiumPerContract: 2.3
    })

    expect(result).toMatchObject({
      ok: true,
      position: { phase: 'CC_OPEN' },
      leg: { legRole: 'CC_OPEN' },
      costBasisSnapshot: { basisPerShare: '174.2000' }
    })
  })

  it('positions:open-cc returns ok:false with validation errors on invalid payload', async () => {
    const { ipcMain } = await import('electron')
    const { registerPositionsHandlers } = await import('./positions')

    registerPositionsHandlers({} as never)

    const handler = getRegisteredHandler(
      vi.mocked(ipcMain.handle).mock.calls as Array<[string, (...args: unknown[]) => unknown]>,
      'positions:open-cc'
    )

    // Missing required fields
    const result = await handler?.(null, {})

    expect(result).toMatchObject({ ok: false })
    expect((result as { errors: unknown[] }).errors).toBeDefined()
  })

  it('positions:open-cc returns ok:false when phase is wrong', async () => {
    const { ipcMain } = await import('electron')
    const { registerPositionsHandlers } = await import('./positions')
    const db = {} as never
    const { ValidationError } = await import('../core/lifecycle')

    openCoveredCallPosition.mockImplementation(() => {
      throw new ValidationError(
        '__phase__',
        'invalid_phase',
        'Position is not in HOLDING_SHARES phase'
      )
    })

    registerPositionsHandlers(db)

    const handler = getRegisteredHandler(
      vi.mocked(ipcMain.handle).mock.calls as Array<[string, (...args: unknown[]) => unknown]>,
      'positions:open-cc'
    )

    const result = await handler?.(null, {
      positionId: '11111111-1111-4111-8111-111111111111',
      strike: 182,
      expiration: '2026-02-21',
      contracts: 1,
      premiumPerContract: 2.3
    })

    expect(result).toMatchObject({ ok: false })
  })

  it('registers a positions:close-cc-early handler', async () => {
    const { ipcMain } = await import('electron')
    const { registerPositionsHandlers } = await import('./positions')

    registerPositionsHandlers({} as never)

    expect(vi.mocked(ipcMain.handle)).toHaveBeenCalledWith(
      'positions:close-cc-early',
      expect.any(Function)
    )
  })

  it('positions:close-cc-early returns ok:true with HOLDING_SHARES position and ccLegPnl for valid payload', async () => {
    const { ipcMain } = await import('electron')
    const { registerPositionsHandlers } = await import('./positions')
    const db = {} as never

    closeCoveredCallPosition.mockReturnValue({
      position: {
        id: '11111111-1111-4111-8111-111111111111',
        ticker: 'AAPL',
        phase: 'HOLDING_SHARES',
        status: 'ACTIVE',
        closedDate: null
      },
      leg: { id: 'leg-1', legRole: 'CC_CLOSE', action: 'BUY' },
      ccLegPnl: '120.0000'
    })

    registerPositionsHandlers(db)

    const handler = getRegisteredHandler(
      vi.mocked(ipcMain.handle).mock.calls as Array<[string, (...args: unknown[]) => unknown]>,
      'positions:close-cc-early'
    )

    const result = await handler?.(null, {
      positionId: '11111111-1111-4111-8111-111111111111',
      closePricePerContract: 1.1,
      fillDate: '2026-02-01'
    })

    expect(result).toMatchObject({
      ok: true,
      position: { phase: 'HOLDING_SHARES' },
      ccLegPnl: '120.0000'
    })
  })

  it('positions:close-cc-early returns ok:false for invalid_phase (position not in CC_OPEN)', async () => {
    const { ipcMain } = await import('electron')
    const { registerPositionsHandlers } = await import('./positions')
    const db = {} as never
    const { ValidationError } = await import('../core/lifecycle')

    closeCoveredCallPosition.mockImplementation(() => {
      throw new ValidationError(
        '__phase__',
        'invalid_phase',
        'No open covered call on this position'
      )
    })

    registerPositionsHandlers(db)

    const handler = getRegisteredHandler(
      vi.mocked(ipcMain.handle).mock.calls as Array<[string, (...args: unknown[]) => unknown]>,
      'positions:close-cc-early'
    )

    const result = await handler?.(null, {
      positionId: '11111111-1111-4111-8111-111111111111',
      closePricePerContract: 1.1,
      fillDate: '2026-02-01'
    })

    expect(result).toMatchObject({ ok: false })
    expect((result as { errors: unknown[] }).errors).toBeDefined()
  })

  it('positions:close-cc-early returns ok:false for zero closePricePerContract (Zod validation)', async () => {
    const { ipcMain } = await import('electron')
    const { registerPositionsHandlers } = await import('./positions')

    registerPositionsHandlers({} as never)

    const handler = getRegisteredHandler(
      vi.mocked(ipcMain.handle).mock.calls as Array<[string, (...args: unknown[]) => unknown]>,
      'positions:close-cc-early'
    )

    const result = await handler?.(null, {
      positionId: '11111111-1111-4111-8111-111111111111',
      closePricePerContract: 0
    })

    expect(result).toMatchObject({ ok: false })
    expect((result as { errors: unknown[] }).errors).toBeDefined()
  })

  it('positions:close-cc-early returns ok:false for invalid positionId (Zod validation)', async () => {
    const { ipcMain } = await import('electron')
    const { registerPositionsHandlers } = await import('./positions')

    registerPositionsHandlers({} as never)

    const handler = getRegisteredHandler(
      vi.mocked(ipcMain.handle).mock.calls as Array<[string, (...args: unknown[]) => unknown]>,
      'positions:close-cc-early'
    )

    const result = await handler?.(null, {
      positionId: 'not-a-uuid',
      closePricePerContract: 1.1
    })

    expect(result).toMatchObject({ ok: false })
    expect((result as { errors: unknown[] }).errors).toBeDefined()
  })

  it('registers a positions:record-call-away handler', async () => {
    const { ipcMain } = await import('electron')
    const { registerPositionsHandlers } = await import('./positions')

    registerPositionsHandlers({} as never)

    expect(vi.mocked(ipcMain.handle)).toHaveBeenCalledWith(
      'positions:record-call-away',
      expect.any(Function)
    )
  })

  it('positions:record-call-away returns ok:true with WHEEL_COMPLETE position and finalPnl for valid positionId', async () => {
    const { ipcMain } = await import('electron')
    const { registerPositionsHandlers } = await import('./positions')
    const db = {} as never

    recordCallAwayPosition.mockReturnValue({
      position: {
        id: '11111111-1111-4111-8111-111111111111',
        ticker: 'AAPL',
        phase: 'WHEEL_COMPLETE',
        status: 'CLOSED',
        closedDate: '2026-02-21'
      },
      leg: { legRole: 'CALLED_AWAY', action: 'EXERCISE', instrumentType: 'CALL' },
      costBasisSnapshot: {
        basisPerShare: '174.2000',
        totalPremiumCollected: '580.0000',
        finalPnl: '780.0000'
      },
      finalPnl: '780.0000',
      cycleDays: 99,
      annualizedReturn: '16.5084',
      basisPerShare: '174.2000'
    })

    registerPositionsHandlers(db)

    const handler = getRegisteredHandler(
      vi.mocked(ipcMain.handle).mock.calls as Array<[string, (...args: unknown[]) => unknown]>,
      'positions:record-call-away'
    )

    const result = await handler?.(null, {
      positionId: '11111111-1111-4111-8111-111111111111'
    })

    expect(result).toMatchObject({
      ok: true,
      position: { phase: 'WHEEL_COMPLETE' },
      finalPnl: '780.0000'
    })
  })

  it('positions:record-call-away returns ok:false when positionId is not a UUID', async () => {
    const { ipcMain } = await import('electron')
    const { registerPositionsHandlers } = await import('./positions')

    registerPositionsHandlers({} as never)

    const handler = getRegisteredHandler(
      vi.mocked(ipcMain.handle).mock.calls as Array<[string, (...args: unknown[]) => unknown]>,
      'positions:record-call-away'
    )

    const result = await handler?.(null, { positionId: 'not-a-uuid' })

    expect(result).toMatchObject({ ok: false })
    expect((result as { errors: { field: string }[] }).errors).toEqual(
      expect.arrayContaining([expect.objectContaining({ field: 'positionId' })])
    )
  })

  it('positions:record-call-away returns ok:false for invalid_phase (not in CC_OPEN)', async () => {
    const { ipcMain } = await import('electron')
    const { registerPositionsHandlers } = await import('./positions')
    const db = {} as never
    const { ValidationError } = await import('../core/lifecycle')

    recordCallAwayPosition.mockImplementation(() => {
      throw new ValidationError(
        '__phase__',
        'invalid_phase',
        'No open covered call on this position'
      )
    })

    registerPositionsHandlers(db)

    const handler = getRegisteredHandler(
      vi.mocked(ipcMain.handle).mock.calls as Array<[string, (...args: unknown[]) => unknown]>,
      'positions:record-call-away'
    )

    const result = await handler?.(null, {
      positionId: '11111111-1111-4111-8111-111111111111'
    })

    expect(result).toMatchObject({
      ok: false,
      errors: [expect.objectContaining({ field: '__phase__', code: 'invalid_phase' })]
    })
  })

  it('positions:record-call-away returns ok:false for multi_contract_unsupported', async () => {
    const { ipcMain } = await import('electron')
    const { registerPositionsHandlers } = await import('./positions')
    const db = {} as never
    const { ValidationError } = await import('../core/lifecycle')

    recordCallAwayPosition.mockImplementation(() => {
      throw new ValidationError(
        'contracts',
        'multi_contract_unsupported',
        'Multi-contract call-away is not yet supported'
      )
    })

    registerPositionsHandlers(db)

    const handler = getRegisteredHandler(
      vi.mocked(ipcMain.handle).mock.calls as Array<[string, (...args: unknown[]) => unknown]>,
      'positions:record-call-away'
    )

    const result = await handler?.(null, {
      positionId: '11111111-1111-4111-8111-111111111111'
    })

    expect(result).toMatchObject({
      ok: false,
      errors: [expect.objectContaining({ field: 'contracts', code: 'multi_contract_unsupported' })]
    })
  })

  it('registers a positions:expire-cc handler', async () => {
    const { ipcMain } = await import('electron')
    const { registerPositionsHandlers } = await import('./positions')

    registerPositionsHandlers({} as never)

    expect(vi.mocked(ipcMain.handle)).toHaveBeenCalledWith(
      'positions:expire-cc',
      expect.any(Function)
    )
  })

  it('positions:expire-cc returns ok:true with position, leg, costBasisSnapshot, sharesHeld for valid payload', async () => {
    const { ipcMain } = await import('electron')
    const { registerPositionsHandlers } = await import('./positions')
    const db = {} as never

    expireCcPosition.mockReturnValue({
      position: {
        id: '11111111-1111-4111-8111-111111111111',
        ticker: 'AAPL',
        phase: 'HOLDING_SHARES',
        status: 'ACTIVE',
        closedDate: null
      },
      leg: { legRole: 'CC_EXPIRED', action: 'EXPIRE', instrumentType: 'CALL' },
      costBasisSnapshot: { basisPerShare: '174.2000', totalPremiumCollected: '580.0000' },
      sharesHeld: 100
    })

    registerPositionsHandlers(db, { getCurrentDate: LATE_NIGHT_ET })

    const handler = getRegisteredHandler(
      vi.mocked(ipcMain.handle).mock.calls as Array<[string, (...args: unknown[]) => unknown]>,
      'positions:expire-cc'
    )

    const result = await handler?.(null, {
      positionId: '11111111-1111-4111-8111-111111111111'
    })

    expect(expireCcPosition).toHaveBeenCalledWith(
      db,
      '11111111-1111-4111-8111-111111111111',
      {
        positionId: '11111111-1111-4111-8111-111111111111'
      },
      LATE_NIGHT_TODAY
    )
    expect(result).toMatchObject({
      ok: true,
      position: { phase: 'HOLDING_SHARES' },
      leg: { legRole: 'CC_EXPIRED' },
      sharesHeld: 100
    })
  })

  it('positions:expire-cc returns ok:false with invalid_string error when positionId is not a UUID', async () => {
    const { ipcMain } = await import('electron')
    const { registerPositionsHandlers } = await import('./positions')

    registerPositionsHandlers({} as never)

    const handler = getRegisteredHandler(
      vi.mocked(ipcMain.handle).mock.calls as Array<[string, (...args: unknown[]) => unknown]>,
      'positions:expire-cc'
    )

    const result = await handler?.(null, { positionId: 'not-a-uuid' })

    expect(result).toMatchObject({ ok: false })
    expect(
      (result as { errors: Array<{ code: string }> }).errors.some((e) => e.code.includes('invalid'))
    ).toBe(true)
  })

  it('positions:expire-cc returns ok:false with ValidationError errors when service throws', async () => {
    const { ipcMain } = await import('electron')
    const { registerPositionsHandlers } = await import('./positions')
    const db = {} as never
    const { ValidationError } = await import('../core/lifecycle')

    expireCcPosition.mockImplementation(() => {
      throw new ValidationError(
        '__phase__',
        'invalid_phase',
        'No open covered call on this position'
      )
    })

    registerPositionsHandlers(db)

    const handler = getRegisteredHandler(
      vi.mocked(ipcMain.handle).mock.calls as Array<[string, (...args: unknown[]) => unknown]>,
      'positions:expire-cc'
    )

    const result = await handler?.(null, {
      positionId: '11111111-1111-4111-8111-111111111111'
    })

    expect(result).toMatchObject({
      ok: false,
      errors: [
        {
          field: '__phase__',
          code: 'invalid_phase',
          message: 'No open covered call on this position'
        }
      ]
    })
  })

  it('positions:roll-csp returns ok:true with position, rollFromLeg, rollToLeg, rollChainId, costBasisSnapshot on success', async () => {
    const { ipcMain } = await import('electron')
    const { registerPositionsHandlers } = await import('./positions')
    const db = {} as never

    rollCspPosition.mockReturnValue({
      position: {
        id: '11111111-1111-4111-8111-111111111111',
        ticker: 'AAPL',
        phase: 'CSP_OPEN',
        status: 'ACTIVE'
      },
      rollFromLeg: {
        id: 'leg-from-1',
        legRole: 'ROLL_FROM',
        action: 'BUY',
        instrumentType: 'PUT',
        strike: '180.0000',
        expiration: '2026-04-18',
        contracts: 1,
        premiumPerContract: '1.2000'
      },
      rollToLeg: {
        id: 'leg-to-1',
        legRole: 'ROLL_TO',
        action: 'SELL',
        instrumentType: 'PUT',
        strike: '180.0000',
        expiration: '2026-05-16',
        contracts: 1,
        premiumPerContract: '2.8000'
      },
      rollChainId: 'chain-uuid-1',
      costBasisSnapshot: {
        id: 'snap-1',
        positionId: '11111111-1111-4111-8111-111111111111',
        basisPerShare: '176.9000',
        totalPremiumCollected: '510.0000',
        finalPnl: null,
        snapshotAt: '2026-04-06T00:00:00.000Z',
        createdAt: '2026-04-06T00:00:00.000Z'
      }
    })

    registerPositionsHandlers(db, { getCurrentDate: LATE_NIGHT_ET })

    const handler = getRegisteredHandler(
      vi.mocked(ipcMain.handle).mock.calls as Array<[string, (...args: unknown[]) => unknown]>,
      'positions:roll-csp'
    )

    const result = await handler?.(null, {
      positionId: '11111111-1111-4111-8111-111111111111',
      costToClosePerContract: 1.2,
      newPremiumPerContract: 2.8,
      newExpiration: '2026-05-16'
    })

    expect(rollCspPosition).toHaveBeenCalledWith(
      db,
      '11111111-1111-4111-8111-111111111111',
      {
        positionId: '11111111-1111-4111-8111-111111111111',
        costToClosePerContract: 1.2,
        newPremiumPerContract: 2.8,
        newExpiration: '2026-05-16'
      },
      LATE_NIGHT_TODAY
    )
    expect(result).toMatchObject({
      ok: true,
      position: { phase: 'CSP_OPEN' },
      rollFromLeg: { legRole: 'ROLL_FROM', action: 'BUY' },
      rollToLeg: { legRole: 'ROLL_TO', action: 'SELL' },
      rollChainId: 'chain-uuid-1',
      costBasisSnapshot: { basisPerShare: '176.9000' }
    })
  })

  it('positions:roll-csp returns ok:false when service throws ValidationError', async () => {
    const { ipcMain } = await import('electron')
    const { registerPositionsHandlers } = await import('./positions')
    const db = {} as never
    const { ValidationError } = await import('../core/lifecycle')

    rollCspPosition.mockImplementation(() => {
      throw new ValidationError(
        'newExpiration',
        'must_be_after_current',
        'New expiration must be after current expiration'
      )
    })

    registerPositionsHandlers(db)

    const handler = getRegisteredHandler(
      vi.mocked(ipcMain.handle).mock.calls as Array<[string, (...args: unknown[]) => unknown]>,
      'positions:roll-csp'
    )

    const result = await handler?.(null, {
      positionId: '11111111-1111-4111-8111-111111111111',
      costToClosePerContract: 1.2,
      newPremiumPerContract: 2.8,
      newExpiration: '2026-03-15'
    })

    expect(result).toMatchObject({
      ok: false,
      errors: [
        {
          field: 'newExpiration',
          code: 'must_be_after_current',
          message: 'New expiration must be after current expiration'
        }
      ]
    })
  })

  it('positions:roll-csp returns ok:false when Zod rejects malformed payload (missing positionId)', async () => {
    const { ipcMain } = await import('electron')
    const { registerPositionsHandlers } = await import('./positions')

    registerPositionsHandlers({} as never)

    const handler = getRegisteredHandler(
      vi.mocked(ipcMain.handle).mock.calls as Array<[string, (...args: unknown[]) => unknown]>,
      'positions:roll-csp'
    )

    const result = await handler?.(null, {
      costToClosePerContract: 1.2,
      newPremiumPerContract: 2.8,
      newExpiration: '2026-05-16'
    })

    expect(result).toMatchObject({ ok: false })
    expect((result as { errors: unknown[] }).errors).toBeDefined()
    expect((result as { errors: Array<{ field: string }> }).errors).toEqual(
      expect.arrayContaining([expect.objectContaining({ field: 'positionId' })])
    )
  })

  it('registers a positions:roll-cc handler', async () => {
    const { ipcMain } = await import('electron')
    const { registerPositionsHandlers } = await import('./positions')

    registerPositionsHandlers({} as never)

    expect(vi.mocked(ipcMain.handle)).toHaveBeenCalledWith(
      'positions:roll-cc',
      expect.any(Function)
    )
  })

  it('positions:roll-cc returns ok:true with position, rollFromLeg, rollToLeg, rollChainId, costBasisSnapshot on success', async () => {
    const { ipcMain } = await import('electron')
    const { registerPositionsHandlers } = await import('./positions')
    const db = {} as never

    rollCcPosition.mockReturnValue({
      position: {
        id: '11111111-1111-4111-8111-111111111111',
        ticker: 'AAPL',
        phase: 'CC_OPEN',
        status: 'ACTIVE'
      },
      rollFromLeg: {
        id: 'leg-from-1',
        legRole: 'ROLL_FROM',
        action: 'BUY',
        instrumentType: 'CALL',
        strike: '185.0000',
        expiration: '2026-04-18',
        contracts: 1,
        premiumPerContract: '1.5000'
      },
      rollToLeg: {
        id: 'leg-to-1',
        legRole: 'ROLL_TO',
        action: 'SELL',
        instrumentType: 'CALL',
        strike: '190.0000',
        expiration: '2026-05-16',
        contracts: 1,
        premiumPerContract: '2.2000'
      },
      rollChainId: 'chain-uuid-1',
      costBasisSnapshot: {
        id: 'snap-1',
        positionId: '11111111-1111-4111-8111-111111111111',
        basisPerShare: '175.8000',
        totalPremiumCollected: '440.0000',
        finalPnl: null,
        snapshotAt: '2026-04-13T00:00:00.000Z',
        createdAt: '2026-04-13T00:00:00.000Z'
      }
    })

    // [US-127] 02:30Z on the 20th is still the 19th in New York: the roll is judged on the 19th.
    registerPositionsHandlers(db, { getCurrentDate: () => new Date('2027-04-20T02:30:00Z') })

    const handler = getRegisteredHandler(
      vi.mocked(ipcMain.handle).mock.calls as Array<[string, (...args: unknown[]) => unknown]>,
      'positions:roll-cc'
    )

    const result = await handler?.(null, {
      positionId: '11111111-1111-4111-8111-111111111111',
      costToClosePerContract: 1.5,
      newPremiumPerContract: 2.2,
      newExpiration: '2026-05-16',
      newStrike: 190
    })

    expect(rollCcPosition).toHaveBeenCalledWith(
      db,
      '11111111-1111-4111-8111-111111111111',
      {
        positionId: '11111111-1111-4111-8111-111111111111',
        costToClosePerContract: 1.5,
        newPremiumPerContract: 2.2,
        newExpiration: '2026-05-16',
        newStrike: 190
      },
      { today: '2027-04-19' }
    )
    expect(result).toMatchObject({
      ok: true,
      position: { phase: 'CC_OPEN' },
      rollFromLeg: { legRole: 'ROLL_FROM', action: 'BUY', instrumentType: 'CALL' },
      rollToLeg: { legRole: 'ROLL_TO', action: 'SELL', instrumentType: 'CALL' },
      rollChainId: 'chain-uuid-1',
      costBasisSnapshot: { basisPerShare: '175.8000' }
    })
  })

  it('positions:roll-cc returns ok:false when service throws ValidationError', async () => {
    const { ipcMain } = await import('electron')
    const { registerPositionsHandlers } = await import('./positions')
    const db = {} as never
    const { ValidationError } = await import('../core/lifecycle')

    rollCcPosition.mockImplementation(() => {
      throw new ValidationError(
        'newExpiration',
        'must_be_on_or_after_current',
        'New expiration must be on or after current expiration'
      )
    })

    registerPositionsHandlers(db)

    const handler = getRegisteredHandler(
      vi.mocked(ipcMain.handle).mock.calls as Array<[string, (...args: unknown[]) => unknown]>,
      'positions:roll-cc'
    )

    const result = await handler?.(null, {
      positionId: '11111111-1111-4111-8111-111111111111',
      costToClosePerContract: 1.5,
      newPremiumPerContract: 2.2,
      newExpiration: '2026-03-01'
    })

    expect(result).toMatchObject({
      ok: false,
      errors: [
        {
          field: 'newExpiration',
          code: 'must_be_on_or_after_current',
          message: 'New expiration must be on or after current expiration'
        }
      ]
    })
  })

  it('positions:roll-cc returns ok:false when Zod rejects malformed payload (missing positionId)', async () => {
    const { ipcMain } = await import('electron')
    const { registerPositionsHandlers } = await import('./positions')

    registerPositionsHandlers({} as never)

    const handler = getRegisteredHandler(
      vi.mocked(ipcMain.handle).mock.calls as Array<[string, (...args: unknown[]) => unknown]>,
      'positions:roll-cc'
    )

    const result = await handler?.(null, {
      costToClosePerContract: 1.5,
      newPremiumPerContract: 2.2,
      newExpiration: '2026-05-16'
    })

    expect(result).toMatchObject({ ok: false })
    expect((result as { errors: unknown[] }).errors).toBeDefined()
    expect((result as { errors: Array<{ field: string }> }).errors).toEqual(
      expect.arrayContaining([expect.objectContaining({ field: 'positionId' })])
    )
  })

  it('registers a positions:save-alert-overrides handler', async () => {
    const { ipcMain } = await import('electron')
    const { registerPositionsHandlers } = await import('./positions')

    registerPositionsHandlers({} as never)

    expect(vi.mocked(ipcMain.handle)).toHaveBeenCalledWith(
      'positions:save-alert-overrides',
      expect.any(Function)
    )
  })

  it('positions:save-alert-overrides returns ok:true with the saved position on a valid payload', async () => {
    const { ipcMain } = await import('electron')
    const { registerPositionsHandlers } = await import('./positions')
    const db = {} as never

    savePositionAlertOverrides.mockReturnValue({
      id: '11111111-1111-4111-8111-111111111111',
      profitTargetPercent: 25,
      managementWindowDteOverride: 14
    })

    registerPositionsHandlers(db)

    const handler = getRegisteredHandler(
      vi.mocked(ipcMain.handle).mock.calls as Array<[string, (...args: unknown[]) => unknown]>,
      'positions:save-alert-overrides'
    )

    const result = await handler?.(null, {
      positionId: '11111111-1111-4111-8111-111111111111',
      profitTargetPercent: 25,
      managementWindowDte: 14
    })

    expect(savePositionAlertOverrides).toHaveBeenCalledWith(
      db,
      '11111111-1111-4111-8111-111111111111',
      {
        positionId: '11111111-1111-4111-8111-111111111111',
        profitTargetPercent: 25,
        managementWindowDte: 14
      }
    )
    expect(result).toMatchObject({
      ok: true,
      position: {
        id: '11111111-1111-4111-8111-111111111111',
        profitTargetPercent: 25,
        managementWindowDteOverride: 14
      }
    })
  })

  it('positions:save-alert-overrides returns ok:false with the exact management-window message for an out-of-range value', async () => {
    const { ipcMain } = await import('electron')
    const { registerPositionsHandlers } = await import('./positions')

    registerPositionsHandlers({} as never)

    const handler = getRegisteredHandler(
      vi.mocked(ipcMain.handle).mock.calls as Array<[string, (...args: unknown[]) => unknown]>,
      'positions:save-alert-overrides'
    )

    const result = await handler?.(null, {
      positionId: '11111111-1111-4111-8111-111111111111',
      profitTargetPercent: 25,
      managementWindowDte: 60
    })

    expect(result).toMatchObject({
      ok: false,
      errors: [
        expect.objectContaining({
          field: 'managementWindowDte',
          message: 'Management window must be between 6 and 45 DTE'
        })
      ]
    })
    expect(savePositionAlertOverrides).not.toHaveBeenCalled()
  })

  it('positions:create hands the on-demand IVR port to the service', async () => {
    const { ipcMain } = await import('electron')
    const { registerPositionsHandlers } = await import('./positions')
    const db = {} as never
    const ivrOnDemand = { collect: vi.fn(async () => {}) }

    createPosition.mockReturnValue({ position: { id: 'p1', ticker: 'TSLA' } })

    registerPositionsHandlers(db, { ivrOnDemand, getCurrentDate: LATE_NIGHT_ET })

    const handler = getRegisteredHandler(
      vi.mocked(ipcMain.handle).mock.calls as Array<[string, (...args: unknown[]) => unknown]>,
      'positions:create'
    )
    await handler?.(null, { ticker: 'TSLA' })

    expect(createPosition).toHaveBeenCalledWith(
      db,
      { ticker: 'TSLA' },
      LATE_NIGHT_TODAY,
      ivrOnDemand
    )
  })

  it('positions:list returns the service result unwrapped', async () => {
    const { ipcMain } = await import('electron')
    const { registerPositionsHandlers } = await import('./positions')
    const db = {} as never
    const rows = [{ id: 'p1', ticker: 'AAPL' }]
    listPositions.mockReturnValue(rows)

    const runState = createIvRunState()
    registerPositionsHandlers(db, { getCurrentDate: LATE_NIGHT_ET, runState })

    const handler = getRegisteredHandler(
      vi.mocked(ipcMain.handle).mock.calls as Array<[string, (...args: unknown[]) => unknown]>,
      'positions:list'
    )

    expect(await handler?.()).toBe(rows)
    // [US-112] The list's IVR join reads the injected instant and the app's shared run state.
    expect(listPositions).toHaveBeenCalledWith(db, { now: LATE_NIGHT_ET(), runState })
    expect(vi.mocked(listPositions).mock.calls[0][1].runState).toBe(runState)
  })

  it('positions:get returns ok:true with the position when it exists', async () => {
    const { ipcMain } = await import('electron')
    const { registerPositionsHandlers } = await import('./positions')
    const db = {} as never
    getPositionDetail.mockReturnValue({ position: { id: POSITION_ID, ticker: 'AAPL' }, legs: [] })

    registerPositionsHandlers(db)

    const handler = getRegisteredHandler(
      vi.mocked(ipcMain.handle).mock.calls as Array<[string, (...args: unknown[]) => unknown]>,
      'positions:get'
    )

    expect(await handler?.(null, { positionId: POSITION_ID })).toEqual({
      ok: true,
      position: { id: POSITION_ID, ticker: 'AAPL' },
      legs: []
    })
  })

  it('positions:get returns an internal_error envelope, not a rejection, when the service throws', async () => {
    getPositionDetail.mockImplementation(() => {
      throw new Error('disk I/O error')
    })
    const handler = await registerAndGetChannelHandler('positions:get', {} as never)

    await expect(handler?.(null, { positionId: POSITION_ID })).resolves.toEqual({
      ok: false,
      errors: [
        { field: '__root__', code: 'internal_error', message: 'An unexpected error occurred' }
      ]
    })
  })

  it('positions:get rejects a payload whose positionId is not an id, without reading', async () => {
    const handler = await registerAndGetChannelHandler('positions:get', {} as never)

    await expect(handler?.(null, { positionId: 'p1' })).resolves.toEqual({
      ok: false,
      errors: [expect.objectContaining({ field: 'positionId', code: 'invalid_format' })]
    })
    expect(getPositionDetail).not.toHaveBeenCalled()
  })

  // [US-109] The PMCC timeline is valued at the Eastern calendar day of the request.
  describe('positions:get valuation date (US-109)', () => {
    const db = {} as never

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date('2030-01-01T17:00:00Z'))
      getPositionDetail.mockReturnValue({ position: { id: POSITION_ID, ticker: 'XYZ' }, legs: [] })
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('values the timeline at the Eastern day of getCurrentDate: 02:30Z on the 14th is still the 13th', async () => {
      const handler = await registerAndGetChannelHandler('positions:get', db, {
        getCurrentDate: () => new Date('2027-08-14T02:30:00Z')
      })

      await handler?.(null, { positionId: POSITION_ID })

      expect(getPositionDetail).toHaveBeenCalledWith(
        db,
        POSITION_ID,
        expect.objectContaining({ valuationDate: '2027-08-13' })
      )
    })

    it('values the timeline at the Eastern day of getCurrentDate: 05:00Z on the 14th is the 14th', async () => {
      const handler = await registerAndGetChannelHandler('positions:get', db, {
        getCurrentDate: () => new Date('2027-08-14T05:00:00Z')
      })

      await handler?.(null, { positionId: POSITION_ID })

      expect(getPositionDetail).toHaveBeenCalledWith(
        db,
        POSITION_ID,
        expect.objectContaining({ valuationDate: '2027-08-14' })
      )
    })

    it('values the timeline at the Eastern day of the wall clock when no getCurrentDate is given', async () => {
      const handler = await registerAndGetChannelHandler('positions:get', db)

      await handler?.(null, { positionId: POSITION_ID })

      expect(getPositionDetail).toHaveBeenCalledWith(
        db,
        POSITION_ID,
        expect.objectContaining({ valuationDate: '2030-01-01' })
      )
    })
  })

  // [US-114] positions:get hands the service the clock's instant and the app's run state, so
  // the IV context is aged by the same clock and reads absences the bench reads.
  describe('positions:get IV context inputs (US-114)', () => {
    const db = {} as never

    beforeEach(() => {
      getPositionDetail.mockReturnValue({ position: { id: POSITION_ID, ticker: 'XYZ' }, legs: [] })
    })

    it('passes the injected clock instant and run state to the detail read', async () => {
      const now = new Date('2026-11-06T21:00:00Z')
      const runState = createIvRunState()
      const handler = await registerAndGetChannelHandler('positions:get', db, {
        getCurrentDate: () => now,
        runState
      })

      await handler?.(null, { positionId: POSITION_ID })

      expect(getPositionDetail).toHaveBeenCalledWith(db, POSITION_ID, {
        valuationDate: '2026-11-06',
        now,
        runState
      })
    })

    it('reads the clock once per request, so the valuation day is the Eastern day of now', async () => {
      // A request straddling Eastern midnight: a second clock read would land on the 7th.
      const beforeMidnight = new Date('2026-11-07T04:59:59Z')
      const afterMidnight = new Date('2026-11-07T05:00:01Z')
      const getCurrentDate = vi
        .fn<() => Date>()
        .mockReturnValueOnce(beforeMidnight)
        .mockReturnValue(afterMidnight)
      const handler = await registerAndGetChannelHandler('positions:get', db, { getCurrentDate })

      await handler?.(null, { positionId: POSITION_ID })

      expect(getCurrentDate).toHaveBeenCalledTimes(1)
      expect(getPositionDetail).toHaveBeenCalledWith(
        db,
        POSITION_ID,
        expect.objectContaining({ valuationDate: '2026-11-06', now: beforeMidnight })
      )
    })
  })

  // [US-103] The detail envelope carries the PMCC running ledger through unchanged.
  it('positions:get success envelope carries pmccLedger for a PMCC', async () => {
    const { ipcMain } = await import('electron')
    const { registerPositionsHandlers } = await import('./positions')
    const pmccLedger = {
      basisPerShare: '23.0000',
      basisTotal: '2300.0000',
      leapsCostPerShare: '25.0000',
      leapsCostTotal: '2500.0000',
      shortCreditsPerShare: '2.0000',
      shortCreditsTotal: '200.0000',
      effectiveShareCost: '103.0000',
      premiumRecoveredPercent: '8.0000'
    }
    const pmccFields = {
      initialNetDebit: '2300.0000',
      pmccLedger
    } satisfies Partial<GetPositionResult>
    const result = {
      position: { id: POSITION_ID, ticker: 'XYZ', strategyType: 'PMCC' },
      legs: [],
      ...pmccFields
    }
    getPositionDetail.mockReturnValue(result)

    registerPositionsHandlers({} as never)

    const handler = getRegisteredHandler(
      vi.mocked(ipcMain.handle).mock.calls as Array<[string, (...args: unknown[]) => unknown]>,
      'positions:get'
    )

    const envelope = (await handler?.(null, { positionId: POSITION_ID })) as {
      ok: true
    } & GetPositionResult
    expect(envelope.ok).toBe(true)
    expect(envelope.pmccLedger).toEqual(pmccLedger)
  })

  // [US-104] The detail envelope carries the PMCC open legs through unchanged.
  it('positions:get success envelope carries pmccOpenLegs for a PMCC', async () => {
    const { ipcMain } = await import('electron')
    const { registerPositionsHandlers } = await import('./positions')
    const pmccOpenLegs = {
      long: { id: 'leaps-1', legRole: 'LEAPS_OPEN', strike: '80.0000' },
      short: { id: 'short-1', legRole: 'SHORT_CALL_OPEN', strike: '108.0000' }
    } as unknown as NonNullable<GetPositionResult['pmccOpenLegs']>
    getPositionDetail.mockReturnValue({
      position: { id: POSITION_ID, ticker: 'XYZ', strategyType: 'PMCC' },
      legs: [],
      pmccOpenLegs
    })

    registerPositionsHandlers({} as never)

    const handler = getRegisteredHandler(
      vi.mocked(ipcMain.handle).mock.calls as Array<[string, (...args: unknown[]) => unknown]>,
      'positions:get'
    )

    const envelope = (await handler?.(null, { positionId: POSITION_ID })) as {
      ok: true
    } & GetPositionResult
    expect(envelope.ok).toBe(true)
    expect(envelope.pmccOpenLegs).toEqual(pmccOpenLegs)
  })

  it('positions:get returns a not_found envelope for an unknown id', async () => {
    getPositionDetail.mockImplementation(() => {
      throw new ValidationError('__root__', 'not_found', 'Position not found')
    })
    const handler = await registerAndGetChannelHandler('positions:get', {} as never)

    expect(await handler?.(null, { positionId: POSITION_ID })).toEqual({
      ok: false,
      errors: [{ field: '__root__', code: 'not_found', message: 'Position not found' }]
    })
  })

  // Test-only channel: there is no UI for profit_target_percent, so the e2e suite sets it
  // through here. It still has to write the column it claims to.
  it('test:set-position-profit-target writes the override straight to the row', async () => {
    const { ipcMain } = await import('electron')
    const { registerPositionsHandlers } = await import('./positions')
    const run = vi.fn()
    const db = { prepare: vi.fn(() => ({ run })) } as never

    registerPositionsHandlers(db)

    const handler = getRegisteredHandler(
      vi.mocked(ipcMain.handle).mock.calls as Array<[string, (...args: unknown[]) => unknown]>,
      'test:set-position-profit-target'
    )

    expect(await handler?.(null, { positionId: 'p1', targetPercent: 40 })).toEqual({ ok: true })
    expect(run).toHaveBeenCalledWith(40, 'p1')
  })

  describe('positions:create-pmcc', () => {
    const pmccLeg = (overrides: Record<string, unknown>): Record<string, unknown> => ({
      underlying: 'XYZ',
      instrumentType: 'CALL',
      deliverableShares: 100,
      contracts: 1,
      fillDate: '2026-09-14',
      fees: 0,
      ...overrides
    })
    const validPayload = {
      strategy: 'PMCC',
      ticker: 'XYZ',
      long: pmccLeg({ strike: 80, expiration: '2027-09-17', fillPrice: 25 }),
      short: pmccLeg({ strike: 110, expiration: '2026-10-16', fillPrice: 2 })
    }

    const registerAndGetHandler = (
      db: never,
      deps: HandlerDeps = {}
    ): Promise<IpcHandler | undefined> =>
      registerAndGetChannelHandler('positions:create-pmcc', db, deps)

    it('registers a positions:create-pmcc handler', async () => {
      const { ipcMain } = await import('electron')
      await registerAndGetHandler({} as never)

      expect(vi.mocked(ipcMain.handle)).toHaveBeenCalledWith(
        'positions:create-pmcc',
        expect.any(Function)
      )
    })

    it('calls createPmccPosition with the parsed payload and the IVR port, returning ok:true', async () => {
      const db = {} as never
      const ivrOnDemand = { collect: vi.fn(async () => {}) }
      const result = {
        position: { id: 'p1', ticker: 'XYZ', phase: 'PMCC_OPEN' },
        openingDebit: { initialNetDebit: '2300.0000' }
      }
      createPmccPosition.mockReturnValue(result)

      const runState = createIvRunState()
      const handler = await registerAndGetHandler(db, {
        ivrOnDemand,
        getCurrentDate: LATE_NIGHT_ET,
        runState
      })

      expect(await handler?.(null, validPayload)).toEqual({ ok: true, ...result })
      // [US-112] The created row's IVR join gets the same instant and the shared run state.
      expect(createPmccPosition).toHaveBeenCalledWith(
        db,
        validPayload,
        { ...LATE_NIGHT_TODAY, now: LATE_NIGHT_ET(), runState },
        ivrOnDemand
      )
      expect(vi.mocked(createPmccPosition).mock.calls[0][2].runState).toBe(runState)
    })

    it('reads the clock once, so the entry day is the Eastern day of the IVR instant (US-112)', async () => {
      // A request straddling Eastern midnight: a second clock read would land on the 7th.
      const beforeMidnight = new Date('2026-11-07T04:59:59Z')
      const getCurrentDate = vi
        .fn<() => Date>()
        .mockReturnValueOnce(beforeMidnight)
        .mockReturnValue(new Date('2026-11-07T05:00:01Z'))
      createPmccPosition.mockReturnValue({})
      const handler = await registerAndGetHandler({} as never, { getCurrentDate })

      await handler?.(null, validPayload)

      expect(getCurrentDate).toHaveBeenCalledTimes(1)
      expect(createPmccPosition).toHaveBeenCalledWith(
        {},
        validPayload,
        expect.objectContaining({ today: '2026-11-06', now: beforeMidnight }),
        undefined
      )
    })

    it('returns the LEAPS fill-price error at long.fillPrice without calling the service', async () => {
      const handler = await registerAndGetHandler({} as never)
      const result = await handler?.(null, {
        ...validPayload,
        long: { ...validPayload.long, fillPrice: undefined }
      })

      expect(result).toEqual({
        ok: false,
        errors: [
          expect.objectContaining({
            field: 'long.fillPrice',
            message: 'Enter the actual LEAPS fill price.'
          })
        ]
      })
      expect(createPmccPosition).not.toHaveBeenCalled()
    })

    it('returns the service ValidationError as a field envelope', async () => {
      const { ValidationError } = await import('../core/lifecycle')
      createPmccPosition.mockImplementation(() => {
        throw new ValidationError(
          'short.strike',
          'strike_not_above_long',
          'Short-call strike must be above the LEAPS strike.'
        )
      })

      const handler = await registerAndGetHandler({} as never)

      expect(await handler?.(null, validPayload)).toEqual({
        ok: false,
        errors: [
          {
            field: 'short.strike',
            code: 'strike_not_above_long',
            message: 'Short-call strike must be above the LEAPS strike.'
          }
        ]
      })
    })

    it('returns internal_error at __root__ when the service throws unexpectedly', async () => {
      createPmccPosition.mockImplementation(() => {
        throw new Error('disk full')
      })

      const handler = await registerAndGetHandler({} as never)

      expect(await handler?.(null, validPayload)).toEqual({
        ok: false,
        errors: [
          { field: '__root__', code: 'internal_error', message: 'An unexpected error occurred' }
        ]
      })
    })
  })

  describe('positions:roll-pmcc-short', () => {
    const positionId = '11111111-1111-4111-8111-111111111111'
    const validPayload = {
      positionId,
      costToClosePerContract: 3,
      newPremiumPerContract: 2.4,
      newExpiration: '2026-12-18',
      newStrike: 112,
      fillDate: '2026-11-06'
    }

    const registerAndGetHandler = (db: never): Promise<IpcHandler | undefined> =>
      registerAndGetChannelHandler('positions:roll-pmcc-short', db, {
        getCurrentDate: LATE_NIGHT_ET
      })

    it('registers a positions:roll-pmcc-short handler', async () => {
      const { ipcMain } = await import('electron')
      await registerAndGetHandler({} as never)

      expect(vi.mocked(ipcMain.handle)).toHaveBeenCalledWith(
        'positions:roll-pmcc-short',
        expect.any(Function)
      )
    })

    it('calls rollPmccShortCallPosition with the db, positionId and parsed payload, returning ok:true', async () => {
      const db = {} as never
      const result = {
        position: { id: positionId, ticker: 'XYZ', phase: 'PMCC_OPEN', status: 'ACTIVE' },
        rollFromLeg: { id: 'leg-from', legRole: 'ROLL_FROM', action: 'BUY' },
        rollToLeg: { id: 'leg-to', legRole: 'ROLL_TO', action: 'SELL' },
        rollChainId: 'chain-1',
        costBasisSnapshot: { basisPerShare: '21.8000', triggerEvent: 'PMCC_SHORT_ROLL' },
        ledger: { basisTotal: '2180.0000' },
        shortCallRollNumber: 1
      }
      rollPmccShortCallPosition.mockReturnValue(result)

      const handler = await registerAndGetHandler(db)

      expect(await handler?.(null, validPayload)).toEqual({ ok: true, ...result })
      expect(rollPmccShortCallPosition).toHaveBeenCalledWith(
        db,
        positionId,
        validPayload,
        LATE_NIGHT_TODAY
      )
    })

    it('rejects costToClosePerContract: 0 at that field without calling the service', async () => {
      const handler = await registerAndGetHandler({} as never)
      const result = await handler?.(null, { ...validPayload, costToClosePerContract: 0 })

      expect(result).toEqual({
        ok: false,
        errors: [expect.objectContaining({ field: 'costToClosePerContract' })]
      })
      expect(rollPmccShortCallPosition).not.toHaveBeenCalled()
    })

    it('returns the service ValidationError as a field envelope', async () => {
      const { ValidationError } = await import('../core/lifecycle')
      rollPmccShortCallPosition.mockImplementation(() => {
        throw new ValidationError(
          'newExpiration',
          'short_not_before_long',
          'Short call must expire before the LEAPS call.'
        )
      })

      const handler = await registerAndGetHandler({} as never)

      expect(await handler?.(null, validPayload)).toEqual({
        ok: false,
        errors: [
          {
            field: 'newExpiration',
            code: 'short_not_before_long',
            message: 'Short call must expire before the LEAPS call.'
          }
        ]
      })
    })

    it('returns internal_error at __root__ when the service throws unexpectedly', async () => {
      rollPmccShortCallPosition.mockImplementation(() => {
        throw new Error('disk full')
      })

      const handler = await registerAndGetHandler({} as never)

      expect(await handler?.(null, validPayload)).toEqual({
        ok: false,
        errors: [
          { field: '__root__', code: 'internal_error', message: 'An unexpected error occurred' }
        ]
      })
    })
  })

  // [US-105] Roll LEAPS: the handler only parses and delegates; the service owns every rule.
  describe('positions:roll-pmcc-leaps', () => {
    const positionId = '11111111-1111-4111-8111-111111111111'
    const validPayload = {
      positionId,
      proceedsPerContract: 26,
      replacementDebitPerContract: 23.5,
      newExpiration: '2028-01-21',
      newStrike: 85,
      fillDate: '2027-07-09'
    }

    const registerAndGetHandler = (db: never): Promise<IpcHandler | undefined> =>
      registerAndGetChannelHandler('positions:roll-pmcc-leaps', db, {
        getCurrentDate: LATE_NIGHT_ET
      })

    it('registers a positions:roll-pmcc-leaps handler', async () => {
      const { ipcMain } = await import('electron')
      await registerAndGetHandler({} as never)

      expect(vi.mocked(ipcMain.handle)).toHaveBeenCalledWith(
        'positions:roll-pmcc-leaps',
        expect.any(Function)
      )
    })

    it('calls rollPmccLeapsPosition with the db, positionId and parsed payload, returning ok:true', async () => {
      const db = {} as never
      const result = {
        position: { id: positionId, ticker: 'XYZ', phase: 'PMCC_OPEN', status: 'ACTIVE' },
        rollFromLeg: { id: 'leg-from', legRole: 'ROLL_FROM', action: 'SELL' },
        rollToLeg: { id: 'leg-to', legRole: 'ROLL_TO', action: 'BUY' },
        rollChainId: 'chain-1',
        costBasisSnapshot: { basisPerShare: '19.3000', triggerEvent: 'PMCC_LEAPS_ROLL' },
        ledger: { basisTotal: '1930.0000' },
        leapsRollNumber: 1
      }
      rollPmccLeapsPosition.mockReturnValue(result)

      const handler = await registerAndGetHandler(db)

      expect(await handler?.(null, validPayload)).toEqual({ ok: true, ...result })
      expect(rollPmccLeapsPosition).toHaveBeenCalledWith(
        db,
        positionId,
        validPayload,
        LATE_NIGHT_TODAY
      )
    })

    it('rejects proceedsPerContract: 0 at that field without calling the service', async () => {
      const handler = await registerAndGetHandler({} as never)
      const result = await handler?.(null, { ...validPayload, proceedsPerContract: 0 })

      expect(result).toEqual({
        ok: false,
        errors: [expect.objectContaining({ field: 'proceedsPerContract' })]
      })
      expect(rollPmccLeapsPosition).not.toHaveBeenCalled()
    })

    it.each([
      {
        field: 'newExpiration',
        code: 'long_not_after_short',
        message: 'LEAPS call must expire after the short call.'
      },
      {
        field: 'newStrike',
        code: 'strike_not_below_short',
        message: 'LEAPS strike must be below the short-call strike ($112.00).'
      }
    ])('returns the service ValidationError $field/$code as a field envelope', async (error) => {
      const { ValidationError } = await import('../core/lifecycle')
      rollPmccLeapsPosition.mockImplementation(() => {
        throw new ValidationError(error.field, error.code, error.message)
      })

      const handler = await registerAndGetHandler({} as never)

      expect(await handler?.(null, validPayload)).toEqual({ ok: false, errors: [error] })
    })

    it('returns internal_error at __root__ when the service throws unexpectedly', async () => {
      rollPmccLeapsPosition.mockImplementation(() => {
        throw new Error('disk full')
      })

      const handler = await registerAndGetHandler({} as never)

      expect(await handler?.(null, validPayload)).toEqual({
        ok: false,
        errors: [
          { field: '__root__', code: 'internal_error', message: 'An unexpected error occurred' }
        ]
      })
    })
  })
})
