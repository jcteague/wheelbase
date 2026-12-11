import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Mocks for all main-process dependencies (hoisted by Vitest)

vi.mock('electron', () => {
  class BrowserWindowMock {
    on = vi.fn()
    show = vi.fn()
    webContents = { setWindowOpenHandler: vi.fn(), send: vi.fn() }
    loadURL = vi.fn()
    loadFile = vi.fn()
    static getAllWindows = vi.fn(() => [])
    /** [US-100] The push path sends on the main window's webContents, so a test needs
     *  the instance bootstrap actually created. */
    static instances: BrowserWindowMock[] = []
    constructor() {
      BrowserWindowMock.instances.push(this)
    }
  }

  return {
    app: {
      whenReady: vi.fn().mockResolvedValue(undefined),
      on: vi.fn(),
      exit: vi.fn(),
      quit: vi.fn(),
      commandLine: { appendSwitch: vi.fn() },
      setAppUserModelId: vi.fn()
    },
    shell: { openExternal: vi.fn() },
    BrowserWindow: BrowserWindowMock,
    ipcMain: { handle: vi.fn() },
    safeStorage: {
      isEncryptionAvailable: vi.fn(() => true),
      encryptString: vi.fn((s: string) => Buffer.from(s)),
      decryptString: vi.fn((b: Buffer) => b.toString())
    }
  }
})

vi.mock('@electron-toolkit/utils', () => ({
  is: { dev: false },
  electronApp: { setAppUserModelId: vi.fn() },
  optimizer: { watchWindowShortcuts: vi.fn() }
}))

vi.mock('./db/index', () => ({
  initDb: vi.fn().mockReturnValue({})
}))

vi.mock('./ipc/ping', () => ({ registerPingHandler: vi.fn() }))
vi.mock('./ipc/positions', () => ({ registerPositionsHandlers: vi.fn() }))
const restartStockQuoteStream = vi.fn(async () => {})
vi.mock('./ipc/market-data', () => ({
  registerMarketDataHandlers: vi.fn(() => ({ restartStockQuoteStream }))
}))
vi.mock('./ipc/broker', () => ({ registerBrokerHandlers: vi.fn() }))
vi.mock('./ipc/assignments', () => ({ registerAssignmentsIpc: vi.fn() }))
vi.mock('./ipc/ivr', () => ({ registerIvrIpc: vi.fn() }))
vi.mock('./ipc/settings', () => ({ registerSettingsHandlers: vi.fn() }))
vi.mock('./ipc/watchlist', () => ({ registerWatchlistIpc: vi.fn() }))
vi.mock('./ipc/screener', () => ({ registerScreenerIpc: vi.fn() }))
vi.mock('./ipc/test-clock', () => ({ registerTestClockIpc: vi.fn() }))

// [US-96] The bench reads the watchlist snapshot and the screener at one clock, so the
// fake clock is stubbed here to prove both registrations receive it.
const fakeIvrNow = vi.fn(() => new Date('2026-07-23T15:30:00Z'))
vi.mock('./integrations/fake-clock', () => ({
  createFakeClock: vi.fn(() => ({ now: fakeIvrNow })),
  setFakeNow: vi.fn()
}))

// [US-121] One run state per app: a sentinel instance proves every consumer got the same one.
const ivRunState = {
  markPending: vi.fn(),
  markNoMarketData: vi.fn(),
  settle: vi.fn(),
  get: vi.fn()
}
vi.mock('./services/iv-run-state', () => ({ createIvRunState: vi.fn(() => ivRunState) }))

vi.mock('./integrations/market-data-factory', () => ({
  marketDataFactory: {
    create: vi.fn().mockReturnValue({ disconnect: vi.fn() }),
    configure: vi.fn(),
    disconnect: vi.fn().mockResolvedValue(undefined)
  }
}))

vi.mock('./integrations/broker-factory', () => ({
  brokerFactory: {
    create: vi.fn().mockReturnValue({
      getMarketStatus: vi.fn(),
      getActivities: vi.fn()
    }),
    configure: vi.fn(),
    recreate: vi.fn()
  }
}))

vi.mock('./services/settings', () => ({
  createSettingsService: vi.fn(() => ({
    getCredentialStatus: vi.fn().mockReturnValue({ activeBrokerEnv: 'paper' }),
    loadActiveAlpacaCredentials: vi.fn().mockReturnValue(null)
  }))
}))

vi.mock('./services/settings-connections', () => ({
  testAlpacaConnection: vi.fn()
}))

vi.mock('./logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
}))

vi.mock('./services/detect-assignments', () => ({
  DETECT_ASSIGNMENTS_JOB_NAME: 'detect-assignments',
  detectAssignments: vi.fn().mockResolvedValue({ detected: 0, skipped: 0 })
}))

type IvrOnDemandDeps = {
  onSettled: (ticker: string) => void
  clock?: { now: () => Date }
  runState?: unknown
}
const mockCreateIvrOnDemand = vi.fn(
  (deps: IvrOnDemandDeps): { collect: () => Promise<void>; deps: IvrOnDemandDeps } => ({
    collect: async (): Promise<void> => {},
    deps
  })
)
vi.mock('./services/ivr-on-demand', () => ({ createIvrOnDemand: mockCreateIvrOnDemand }))

vi.mock('./services/ivr-collector', () => ({
  IVR_COLLECT_JOB_NAME: 'ivr-collect',
  collectIvHistoryBatch: vi.fn().mockResolvedValue({
    successCount: 0,
    errorCount: 0,
    skippedCount: 0,
    skippedReason: null
  })
}))

vi.mock('./services/evaluate-alerts', () => ({
  ALERT_EVAL_JOB_NAME: 'alert-evaluation',
  evaluateAlerts: vi.fn().mockReturnValue({ createdCount: 0, updatedCount: 0, resolvedCount: 0 })
}))

vi.mock('./services/alert-defaults', () => ({
  getAlertDefaults: vi.fn().mockReturnValue({ profitTargetPercent: 50, managementWindowDte: 21 }),
  saveAlertDefaults: vi.fn()
}))

const mockSchedulerRegister = vi.fn()
const mockSchedulerStart = vi.fn()
const mockSchedulerStop = vi.fn().mockResolvedValue(undefined)
const mockSchedulerRunNow = vi.fn().mockResolvedValue(undefined)

vi.mock('./services/scheduler-instance', () => ({
  scheduler: {
    register: mockSchedulerRegister,
    start: mockSchedulerStart,
    stop: mockSchedulerStop,
    runNow: mockSchedulerRunNow
  }
}))

// --- Tests ---

describe('scheduler-instance singleton', () => {
  it('importing scheduler-instance twice returns the same object reference', async () => {
    const modA = await import('./services/scheduler-instance')
    const modB = await import('./services/scheduler-instance')
    expect(modA.scheduler).toBe(modB.scheduler)
  })
})

describe('main process bootstrap', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockSchedulerStop.mockResolvedValue(undefined)
  })

  afterEach(() => {
    vi.resetModules()
  })

  async function triggerBootstrap(): Promise<{
    appOnHandlers: Map<string, (...args: unknown[]) => unknown>
  }> {
    const { app } = await import('electron')
    const appOnHandlers = new Map<string, (...args: unknown[]) => unknown>()

    vi.mocked(app.on).mockImplementation((event: string, handler: unknown) => {
      appOnHandlers.set(event, handler as (...args: unknown[]) => unknown)
      return app
    })

    // The whenReady promise resolves; the .then callback is the bootstrap body
    // Use a ref object so TypeScript tracks the assignment inside the callback closure
    const boot: { callback: ((...args: unknown[]) => unknown) | null } = { callback: null }
    vi.mocked(app.whenReady).mockImplementation(() => {
      return {
        then: (cb: (...args: unknown[]) => unknown) => {
          boot.callback = cb
          return Promise.resolve()
        }
      } as unknown as Promise<void>
    })

    await import('./index')

    // Run the bootstrap callback after module loads
    if (boot.callback) await boot.callback()

    return { appOnHandlers }
  }

  it('gives the watchlist snapshot channel the market-data provider factory', async () => {
    await triggerBootstrap()

    const { registerWatchlistIpc } = await import('./ipc/watchlist')
    expect(vi.mocked(registerWatchlistIpc)).toHaveBeenCalledWith(
      expect.objectContaining({ db: expect.anything(), getProvider: expect.any(Function) })
    )
  })

  it('judges the watchlist snapshot, the screener and the position detail on the same clock', async () => {
    await triggerBootstrap()

    const { registerWatchlistIpc } = await import('./ipc/watchlist')
    const { registerScreenerIpc } = await import('./ipc/screener')
    const { registerPositionsHandlers } = await import('./ipc/positions')
    const watchlistDeps = vi.mocked(registerWatchlistIpc).mock.calls[0]?.[0]
    const screenerDeps = vi.mocked(registerScreenerIpc).mock.calls[0]?.[0]
    const positionsDeps = vi.mocked(registerPositionsHandlers).mock.calls[0]?.[1]

    expect(watchlistDeps?.getCurrentDate).toBe(fakeIvrNow)
    expect(screenerDeps?.getCurrentDate).toBe(fakeIvrNow)
    expect(positionsDeps?.getCurrentDate).toBe(fakeIvrNow)
  })

  it('bootstrap registers detect-assignments job on the scheduler', async () => {
    await triggerBootstrap()

    expect(mockSchedulerRegister).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'detect-assignments' })
    )
  })

  it('registers the ivr-collect scheduler job with afterClose offsetMinutes 60', async () => {
    await triggerBootstrap()

    expect(mockSchedulerRegister).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'ivr-collect',
        cadence: { kind: 'afterClose', offsetMinutes: 60 }
      })
    )
  })

  it('ivr-collect job handler delegates to collectIvHistoryBatch with db, logger, and abort signal', async () => {
    await triggerBootstrap()

    const registration = mockSchedulerRegister.mock.calls
      .map(([job]) => job)
      .find((job) => job.name === 'ivr-collect') as
      | { handler: (ctx: { trigger: string }) => Promise<unknown> }
      | undefined

    expect(registration).toBeDefined()

    const { collectIvHistoryBatch } = await import('./services/ivr-collector')
    await registration!.handler({ trigger: 'scheduled' })

    expect(vi.mocked(collectIvHistoryBatch)).toHaveBeenCalledWith(
      expect.objectContaining({
        db: expect.anything(),
        logger: expect.anything(),
        signal: expect.any(AbortSignal)
      })
    )
  })

  it('ivr-collect job pushes one batch-wide snapshot-updated event when the run completes', async () => {
    await triggerBootstrap()
    const registration = mockSchedulerRegister.mock.calls
      .map(([job]) => job)
      .find((job) => job.name === 'ivr-collect') as
      | { handler: (ctx: { trigger: string }) => Promise<unknown> }
      | undefined
    const { collectIvHistoryBatch } = await import('./services/ivr-collector')
    const { BrowserWindow } = await import('electron')
    const win = (
      BrowserWindow as unknown as {
        instances: Array<{ webContents: { send: ReturnType<typeof vi.fn> } }>
      }
    ).instances.at(-1)!

    await registration!.handler({ trigger: 'scheduled' })
    vi.mocked(collectIvHistoryBatch).mock.calls.at(-1)?.[0].onCompleted?.()

    expect(win.webContents.send).toHaveBeenCalledWith('ivr:snapshot-updated', { ticker: null })
  })

  // [US-116] The calendar is a market fact, so the collection job no longer reaches for
  // the broker to fetch it.
  it('builds the ivr-collect job from the market-data provider, never the broker', async () => {
    await triggerBootstrap()

    const registration = mockSchedulerRegister.mock.calls
      .map(([job]) => job)
      .find((job) => job.name === 'ivr-collect') as
      | { handler: (ctx: { trigger: string }) => Promise<unknown> }
      | undefined

    const { brokerFactory } = await import('./integrations/broker-factory')
    vi.mocked(brokerFactory.create).mockClear()
    await registration!.handler({ trigger: 'scheduled' })

    const { collectIvHistoryBatch } = await import('./services/ivr-collector')
    expect(vi.mocked(collectIvHistoryBatch)).toHaveBeenCalledWith(
      expect.objectContaining({ marketDataProvider: expect.anything() })
    )
    expect(vi.mocked(brokerFactory.create)).not.toHaveBeenCalled()
  })

  it('before-quit aborts an in-flight IVR collection before draining the scheduler', async () => {
    const { appOnHandlers } = await triggerBootstrap()

    const registration = mockSchedulerRegister.mock.calls
      .map(([job]) => job)
      .find((job) => job.name === 'ivr-collect') as
      | { handler: (ctx: { trigger: string }) => Promise<unknown> }
      | undefined
    expect(registration).toBeDefined()

    await registration!.handler({ trigger: 'scheduled' })
    const { collectIvHistoryBatch } = await import('./services/ivr-collector')
    const call = vi.mocked(collectIvHistoryBatch).mock.calls.at(-1)?.[0] as { signal?: AbortSignal }
    expect(call.signal).toBeDefined()
    expect(call.signal?.aborted).toBe(false)

    const beforeQuitHandler = appOnHandlers.get('before-quit')
    await beforeQuitHandler!({ preventDefault: vi.fn() })

    expect(call.signal?.aborted).toBe(true)
  })

  it('registers the alert-evaluation scheduler job with an interval cadence', async () => {
    await triggerBootstrap()

    expect(mockSchedulerRegister).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'alert-evaluation',
        cadence: {
          kind: 'interval',
          marketOpenMs: 60_000,
          extendedHoursMs: 300_000,
          marketClosedMs: null
        }
      })
    )
  })

  it('alert-evaluation handler delegates to evaluateAlerts with db and provider', async () => {
    await triggerBootstrap()

    const registration = mockSchedulerRegister.mock.calls
      .map(([job]) => job)
      .find((job) => job.name === 'alert-evaluation') as
      | { handler: () => Promise<unknown> }
      | undefined

    expect(registration).toBeDefined()

    const { evaluateAlerts } = await import('./services/evaluate-alerts')
    const { marketDataFactory } = await import('./integrations/market-data-factory')
    const provider = { disconnect: vi.fn() }
    vi.mocked(marketDataFactory.create).mockReturnValue(provider as never)

    await registration!.handler()

    expect(vi.mocked(marketDataFactory.create)).toHaveBeenCalled()
    expect(vi.mocked(evaluateAlerts)).toHaveBeenCalledWith(
      expect.objectContaining({
        db: expect.anything(),
        provider,
        managementWindowDte: 21,
        profitTargetPercentDefault: 50
      })
    )
  })

  // [US-109] An e2e run that pins WHEELBASE_FAKE_NOW evaluates alerts at that instant too.
  it('alert-evaluation handler evaluates at the fake clock', async () => {
    await triggerBootstrap()

    const registration = mockSchedulerRegister.mock.calls
      .map(([job]) => job)
      .find((job) => job.name === 'alert-evaluation') as
      | { handler: () => Promise<unknown> }
      | undefined
    expect(registration).toBeDefined()

    await registration!.handler()

    const { evaluateAlerts } = await import('./services/evaluate-alerts')
    expect(vi.mocked(evaluateAlerts)).toHaveBeenCalledWith(
      expect.objectContaining({ now: new Date('2026-07-23T15:30:00Z') })
    )
  })

  // [US-128] The renderer's app clock reads that same fake clock through the test channel.
  it('exposes the fake clock to the renderer through the test clock channel', async () => {
    await triggerBootstrap()

    const { registerTestClockIpc } = await import('./ipc/test-clock')
    const [[clock]] = vi.mocked(registerTestClockIpc).mock.calls
    expect(clock.now()).toEqual(new Date('2026-07-23T15:30:00Z'))
  })

  it('does not register the test clock channel without a fake clock', async () => {
    const { createFakeClock } = await import('./integrations/fake-clock')
    vi.mocked(createFakeClock).mockReturnValueOnce(undefined)

    await triggerBootstrap()

    const { registerTestClockIpc } = await import('./ipc/test-clock')
    expect(vi.mocked(registerTestClockIpc)).not.toHaveBeenCalled()
  })

  it('alert-evaluation handler reads the current saved global defaults on every tick', async () => {
    await triggerBootstrap()

    const registration = mockSchedulerRegister.mock.calls
      .map(([job]) => job)
      .find((job) => job.name === 'alert-evaluation') as
      | { handler: () => Promise<unknown> }
      | undefined
    expect(registration).toBeDefined()

    const { getAlertDefaults } = await import('./services/alert-defaults')
    vi.mocked(getAlertDefaults).mockReturnValue({
      profitTargetPercent: 40,
      managementWindowDte: 14
    })

    await registration!.handler()

    const { evaluateAlerts } = await import('./services/evaluate-alerts')
    expect(vi.mocked(evaluateAlerts)).toHaveBeenCalledWith(
      expect.objectContaining({ managementWindowDte: 14, profitTargetPercentDefault: 40 })
    )
  })

  it('bootstrap starts the scheduler after registering jobs', async () => {
    await triggerBootstrap()

    expect(mockSchedulerStart).toHaveBeenCalled()
    // start() must come after register()
    const registerOrder = mockSchedulerRegister.mock.invocationCallOrder[0]
    const startOrder = mockSchedulerStart.mock.invocationCallOrder[0]
    expect(startOrder).toBeGreaterThan(registerOrder)
  })

  it('onBrokerProviderChanged refreshes the broker and re-ticks the detect-assignments job', async () => {
    await triggerBootstrap()

    const { registerSettingsHandlers } = await import('./ipc/settings')
    const deps = vi.mocked(registerSettingsHandlers).mock.calls[0]?.[0] as
      | { onBrokerProviderChanged: () => void }
      | undefined
    expect(deps).toBeDefined()

    const { brokerFactory } = await import('./integrations/broker-factory')
    vi.mocked(brokerFactory.recreate).mockClear()
    mockSchedulerRunNow.mockClear()

    // A runtime credential change must both rebuild the broker AND nudge the
    // broker-gated detect-assignments job. Without the runNow, a job parked
    // while the market was closed (marketClosedMs:null) would stay parked until
    // the next app restart, so polling would never resume after saving creds.
    deps!.onBrokerProviderChanged()
    await Promise.resolve()

    expect(vi.mocked(brokerFactory.recreate)).toHaveBeenCalled()
    expect(mockSchedulerRunNow).toHaveBeenCalledWith('detect-assignments')
    // [US-99] Alpaca authenticates the market-data socket once at connect, so new keys
    // only take effect if the stream is rebuilt too.
    expect(restartStockQuoteStream).toHaveBeenCalled()
  })

  // [US-99] Market data previously read its key from the environment (the retired vendor's
  // loader did). Saved credentials still win, but .env has to keep working for dev and CI —
  // it is what .env.example documents.
  it('falls back to environment credentials for market data when none are saved', async () => {
    vi.stubEnv('ALPACA_KEY_ID', 'PKENV')
    vi.stubEnv('ALPACA_SECRET_KEY', 'env-secret')
    vi.stubEnv('ALPACA_PAPER', 'true')

    await triggerBootstrap()

    const { marketDataFactory } = await import('./integrations/market-data-factory')
    const config = vi.mocked(marketDataFactory.configure).mock.calls[0]?.[0]
    expect(config?.loadActiveAlpacaCredentials()).toEqual({
      keyId: 'PKENV',
      secret: 'env-secret',
      environment: 'paper'
    })
    vi.unstubAllEnvs()
  })

  it('prefers saved credentials over the environment for market data', async () => {
    vi.stubEnv('ALPACA_KEY_ID', 'PKENV')
    vi.stubEnv('ALPACA_SECRET_KEY', 'env-secret')
    const saved = { keyId: 'PKSAVED', secret: 'saved-secret', environment: 'live' as const }
    const { createSettingsService } = await import('./services/settings')
    vi.mocked(createSettingsService).mockReturnValueOnce({
      getCredentialStatus: vi.fn().mockReturnValue({ activeBrokerEnv: 'live' }),
      loadActiveAlpacaCredentials: vi.fn().mockReturnValue(saved)
    } as unknown as ReturnType<typeof createSettingsService>)

    await triggerBootstrap()

    const { marketDataFactory } = await import('./integrations/market-data-factory')
    const config = vi.mocked(marketDataFactory.configure).mock.calls[0]?.[0]
    expect(config?.loadActiveAlpacaCredentials()).toEqual(saved)
    vi.unstubAllEnvs()
  })

  // The same keys serve both subsystems, and .env.example says so — market data reading
  // the fallback while the broker ignored it would be an arbitrary split.
  it('falls back to environment credentials for the broker when none are saved', async () => {
    vi.stubEnv('ALPACA_KEY_ID', 'PKENV')
    vi.stubEnv('ALPACA_SECRET_KEY', 'env-secret')
    vi.stubEnv('ALPACA_PAPER', 'true')

    await triggerBootstrap()

    const { brokerFactory } = await import('./integrations/broker-factory')
    const config = vi.mocked(brokerFactory.configure).mock.calls[0]?.[0]
    expect(config?.loadActiveAlpacaCredentials()).toEqual({
      keyId: 'PKENV',
      secret: 'env-secret',
      environment: 'paper'
    })
    vi.unstubAllEnvs()
  })

  it('registers IVR IPC handlers', async () => {
    await triggerBootstrap()

    const { registerIvrIpc } = await import('./ipc/ivr')

    expect(vi.mocked(registerIvrIpc)).toHaveBeenCalledWith({
      scheduler: expect.anything()
    })
  })

  it('before-quit handler calls scheduler.stop() and awaits it before app.exit()', async () => {
    const { appOnHandlers } = await triggerBootstrap()

    const beforeQuitHandler = appOnHandlers.get('before-quit')
    expect(beforeQuitHandler).toBeDefined()

    const { app } = await import('electron')
    const mockEvent = { preventDefault: vi.fn() }
    await beforeQuitHandler!(mockEvent)

    expect(mockSchedulerStop).toHaveBeenCalled()
    expect(vi.mocked(app.exit)).toHaveBeenCalled()
    // stop() must resolve before exit() is called
    const stopOrder = mockSchedulerStop.mock.invocationCallOrder[0]
    const exitOrder = vi.mocked(app.exit).mock.invocationCallOrder[0]
    expect(exitOrder).toBeGreaterThan(stopOrder)
  })

  // [US-121] The closed-day guard is gone: a scheduled and an explicit run behave identically,
  // so the scheduler's trigger no longer reaches the collector.
  it('does not forward the run trigger to the collector', async () => {
    await triggerBootstrap()

    const registration = mockSchedulerRegister.mock.calls
      .map(([job]) => job)
      .find((job) => job.name === 'ivr-collect') as
      | { handler: (ctx: { trigger: string }) => Promise<unknown> }
      | undefined

    const { collectIvHistoryBatch } = await import('./services/ivr-collector')
    await registration!.handler({ trigger: 'explicit' })

    expect(vi.mocked(collectIvHistoryBatch).mock.calls.at(-1)?.[0]).not.toHaveProperty('trigger')
  })

  it('hands one IV run state to the on-demand port, both read channels and the ivr-collect job', async () => {
    await triggerBootstrap()

    const { createIvRunState } = await import('./services/iv-run-state')
    expect(vi.mocked(createIvRunState)).toHaveBeenCalledTimes(1)

    const { registerWatchlistIpc } = await import('./ipc/watchlist')
    const { registerScreenerIpc } = await import('./ipc/screener')
    expect(mockCreateIvrOnDemand.mock.calls[0][0]).toMatchObject({ runState: ivRunState })
    expect(vi.mocked(registerWatchlistIpc).mock.calls[0][0].runState).toBe(ivRunState)
    expect(vi.mocked(registerScreenerIpc).mock.calls[0][0].runState).toBe(ivRunState)

    const registration = mockSchedulerRegister.mock.calls
      .map(([job]) => job)
      .find((job) => job.name === 'ivr-collect') as
      | { handler: (ctx: { trigger: string }) => Promise<unknown> }
      | undefined
    const { collectIvHistoryBatch } = await import('./services/ivr-collector')
    await registration!.handler({ trigger: 'scheduled' })
    expect(vi.mocked(collectIvHistoryBatch).mock.calls.at(-1)?.[0].runState).toBe(ivRunState)
  })

  it('no main-process source imports the retired Barchart scraper or fake', async () => {
    const { readdirSync, readFileSync } = await import('node:fs')
    const { join } = await import('node:path')
    const root = join(process.cwd(), 'src')
    const sources = readdirSync(root, { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.tsx?$/.test(file) && !file.endsWith('index.test.ts'))
      .filter((file) => {
        const text = readFileSync(join(root, file), 'utf8')
        return /barchart-ivr-scraper|integrations\/fake-ivr/.test(text)
      })

    expect(sources).toEqual([])
  })

  it('shares one on-demand IVR port between the watchlist and positions registrations', async () => {
    await triggerBootstrap()

    expect(mockCreateIvrOnDemand).toHaveBeenCalledTimes(1)
    expect(mockCreateIvrOnDemand).toHaveBeenCalledWith(
      expect.objectContaining({ clock: expect.objectContaining({ now: fakeIvrNow }) })
    )

    const port = mockCreateIvrOnDemand.mock.results[0].value
    const { registerWatchlistIpc } = await import('./ipc/watchlist')
    const { registerPositionsHandlers } = await import('./ipc/positions')

    expect(vi.mocked(registerWatchlistIpc)).toHaveBeenCalledWith(
      expect.objectContaining({ ivrOnDemand: port })
    )
    expect(vi.mocked(registerPositionsHandlers)).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ ivrOnDemand: port })
    )
  })

  it('pushes a snapshot-updated event to the renderer when an IV run settles a ticker', async () => {
    await triggerBootstrap()

    const { onSettled } = mockCreateIvrOnDemand.mock.calls[0][0]
    const { BrowserWindow } = await import('electron')
    const win = (
      BrowserWindow as unknown as {
        instances: Array<{ webContents: { send: ReturnType<typeof vi.fn> } }>
      }
    ).instances.at(-1)!

    onSettled('AAPL')

    expect(win.webContents.send).toHaveBeenCalledWith('ivr:snapshot-updated', { ticker: 'AAPL' })
  })
})
