# Contract: \_test:clock-now

## Purpose

Lets the renderer read the main process's fake clock synchronously in e2e runs, so renderer form
defaults, DTE and the calendar use the same instant as the main process. Test-only: registered and
exposed only when `WHEELBASE_FAKE_NOW` is set.

## Request

```typescript
// Synchronous: ipcRenderer.sendSync('_test:clock-now') — no payload.
// Preload exposure (only when process.env.WHEELBASE_FAKE_NOW !== undefined):
testClockNow: () => string
```

## Response (success)

```typescript
// event.returnValue — the fake clock's current instant, ISO 8601 UTC with Z.
string // e.g. '2027-07-14T16:00:00.000Z'
```

It follows runtime moves made through `_test:ivr-set-now`, because it reads
`fakeClock.now()` on every call.

## Error codes

| field | code | message                                                                                                                                                                                                                                                   |
| ----- | ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| —     | —    | None. Not an `{ ok, errors }` handler: it is a synchronous `ipcMain.on` returning a bare ISO string, and it is never registered in production. The fake clock always yields a valid instant (`setFakeNow` rejects invalid ISO input at its own boundary). |

Note: this is the one deliberate exception to "handlers return the `{ ok, errors }` envelope via
`handleIpcCall`": `sendSync` needs a plain `returnValue`, and the channel is test-only, like the
other `_test:*` channels.

## Source

- Handler: `src/main/ipc/test-clock.ts` (`registerTestClockIpc(fakeClock)`), called from
  `src/main/index.ts` only when `createFakeClock()` returned a clock
- Preload: `src/preload/index.ts` (`testClockNow`), typed in `src/preload/index.d.ts`
- Consumer: `src/renderer/src/lib/app-clock.ts` (`appNow`)

## Unchanged public handlers

`positions:list`, `positions:create`, `positions:create-pmcc` and every wheel/PMCC action keep
their request and response shapes and error codes. Only the `today` they validate against (and the
`dte` values `positions:list` returns) now come from `easternToday()` / `etDateOf(getCurrentDate())`.
