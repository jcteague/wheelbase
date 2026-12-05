// [US-111] The pure half of recording a PMCC short call's assignment: the payload's decided terms,
// the settlement figures from `settlePmccAssignment`, and the legs the service writes
// (plans/us-111/data-model.md § 3.1 and § 3.2). Nothing here reads or writes the database.

import Decimal from 'decimal.js'
import { randomUUID } from 'node:crypto'
import { settlePmccAssignment, type PmccAssignmentSettlementResult } from '../core/costbasis'
import type { LegAction, PmccSettlementLegRole } from '../core/types'
import {
  PMCC_ASSIGNMENT_SETTLEMENT,
  type AssignPmccShortPayload,
  type LegRecord,
  type PmccAssignmentSettlement
} from '../schemas'
import { money4 } from '../../shared/decimal-text'
import type { PmccLongLeg, PmccShortLeg } from './pmcc-ledger'

const ZERO = '0.0000'

/** One payload member decided: every field required, the settlement date added (an exercise
 *  settles on its assignment date), the position id dropped, and every date and amount a string. */
type Decided<P> = P extends { settlement: PmccAssignmentSettlement }
  ? {
      [K in Exclude<keyof P, 'positionId'> | 'settlementDate']: K extends 'settlement'
        ? P['settlement']
        : string
    }
  : never

/** An assignment's decided terms: dates defaulted and money as 4-dp strings. Each member carries
 *  only what its settlement reads, so the engine checks exactly what the leg rows store. Derived
 *  from the payload, so a field added there must be decided here. */
export type AssignmentTerms = Decided<AssignPmccShortPayload>

interface TermDefaults {
  /** The Eastern calendar day of the request. */
  today: string
  /** The open short's expiration; null when none is open (the engine rejects that). */
  shortExpiration: string | null
}

/** The assignment date when none is sent: the short's expiration once it has passed, else today. */
const defaultAssignmentDate = ({ today, shortExpiration }: TermDefaults): string =>
  shortExpiration !== null && shortExpiration < today ? shortExpiration : today

/** The payload's terms: the assignment date defaulted, the settlement date defaulted to it, and
 *  every price and fee money4'd, fees defaulting to 0. */
export function assignmentTerms(
  payload: AssignPmccShortPayload,
  defaults: TermDefaults
): AssignmentTerms {
  const assignmentDate = payload.assignmentDate ?? defaultAssignmentDate(defaults)
  switch (payload.settlement) {
    case 'EXERCISE':
      return {
        settlement: payload.settlement,
        assignmentDate,
        settlementDate: assignmentDate,
        leapsFees: money4(payload.leapsFees ?? 0)
      }
    case 'SELL_AND_COVER':
      return {
        settlement: payload.settlement,
        assignmentDate,
        settlementDate: payload.settlementDate ?? assignmentDate,
        salePricePerShare: money4(payload.salePricePerShare),
        sharePricePerShare: money4(payload.sharePricePerShare),
        leapsFees: money4(payload.leapsFees ?? 0),
        shareFees: money4(payload.shareFees ?? 0)
      }
    case 'COVER_AND_KEEP':
      return {
        settlement: payload.settlement,
        assignmentDate,
        settlementDate: payload.settlementDate ?? assignmentDate,
        sharePricePerShare: money4(payload.sharePricePerShare),
        shareFees: money4(payload.shareFees ?? 0)
      }
  }
}

/** The open legs an assignment settles: the assigned short and the held LEAPS. */
export interface AssignedLegs {
  short: PmccShortLeg
  long: PmccLongLeg
}

type FiguresOf<S extends PmccAssignmentSettlement> = Extract<
  PmccAssignmentSettlementResult,
  { settlement: S }
>

/** `settlePmccAssignment` for `terms`, the closing settlements against `basisTotal` (the ledger
 *  recomputed from the legs). The service has no LEAPS quote, so an exercise names no extrinsic. */
export function settleAssignment<T extends AssignmentTerms>(
  terms: T,
  legs: AssignedLegs & { basisTotal: string }
): FiguresOf<T['settlement']>
export function settleAssignment(
  terms: AssignmentTerms,
  { short, long, basisTotal }: AssignedLegs & { basisTotal: string }
): PmccAssignmentSettlementResult {
  const delivery = { shortStrike: short.strike, shortContracts: short.contracts }
  switch (terms.settlement) {
    case 'EXERCISE':
      return settlePmccAssignment({
        ...delivery,
        settlement: terms.settlement,
        leapsStrike: long.strike,
        fees: terms.leapsFees,
        basisTotal,
        leapsMark: null
      })
    case 'SELL_AND_COVER':
      return settlePmccAssignment({
        ...delivery,
        settlement: terms.settlement,
        leapsStrike: long.strike,
        leapsContracts: long.contracts,
        salePricePerShare: terms.salePricePerShare,
        sharePricePerShare: terms.sharePricePerShare,
        leapsFees: terms.leapsFees,
        shareFees: terms.shareFees,
        basisTotal
      })
    case 'COVER_AND_KEEP':
      return settlePmccAssignment({
        ...delivery,
        settlement: terms.settlement,
        sharePricePerShare: terms.sharePricePerShare,
        shareFees: terms.shareFees
      })
  }
}

/** A leg's own terms; its id, position, chain and timestamps are filled in by `newLeg`. */
type LegTerms<R extends LegRecord['legRole']> = Omit<
  LegRecord,
  'id' | 'positionId' | 'rollChainId' | 'createdAt' | 'updatedAt' | 'legRole'
> & { legRole: R }

function newLeg<R extends LegRecord['legRole']>(
  positionId: string,
  terms: LegTerms<R>,
  now: string
): LegRecord & { legRole: R } {
  return {
    id: randomUUID(),
    positionId,
    rollChainId: null,
    createdAt: now,
    updatedAt: now,
    ...terms
  }
}

/** The cover's direction on the assigned leg: a debit buys, a credit sells, none assigns. */
function coverAction(coverPerShare: string): LegAction {
  const cover = new Decimal(coverPerShare)
  if (cover.gt(0)) return 'BUY'
  if (cover.lt(0)) return 'SELL'
  return 'ASSIGN'
}

/**
 * The SHORT_CALL_ASSIGNED leg on the open short, filled on the assignment date at the strike
 * (§ 3.1). A closing settlement assigns it at 0; cover and keep carries the cover on it — its
 * size as the premium, its direction as the action, the share fee as its fees — so the ledger
 * reads the cover as a short-side contribution.
 */
export function assignedShortLeg(
  short: PmccShortLeg,
  assignmentDate: string,
  figures: PmccAssignmentSettlementResult,
  now: string
): LegRecord & { legRole: 'SHORT_CALL_ASSIGNED' } {
  const cover =
    figures.settlement === 'COVER_AND_KEEP'
      ? {
          action: coverAction(figures.coverPerShare),
          premiumPerContract: money4(new Decimal(figures.coverPerShare).abs()),
          fees: figures.contribution.fees
        }
      : { action: 'ASSIGN' as const, premiumPerContract: ZERO, fees: ZERO }
  return newLeg(
    short.positionId,
    {
      legRole: 'SHORT_CALL_ASSIGNED',
      instrumentType: 'CALL',
      strike: short.strike,
      expiration: short.expiration,
      contracts: short.contracts,
      fillPrice: short.strike,
      fillDate: assignmentDate,
      ...cover
    },
    now
  )
}

type SettlementLeg = LegRecord & { legRole: PmccSettlementLegRole }

/** The shares bought to deliver: a STOCK leg on the short's strike and expiration, the share
 *  price as its fill (§ 3.2). */
function assignmentCoverLeg(
  short: PmccShortLeg,
  {
    sharePricePerShare,
    settlementDate,
    fees
  }: {
    sharePricePerShare: string
    settlementDate: string
    fees: string
  },
  now: string
): SettlementLeg {
  return newLeg(
    short.positionId,
    {
      legRole: 'ASSIGNMENT_COVER',
      action: 'BUY',
      instrumentType: 'STOCK',
      strike: short.strike,
      expiration: short.expiration,
      contracts: short.contracts,
      premiumPerContract: ZERO,
      fillPrice: sharePricePerShare,
      fillDate: settlementDate,
      fees
    },
    now
  )
}

/** The LEAPS leg a closing settlement writes, in the role `PMCC_ASSIGNMENT_SETTLEMENT` names. */
function leapsSettlementLeg(
  long: PmccLongLeg,
  terms: Pick<
    LegRecord,
    'action' | 'contracts' | 'premiumPerContract' | 'fillPrice' | 'fillDate' | 'fees'
  > & {
    legRole: Exclude<
      (typeof PMCC_ASSIGNMENT_SETTLEMENT)[PmccAssignmentSettlement]['leapsRole'],
      null
    >
  },
  now: string
): SettlementLeg {
  return newLeg(
    long.positionId,
    { instrumentType: 'CALL', strike: long.strike, expiration: long.expiration, ...terms },
    now
  )
}

/**
 * The settlement's legs, written after the assigned leg (§ 3.2): an exercise's LEAPS_EXERCISED
 * on the assignment date for the short's contracts; a sale's LEAPS_CLOSE of every LEAPS contract
 * and the share purchase on the settlement date; cover and keep's share purchase alone, its fee
 * already on the assigned leg.
 */
export function settlementLegs(
  terms: AssignmentTerms,
  { short, long }: AssignedLegs,
  now: string
): SettlementLeg[] {
  switch (terms.settlement) {
    case 'EXERCISE':
      return [
        leapsSettlementLeg(
          long,
          {
            legRole: PMCC_ASSIGNMENT_SETTLEMENT.EXERCISE.leapsRole,
            action: 'EXERCISE',
            contracts: short.contracts,
            premiumPerContract: ZERO,
            fillPrice: long.strike,
            fillDate: terms.assignmentDate,
            fees: terms.leapsFees
          },
          now
        )
      ]
    case 'SELL_AND_COVER':
      return [
        leapsSettlementLeg(
          long,
          {
            legRole: PMCC_ASSIGNMENT_SETTLEMENT.SELL_AND_COVER.leapsRole,
            action: 'SELL',
            contracts: long.contracts,
            premiumPerContract: terms.salePricePerShare,
            fillPrice: terms.salePricePerShare,
            fillDate: terms.settlementDate,
            fees: terms.leapsFees
          },
          now
        ),
        assignmentCoverLeg(short, { ...terms, fees: terms.shareFees }, now)
      ]
    case 'COVER_AND_KEEP':
      return [assignmentCoverLeg(short, { ...terms, fees: ZERO }, now)]
  }
}
