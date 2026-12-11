// [US-128] Test-only `_test:clock-now`: the renderer's app clock (`lib/app-clock.ts`) reads the
// main process's fake clock synchronously, so form defaults, DTE and the calendar use the same
// instant as the main process. Registered only when WHEELBASE_FAKE_NOW created a fake clock.
// Contract: plans/us-128/contracts/test-clock-now.md.
//
// The one deliberate exception to the `{ ok, errors }` envelope: `sendSync` needs a bare
// `returnValue`, and the fake clock always yields a valid instant.
import { ipcMain } from 'electron'
import type { Clock } from '../dates'
import { logger } from '../logger'

export function registerTestClockIpc(clock: Clock): void {
  ipcMain.on('_test:clock-now', (event) => {
    event.returnValue = clock.now().toISOString()
  })
  logger.debug('test_clock_now_registered')
}
