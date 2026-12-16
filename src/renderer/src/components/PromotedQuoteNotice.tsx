import type { PmccPromoteBanner } from '../lib/pmcc-promote'
import type { PromoteBanner } from '../lib/promote'
import { AlertBox } from './ui/AlertBox'

/** Every banner state either promoted form can show. Derived from both unions, so a new
 *  state without a tone fails to compile. */
export type PromoteBannerKind = Exclude<(PromoteBanner | PmccPromoteBanner)['kind'], 'none'>

const TONE: Record<PromoteBannerKind, 'warning' | 'success'> = {
  offline: 'warning',
  missing: 'warning',
  stale: 'warning',
  moved: 'warning',
  edited: 'success',
  match: 'success'
}

type PromotedQuoteNoticeProps = {
  kind: PromoteBannerKind | 'none'
  /** The state's copy, from `promoteBannerMessage` / `pmccPromoteBannerMessage`. */
  message: string | null
}

/**
 * [US-68] The promoted form's single banner slot. Always non-blocking — no state
 * here ever disables submit; the trader is being told something, not stopped.
 * [US-122] Shared by the PMCC form, which adds the `missing` state.
 */
export function PromotedQuoteNotice({
  kind,
  message
}: PromotedQuoteNoticeProps): React.JSX.Element | null {
  if (kind === 'none' || message === null) return null

  const tone = TONE[kind]
  return (
    <AlertBox variant={tone} data-testid="promote-banner" data-kind={kind} data-tone={tone}>
      {tone === 'warning' ? '⚠' : '✓'} {message}
    </AlertBox>
  )
}
