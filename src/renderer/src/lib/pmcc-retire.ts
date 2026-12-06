// [US-119] Pure helpers behind the Record Expiration and Close Short Early sheets: when the
// expiration action is offered, the closing-price advisory and the two previews
// (plans/us-119/data-model.md § 7); the sheets' lines are in `pmcc-retire-copy.ts`. The cycle
// arithmetic is the shared fold's (`retireCycle`) and the basis the PMCC ledger's
// (`pmccBasisAfter`); nothing here computes beyond them.
import Decimal from 'decimal.js'
import {
  sharesFromContracts,
  type PmccContribution,
  type PmccLedgerWithStrike
} from '../../../main/core/costbasis'
import {
  retireCycle,
  type PmccRetiredCycle,
  type PmccUnendedCycle,
  type RetireCycleInput
} from '../../../main/core/pmcc-cycle'
import { pmccShortState } from '../../../main/core/pmcc-actions'
import { money4 } from '../../../shared/decimal-text'
import { decidedDate } from '../schemas/common'
import { parseInputDecimal, parsePositiveInputDecimal } from './decimal-input'
import { fmtMoney } from './format'
import { pmccBasisAfter, type PmccBasisLedger } from './pmcc-roll'

const NO_CLOSE_MESSAGE = 'Confirm with your broker that this call was not assigned'

/** What the expiration sheet says about the stock's close on the expiration day. */
export type PmccCloseAdvisory =
  | { kind: 'at_or_above_strike'; message: string }
  | { kind: 'below_strike'; message: string }
  | { kind: 'no_close'; message: typeof NO_CLOSE_MESSAGE }

/** The close-early Net card's figures; basis and effective cost are the ledger's 4-dp strings. */
export interface PmccCloseEarlyPreview {
  cycle: PmccRetiredCycle<'CLOSED'>
  basisAfter: string
  basisBefore: string
  effectiveAfter: string
  effectiveBefore: string
  /** The cycle nets a loss: the buyback and fees exceed the credit it held. */
  losing: boolean
}

/** True only once the valuation day is after the expiration: never on the expiration day. */
export function isShortExpirationPassed(expiration: string, valuationDate: string): boolean {
  return pmccShortState({ expiration }, valuationDate) === 'EXPIRED'
}

export interface PmccCloseAdvisoryInput {
  ticker: string
  strike: string
  expiration: string
  /** The stock's close on the expiration day; null when market data has none. */
  close: string | null
}

/** A close at or above the strike warns of a possible assignment; it never blocks the expiration. */
export function pmccCloseAdvisory({
  ticker,
  strike,
  expiration,
  close
}: PmccCloseAdvisoryInput): PmccCloseAdvisory {
  if (close === null) return { kind: 'no_close', message: NO_CLOSE_MESSAGE }
  const closed = `${ticker} closed at ${fmtMoney(close)} on ${expiration}`
  const strikeText = `the ${fmtMoney(strike)} strike`
  return new Decimal(close).gte(strike)
    ? {
        kind: 'at_or_above_strike',
        message: `${closed}, at or above ${strikeText} — this call may have been assigned. Check with your broker; if it was, record an assignment instead.`
      }
    : {
        kind: 'below_strike',
        message: `${closed} — below ${strikeText}. ${NO_CLOSE_MESSAGE}.`
      }
}

export interface CloseEarlyPreviewInput {
  cycle: RetireCycleInput<'CLOSED'>['cycle']
  ledger: Pick<PmccLedgerWithStrike, 'basisPerShare' | 'effectiveShareCost'>
  leaps: PmccBasisLedger['leaps']
  shortContracts: number
  /** The form's free text. */
  draft: { cost: string; fillDate: string; fees: string }
}

/** The buyback the draft describes, as the ledger reads a `BUY` leg; null while undecided. Empty
 *  fees are $0.00, as `toClosePmccShortPayload` sends them. */
function buybackContribution(
  { cost, fees }: CloseEarlyPreviewInput['draft'],
  contracts: number
): PmccContribution | null {
  const price = parsePositiveInputDecimal(cost)
  const fee = parseInputDecimal(fees === '' ? '0' : fees)
  if (price === null || fee === null || fee.isNegative()) return null
  return { side: 'SHORT', cashPerShare: money4(price), contracts, fees: money4(fee) }
}

/** The Net card while the trader types: null (the card shows `—`) until the draft is decided. */
export function closeEarlyPreview({
  cycle,
  ledger,
  leaps,
  shortContracts,
  draft
}: CloseEarlyPreviewInput): PmccCloseEarlyPreview | null {
  const contribution = buybackContribution(draft, shortContracts)
  const endedOn = decidedDate(draft.fillDate)
  if (contribution === null || endedOn === undefined) return null
  const retired = retireCycle({
    cycle,
    shares: sharesFromContracts(leaps.contracts),
    outcome: 'CLOSED',
    endedOn,
    contribution
  })
  const after = pmccBasisAfter({ basisPerShare: ledger.basisPerShare, leaps }, contribution)
  return {
    cycle: retired,
    basisBefore: ledger.basisPerShare,
    basisAfter: after.basisPerShare,
    effectiveBefore: ledger.effectiveShareCost,
    effectiveAfter: after.effectiveShareCost,
    losing: new Decimal(retired.netTotal).lt(0)
  }
}

export interface ExpiredCyclePreviewInput {
  cycle: PmccUnendedCycle
  leapsContracts: number
  shortContracts: number
}

/** The cycle as it stands once its short expires worthless on its expiration: nothing paid. */
export function expiredCyclePreview({
  cycle,
  leapsContracts,
  shortContracts
}: ExpiredCyclePreviewInput): PmccRetiredCycle<'EXPIRED'> {
  return retireCycle({
    cycle,
    shares: sharesFromContracts(leapsContracts),
    outcome: 'EXPIRED',
    endedOn: cycle.current.expiration,
    contribution: { side: 'SHORT', cashPerShare: '0', contracts: shortContracts, fees: '0' }
  })
}
