import { ipcMain } from 'electron'
import type Database from 'better-sqlite3'
import { type ZodType } from 'zod'
import { handleIpcCall } from './utils'
import {
  AssignCspPayloadSchema,
  AssignPmccShortPayloadSchema,
  CloseCcPayloadSchema,
  ClosePmccPayloadSchema,
  ClosePmccShortPayloadSchema,
  CloseCspPayloadSchema,
  CreatePmccPositionPayloadSchema,
  ExpireCcPayloadSchema,
  ExpireCspPayloadSchema,
  ExpirePmccShortPayloadSchema,
  GetPositionPayloadSchema,
  OpenCcPayloadSchema,
  RecordCallAwayPayloadSchema,
  RollCcPayloadSchema,
  RollCspPayloadSchema,
  RollPmccLeapsPayloadSchema,
  RollPmccShortCallPayloadSchema,
  SaveAlertOverridesPayloadSchema,
  SellPmccShortPayloadSchema
} from '../schemas'
import {
  assignCspPosition,
  closeCspPosition,
  createPmccPosition,
  createPosition,
  expireCcPosition,
  expireCspPosition,
  getPositionDetail,
  listPositions,
  openCoveredCallPosition
} from '../services/positions'
import { assignPmccShortPosition } from '../services/assign-pmcc-short-position'
import { closeCoveredCallPosition } from '../services/close-covered-call-position'
import { closePmccPosition } from '../services/close-pmcc-position'
import { closePmccShortEarlyPosition } from '../services/close-pmcc-short-early-position'
import { expirePmccShortPosition } from '../services/expire-pmcc-short-position'
import { recordCallAwayPosition } from '../services/record-call-away-position'
import { rollCspPosition } from '../services/roll-csp-position'
import { rollCcPosition } from '../services/roll-cc-position'
import { rollPmccShortCallPosition } from '../services/roll-pmcc-short-call-position'
import { rollPmccLeapsPosition } from '../services/roll-pmcc-leaps-position'
import { savePositionAlertOverrides } from '../services/save-position-alert-overrides'
import { sellPmccShortPosition } from '../services/sell-pmcc-short-position'
import { etDateOf } from '../core/trading-calendar'
import type { CreatePositionPayload } from '../schemas'
import type { IvrOnDemand } from '../services/ivr-on-demand'
import { createIvRunState, type IvRunState } from '../services/iv-run-state'

function registerParsedPositionHandler<Payload extends { positionId: string }>(
  db: Database.Database,
  channel: string,
  logLabel: string,
  schema: ZodType<Payload>,
  handler: (db: Database.Database, positionId: string, payload: Payload) => object
): void {
  ipcMain.handle(channel, (_, payload: unknown) =>
    handleIpcCall(logLabel, () => {
      const parsed = schema.parse(payload)
      return handler(db, parsed.positionId, parsed)
    })
  )
}

export function registerPositionsHandlers(
  db: Database.Database,
  {
    ivrOnDemand,
    getCurrentDate = () => new Date(),
    runState = createIvRunState()
  }: { ivrOnDemand?: IvrOnDemand; getCurrentDate?: () => Date; runState?: IvRunState } = {}
): void {
  // The Eastern day of the injected clock: the `today` the PMCC services judge fill dates and
  // expirations by (US-119 research.md ADR). positions:get derives the same day from its one
  // clock read, so its valuation day and IVR instant agree.
  const easternToday = (): string => etDateOf(getCurrentDate())

  ipcMain.handle('positions:list', () => listPositions(db))

  ipcMain.handle('positions:create', (_, payload: CreatePositionPayload) =>
    handleIpcCall('positions_create_unhandled_error', () =>
      createPosition(db, payload, ivrOnDemand)
    )
  )

  ipcMain.handle('positions:create-pmcc', (_, payload: unknown) =>
    handleIpcCall('positions_create_pmcc_unhandled_error', () =>
      createPmccPosition(db, CreatePmccPositionPayloadSchema.parse(payload), ivrOnDemand)
    )
  )

  ipcMain.handle('positions:get', (_, payload: unknown) =>
    handleIpcCall('positions_get_unhandled_error', () => {
      const { positionId } = GetPositionPayloadSchema.parse(payload)
      // One clock read, so the valuation day and the IVR instant cannot straddle midnight.
      const now = getCurrentDate()
      return getPositionDetail(db, positionId, { valuationDate: etDateOf(now), now, runState })
    })
  )

  registerParsedPositionHandler(
    db,
    'positions:close-csp',
    'positions_close_csp_unhandled_error',
    CloseCspPayloadSchema,
    closeCspPosition
  )

  registerParsedPositionHandler(
    db,
    'positions:assign-csp',
    'positions_assign_csp_unhandled_error',
    AssignCspPayloadSchema,
    assignCspPosition
  )

  registerParsedPositionHandler(
    db,
    'positions:expire-csp',
    'positions_expire_csp_unhandled_error',
    ExpireCspPayloadSchema,
    expireCspPosition
  )

  registerParsedPositionHandler(
    db,
    'positions:open-cc',
    'positions_open_cc_unhandled_error',
    OpenCcPayloadSchema,
    openCoveredCallPosition
  )

  registerParsedPositionHandler(
    db,
    'positions:close-cc-early',
    'positions_close_cc_early_unhandled_error',
    CloseCcPayloadSchema,
    closeCoveredCallPosition
  )

  registerParsedPositionHandler(
    db,
    'positions:record-call-away',
    'positions_record_call_away_unhandled_error',
    RecordCallAwayPayloadSchema,
    recordCallAwayPosition
  )

  ipcMain.handle('positions:expire-cc', (_, payload: unknown) =>
    handleIpcCall('positions_expire_cc_unhandled_error', () => {
      const parsed = ExpireCcPayloadSchema.parse(payload)
      return expireCcPosition(db, parsed.positionId, parsed)
    })
  )

  registerParsedPositionHandler(
    db,
    'positions:roll-csp',
    'positions_roll_csp_unhandled_error',
    RollCspPayloadSchema,
    rollCspPosition
  )

  registerParsedPositionHandler(
    db,
    'positions:roll-cc',
    'positions_roll_cc_unhandled_error',
    RollCcPayloadSchema,
    (db, positionId, payload) => rollCcPosition(db, positionId, payload, { today: easternToday() })
  )

  registerParsedPositionHandler(
    db,
    'positions:roll-pmcc-short',
    'positions_roll_pmcc_short_unhandled_error',
    RollPmccShortCallPayloadSchema,
    rollPmccShortCallPosition
  )

  registerParsedPositionHandler(
    db,
    'positions:roll-pmcc-leaps',
    'positions_roll_pmcc_leaps_unhandled_error',
    RollPmccLeapsPayloadSchema,
    rollPmccLeapsPosition
  )

  registerParsedPositionHandler(
    db,
    'positions:close-pmcc',
    'positions_close_pmcc_unhandled_error',
    ClosePmccPayloadSchema,
    (db, positionId, payload) =>
      closePmccPosition(db, positionId, payload, { today: easternToday() })
  )

  registerParsedPositionHandler(
    db,
    'positions:sell-pmcc-short',
    'positions_sell_pmcc_short_unhandled_error',
    SellPmccShortPayloadSchema,
    (db, positionId, payload) =>
      sellPmccShortPosition(db, positionId, payload, { today: easternToday() })
  )

  registerParsedPositionHandler(
    db,
    'positions:expire-pmcc-short',
    'positions_expire_pmcc_short_unhandled_error',
    ExpirePmccShortPayloadSchema,
    (db, positionId, payload) =>
      expirePmccShortPosition(db, positionId, payload, { today: easternToday() })
  )

  registerParsedPositionHandler(
    db,
    'positions:close-pmcc-short',
    'positions_close_pmcc_short_unhandled_error',
    ClosePmccShortPayloadSchema,
    (db, positionId, payload) =>
      closePmccShortEarlyPosition(db, positionId, payload, { today: easternToday() })
  )

  registerParsedPositionHandler(
    db,
    'positions:assign-pmcc-short',
    'positions_assign_pmcc_short_unhandled_error',
    AssignPmccShortPayloadSchema,
    (db, positionId, payload) =>
      assignPmccShortPosition(db, positionId, payload, { today: easternToday() })
  )

  registerParsedPositionHandler(
    db,
    'positions:save-alert-overrides',
    'positions_save_alert_overrides_unhandled_error',
    SaveAlertOverridesPayloadSchema,
    (db, positionId, payload) => ({
      position: savePositionAlertOverrides(db, positionId, payload)
    })
  )

  // Test-only: sets profit_target_percent directly so e2e tests can verify the
  // per-position override without a UI for the field.
  ipcMain.handle(
    'test:set-position-profit-target',
    (_, payload: { positionId: string; targetPercent: number | null }) => {
      db.prepare('UPDATE positions SET profit_target_percent = ? WHERE id = ?').run(
        payload.targetPercent,
        payload.positionId
      )
      return { ok: true }
    }
  )
}
