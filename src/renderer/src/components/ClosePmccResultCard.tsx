// [US-120] The Close Position sheet's emphasized Result card: the cash line, the proceeds, fees
// and cost basis rows, the Final P&L with its % of basis, the reconciliation to the cost basis
// drawer and, for a sale below the LEAPS cost, the gold loss note. Unpriced, a placeholder.
import type { ClosePmccResultView } from '../lib/pmcc-close-view'
import { SectionCard } from './ui/SectionCard'
import { SummaryRow } from './ui/SummaryRow'

export function ClosePmccResultCard({
  result
}: {
  /** `closePmccResult(…)`; `null` until a positive sale price is typed. */
  result: ClosePmccResultView
}): React.JSX.Element {
  return (
    <SectionCard header="Result" headerVariant="emphasized">
      <div role="group" aria-label="Result" className="flex flex-col gap-1.5 p-4">
        {result === null ? (
          <div className="py-2 text-center text-xs text-wb-text-muted">
            Enter the sale price to preview the result.
          </div>
        ) : (
          <>
            <div
              data-testid="close-pmcc-cash-line"
              className="text-[0.75rem] text-wb-text-secondary"
            >
              {result.cashLine}
            </div>
            <SummaryRow label={result.proceedsLabel} value={result.proceeds} />
            <SummaryRow label="Fees" value={result.fees} />
            <SummaryRow label="Cost basis" value={result.costBasis} />
            <div className="mt-1 flex items-baseline justify-between border-t border-wb-border pt-2">
              <span className="text-[0.75rem] text-wb-text-muted">Final P&amp;L</span>
              <span className="flex items-baseline gap-1.5">
                <span
                  className={`text-lg font-bold ${result.tone === 'gain' ? 'text-wb-green' : 'text-wb-red'}`}
                >
                  {result.finalPnl}
                </span>
                {result.percentOfBasis === null ? null : (
                  <span className="text-xs text-wb-text-muted">{result.percentOfBasis}</span>
                )}
              </span>
            </div>
            <div className="text-[11px] text-wb-text-muted">{result.reconciliation}</div>
            {result.lossNote === null ? null : (
              <div className="text-[11px] leading-relaxed text-wb-gold">{result.lossNote}</div>
            )}
          </>
        )}
      </div>
    </SectionCard>
  )
}
