import { EYEBROW } from './styles'

type Tier2CellBoxProps = {
  label: string
  value: string
  note: string
  testId: string
  /** The value's colour and weight; the detail cells read primary. */
  valueClassName?: string
  /** Extra data-* attributes a reader keys on. */
  data?: Record<`data-${string}`, string>
}

/** One tier-2 cell: an eyebrow label, a value and a muted note. */
export function Tier2CellBox({
  label,
  value,
  note,
  testId,
  valueClassName = 'text-wb-text-primary',
  data
}: Tier2CellBoxProps): React.JSX.Element {
  return (
    <div
      role="listitem"
      data-testid={testId}
      {...data}
      className="flex flex-col gap-[3px] bg-wb-bg-elevated px-3 py-[9px]"
    >
      <span className={EYEBROW}>{label}</span>
      <span className={`font-wb-mono text-xs tabular-nums ${valueClassName}`}>{value}</span>
      <span className="font-wb-mono text-[10px] leading-[1.45] text-wb-text-muted">{note}</span>
    </div>
  )
}
