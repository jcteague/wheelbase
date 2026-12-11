// [US-128] Test-only `_test:clock-now` channel: the renderer reads the main process's fake clock
// synchronously. Contract: plans/us-128/contracts/test-clock-now.md.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createFakeClock, setFakeNow } from '../integrations/fake-clock'

type SyncEvent = { returnValue: unknown }
type Listener = (event: SyncEvent) => void

// The listener also receives IpcMainEvent fields the handler never reads; the mock types it with
// just the `returnValue` slot sendSync reads back.
const { on } = vi.hoisted(() => ({ on: vi.fn<(channel: string, listener: Listener) => void>() }))
vi.mock('electron', () => ({ ipcMain: { on } }))

const CHANNEL = '_test:clock-now'

async function registeredListener(): Promise<Listener> {
  const { registerTestClockIpc } = await import('./test-clock')
  vi.stubEnv('WHEELBASE_FAKE_NOW', '2027-07-14T16:00:00.000Z')
  const clock = createFakeClock()
  if (clock === undefined) throw new Error('fake clock was not created')

  registerTestClockIpc(clock)

  const call = on.mock.calls.find(([channel]) => channel === CHANNEL)
  if (call === undefined) throw new Error(`${CHANNEL} was not registered`)
  return call[1]
}

function read(listener: Listener): unknown {
  const event: SyncEvent = { returnValue: undefined }
  listener(event)
  return event.returnValue
}

describe('_test:clock-now', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    setFakeNow(null)
  })

  it("returns the fake clock's instant as an ISO string", async () => {
    const listener = await registeredListener()

    expect(read(listener)).toBe('2027-07-14T16:00:00.000Z')
  })

  it('follows the clock when a spec moves it', async () => {
    const listener = await registeredListener()

    setFakeNow('2027-07-17T04:30:00.000Z')

    expect(read(listener)).toBe('2027-07-17T04:30:00.000Z')
  })
})
