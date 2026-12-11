// [US-129] One leg's chain picker: the chain's expirations as buttons, the chosen expiration's
// strikes as a ladder of buttons (strike, Δ, bid × ask, mid), the leg's one market-data notice,
// and the manual-entry link. Replaces US-101's contract <select>. The notice never disables
// anything — manual entry is always available.
import { useState } from 'react'
import type { UseCallChainResult } from '../hooks/useCallChain'
import {
  chainNoticeMessage,
  defaultExpiration,
  deriveChainNotice,
  expirationChipLabel,
  groupChainByExpiration,
  ladderCells,
  ladderRowLabel,
  toContractSelection,
  type ContractSelection
} from '../lib/pmcc-entry'
import { cn } from '../lib/utils'
import { LinkButton } from './ui/LinkButton'

type ExpirationStrikePickerProps = {
  /** Names the button groups: `LEAPS` → `LEAPS expiration` / `LEAPS strikes`. */
  legLabel: string
  chain: UseCallChainResult
  selectedContractId?: string
  onSelect: (selection: ContractSelection) => void
  onManual: () => void
  /** The calendar day the DTE figures count from. */
  today: Date
}

const LADDER_GRID = 'grid grid-cols-[1fr_0.7fr_1.6fr_0.9fr] gap-2'

export function ExpirationStrikePicker({
  legLabel,
  chain,
  selectedContractId,
  onSelect,
  onManual,
  today
}: ExpirationStrikePickerProps): React.JSX.Element {
  const groups = groupChainByExpiration(chain.contracts, today)
  // The trader's own expiration choice, kept while the chain still lists it.
  const [chosen, setChosen] = useState<string | null>(null)
  const expiration = groups.some((g) => g.expiration === chosen)
    ? chosen
    : defaultExpiration(groups, selectedContractId)
  const ladder = groups.find((g) => g.expiration === expiration)
  const notice = chainNoticeMessage(
    deriveChainNotice({
      status: chain.status,
      contracts: chain.contracts,
      selected: chain.contracts.find((q) => q.contractId === selectedContractId),
      now: new Date()
    })
  )

  return (
    <div className="flex flex-col gap-3">
      {notice ? (
        <div
          role="status"
          className="rounded border border-wb-border bg-wb-gold-dim p-3 font-wb-mono text-xs text-wb-gold"
        >
          {notice}
        </div>
      ) : null}
      {groups.length > 0 ? (
        <div
          role="group"
          aria-label={`${legLabel} expiration`}
          className="flex flex-wrap gap-2 font-wb-mono"
        >
          {groups.map((g) => {
            const label = expirationChipLabel(g.expiration, today)
            const pressed = g.expiration === expiration
            return (
              <button
                key={g.expiration}
                type="button"
                aria-pressed={pressed}
                aria-label={`${label.date} · ${label.dte}`}
                onClick={() => setChosen(g.expiration)}
                className={cn(
                  'flex cursor-pointer flex-col items-start rounded-md border bg-wb-bg-elevated px-3 py-1.5',
                  pressed ? 'border-wb-gold text-wb-gold' : 'border-wb-border text-wb-text-primary'
                )}
              >
                <span className="text-xs font-semibold">{label.date}</span>
                <span className="text-[10px] text-wb-text-secondary">{label.dte}</span>
              </button>
            )
          })}
        </div>
      ) : null}
      {ladder ? (
        <div className="flex flex-col gap-1 font-wb-mono text-xs">
          <div
            className={cn(
              LADDER_GRID,
              'px-3 text-[10px] uppercase tracking-wider text-wb-text-muted'
            )}
          >
            <span>Strike</span>
            <span>Δ</span>
            <span>Bid × Ask</span>
            <span>Mid</span>
          </div>
          <div role="group" aria-label={`${legLabel} strikes`} className="flex flex-col gap-1">
            {ladder.contracts.map((q) => {
              const cells = ladderCells(q)
              const pressed = q.contractId === selectedContractId
              return (
                <button
                  key={q.contractId}
                  type="button"
                  aria-pressed={pressed}
                  aria-label={ladderRowLabel(q)}
                  data-contract-id={q.contractId}
                  onClick={() => onSelect(toContractSelection(q))}
                  className={cn(
                    LADDER_GRID,
                    'cursor-pointer rounded-md border px-3 py-2 text-left',
                    pressed
                      ? 'border-wb-gold bg-wb-gold-dim text-wb-gold'
                      : 'border-wb-border bg-wb-bg-elevated text-wb-text-primary hover:bg-wb-bg-hover'
                  )}
                >
                  <span className="font-semibold">{cells.strike}</span>
                  <span>{cells.delta}</span>
                  <span>{cells.bidAsk}</span>
                  <span>{cells.mid}</span>
                </button>
              )
            })}
          </div>
        </div>
      ) : null}
      <LinkButton onClick={onManual}>Not listed? Enter strike and expiration</LinkButton>
    </div>
  )
}
