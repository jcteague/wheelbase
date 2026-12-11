// [US-129] A button that reads as a teal text link: the PMCC entry's `Not listed? …`,
// `Pick from the chain`, `Edit` and `Done`.
import { cn } from '../../lib/utils'

type LinkButtonProps = Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'type'>

export function LinkButton({ className, ...props }: LinkButtonProps): React.JSX.Element {
  return (
    <button
      type="button"
      className={cn(
        'cursor-pointer self-start border-none bg-transparent p-0 font-wb-mono text-[0.72rem] text-wb-teal',
        className
      )}
      {...props}
    />
  )
}
