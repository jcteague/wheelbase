import { app, shell, BrowserWindow, safeStorage } from 'electron'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import { initDb } from './db/index'
import { registerPingHandler } from './ipc/ping'
import { registerPositionsHandlers } from './ipc/positions'
import { marketDataFactory } from './integrations/market-data-factory'
import { loadAlpacaCredentialsFromEnv } from './integrations/alpaca-credentials'
import { brokerFactory } from './integrations/broker-factory'
import { registerMarketDataHandlers } from './ipc/market-data'
import { registerBrokerHandlers } from './ipc/broker'
import { registerAssignmentsIpc } from './ipc/assignments'
import { registerAlertsHandlers } from './ipc/alerts'
import { registerWatchlistIpc } from './ipc/watchlist'
import { registerScreenerIpc } from './ipc/screener'
import { registerIvrIpc } from './ipc/ivr'
import { registerTestSchedulerIpc, seedTestJobsFromEnv } from './ipc/test-scheduler'
import { registerTestIvHistoryIpc } from './ipc/test-iv-history'
import { registerTestPmccLedgerIpc } from './ipc/test-pmcc-ledger'
import { registerTestPmccSeedIpc } from './ipc/test-pmcc-seed'
import { registerTestClockIpc } from './ipc/test-clock'
import { createFakeClock } from './integrations/fake-clock'
import { DETECT_ASSIGNMENTS_JOB_NAME, detectAssignments } from './services/detect-assignments'
import { collectIvHistoryBatch, IVR_COLLECT_JOB_NAME } from './services/ivr-collector'
import { createIvrOnDemand } from './services/ivr-on-demand'
import { createIvRunState } from './services/iv-run-state'
import { ALERT_EVAL_JOB_NAME, evaluateAlerts } from './services/evaluate-alerts'
import { getAlertDefaults, saveAlertDefaults } from './services/alert-defaults'
import { scheduler } from './services/scheduler-instance'
import { registerSettingsHandlers } from './ipc/settings'
import type { TestConnectionPayload } from './schemas'
import { createSettingsService, type AlpacaCredentials } from './services/settings'
import { testAlpacaConnection, type TestConnectionResult } from './services/settings-connections'
import { logger } from './logger'
import type { BrokerProvider } from './integrations/broker-provider'

let mainWindow: BrowserWindow | null = null

// E2E runs show the window without activating the app, so tests don't steal focus
const isE2eRun = process.env.WHEELBASE_E2E === 'true'

type MockSettingsConnectionConfig = {
  alpaca?: Partial<Record<'paper' | 'live', TestConnectionResult>>
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1280,
    height: 960,
    show: false,
    autoHideMenuBar: true,
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })

  win.on('ready-to-show', () => {
    if (isE2eRun) {
      win.showInactive()
    } else {
      win.show()
    }
  })

  win.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'))
  }

  mainWindow = win
}

// An e2e launch gets its own debugging port from Playwright. Pinning 9222 there collides
// with any dev app already holding it, and the launch then hangs waiting for DevTools
if (is.dev && !isE2eRun) {
  app.commandLine.appendSwitch('remote-debugging-port', '9222')
}

// Hiding the dock icon keeps macOS from activating the app on launch,
// which is what yanks keyboard focus away from whatever the user is doing
if (isE2eRun && process.platform === 'darwin') {
  app.dock?.hide()
}

function runSettingsConnectionTest(
  payload: TestConnectionPayload
): ReturnType<typeof testAlpacaConnection> {
  const mockConfig = process.env.WHEELBASE_MOCK_SETTINGS_CONNECTIONS
  if (mockConfig) {
    return Promise.resolve(runMockSettingsConnectionTest(payload, mockConfig))
  }

  return testAlpacaConnection({
    environment: payload.environment,
    keyId: payload.keyId,
    secret: payload.secret
  })
}

function runMockSettingsConnectionTest(
  payload: TestConnectionPayload,
  rawConfig: string
): TestConnectionResult {
  const parsed = JSON.parse(rawConfig) as MockSettingsConnectionConfig

  if (payload.environment === 'paper' && payload.keyId.trim().startsWith('AK')) {
    return {
      ok: false,
      errorCode: 'environment_mismatch',
      message: 'Environment mismatch — these are LIVE keys, not paper keys'
    }
  }

  return (
    parsed.alpaca?.[payload.environment] ?? {
      ok: true,
      vendor: 'alpaca',
      environment: payload.environment,
      accountNumberMasked: payload.environment === 'paper' ? 'PA…ABC' : 'AL…XYZ'
    }
  )
}

app.whenReady().then(() => {
  electronApp.setAppUserModelId('com.electron')

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  const db = initDb()
  const settings = createSettingsService({
    db,
    safeStorage,
    // Route the save-flow credential verification through the same mock-aware
    // dispatcher used by the explicit "Test connection" IPC. In production the
    // mock branch is dormant (env var absent) and behavior is identical to
    // calling testAlpacaConnection directly; in e2e it lets WHEELBASE_MOCK_SETTINGS_CONNECTIONS
    // intercept save-time verification the same way it intercepts the test button.
    testAlpacaConnection: (input) => runSettingsConnectionTest({ vendor: 'alpaca', ...input }),
    hasFallbackCredentials: () => loadAlpacaCredentialsFromEnv() !== null
  })

  // One resolver for both factories and for the status flag that describes them. Written
  // three times, these drifted apart once already — market data honoured the environment
  // fallback while the broker silently did not.
  const resolveAlpacaCredentials = (): AlpacaCredentials | null =>
    settings.loadActiveAlpacaCredentials() ?? loadAlpacaCredentialsFromEnv()

  // Market data and broker share the one set of Alpaca credentials the trader saves.
  // Saved credentials win; .env is the documented dev/CI fallback (see .env.example) and
  // is what the retired vendor's key used to come from, so it has to keep working.
  marketDataFactory.configure({ loadActiveAlpacaCredentials: resolveAlpacaCredentials })
  brokerFactory.configure({ loadActiveAlpacaCredentials: resolveAlpacaCredentials })

  registerPingHandler()

  const marketData = registerMarketDataHandlers(
    () => marketDataFactory.create(),
    () => mainWindow
  )

  registerBrokerHandlers(() => brokerFactory.create())
  registerSettingsHandlers({
    settings,
    alertDefaults: {
      getAlertDefaults: () => getAlertDefaults(db),
      saveAlertDefaults: (input) => saveAlertDefaults(db, input)
    },
    testConnection: runSettingsConnectionTest,
    onBrokerProviderChanged: () => {
      logger.info('Refreshing broker provider after settings change')
      brokerFactory.recreate()
      // Re-tick the broker-gated detect-assignments job so polling resumes
      // immediately with the new credentials. Without this nudge, a job parked
      // while the market was closed (marketClosedMs:null) stays parked until the
      // next app restart, so saving credentials at runtime would never resume
      // detection.
      void scheduler.runNow(DETECT_ASSIGNMENTS_JOB_NAME).catch((err) => {
        logger.warn({ err }, 'failed to resume detect-assignments after broker change')
      })
      // Alpaca authenticates the market-data socket once at connect, so the stream has to
      // be rebuilt for the new keys to take effect. REST calls resolve credentials per
      // request and need no nudge.
      void marketData.restartStockQuoteStream().catch((err) => {
        logger.warn({ err }, 'failed to restart stock quote stream after broker change')
      })
    }
  })

  registerAssignmentsIpc({ db, scheduler })
  registerAlertsHandlers({ db })
  // In production this resolves to `undefined` so the wall clock is used; e2e runs set
  // WHEELBASE_FAKE_NOW to pin it. Resolved once so the collector, the on-demand path, the
  // watchlist snapshot and the screener all share it — the two halves of the bench must be
  // judged at one clock.
  const fakeClock = createFakeClock()
  // [US-128] The renderer's app clock reads this same fake clock synchronously.
  if (fakeClock) registerTestClockIpc(fakeClock)
  // [US-121] One run state per app: the batch and the on-demand path write it, both read
  // paths report from it, so a card can say a backfill is in flight or why it failed.
  const ivRunState = createIvRunState()
  // An IV run that changed what the bench can show tells it to refetch: per ticker for the
  // on-demand path, once per run for the batch (`ticker: null`). The channel keeps its
  // pre-US-121 `snapshot` name.
  const notifyIvrSnapshotUpdated = (ticker: string | null): void =>
    mainWindow?.webContents.send('ivr:snapshot-updated', { ticker })
  // [US-100] One port shared by both entry points a ticker can arrive through, so a
  // watchlist add and a manually entered position collect identically.
  const ivrOnDemand = createIvrOnDemand({
    db,
    logger,
    getProvider: () => marketDataFactory.create(),
    runState: ivRunState,
    clock: fakeClock,
    onSettled: notifyIvrSnapshotUpdated
  })
  registerPositionsHandlers(db, {
    ivrOnDemand,
    getCurrentDate: fakeClock?.now,
    runState: ivRunState
  })
  registerWatchlistIpc({
    db,
    getProvider: () => marketDataFactory.create(),
    getCurrentDate: fakeClock?.now,
    ivrOnDemand,
    runState: ivRunState
  })
  registerScreenerIpc({
    db,
    getProvider: () => marketDataFactory.create(),
    getCurrentDate: fakeClock?.now,
    runState: ivRunState
  })
  registerIvrIpc({ scheduler })

  // Detect-assignments job: looks up the current broker provider and active
  // environment lazily on every tick so credential changes flow through without
  // restart. When no broker is configured (activeBrokerEnv === 'none'), the
  // tick is a no-op.
  scheduler.register({
    name: DETECT_ASSIGNMENTS_JOB_NAME,
    cadence: {
      kind: 'interval',
      marketOpenMs: 60_000,
      extendedHoursMs: 300_000,
      marketClosedMs: null
    },
    handler: async () => {
      const env = settings.getCredentialStatus().activeBrokerEnv
      if (env === 'none') return
      let brokerProvider: BrokerProvider
      try {
        brokerProvider = brokerFactory.create()
      } catch (err) {
        logger.warn({ err }, 'detect-assignments: broker provider unavailable')
        return
      }
      await detectAssignments({ db, brokerProvider, env })
    }
  })

  // Aborts an in-flight IVR batch at the next ticker boundary on quit — a
  // watchlist-sized run cannot drain inside scheduler.stop()'s 5s timeout.
  const ivrAbort = new AbortController()

  scheduler.register({
    name: IVR_COLLECT_JOB_NAME,
    cadence: { kind: 'afterClose', offsetMinutes: 60 },
    // The scheduler's `trigger` has no consumer here since US-121: a closed-day run finds no
    // missing sessions, so scheduled and explicit runs behave identically.
    handler: async () => {
      return collectIvHistoryBatch({
        db,
        logger,
        signal: ivrAbort.signal,
        runState: ivRunState,
        onCompleted: () => notifyIvrSnapshotUpdated(null),
        clock: fakeClock,
        // Calendar and daily bars are market facts and so need no broker. Resolved per tick
        // so credentials added after launch take effect without a restart.
        marketDataProvider: marketDataFactory.create()
      })
    }
  })

  // Alert-evaluation job: evaluates the built-in DTE rules against every active
  // CSP/CC position on the shared market-data cadence. Not broker-gated — the
  // rules read DTE from the active leg, which needs no broker call.
  scheduler.register({
    name: ALERT_EVAL_JOB_NAME,
    cadence: {
      kind: 'interval',
      marketOpenMs: 60_000,
      extendedHoursMs: 300_000,
      marketClosedMs: null
    },
    handler: async () => {
      const { profitTargetPercent, managementWindowDte } = getAlertDefaults(db)
      return evaluateAlerts({
        db,
        provider: marketDataFactory.create(),
        managementWindowDte,
        profitTargetPercentDefault: profitTargetPercent,
        now: fakeClock?.now()
      })
    }
  })

  if (process.env.NODE_ENV === 'test') {
    seedTestJobsFromEnv(scheduler)
    registerTestSchedulerIpc(scheduler)
    registerTestIvHistoryIpc(db)
    registerTestPmccLedgerIpc(db)
    registerTestPmccSeedIpc(db)

    // Test-only: preseed an active broker environment so detect-assignments and
    // other broker-gated jobs run without going through the credential-save UI
    // path. Reads WHEELBASE_PRESEED_ACTIVE_ENV ('paper' | 'live').
    const preseedEnv = process.env.WHEELBASE_PRESEED_ACTIVE_ENV
    if (preseedEnv === 'paper' || preseedEnv === 'live') {
      settings.saveAlpacaCredentials({
        environment: preseedEnv,
        keyId: `PK_TEST_${preseedEnv.toUpperCase()}`,
        secret: 'test-secret',
        accountNumberMasked: preseedEnv === 'paper' ? 'PA…ABC' : 'AL…XYZ'
      })
      settings.setActiveBrokerEnvironment({ environment: preseedEnv })
      logger.info({ environment: preseedEnv }, 'preseeded_active_broker_environment_for_tests')
    }
  }

  scheduler.start()

  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })

  app.on('before-quit', async (e) => {
    e.preventDefault()
    ivrAbort.abort()
    await Promise.all([scheduler.stop(), marketDataFactory.disconnect()])
    app.exit(0)
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
