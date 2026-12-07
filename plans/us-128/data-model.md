# US-128 — Data model: one source of "today"

No table, column, migration or IPC response shape changes. What changes is where each reader of
"today" gets its value, and the signatures that carry it.

## 1. Terms

| Term | Type | Meaning |
| --- | --- | --- |
| instant | `Date` | A moment. Comes from the clock. Has no calendar day until a zone is chosen. |
| Eastern today | `string` `YYYY-MM-DD` | `etDateOf(instant)`: the `America/New_York` calendar day of the instant. The market's day. |
| clock (main) | `() => Date` | `getCurrentDate` in `registerPositionsHandlers` and the other registrars; `fakeClock?.now` in e2e (`WHEELBASE_FAKE_NOW`), the wall clock otherwise. |
| clock (renderer) | `appNow(): Date` | Main's fake clock in test builds (through the preload), the wall clock otherwise. |

Rule: a calendar day is only ever derived as `etDateOf(instant)` (main) or `newYorkToday(instant)`
(renderer; same output). Nothing formats an instant with the host's zone to decide a day.

## 2. Main process

### 2.1 `src/main/dates.ts`

| Before | After |
| --- | --- |
| `localToday(): string` | removed |
| `localDate(offsetDays): string` | removed |
| `Clock`, `makeSnapshotAt` | unchanged |
| — | `export type TodayOption = { readonly today: string }` |

### 2.2 Services (each gains a final `options: TodayOption` argument; the two creators take `TodayOption & { ivrOnDemand?: IvrOnDemand }`)

| Service (file) | What `today` decides |
| --- | --- |
| `createPosition(db, payload, { today, ivrOnDemand? })` (`services/positions.ts`; the optional `ivrOnDemand` moves into the options object so the required `today` is not after an optional argument) | default fill date; `referenceDate` for the CSP open rules (fill not in the future, expiration not past) |
| `closeCspPosition(db, id, payload, { today })` | default fill date; fill-not-future |
| `rollCspPosition(db, id, payload, { today })` | default fill date; fill-not-future |
| `expireCspPosition(db, id, payload, { today })` | reference date for "has the contract expired" unless `expirationDateOverride` |
| `openCoveredCallPosition(db, id, payload, { today })` | default fill date; fill-not-future |
| `closeCoveredCallPosition(db, id, payload, { today })` | default fill date; fill-not-future |
| `expireCcPosition(db, id, payload, { today })` | reference date for "has the call expired" |
| `rollCcPosition(db, id, payload, { today })` | default fill date; fill-not-future (and US-127's rule when it lands) |
| `createPmccPosition(db, payload, { today, ivrOnDemand? })` (`services/create-pmcc-position.ts`) | `referenceDate` for `openPmcc` |
| `rollPmccShortCallPosition(db, id, payload, { today })` | `fillDate ?? today` |
| `rollPmccLeapsPosition(db, id, payload, { today })` | `fillDate ?? today` |

`registerParsedPositionHandler`'s handler type widens to
`(db, positionId, payload, options: TodayOption) => R` and the registrar passes
`{ today: easternToday() }`, so every handler registered through it gets the day in one place.
The five PMCC handlers that wrap their service in a lambda today collapse onto the same path.

### 2.3 Reads

| Before | After |
| --- | --- |
| `listPositions(db)` with `new Date()` inside | `listPositions(db, { today })` |
| `readPmccListItem(db, id)` with `new Date()` inside | `readPmccListItem(db, id, { today })`; `createPmccPosition` passes its own `today` |
| `toListItems(db, rows, now: Date)` | `toListItems(db, rows, today: string)` |
| `list-positions-pmcc.ts` `toLegSummary(leg, side, now: Date)` and its callers | `toLegSummary(leg, side, today: string)` |
| `evaluateAlerts({ now })` → `computeDte(x, now)` ×3 | `const today = etDateOf(now)` once; `computeDte(x, today)` ×3 |

### 2.4 Core

| Before | After |
| --- | --- |
| `computeDte(expiration: string \| null, now: Date = new Date()): number \| null` | `computeDte(expiration: string \| null, today: string): number \| null` — `null` for a missing or unparseable expiration, else `daysBetween(today, expiration)` |
| `screener.ts`: `computeDte(strike.expiration, currentDate)` | `computeDte(strike.expiration, etDateOf(currentDate))` (computed once per run) |
| `pmcc-screener.ts`: `computeDte(quote.expiration, currentDate)` | same |

`etDateOf` formats with a fixed `America/New_York` formatter, so calling it in an engine keeps the engine
pure and independent of the host zone.

### 2.5 Test-only IPC

`_test:clock-now`: synchronous (`ipcMain.on`, `event.returnValue`), registered in the
`NODE_ENV === 'test'` block of `index.ts` only when `fakeClock` exists. Returns
`fakeClock.now().toISOString()`. Contract: `contracts/test-clock-now.md`.

## 3. Preload

`src/preload/index.ts` `api` gains:

```ts
/** Test builds: the main process's pinned instant (ISO). Production: null, with no IPC. */
testClockNow: (): string | null =>
  process.env.WHEELBASE_FAKE_NOW === undefined ? null : ipcRenderer.sendSync('_test:clock-now')
```

The renderer process inherits the main process's environment (`sandbox: false` in `index.ts:55`), so
the preload's check and main's `createFakeClock()` read the same variable.

## 4. Renderer

### 4.1 `src/renderer/src/lib/app-clock.ts` (new)

```ts
export function appNow(): Date            // new Date(window.api.testClockNow() ?? Date.now())
export function marketToday(): string     // newYorkToday(appNow())
```

### 4.2 `src/renderer/src/lib/dates.ts`

| Before | After |
| --- | --- |
| `localToday()`, `localDate(n)` | removed |
| `newYorkToday(now = new Date())` | `newYorkToday(now: Date)` — pure formatter; `marketToday()` is the only zero-argument entry |

### 4.3 `src/renderer/src/lib/format.ts`

| Before | After |
| --- | --- |
| `computeDte(expiration: string): number` (UTC arithmetic) | `computeDte(expiration: string, today: string = marketToday()): number` = `daysBetween(today, expiration)` |
| `computeDteFromInput(expiration?, today: Date = new Date())` | `computeDteFromInput(expiration?, today: string = marketToday())` |

Callers that pass `parseISO(today)` (`PmccCoverageRuler`, `RollPmccLeapsForm`, `RollPmccShortCallForm`,
`pmcc-leaps-roll-view.ts`, `pmcc-roll-coverage.ts`, `PmccLegSection`, `pmcc-entry.ts`) pass the string.

### 4.4 Defaults and readers moved onto the app clock

| File | Before | After |
| --- | --- | --- |
| `AssignmentSheet.tsx` | `localToday()` | `marketToday()` |
| `OpenCoveredCallSheet.tsx` | `useState(localToday())` | `useState(marketToday())` |
| `CloseCcEarlySheet.tsx` | `fillDate \|\| localToday()` ×2 | `fillDate \|\| marketToday()` |
| `PmccEntryForm.tsx` | `today = localToday()` | `today = marketToday()` |
| `RollPmccShortCallSheet`, `RollPmccLeapsSheet`, `SellPmccShortSheet`, `ClosePmccSheet` | `today = newYorkToday()` | `today = marketToday()` |
| `hooks/useToday.ts` | local midnight `Date`, rolls at local midnight | `useMarketToday(): string`, rolls at the next Eastern midnight (`etInstantAt(nextDay, '00:00')`) |
| `CalendarPage.tsx` | `useToday()`, `startOfMonth(new Date())` ×2 | `useMarketToday()`; `startOfMonth(parseISO(today))` |
| `expiration-calendar.ts` | `today: Date` | unchanged type; `CalendarPage` passes `parseISO(today)` |
| `hooks/useCallChain.ts` | `chainWindow(preset, new Date(), bounds)` | `chainWindow(preset, appNow(), bounds)` |
| `CallContractPicker.tsx` | `now: new Date()` | `now: appNow()` |
| `lib/position-list-items.ts` | `toWheelListItem(res, now = new Date())` | `toWheelListItem(res, today = marketToday())` |
| `lib/pmcc-card-display.ts` | `now = new Date()` → `computeDte(next, now)` | `now = appNow()`; `computeDte(next, newYorkToday(now))` |
| `components/ui/date-picker.tsx` | react-day-picker's own today | `today={parseISO(marketToday())}` |

## 5. Test anchors and literals

### 5.1 Unit tests (`src/main/test-utils.ts`)

```ts
export const TEST_TODAY = '2026-06-15'                       // a Monday
export const TEST_NOW = new Date('2026-06-15T16:00:00.000Z') // noon EDT on TEST_TODAY
export function isoDate(offsetDays: number): string          // addDays(TEST_TODAY, offsetDays)
```

### 5.2 Test instants (unit and e2e)

The host zone in every `*.timezone.test.ts` and in `e2e/one-clock.spec.ts` is `America/Chicago`.

| Name | Instant (UTC) | Eastern | Chicago | UTC date |
| --- | --- | --- | --- | --- |
| `CHICAGO_EVENING` | `2027-07-17T00:30:00.000Z` | 07-16 20:30 | 07-16 19:30 | **07-17** |
| `CHICAGO_LATE` | `2027-07-17T04:30:00.000Z` | **07-17** 00:30 | 07-16 23:30 | 07-17 |
| `E2E_NOW` | `2027-07-14T16:00:00.000Z` | 07-14 12:00 (Wed) | 07-14 11:00 | 07-14 |

- `CHICAGO_EVENING` is the cockpit bug: the UTC date has rolled over, Eastern and Chicago have not.
- `CHICAGO_LATE` is the wheel/PMCC disagreement: Eastern has rolled over, Chicago has not.

Expected literals (story background: TSLA $240 put expiring 2027-07-23; AAPL holding 100 shares):

| Instant | Eastern today | TSLA DTE (card and cockpit) | Pre-US-128 cockpit | CC fill date 2027-07-17 | Blank fill date reads |
| --- | --- | --- | --- | --- | --- |
| `CHICAGO_EVENING` | `2027-07-16` | `7` | `6` (UTC) | rejected: `fillDate` / `cannot_be_future` / `Fill date cannot be in the future` | `2027-07-16` |
| `CHICAGO_LATE` | `2027-07-17` | `6` | `6` | accepted | `2027-07-17` (pre-US-128 wheel: `2027-07-16`) |
| `E2E_NOW` | `2027-07-14` | `9` | `9` | rejected (same error) | `2027-07-14` |

### 5.3 E2e (`e2e/dates.ts`)

```ts
export const E2E_NOW = '2027-07-14T16:00:00.000Z'  // noon EDT, Wednesday; not an expiration day
export const E2E_TODAY = '2027-07-14'
export function e2eDate(offsetDays: number): string  // addDays(parseISO(E2E_TODAY), offsetDays)
```

`e2e/setup.ts`: `process.env.WHEELBASE_FAKE_NOW ??= E2E_NOW`.
`e2e/quote-clock.ts`: `freshQuoteTimestamp(): string` — the one sanctioned real-clock read.

## Type Design

Plain types — no advanced constructs needed.

- `TodayOption` (`src/main/dates.ts`): a plain object type `{ readonly today: string }`. Its job is to
  make "today" a **required** argument, so a caller that forgets it fails typecheck instead of falling
  back to a local date; no generic or brand earns its place here. Branding civil dates (`IsoDate`) is
  out of scope per the story.
- `registerParsedPositionHandler`'s handler parameter: a plain function type with the extra
  `options: TodayOption` argument. The existing generic over the Zod schema stays as is.
- The PMCC options types (`RetirePmccShortOptions`, `ClosePmccPositionOptions`, `SellPmccShortOptions`,
  `AssignPmccShortPositionOptions`) may become `TodayOption & { now?: string }` in Refactor. That is a
  derivation (one definition of `today`), not a new construct.
- `window.api.testClockNow: () => string | null` — a plain function type in the preload's `api`.
