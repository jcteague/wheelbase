// [US-103] PMCC ledger service — turns a position's legs into ledger contributions and writes
// the one PMCC cost-basis snapshot per leg event (research.md ADR "appendPmccSnapshot is the
// one writer").

import Database from 'better-sqlite3'
import Decimal from 'decimal.js'
import { money4 } from '../../shared/decimal-text'
import { randomUUID } from 'node:crypto'
import {
  calculatePmccLedger,
  type PmccContribution,
  type PmccLedgerSide,
  type PmccLedgerWithStrike
} from '../core/costbasis'
import {
  isPmccBasisLegRole,
  isPmccLegRole,
  type LegRole,
  type PmccBasisLegRole,
  type PmccLegRole
} from '../core/types'
import { makeSnapshotAt } from '../dates'
import { logger } from '../logger'
import type {
  CostBasisSnapshotRecord,
  LegRecord,
  PmccTerminalTriggerEvent,
  PmccTriggerEvent
} from '../schemas'
import { readLegs } from './leg-rows'
import {
  earliestCreatedAt,
  groupRollChains,
  hasLegRole,
  isRollRole,
  type LegWithRole,
  type RollChain
} from './roll-chains'

/**
 * The side each basis leg moves. A settlement leg (the LEAPS sold or exercised, the shares bought
 * to deliver) settles the position, so it has none; an assignment's cover rides on its
 * SHORT_CALL_ASSIGNED leg.
 */
const PMCC_LEG_SIDE: Record<PmccBasisLegRole, PmccLedgerSide> = {
  LEAPS_OPEN: 'LONG',
  SHORT_CALL_OPEN: 'SHORT',
  SHORT_CALL_CLOSE: 'SHORT',
  SHORT_CALL_EXPIRED: 'SHORT',
  SHORT_CALL_ASSIGNED: 'SHORT'
}

interface Ordered {
  fillDate: string
  createdAt: string
}

function byFillThenCreated(a: Ordered, b: Ordered): number {
  return a.fillDate.localeCompare(b.fillDate) || a.createdAt.localeCompare(b.createdAt)
}

/** `+premium` for a BUY, `−premium` for a SELL, `0` for EXPIRE / ASSIGN / EXERCISE. */
function signedCashPerShare(leg: LegRecord): Decimal {
  if (leg.action === 'BUY') return new Decimal(leg.premiumPerContract)
  if (leg.action === 'SELL') return new Decimal(leg.premiumPerContract).negated()
  return new Decimal(0)
}

/** The ledger's contribution for one non-roll PMCC basis leg. */
export function legContribution(leg: LegWithRole<PmccBasisLegRole>): PmccContribution {
  return {
    side: PMCC_LEG_SIDE[leg.legRole],
    cashPerShare: money4(signedCashPerShare(leg)),
    contracts: leg.contracts,
    fees: money4(leg.fees)
  }
}

/** A short roll buys back the old short; a LEAPS roll sells the old long. */
export function isShortCallRoll(chain: RollChain): boolean {
  return chain.rollFrom.action === 'BUY'
}

/** The number the next roll of that side takes: 1 + the rolls of that side already recorded. */
export function nextPmccRollNumber(legs: LegRecord[], side: 'short' | 'leaps'): number {
  const rolls = groupRollChains(legs).filter(
    (chain) => isShortCallRoll(chain) === (side === 'short')
  )
  return rolls.length + 1
}

/** The ledger's contribution for one paired roll: its net, on the side it rolled. */
export function chainContribution(chain: RollChain): PmccContribution {
  return {
    side: isShortCallRoll(chain) ? 'SHORT' : 'LONG',
    cashPerShare: money4(new Decimal(chain.netCreditPerShare).negated()),
    contracts: chain.contracts,
    fees: chain.fees
  }
}

function isKnownPmccLeg(leg: LegRecord): leg is LegWithRole<PmccLegRole> {
  return isPmccLegRole(leg.legRole)
}

/** A PMCC leg the ledger counts: every PMCC role but a settlement role. */
export function isPmccBasisLeg(leg: LegRecord): leg is LegWithRole<PmccBasisLegRole> {
  return isPmccBasisLegRole(leg.legRole)
}

/** A non-roll leg or a paired roll chain, as the ledger replays them. */
export type LedgerEvent = { leg: LegRecord; chain?: never } | { chain: RollChain; leg?: never }

/** Non-roll legs merged with roll chains, in fill-date then created-at order. */
export function orderedLedgerEvents(legs: LegRecord[], chains: RollChain[]): LedgerEvent[] {
  const legEntries = legs
    .filter((leg) => !isRollRole(leg))
    .map((leg) => ({ fillDate: leg.fillDate, createdAt: leg.createdAt, event: { leg } }))
  const chainEntries = chains.map((chain) => ({
    fillDate: chain.fillDate,
    createdAt: earliestCreatedAt(chain),
    event: { chain }
  }))
  return [...legEntries, ...chainEntries].sort(byFillThenCreated).map((entry) => entry.event)
}

/** The contribution the ledger assigns an event: none for a settlement or a non-PMCC role. */
function eventContribution({ leg, chain }: LedgerEvent): PmccContribution[] {
  if (chain) return [chainContribution(chain)]
  return isPmccBasisLeg(leg) ? [legContribution(leg)] : []
}

/** Warned here, not in eventContribution, so a caller replaying the same events stays quiet. */
function warnUnknownLegRole({ leg }: LedgerEvent): void {
  if (leg === undefined || isKnownPmccLeg(leg)) return
  logger.warn(
    { positionId: leg.positionId, legId: leg.id, legRole: leg.legRole },
    'pmcc_ledger_unknown_leg_role'
  )
}

function contributionsFrom(legs: LegRecord[], chains: RollChain[]): PmccContribution[] {
  logger.debug({ chains: chains.map((c) => c.rollChainId) }, 'pmcc_roll_chains')
  const events = orderedLedgerEvents(legs, chains)
  events.forEach(warnUnknownLegRole)
  const contributions = events.flatMap(eventContribution)
  logger.debug({ contributions }, 'pmcc_ledger_contributions')
  return contributions
}

export function buildPmccContributions(legs: LegRecord[]): PmccContribution[] {
  return contributionsFrom(legs, groupRollChains(legs))
}

/** The leg holding the LEAPS: LEAPS_OPEN, or the ROLL_TO of a LEAPS roll. */
export type PmccLongLeg = LegWithRole<'LEAPS_OPEN' | 'ROLL_TO'>

/** The open short call: SHORT_CALL_OPEN, or the ROLL_TO of a short-call roll. */
export type PmccShortLeg = LegWithRole<'SHORT_CALL_OPEN' | 'ROLL_TO'>

function applyLeapsEvent(
  open: PmccLongLeg | null,
  { leg, chain }: LedgerEvent
): PmccLongLeg | null {
  if (chain) return isShortCallRoll(chain) ? open : chain.rollTo
  return hasLegRole(leg, 'LEAPS_OPEN') ? leg : open
}

/** The leg that holds the LEAPS now: LEAPS_OPEN, or the BUY half of a LEAPS roll. */
export function currentLeapsLeg(
  legs: LegRecord[],
  chains = groupRollChains(legs)
): PmccLongLeg | null {
  return orderedLedgerEvents(legs, chains).reduce<PmccLongLeg | null>(applyLeapsEvent, null)
}

const SHORT_CALL_CLOSING_ROLES: ReadonlySet<LegRole> = new Set([
  'SHORT_CALL_EXPIRED',
  'SHORT_CALL_CLOSE',
  'SHORT_CALL_ASSIGNED'
])

function applyShortCallEvent(
  open: PmccShortLeg | null,
  { leg, chain }: LedgerEvent
): PmccShortLeg | null {
  if (chain) return isShortCallRoll(chain) ? chain.rollTo : open
  if (hasLegRole(leg, 'SHORT_CALL_OPEN')) return leg
  return SHORT_CALL_CLOSING_ROLES.has(leg.legRole) ? null : open
}

/** The open short call: SHORT_CALL_OPEN or a short roll's ROLL_TO, unless a later leg closed it. */
export function currentShortCallLeg(
  legs: LegRecord[],
  chains = groupRollChains(legs)
): PmccShortLeg | null {
  return orderedLedgerEvents(legs, chains).reduce<PmccShortLeg | null>(applyShortCallEvent, null)
}

const laterDate = (latest: string | null, date: string): string =>
  latest !== null && latest >= date ? latest : date

/** [US-115] The latest fill date of a leg that retired a short call; `null` when none has. */
export function lastShortRetiredOn(legs: LegRecord[]): string | null {
  return legs
    .filter((leg) => SHORT_CALL_CLOSING_ROLES.has(leg.legRole))
    .map((leg) => leg.fillDate)
    .reduce<string | null>(laterDate, null)
}

/**
 * [US-115] The number US-109 gives the next short-call cycle: 1 + the SHORT_CALL_OPEN legs.
 * A short roll's ROLL_TO stays in its cycle, so it does not count.
 */
export function nextPmccCycleNumber(legs: LegRecord[]): number {
  return legs.filter((leg) => hasLegRole(leg, 'SHORT_CALL_OPEN')).length + 1
}

/** The PMCC's open legs now: the LEAPS and, if one is open, the short call. */
export type PmccOpenLegs = { long: PmccLongLeg; short: PmccShortLeg | null }

/** `null` when there is no LEAPS leg. */
export function pmccOpenLegs(legs: LegRecord[]): PmccOpenLegs | null {
  const chains = groupRollChains(legs)
  const long = currentLeapsLeg(legs, chains)
  return long === null ? null : { long, short: currentShortCallLeg(legs, chains) }
}

export function currentLongStrike(legs: LegRecord[]): string | null {
  return currentLeapsLeg(legs)?.strike ?? null
}

export function leapsContracts(legs: LegRecord[]): number {
  return currentLeapsLeg(legs)?.contracts ?? 0
}

export function pmccLedgerFromLegs(legs: LegRecord[]): PmccLedgerWithStrike | null {
  const chains = groupRollChains(legs)
  const long = currentLeapsLeg(legs, chains)
  if (long === null) return null
  return calculatePmccLedger({
    leapsContracts: long.contracts,
    longStrike: long.strike,
    contributions: contributionsFrom(legs, chains)
  })
}

type PmccSnapshotEvent<T extends PmccTriggerEvent> = {
  triggerEvent: T
  eventDate: string
  now: string
}

/** Per trigger: the final P&L a snapshot takes (only a terminal one closes the PMCC) and records. */
type PmccFinalPnlByTrigger = {
  [K in PmccTriggerEvent]: K extends PmccTerminalTriggerEvent
    ? { option: { finalPnl: string }; recorded: string }
    : { option: { finalPnl?: never }; recorded: null }
}

/** [US-120] A terminal trigger closes the PMCC, so its snapshot carries the final P&L; no other does. */
export type AppendPmccSnapshotOptions<T extends PmccTriggerEvent> = PmccSnapshotEvent<T> &
  PmccFinalPnlByTrigger[T]['option']

/** The snapshot row appendPmccSnapshot inserted: a final P&L exactly when its trigger is terminal. */
export type AppendedPmccSnapshot<T extends PmccTriggerEvent> = CostBasisSnapshotRecord & {
  triggerEvent: T
  finalPnl: PmccFinalPnlByTrigger[T]['recorded']
}

/** What appendPmccSnapshot returns: the recomputed ledger and the snapshot row it inserted. */
export type AppendPmccSnapshotResult<T extends PmccTriggerEvent = PmccTriggerEvent> = {
  ledger: PmccLedgerWithStrike
  snapshot: AppendedPmccSnapshot<T>
}

/**
 * The one PMCC snapshot writer. Reads the legs (including any the caller inserted in its open
 * transaction), recomputes the ledger and inserts one row. Opens no transaction of its own.
 * The implementation signature is the untyped-per-trigger one, so the row it builds needs no cast.
 */
export function appendPmccSnapshot<T extends PmccTriggerEvent>(
  db: Database.Database,
  positionId: string,
  opts: AppendPmccSnapshotOptions<T>
): AppendPmccSnapshotResult<T>
export function appendPmccSnapshot(
  db: Database.Database,
  positionId: string,
  opts: AppendPmccSnapshotOptions<PmccTriggerEvent>
): AppendPmccSnapshotResult {
  const { triggerEvent, eventDate, now, finalPnl = null } = opts
  const ledger = pmccLedgerFromLegs(readLegs(db, positionId))
  if (ledger === null) throw new Error(`PMCC position ${positionId} has no LEAPS leg`)

  const snapshot = {
    id: randomUUID(),
    positionId,
    basisPerShare: ledger.basisPerShare,
    totalPremiumCollected: ledger.shortCreditsTotal,
    finalPnl,
    triggerEvent,
    snapshotAt: makeSnapshotAt(eventDate),
    createdAt: now
  }
  db.prepare(
    `INSERT INTO cost_basis_snapshots
      (id, position_id, basis_per_share, total_premium_collected, final_pnl, trigger_event,
       snapshot_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    snapshot.id,
    positionId,
    snapshot.basisPerShare,
    snapshot.totalPremiumCollected,
    finalPnl,
    triggerEvent,
    snapshot.snapshotAt,
    now
  )

  logger.info(
    {
      positionId,
      triggerEvent,
      basisPerShare: ledger.basisPerShare,
      basisTotal: ledger.basisTotal
    },
    'pmcc_basis_recalculated'
  )
  return { ledger, snapshot }
}
