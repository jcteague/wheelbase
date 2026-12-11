# US-128 — One clock for "today" and DTE (Linear OPT-33)

## What changed

Before this story the app had four ideas of "today": the main process's local day
(`localToday()`), the main process's Eastern day of the injected clock (`easternToday()`, used only
by the PMCC services), the renderer's local day (`localToday()`) and the renderer's UTC day (the
cockpit's `computeDte`). They disagreed every evening in New York and on any computer outside US
Eastern time. The e2e suite read the real clock, so some specs passed on some days and failed on
others.

Now there is one rule: **the market's day is New York's day of the app clock.**

- **Main process.** Every write service takes `{ today }: ServiceToday` (`src/main/dates.ts`) as
  its last argument. The positions IPC handlers pass `easternToday()`, the Eastern day of the
  injected clock (`getCurrentDate`, which is `WHEELBASE_FAKE_NOW` in e2e runs). `positions:list`
  counts DTE from `etDateOf(now)`. `localToday` / `localDate` are deleted.
- **DTE.** `computeDte(expiration, today)` and `daysBetween(from, to)` in `src/main/core/dte.ts`
  count civil days between two `YYYY-MM-DD` days and never read a clock. The renderer's
  `computeDte` / `computeDteFromInput` count through the same `daysBetween`.
- **Renderer.** `src/renderer/src/lib/app-clock.ts` exposes `appNow()` and `marketToday()`.
  `appNow()` reads the main process's fake clock through the preload's synchronous
  `window.api.testClockNow` when it exists (only when `WHEELBASE_FAKE_NOW` is set) and the system
  clock otherwise. Sheet and form defaults, DTE, `useToday` (now rolling over at New York's
  midnight), the calendar page, the call-chain window and the date picker's "today" all read it.
- **Test-only clock channel.** `_test:clock-now` (`src/main/ipc/test-clock.ts`) is registered only
  when the fake clock exists, and answers `ipcRenderer.sendSync` with the clock's ISO instant.
- **Behaviour fix.** `openCoveredCallPosition` compared the fill date with itself, so a future
  covered-call fill date was never rejected. It now compares with `today`.
- **Behaviour fix.** The screeners' earnings holding window (`earningsWithinHolding`) started at
  the computer's midnight while the same verdict's DTE counted from the Eastern day. Both now
  count from the market's day (`screener.zones.test.ts`).

## Proving host-zone independence

`src/shared/host-zones.ts` lists `HOST_ZONES` (Los Angeles, Chicago, London, Tokyo, UTC).
`vitest.config.ts` generates `main-zones:<zone>` and `renderer-zones:<zone>` projects that run every
`*.zones.test.*` file once per zone with `TZ` set; a sentinel in each project proves the zone took.
The e2e spec `e2e/host-time-zones.spec.ts` launches the app per zone and instant (the Scenario
Outline's 10 rows) and checks the card, cockpit, covered-call default and future-date rejection.

## The e2e clock

`e2e/dates.ts` exports `E2E_NOW` (`2027-07-14T16:00:00.000Z`, noon Eastern on a Wednesday),
`E2E_TODAY` (`2027-07-14`) and `e2eDate(n)`. `e2e/setup.ts` sets `WHEELBASE_FAKE_NOW ??= E2E_NOW`
so every launch runs on it, and `BASE_DAY` (the IV fixtures' anchor) derives from `E2E_TODAY`. An
ESLint rule in `eslint.config.mjs` rejects argument-less `new Date()` and `Date.now()` in `e2e/`
(a `Date.now()` inside a template literal, which only names a temp file, is allowed). Quote
timestamps and elapsed-time measurements carry an `eslint-disable-next-line` with the reason.

```mermaid
flowchart LR
  ENV["WHEELBASE_FAKE_NOW<br/>(e2e: E2E_NOW)"] --> CLOCK["createFakeClock()<br/>main process"]
  SYS["system clock"] -. production .-> CLOCK
  CLOCK --> ET["easternToday()<br/>etDateOf(now)"]
  ET -->|"{ today }: ServiceToday"| SVC["write services<br/>fill-date defaults,<br/>future-date checks"]
  CLOCK -->|"{ now }"| LIST["positions:list<br/>DTE = daysBetween(today, exp)"]
  CLOCK --> IPC["_test:clock-now<br/>(sendSync)"]
  IPC --> PRE["preload<br/>window.api.testClockNow"]
  PRE --> APP["appNow() / marketToday()<br/>renderer"]
  SYS -. no fake clock .-> APP
  APP --> UI["sheet defaults · cockpit DTE<br/>useToday · calendar · date picker"]
```

## Key files

| Area           | Files                                                                                                                                                                                     |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DTE            | `src/main/core/dte.ts` (+ `dte.test.ts`, `dte.property.test.ts`, `dte.zones.test.ts`)                                                                                                     |
| Service clock  | `src/main/dates.ts`, `src/main/services/*-position.ts`, `src/main/ipc/positions.ts`                                                                                                       |
| List DTE       | `src/main/services/list-positions.ts`, `list-positions-pmcc.ts`, `evaluate-alerts.ts`, `earnings-dates.ts`, `src/main/core/screener.ts`, `pmcc-screener.ts`                               |
| Clock channel  | `src/main/ipc/test-clock.ts`, `src/main/index.ts`, `src/preload/index.ts`, `src/preload/index.d.ts`                                                                                       |
| Renderer clock | `src/renderer/src/lib/app-clock.ts`, `lib/dates.ts`, `lib/format.ts`, `hooks/useToday.ts`, `hooks/useCallChain.ts`, `pages/CalendarPage.tsx`, `components/ui/date-picker.tsx`, the sheets |
| Zone matrix    | `src/shared/host-zones.ts`, `vitest.config.ts`, `*.zones.test.*`                                                                                                                          |
| E2e            | `e2e/dates.ts`, `e2e/setup.ts`, `e2e/trading-day-fixtures.ts`, `e2e/host-clock-helpers.ts`, `e2e/host-time-zones.spec.ts`, `e2e/app-clock.spec.ts`, `eslint.config.mjs`                   |
