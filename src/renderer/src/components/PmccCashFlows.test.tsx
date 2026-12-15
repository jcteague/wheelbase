import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { calculatePmccOpeningDebit } from '../../../main/core/costbasis'
import { PmccCashFlows } from './PmccCashFlows'

function debit(fees: string): ReturnType<typeof calculatePmccOpeningDebit> {
  return calculatePmccOpeningDebit({
    contracts: 1,
    long: { strike: '80.00', fillPrice: '25.00', fees },
    short: { strike: '110.00', fillPrice: '2.00', fees }
  })
}

function row(label: string): string | null {
  return screen.getByText(label).parentElement?.textContent ?? null
}

/** A `Label: figure` line, read whole: the figure sits in its own span. */
function line(label: string): string | null {
  return screen.getByText(new RegExp(`^${label}:`)).textContent
}

describe('PmccCashFlows', () => {
  it('shows the fixture cash flows', () => {
    render(<PmccCashFlows debit={debit('0.00')} />)
    expect(screen.getByText('Opening cash flows')).toBeInTheDocument()
    expect(row('LEAPS purchase cost')).toBe('LEAPS purchase cost$2,500.00')
    expect(row('Short-call credit')).toBe('Short-call credit$200.00')
    expect(row('Fees')).toBe('Fees$0.00')
    expect(line('Strike width / share')).toBe('Strike width / share: $30.00')
    expect(line('Debit / strike width, before fees')).toBe(
      'Debit / strike width, before fees: 76.67%'
    )
    expect(screen.getByText('Opening credit is not yet realized profit.')).toBeInTheDocument()
  })

  it('adds both legs’ fees while the ratio stays fee-free', () => {
    render(<PmccCashFlows debit={debit('1.00')} />)
    expect(row('Fees')).toBe('Fees$2.00')
    expect(line('Debit / strike width, before fees')).toBe(
      'Debit / strike width, before fees: 76.67%'
    )
  })

  it('dashes every figure while the preview is unavailable', () => {
    render(<PmccCashFlows debit={null} />)
    expect(row('LEAPS purchase cost')).toBe('LEAPS purchase cost—')
    expect(row('Short-call credit')).toBe('Short-call credit—')
    expect(row('Fees')).toBe('Fees—')
    expect(line('Strike width / share')).toBe('Strike width / share: —')
    expect(line('Debit / strike width, before fees')).toBe('Debit / strike width, before fees: —')
  })

  it('dashes the ratio when the strike width is not positive', () => {
    const inverted = calculatePmccOpeningDebit({
      contracts: 1,
      long: { strike: '110.00', fillPrice: '25.00', fees: '0' },
      short: { strike: '80.00', fillPrice: '2.00', fees: '0' }
    })
    render(<PmccCashFlows debit={inverted} />)
    expect(line('Debit / strike width, before fees')).toBe('Debit / strike width, before fees: —')
  })

  it('shows every figure in primary text, apart from its secondary label', () => {
    render(<PmccCashFlows debit={debit('0.00')} />)
    expect(screen.getByText('LEAPS purchase cost')).toHaveClass('text-wb-text-secondary')
    expect(screen.getByText('$2,500.00')).toHaveClass('text-wb-text-primary')
    expect(screen.getByText('$200.00')).toHaveClass('text-wb-text-primary')
    expect(screen.getByText('$0.00')).toHaveClass('text-wb-text-primary')
    expect(screen.getByText('$30.00')).toHaveClass('text-wb-text-primary')
    expect(screen.getByText('76.67%')).toHaveClass('text-wb-text-primary')
  })

  it('sits on the elevated background so it stands out from the sheet', () => {
    const { container } = render(<PmccCashFlows debit={debit('0.00')} />)
    expect(container.firstElementChild).toHaveClass('bg-wb-bg-elevated')
  })

  it('never presents the credit as profit, a maximum profit or a breakeven', () => {
    const { container } = render(<PmccCashFlows debit={debit('0.00')} />)
    const text = container.textContent ?? ''
    expect(text).not.toMatch(/max(imum)? profit|breakeven|break-even/i)
    expect(text.replace('Opening credit is not yet realized profit.', '')).not.toMatch(/realized/i)
  })
})
