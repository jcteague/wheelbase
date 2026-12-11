import { contextBridge, ipcRenderer } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'

function invoke(channel: string, payload?: unknown): Promise<unknown> {
  return ipcRenderer.invoke(channel, payload)
}

function onIpcEvent<T>(channel: string) {
  return (cb: (event: T) => void): (() => void) => {
    const listener = (_: Electron.IpcRendererEvent, event: T): void => cb(event)
    ipcRenderer.on(channel, listener)
    return () => ipcRenderer.removeListener(channel, listener)
  }
}

const api = {
  ping: () => invoke('ping'),
  listPositions: () => invoke('positions:list'),
  createPosition: (payload: unknown) => invoke('positions:create', payload),
  createPmccPosition: (payload: unknown) => invoke('positions:create-pmcc', payload),
  getPosition: (positionId: string) => invoke('positions:get', { positionId }),
  closePosition: (payload: unknown) => invoke('positions:close-csp', payload),
  expirePosition: (payload: unknown) => invoke('positions:expire-csp', payload),
  assignPosition: (payload: unknown) => invoke('positions:assign-csp', payload),
  openCoveredCall: (payload: unknown) => invoke('positions:open-cc', payload),
  closeCoveredCallEarly: (payload: unknown) => invoke('positions:close-cc-early', payload),
  recordCallAway: (payload: unknown) => invoke('positions:record-call-away', payload),
  expireCc: (payload: unknown) => invoke('positions:expire-cc', payload),
  rollCsp: (payload: unknown) => invoke('positions:roll-csp', payload),
  rollCc: (payload: unknown) => invoke('positions:roll-cc', payload),
  rollPmccShortCall: (payload: unknown) => invoke('positions:roll-pmcc-short', payload),
  rollPmccLeaps: (payload: unknown) => invoke('positions:roll-pmcc-leaps', payload),
  sellPmccShort: (payload: unknown) => invoke('positions:sell-pmcc-short', payload),
  expirePmccShort: (payload: unknown) => invoke('positions:expire-pmcc-short', payload),
  closePmccShortEarly: (payload: unknown) => invoke('positions:close-pmcc-short', payload),
  closePmcc: (payload: unknown) => invoke('positions:close-pmcc', payload),
  assignPmccShort: (payload: unknown) => invoke('positions:assign-pmcc-short', payload),
  saveAlertOverrides: (payload: unknown) => invoke('positions:save-alert-overrides', payload),
  setStockQuoteTickers: (payload: unknown) =>
    invoke('market-data:set-stock-quote-tickers', payload),
  getOptionSnapshots: (payload: unknown) => invoke('market-data:option-snapshots', payload),
  onStockQuote: onIpcEvent('market-data:stock-quote'),
  onStreamError: onIpcEvent('market-data:stream-error'),
  broker: {
    account: () => invoke('broker:account'),
    activities: (payload: unknown) => invoke('broker:activities', payload)
  },
  settings: {
    status: () => invoke('settings:get-credential-status'),
    saveAlpaca: (payload: unknown) => invoke('settings:save-alpaca-credentials', payload),
    removeAlpaca: (payload: unknown) => invoke('settings:remove-alpaca-credentials', payload),
    setActiveBrokerEnvironment: (payload: unknown) =>
      invoke('settings:set-active-broker-environment', payload),
    testConnection: (payload: unknown) => invoke('settings:test-connection', payload),
    testStoredAlpacaConnection: (payload: unknown) =>
      invoke('settings:test-stored-alpaca-connection', payload),
    getAlertDefaults: () => invoke('settings:get-alert-defaults'),
    saveAlertDefaults: (payload: unknown) => invoke('settings:save-alert-defaults', payload)
  },
  marketData: {
    stockQuotes: (payload: unknown) => invoke('market-data:stock-quotes', payload),
    stockClose: (payload: unknown) => invoke('market-data:stock-close', payload),
    optionSnapshot: (payload: unknown) => invoke('market-data:option-snapshot', payload),
    optionChain: (payload: unknown) => invoke('market-data:option-chain', payload),
    marketStatus: () => invoke('market-data:market-status')
  },
  // Test-only helpers — backed by IPC channels that are only meaningful when
  // FAKE_MARKET_DATA=true; safe to expose unconditionally (no-op in prod)
  triggerTestTick: (payload: unknown) => invoke('test:trigger-stock-tick', payload),
  triggerStreamError: (payload: unknown) => invoke('test:trigger-stream-error', payload),
  setPositionProfitTarget: (payload: unknown) => invoke('test:set-position-profit-target', payload),
  assignments: {
    listPending: () => invoke('assignments:list-pending'),
    confirm: (pendingAssignmentId: number) =>
      invoke('assignments:confirm', { pendingAssignmentId }),
    dismiss: (pendingAssignmentId: number) =>
      invoke('assignments:dismiss', { pendingAssignmentId }),
    runDetectionNow: () => invoke('assignments:run-detection-now')
  },
  alerts: {
    list: () => invoke('alerts:list'),
    dismiss: (payload: { alertId: string }) => invoke('alerts:dismiss', payload)
  },
  watchlist: {
    snapshot: () => invoke('watchlist:snapshot'),
    add: (payload: unknown) => invoke('watchlist:add', payload),
    update: (payload: unknown) => invoke('watchlist:update', payload),
    remove: (payload: { ticker: string }) => invoke('watchlist:remove', payload)
  },
  screener: {
    results: () => invoke('screener:results'),
    getCriteria: () => invoke('screener:get-criteria'),
    saveCriteria: (payload: unknown) => invoke('screener:save-criteria', payload),
    pmccResults: () => invoke('screener:pmcc-results'),
    getPmccCriteria: () => invoke('screener:get-pmcc-criteria'),
    savePmccCriteria: (payload: unknown) => invoke('screener:save-pmcc-criteria', payload)
  },
  ivr: {
    collectNow: () => invoke('ivr:collect-now'),
    // The `snapshot` name predates US-121 and is kept with its channel: it announces an
    // IV-history run settling, not a stored snapshot.
    onSnapshotUpdated: onIpcEvent<{ ticker: string | null }>('ivr:snapshot-updated')
  },
  // Dev-only scheduler inspection — backed by IPC handlers registered only when
  // NODE_ENV === 'test'. Safe to expose unconditionally (channels are absent in prod).
  testSchedulerRegistry: () => invoke('_test:scheduler-registry'),
  testSchedulerRunNow: (jobName: string) => invoke('_test:scheduler-run-now', jobName),
  testSchedulerRunScheduled: (jobName: string) => invoke('_test:scheduler-run-scheduled', jobName),
  testSchedulerRegister: (job: unknown) => invoke('_test:scheduler-register', job),
  testSchedulerSimulateWake: (payload: unknown) => invoke('_test:scheduler-simulate-wake', payload),
  testIvSeriesSet: (fixture: unknown) => invoke('_test:iv-series-set', fixture),
  testPmccRecordLegEvent: (payload: unknown) => invoke('_test:pmcc-record-leg-event', payload),
  testPmccSeedPosition: (payload: unknown) => invoke('_test:pmcc-seed-position', payload),
  testIvrSetNow: (nowIso: unknown) => invoke('_test:ivr-set-now', nowIso),
  testIv30History: () => invoke('_test:iv30-history'),
  testIv30Gaps: () => invoke('_test:iv30-gaps'),
  testDailyBarRequests: () => invoke('_test:daily-bar-requests'),
  testIvHistoryRecompute: (opts?: { force?: boolean }) =>
    invoke('_test:iv-history-recompute', opts),
  testIv30Corrupt: (payload: { ticker: string; session: string; iv30: string }) =>
    invoke('_test:iv30-corrupt', payload),
  testTableExists: (name: string) => invoke('_test:table-exists', name),
  testTradingSessionCount: () => invoke('_test:trading-session-count'),
  testMarketCalendarFetchCount: () => invoke('_test:market-calendar-fetch-count'),
  // [US-128] The main process's fake clock, read synchronously by the renderer's app clock.
  // Exposed only when WHEELBASE_FAKE_NOW pinned it, so production never has the member.
  ...(process.env.WHEELBASE_FAKE_NOW !== undefined
    ? { testClockNow: (): string => ipcRenderer.sendSync('_test:clock-now') as string }
    : {})
}

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error(error)
  }
} else {
  // Window.electron / Window.api are declared in preload/index.d.ts (renderer tsconfig)
  const w = window as unknown as { electron: typeof electronAPI; api: typeof api }
  w.electron = electronAPI
  w.api = api
}
