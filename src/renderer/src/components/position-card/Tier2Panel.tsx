import type { Tier2Cell } from '../../lib/pmcc-card-display'
import { Tier2CellBox } from './Tier2CellBox'

/** The PMCC card's tier 2: the once-a-cycle checks as label / value / note cells. */
export function Tier2Panel({ cells }: { cells: Tier2Cell[] }): React.JSX.Element {
  return (
    <div
      role="list"
      aria-label="Position detail"
      className="grid grid-cols-[repeat(auto-fit,minmax(168px,1fr))] gap-px border-t border-wb-border bg-wb-border"
    >
      {cells.map((cell) => (
        <Tier2CellBox
          key={cell.label}
          label={cell.label}
          value={cell.value}
          note={cell.note}
          testId="tier2-cell"
        />
      ))}
    </div>
  )
}
