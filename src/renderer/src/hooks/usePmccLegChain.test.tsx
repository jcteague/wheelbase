// [US-129] One leg's chain, lifted out of `PmccLegSection` so the PMCC entry form keeps both legs'
// chains (and their held quotes) while the step showing each leg is unmounted.
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LEAPS_PRESET, SHORT_PRESET, type ShortCallChainBounds } from '../lib/pmcc-entry'
import { JAN_110, SEP_85, SEP_90 } from '../test-fixtures/pmcc-entry-steps'
import { useCallChain } from './useCallChain'
import { TICKER_SETTLE_MS, usePmccLegChain, type UsePmccLegChainInput } from './usePmccLegChain'
import { useUnderlyingPrice } from './useUnderlyingPrice'

vi.mock('./useCallChain')
vi.mock('./useUnderlyingPrice', () => ({ useUnderlyingPrice: vi.fn(() => '104.20') }))

const mockUseCallChain = vi.mocked(useCallChain)
const mockUseUnderlyingPrice = vi.mocked(useUnderlyingPrice)

const LEAPS_LEG: UsePmccLegChainInput = {
  ticker: 'XYZ',
  contractId: SEP_90.contractId,
  preset: LEAPS_PRESET
}

function renderLegChain(
  input: UsePmccLegChainInput
): ReturnType<typeof renderHook<ReturnType<typeof usePmccLegChain>, UsePmccLegChainInput>> {
  return renderHook((props: UsePmccLegChainInput) => usePmccLegChain(props), {
    initialProps: input
  })
}

beforeEach(() => {
  mockUseCallChain.mockReturnValue({ status: 'success', contracts: [SEP_85, SEP_90], error: null })
})

afterEach(() => {
  vi.useRealTimers()
  mockUseCallChain.mockReset()
  mockUseUnderlyingPrice.mockClear()
})

describe('usePmccLegChain', () => {
  it("requests the leg's chain for the ticker, the preset and the picked contract", () => {
    renderLegChain(LEAPS_LEG)
    expect(mockUseCallChain).toHaveBeenLastCalledWith({
      ticker: 'XYZ',
      preset: LEAPS_PRESET,
      underlyingPrice: '104.20',
      selectedContractId: SEP_90.contractId,
      bounds: undefined,
      enabled: true
    })
    expect(mockUseUnderlyingPrice).toHaveBeenLastCalledWith('XYZ', { enabled: true })
  })

  it('requests one chain for a ticker typed in four keystrokes, once it settles', () => {
    vi.useFakeTimers()
    const { rerender } = renderLegChain({ ...LEAPS_LEG, ticker: '' })
    ;['A', 'AA', 'AAP', 'AAPL'].forEach((ticker) => rerender({ ...LEAPS_LEG, ticker }))
    expect(mockUseCallChain).toHaveBeenLastCalledWith(expect.objectContaining({ ticker: '' }))
    expect(mockUseUnderlyingPrice).toHaveBeenLastCalledWith('', { enabled: true })

    act(() => vi.advanceTimersByTime(TICKER_SETTLE_MS))

    const requested = mockUseCallChain.mock.calls.map(([input]) => input.ticker)
    expect(new Set(requested.filter((t) => t !== ''))).toEqual(new Set(['AAPL']))
    expect(mockUseUnderlyingPrice).toHaveBeenLastCalledWith('AAPL', { enabled: true })
  })

  it('stops the chain and price requests while the leg is not active', () => {
    renderLegChain({ ...LEAPS_LEG, active: false })
    expect(mockUseCallChain).toHaveBeenLastCalledWith(expect.objectContaining({ enabled: false }))
    expect(mockUseUnderlyingPrice).toHaveBeenLastCalledWith('XYZ', { enabled: false })
  })

  it("returns the picked contract's quote", () => {
    const { result } = renderLegChain(LEAPS_LEG)
    expect(result.current.quote).toBe(SEP_90)
    expect(result.current.chain.contracts).toEqual([SEP_85, SEP_90])
  })

  it('holds the last-seen quote, and lists it, after a refetch drops the picked contract', () => {
    const { result, rerender } = renderLegChain(LEAPS_LEG)
    mockUseCallChain.mockReturnValue({ status: 'success', contracts: [SEP_85], error: null })
    rerender(LEAPS_LEG)

    expect(result.current.quote).toBe(SEP_90)
    expect(result.current.chain.contracts).toEqual([SEP_85, SEP_90])
  })

  it('does not hold a quote the LEAPS bounds now exclude', () => {
    const short: UsePmccLegChainInput = {
      ticker: 'XYZ',
      contractId: JAN_110.contractId,
      preset: SHORT_PRESET,
      bounds: { expirationBefore: '2027-09-17', strikeAbove: '90.0000' }
    }
    mockUseCallChain.mockReturnValue({ status: 'success', contracts: [JAN_110], error: null })
    const { result, rerender } = renderLegChain(short)
    expect(result.current.quote).toBe(JAN_110)

    // A LEAPS strike of $112.00: the $110 call no longer strikes above it.
    const higher: ShortCallChainBounds = { expirationBefore: '2027-09-17', strikeAbove: '112.0000' }
    mockUseCallChain.mockReturnValue({ status: 'success', contracts: [], error: null })
    rerender({ ...short, bounds: higher })

    expect(result.current.quote).toBeUndefined()
    expect(result.current.chain.contracts).toEqual([])
  })

  it('has no quote while nothing is picked', () => {
    const { result } = renderLegChain({ ...LEAPS_LEG, contractId: undefined })
    expect(result.current.quote).toBeUndefined()
    expect(result.current.chain.contracts).toEqual([SEP_85, SEP_90])
  })
})
