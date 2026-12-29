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

type PromotedQuoteNoticeProps<Banner> = {
  banner: Banner
  /** The banner's copy: `promoteBannerMessage` or `pmccPromoteBannerMessage`. A function of the
   *  banner, so the tone and the words can never describe different states. */
  message: (banner: Banner) => string | null
}

/**
 * [US-68] The promoted form's single banner slot. Always non-blocking — no state
 * here ever disables submit; the trader is being told something, not stopped.
 * [US-122] Shared by the PMCC form, which adds the `missing` state.
 */
export function PromotedQuoteNotice<Banner extends { kind: PromoteBannerKind | 'none' }>({
  banner,
  message
}: PromotedQuoteNoticeProps<Banner>): React.JSX.Element | null {
  const { kind } = banner
  const copy = message(banner)
  if (kind === 'none' || copy === null) return null

  const tone = TONE[kind]
  return (
    <AlertBox variant={tone} data-testid="promote-banner" data-kind={kind} data-tone={tone}>
      {tone === 'warning' ? '⚠' : '✓'} {copy}
    </AlertBox>
  )
}
