// [US-118] The PMCC cockpit's colours: one place mapping a lane tone to `wb-*` classes, shared by
// the lane pill and frame, the hero tint and the guardrail cells.
import type { LaneTone } from '../../../../main/core/pmcc-cockpit'
import type { GuardrailCell } from '../../lib/pmcc-cockpit-display'

type ToneClasses = {
  /** Text in this tone: a status, a guardrail value or sub-line. */
  text: string
  /** The status pill's fill and border. */
  pill: string
  /** A lane's faint fill and border. */
  frame: string
  /** The hero's gradient start and border. */
  hero: string
}

export const LANE_TONE: Record<LaneTone, ToneClasses> = {
  red: {
    text: 'text-wb-red',
    pill: 'bg-wb-red/20 border-wb-red/40',
    frame: 'bg-wb-red/5 border-wb-red/25',
    hero: 'from-wb-red/12 border-wb-red/40'
  },
  gold: {
    text: 'text-wb-gold',
    pill: 'bg-wb-gold/20 border-wb-gold/40',
    frame: 'bg-wb-gold/5 border-wb-gold/25',
    hero: 'from-wb-gold/12 border-wb-gold/40'
  },
  green: {
    text: 'text-wb-green',
    pill: 'bg-wb-green/20 border-wb-green/40',
    frame: 'bg-wb-green/5 border-wb-green/25',
    hero: 'from-wb-green/12 border-wb-green/40'
  },
  muted: {
    text: 'text-wb-text-muted',
    pill: 'bg-wb-text-muted/20 border-wb-text-muted/40',
    frame: 'bg-wb-text-muted/5 border-wb-border',
    hero: 'from-wb-text-muted/12 border-wb-border'
  }
}

type CellTone = GuardrailCell['tone']

/** A guardrail value: a lane tone's text, or primary for a cell with no verdict to show. */
export const GUARDRAIL_VALUE_TONE: Record<CellTone, string> = {
  red: LANE_TONE.red.text,
  gold: LANE_TONE.gold.text,
  green: LANE_TONE.green.text,
  muted: LANE_TONE.muted.text,
  default: 'text-wb-text-primary'
}

/** A guardrail sub-line: as its value, except that a default cell's sub-line is muted. */
export const GUARDRAIL_SUB_TONE: Record<CellTone, string> = {
  ...GUARDRAIL_VALUE_TONE,
  default: LANE_TONE.muted.text
}
