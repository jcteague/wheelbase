// [US-128] Runs once per host time zone: the covered-call sheet's Fill Date opens on New York's
// day of the app clock — 00:30 in New York on the 17th is still the 16th in Los Angeles and Chicago.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { OpenCoveredCallSheet } from './OpenCoveredCallSheet'

// The picker renders a button; an input exposes the value the sheet hands it.
vi.mock('@/components/ui/date-picker', () => ({
  DatePicker: ({ value, 'aria-label': ariaLabel }: { value?: string; 'aria-label'?: string }) => (
    <input aria-label={ariaLabel} value={value ?? ''} readOnly />
  )
}))

afterEach(() => {
  vi.unstubAllGlobals()
})

describe(`OpenCoveredCallSheet under TZ=${process.env.TZ}`, () => {
  it('opens with the Fill Date at New York’s day: 2027-07-17 at 00:30 ET', () => {
    vi.stubGlobal('api', { testClockNow: () => '2027-07-17T04:30:00.000Z' })

    render(
      <QueryClientProvider client={new QueryClient()}>
        <OpenCoveredCallSheet
          open
          positionId="pos-123"
          ticker="AAPL"
          basisPerShare="174.2000"
          totalPremiumCollected="350.0000"
          contracts={1}
          assignmentDate="2027-07-01"
          onClose={vi.fn()}
        />
      </QueryClientProvider>
    )

    expect(screen.getByLabelText('Fill Date')).toHaveValue('2027-07-17')
  })
})
