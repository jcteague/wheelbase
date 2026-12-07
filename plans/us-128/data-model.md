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

| Name | Instant (UTC) | New York | Los Angeles | Chicago | London | Tokyo | UTC |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `ET_EVENING` | `2027-07-17T00:30:00.000Z` | 07-16 20:30 | 07-16 17:30 | 07-16 19:30 | **07-17** 01:30 | **07-17** 09:30 | **07-17** 00:30 |
| `ET_PAST_MIDNIGHT` | `2027-07-17T04:30:00.000Z` | **07-17** 00:30 | 07-16 21:30 | 07-16 23:30 | 07-17 05:30 | 07-17 13:30 | 07-17 04:30 |
| `E2E_NOW` | `2027-07-14T16:00:00.000Z` | 07-14 12:00 (Wed) | 07-14 09:00 | 07-14 11:00 | 07-14 17:00 | 07-15 01:00 | 07-14 16:00 |

Each instant exposes a different class of bug:

- **`ET_EVENING`:** zones ahead of New York (London, Tokyo, UTC) have already rolled over. Any code that
  reads the host's or the UTC date gives the 17th. It is also the cockpit bug in Chicago.
- **`ET_PAST_MIDNIGHT`:** New York has rolled over, but zones behind it (Los Angeles, Chicago) have not.
  This is where wheel and PMCC actions disagree today.
- **`E2E_NOW` in Tokyo:** it is already the 15th there, so a Tokyo run of the default instant would
  expose the host's date.

Expected literals are **the same in every zone**. Story background: TSLA $240 put expiring 2027-07-23;
AAPL holding 100 shares.

| Instant | Eastern today | TSLA DTE (card and cockpit) | Blank fill date reads | Rejected as future |
| --- | --- | --- | --- | --- |
| `ET_EVENING` | `2027-07-16` | `7` | `2027-07-16` | `2027-07-17` |
| `ET_PAST_MIDNIGHT` | `2027-07-17` | `6` | `2027-07-17` | `2027-07-18` |
| `E2E_NOW` | `2027-07-14` | `9` | `2027-07-14` | `2027-07-15` |

Before US-128, in Chicago:

- at `ET_EVENING`, the cockpit read `6` (UTC);
- at `ET_PAST_MIDNIGHT`, a blank wheel date read `2027-07-16` (local) while PMCC read `2027-07-17`.

A rejection uses `fillDate` / `cannot_be_future` / `Fill date cannot be in the future`.

### 5.3 E2e (`e2e/dates.ts`)

```ts
export const E2E_NOW = '2027-07-14T16:00:00.000Z'  // noon EDT, Wednesday; not an expiration day
export const E2E_TODAY = '2027-07-14'
export function e2eDate(offsetDays: number): string  // addDays(parseISO(E2E_TODAY), offsetDays)
```

`e2e/setup.ts`: `process.env.WHEELBASE_FAKE_NOW ??= E2E_NOW`.
`e2e/quote-clock.ts`: `freshQuoteTimestamp(): string` — the one sanctioned real-clock read.

## 6. Zone matrix (`vitest.config.ts`)

```ts
// src/shared/test-zones.ts
export const TEST_ZONES = ['America/Los_Angeles', 'America/Chicago', 'Europe/London', 'Asia/Tokyo', 'UTC'] as const

// vitest.config.ts — beside the existing `main` and `renderer` projects, which gain
// exclude: ['**/*.zones.test.*']
...TEST_ZONES.map((tz) => ({
  test: { name: `main@${tz}`, environment: 'node', env: { TZ: tz },
          include: ['src/main/**/*.zones.test.ts', 'src/shared/**/*.zones.test.ts'] }
})),
...TEST_ZONES.map((tz) => ({
  plugins: [react()], resolve: { alias: { '@': resolve(__dirname, 'src/renderer/src') } },
  test: { name: `renderer@${tz}`, environment: 'jsdom', globals: true, env: { TZ: tz },
          include: ['src/renderer/**/*.zones.test.{ts,tsx}'],
          setupFiles: ['src/renderer/src/test-setup.ts'] }
}))
```

| Zone | Why it is in the matrix |
| --- | --- |
| `America/Los_Angeles` | Furthest-behind US zone. A host date lags New York by up to 3 hours. |
| `America/Chicago` | The current user. |
| `Europe/London` | Ahead of UTC in summer and equal to it in winter. Its DST dates differ from the US. |
| `Asia/Tokyo` | Far ahead. The whole US session falls across local midnight. No DST. |
| `UTC` | A server backend. |

Every `*.zones.test.*` file opens with the canary
`expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(process.env.TZ)`, so a project whose `TZ`
did not apply fails instead of silently testing the default zone.

Zone files in this story:

- `src/main/core/dte.zones.test.ts`
- `src/main/ipc/positions.zones.test.ts`
- `src/renderer/src/lib/app-clock.zones.test.ts`
- `src/renderer/src/lib/format.zones.test.ts`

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
- `TEST_ZONES` (`src/shared/test-zones.ts`): an `as const` tuple, so the config and the tests share one
  list and `(typeof TEST_ZONES)[number]` types a zone row in the e2e `ZONE_ROWS` table.
