// [US-119] The Record Expiration sheet: what the expiring cycle netted, the expiration-day close
// advisory, and one Confirm that records the expiration — a confirmation, not a form (research.md
// ADR "The expiration sheet is a confirmation"). Ends on the success state pointing at the next
// short call.
import { useState } from 'react'
import type { PmccUnendedCycle } from '../../../main/core/pmcc-cycle'
import type { ExpirePmccShortResponse, LegDetail } from '../api/positions'
import { useExpirePmccShort } from '../hooks/useExpirePmccShort'
import { useStockClose } from '../hooks/useStockClose'
import { expiredCyclePreview, pmccCloseAdvisory } from '../lib/pmcc-retire'
import { expiredCycleNetLine, retireTitle } from '../lib/pmcc-retire-copy'
import { PmccCoverageContextCard } from './PmccCoverageContextCard'
import { ExpirationNetCard, ExpiringCycleCard } from './PmccExpirationCards'
import { PmccRetireSuccess } from './PmccRetireSuccess'
import { PmccRollSheetDialog } from './PmccRollSheetDialog'
import { AlertBox } from './ui/AlertBox'
import { FormButton } from './ui/FormButton'
import { SheetBody, SheetFooter, SheetHeader } from './ui/Sheet'

export type PmccExpirationSheetProps = {
  positionId: string
  ticker: string
  /** The open short call being retired; its expiration is the leg's fill date. */
  openShort: Pick<LegDetail, 'strike' | 'expiration' | 'contracts'>
  /** The open LEAPS, which stays open. */
  leaps: Pick<LegDetail, 'strike' | 'expiration' | 'contracts'>
  /** The timeline's cycle holding `openShort` (`findOpenCycle`); null when none does. */
  cycle: PmccUnendedCycle | null
  /** The Eastern valuation day (`pmccTimeline.valuationDate`) the DTE counts from. */
  today: string
  onClose: () => void
  /** The success state's primary action. */
  onSellNextShort: () => void
}

type SheetStep = { step: 'form' } | { step: 'success'; result: ExpirePmccShortResponse }

const EYEBROW = 'RECORD EXPIRATION'
const SAVE_FAILED = 'Could not record the expiration. Try again.'

/** The stock's close on the expiration day: a warning at or above the strike, else a muted
 *  line; nothing while the close loads. Never blocks Confirm. */
function CloseAdvisory({
  ticker,
  openShort: { strike, expiration }
}: Pick<PmccExpirationSheetProps, 'ticker' | 'openShort'>): React.JSX.Element | null {
  const { data: close } = useStockClose(ticker, expiration, { enabled: true })
  if (close === undefined) return null
  const advisory = pmccCloseAdvisory({ ticker, strike, expiration, close })
  return advisory.kind === 'at_or_above_strike' ? (
    <AlertBox variant="warning" role="alert">
      {advisory.message}
    </AlertBox>
  ) : (
    <p className="px-1 text-[0.75rem] text-wb-text-muted">{advisory.message}</p>
  )
}

export function PmccExpirationSheet({
  positionId,
  ticker,
  openShort,
  leaps,
  cycle,
  today,
  onClose,
  onSellNextShort
}: PmccExpirationSheetProps): React.JSX.Element {
  const [state, setState] = useState<SheetStep>({ step: 'form' })
  const mutation = useExpirePmccShort({
    onSuccess: (result) => setState({ step: 'success', result })
  })
  const title = retireTitle(ticker, openShort)
  const retired = cycle
    ? expiredCyclePreview({
        cycle,
        leapsContracts: leaps.contracts,
        shortContracts: openShort.contracts
      })
    : null

  return (
    <PmccRollSheetDialog label="Record Expiration" onClose={onClose}>
      {state.step === 'success' ? (
        <PmccRetireSuccess
          eyebrow={EYEBROW}
          title={title}
          outcome="EXPIRED"
          netLine={state.result.cycle && expiredCycleNetLine(state.result.cycle)}
          onSellNextShort={onSellNextShort}
          onClose={onClose}
        />
      ) : (
        <>
          <SheetHeader eyebrow={EYEBROW} title={title} onClose={onClose} />
          <SheetBody>
            <PmccCoverageContextCard leaps={leaps} today={today} />
            {cycle && <ExpiringCycleCard cycle={cycle} />}
            <CloseAdvisory ticker={ticker} openShort={openShort} />
            <ExpirationNetCard retired={retired} />
            {mutation.isError && (
              <AlertBox variant="error" role="alert">
                {SAVE_FAILED}
              </AlertBox>
            )}
          </SheetBody>
          <SheetFooter>
            <FormButton label="Cancel" variant="secondary" onClick={onClose} />
            <FormButton
              label="Confirm Expiration"
              type="button"
              isPending={mutation.isPending}
              onClick={() => mutation.mutate({ positionId })}
            />
          </SheetFooter>
        </>
      )}
    </PmccRollSheetDialog>
  )
}
