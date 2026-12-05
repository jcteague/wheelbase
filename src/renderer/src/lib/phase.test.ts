import { readFileSync } from 'fs'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import type { WheelPhase } from '../api/positions'
import {
  PHASE_COLOR,
  PHASE_LABEL,
  PHASE_LABEL_SHORT,
  PHASE_TOKEN,
  ROLE_COLOR,
  LEG_ROLE_LABEL
} from './phase'

const ALL_PHASES = [
  'CSP_OPEN',
  'CSP_EXPIRED',
  'CSP_CLOSED_PROFIT',
  'CSP_CLOSED_LOSS',
  'HOLDING_SHARES',
  'CC_OPEN',
  'CC_EXPIRED',
  'CC_CLOSED_PROFIT',
  'CC_CLOSED_LOSS',
  'WHEEL_COMPLETE',
  'PMCC_OPEN',
  'PMCC_CLOSED'
] as const satisfies readonly WheelPhase[]

describe('phase labels', () => {
  it('exposes the detail label for CSP_OPEN', () => {
    expect(PHASE_LABEL.CSP_OPEN).toBe('Sell Put')
  })

  it('exposes the short label for CSP_OPEN', () => {
    expect(PHASE_LABEL_SHORT.CSP_OPEN).toBe('CSP Open')
  })

  it('labels PMCC_OPEN as LEAPS + short call open in both label maps', () => {
    expect(PHASE_LABEL.PMCC_OPEN).toBe('LEAPS + short call open')
    expect(PHASE_LABEL_SHORT.PMCC_OPEN).toBe('LEAPS + short call open')
  })

  it('labels the terminal PMCC_CLOSED phase PMCC Closed in detail and Closed in short', () => {
    expect(PHASE_LABEL.PMCC_CLOSED).toBe('PMCC Closed')
    expect(PHASE_LABEL_SHORT.PMCC_CLOSED).toBe('Closed')
  })

  it('covers every WheelPhase value in PHASE_LABEL', () => {
    expect(Object.keys(PHASE_LABEL).sort()).toEqual([...ALL_PHASES].sort())
  })

  it('covers every WheelPhase value in PHASE_LABEL_SHORT', () => {
    expect(Object.keys(PHASE_LABEL_SHORT).sort()).toEqual([...ALL_PHASES].sort())
  })
})

describe('PHASE_COLOR', () => {
  it('still exports colors for every WheelPhase value', () => {
    expect(Object.keys(PHASE_COLOR).sort()).toEqual([...ALL_PHASES].sort())
  })

  it('gives PMCC_OPEN a colour distinct from every wheel phase', () => {
    const wheelColors = ALL_PHASES.filter((p) => p !== 'PMCC_OPEN').map((p) => PHASE_COLOR[p])
    expect(PHASE_COLOR.PMCC_OPEN).toMatch(/^#[0-9a-f]{6}$/i)
    expect(wheelColors).not.toContain(PHASE_COLOR.PMCC_OPEN)
  })
})

describe('PHASE_TOKEN', () => {
  /** The hex a `--wb-<token>` custom property is declared with in the design system. */
  function cssHex(token: string): string | undefined {
    const css = readFileSync(join(__dirname, '../index.css'), 'utf-8')
    return new RegExp(`--wb-${token}:\\s*(#[0-9a-f]{6});`, 'i').exec(css)?.[1]
  }

  it('covers every WheelPhase value', () => {
    expect(Object.keys(PHASE_TOKEN).sort()).toEqual([...ALL_PHASES].sort())
  })

  it('draws each open phase in its own design token', () => {
    expect(PHASE_TOKEN).toMatchObject({
      CSP_OPEN: 'gold',
      HOLDING_SHARES: 'sky',
      CC_OPEN: 'violet',
      WHEEL_COMPLETE: 'green',
      PMCC_OPEN: 'teal'
    })
  })

  it('draws the terminal PMCC_CLOSED phase muted', () => {
    expect(PHASE_TOKEN.PMCC_CLOSED).toBe('text-muted')
  })

  it.each(ALL_PHASES)("PHASE_COLOR.%s is its token's --wb-* hex in index.css", (phase) => {
    expect(PHASE_COLOR[phase]).toBe(cssHex(PHASE_TOKEN[phase]))
  })
})

describe('ROLE_COLOR', () => {
  it('contains all six role keys', () => {
    expect(Object.keys(ROLE_COLOR).sort()).toEqual([
      'ASSIGN',
      'CALLED_AWAY',
      'CC_CLOSE',
      'CC_EXPIRED',
      'CC_OPEN',
      'CSP_OPEN'
    ])
    // Each value should be a hex color string
    Object.values(ROLE_COLOR).forEach((color) => {
      expect(color).toMatch(/^#[0-9a-f]{6}$/i)
    })
  })
})

describe('LEG_ROLE_LABEL', () => {
  it('contains CALLED_AWAY entry', () => {
    expect(LEG_ROLE_LABEL['CALLED_AWAY']).toBe('Called Away')
  })

  it('contains CC_EXPIRED entry', () => {
    expect(LEG_ROLE_LABEL['CC_EXPIRED']).toBe('CC Expired')
  })

  it('contains CC_CLOSE entry with new label', () => {
    expect(LEG_ROLE_LABEL['CC_CLOSE']).toBe('CC Close')
  })
})

describe('LEG_ROLE_LABEL — PMCC roles', () => {
  it('labels LEAPS_OPEN as Buy LEAPS call', () => {
    expect(LEG_ROLE_LABEL['LEAPS_OPEN']).toBe('Buy LEAPS call')
  })

  it('labels SHORT_CALL_OPEN as Sell short call', () => {
    expect(LEG_ROLE_LABEL['SHORT_CALL_OPEN']).toBe('Sell short call')
  })
})

describe('LEG_ROLE_LABEL — PMCC settlement roles', () => {
  it.each([
    ['SHORT_CALL_ASSIGNED', 'Short call assigned'],
    ['LEAPS_EXERCISED', 'LEAPS exercised'],
    ['ASSIGNMENT_COVER', 'Shares bought to deliver'],
    ['LEAPS_CLOSE', 'LEAPS sold to close']
  ])('labels %s as %s', (role, label) => {
    expect(LEG_ROLE_LABEL[role]).toBe(label)
  })
})
