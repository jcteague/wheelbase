# Contract: _test:clock-now

## Purpose

Test builds only: returns the main process's pinned instant synchronously, so the renderer's "today"
comes from the same clock as the services' (`WHEELBASE_FAKE_NOW`, moved by `_test:ivr-set-now`).

## Request

```typescript
// ipcRenderer.sendSync('_test:clock-now') — no payload.
// Called only by the preload's testClockNow(), and only when process.env.WHEELBASE_FAKE_NOW is set.
```

## Response (success)

```typescript
// event.returnValue: string — fakeClock.now().toISOString(), e.g. '2027-07-16T16:00:00.000Z'
// Not wrapped in the { ok } envelope: a synchronous test channel, like the clock it reads,
// cannot fail once registered. The preload exposes it to the renderer as:
//   window.api.testClockNow(): string | null   // null in production, with no IPC
```

## Error codes

| field      | code | message                                                                                                                                                          |
| ---------- | ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `__root__` | —    | None. The channel is registered only when the fake clock exists (`NODE_ENV === 'test'` and `WHEELBASE_FAKE_NOW` set), and the preload calls it only in that case. |

## Source

- Handler: `src/main/ipc/test-clock.ts` (new), registered from the `NODE_ENV === 'test'` block in `src/main/index.ts`
- Clock: `src/main/integrations/fake-clock.ts` (`createFakeClock`)
- Preload: `src/preload/index.ts` (`testClockNow`)
- Renderer reader: `src/renderer/src/lib/app-clock.ts` (`appNow`, `marketToday`)
