# Refactor Phase Results: US-128 — One clock for "today" and DTE

Scope: Areas 1–9 (the unit-tested half). One `/refactor` pass covered all nine areas after their
Green tasks passed together, rather than one pass per area; several refactorings were made in-line
during Green and are recorded here as such.

## Automated Simplification

- code-simplifier agent run: passed (3 edits, `pnpm test`, `pnpm lint`, `pnpm typecheck` green)
- Files processed: `src/main/core/{dte,screener,pmcc-screener}.ts`, `src/main/dates.ts`,
  `src/main/ipc/{positions,test-clock}.ts`, `src/main/services/{list-positions,list-positions-pmcc,earnings-dates,evaluate-alerts,open-covered-call-position,roll-cc-position,positions,create-pmcc-position}.ts`,
  `src/renderer/src/lib/{app-clock,format,pmcc-card-display,pmcc-card-tier2,position-list-items}.ts`,
  `src/renderer/src/hooks/{useToday,useCallChain}.ts`, `src/renderer/src/pages/CalendarPage.tsx`,
  `src/renderer/src/components/ui/date-picker.tsx`, `vitest.config.ts`
- Edits: a doc line in `earnings-dates.ts` re-wrapped to the 100-column width; `useToday.ts`'s
  `marketTodayDate` arrow became a `function`; a clearer doc on `PmccTier2Input.today`.

## Manual Refactorings Performed

### 1. Remove duplication — one shared clock type for the PMCC services

**Files**: `src/main/dates.ts`, `close-pmcc-position.ts`, `sell-pmcc-short-position.ts`,
`assign-pmcc-short-position.ts`, `pmcc-short-retire-record.ts`, `expire-pmcc-short-position.ts`,
`close-pmcc-short-early-position.ts`
**Before**: four near-identical options interfaces (`ClosePmccPositionOptions`,
`SellPmccShortOptions`, `AssignPmccShortPositionOptions`, `RetirePmccShortOptions`), each
`{ today: string; now?: string }`.
**After**: `ServiceClock = ServiceToday & { readonly now?: string }` in `src/main/dates.ts`.
**Reason**: one definition of what a service is told about the clock.

### 2. Simplify — PMCC IPC wrappers collapsed

**File**: `src/main/ipc/positions.ts`
**Before**: five lambdas adapting `(db, id, payload)` to the PMCC services' `(db, id, payload, { today })`.
**After**: `registerParsedPositionHandler` (moved inside `registerPositionsHandlers`, after
`easternToday`) passes `{ today: easternToday() }` to every handler, so the services are
registered directly.

### 3. Remove duplication — renderer DTE has one counting rule

**File**: `src/renderer/src/lib/format.ts`
**Before**: `computeDte` did UTC epoch arithmetic; `computeDteFromInput` did its own
`differenceInCalendarDays` plus a regex guard, with a doc comment explaining why the two disagreed.
**After**: both count through the engine's `daysBetween`; `computeDteFromInput` is
`isIsoDay(expiration) ? computeDte(expiration, today) : null`. The UTC-contrast comment is gone.

### 4. Improve types — test-clock test without a cast

**File**: `src/main/ipc/test-clock.test.ts`
**Before**: `call[1] as unknown as Listener`.
**After**: `vi.hoisted` typed `vi.fn<(channel: string, listener: Listener) => void>()` as the
`ipcMain.on` mock, so the captured listener is already typed.

### 5. In-line during Green

- `vitest.config.ts`: shared `MAIN_TESTS` / `RENDERER_PROJECT` / `RENDERER_TESTS` objects so the
  plain and per-zone projects cannot drift.
- `src/main/test-utils.ts`: `isoDateFrom(day, n)` so fixtures anchored to a story day reuse the
  `isoDate` arithmetic instead of re-implementing it.
- `src/main/core/dte.ts`: module doc rewritten (it described "Calendar days from `now`").

## Test Execution Results

```bash
pnpm test
 Test Files  443 passed (443)
      Tests  8070 passed (8070)
```

## Quality Checks

- ✅ `pnpm test` passed (no regressions)
- ✅ `pnpm lint` passed
- ✅ `pnpm typecheck` passed (only the pre-existing TS6307 "not listed" notices)

## Files touched (production)

- `src/main/dates.ts`
- `src/main/ipc/positions.ts`
- `src/main/services/close-pmcc-position.ts`, `sell-pmcc-short-position.ts`,
  `assign-pmcc-short-position.ts`, `pmcc-short-retire-record.ts`,
  `expire-pmcc-short-position.ts`, `close-pmcc-short-early-position.ts`, `earnings-dates.ts`
- `src/renderer/src/lib/format.ts`, `pmcc-card-tier2.ts`
- `src/renderer/src/hooks/useToday.ts`
- `vitest.config.ts`

## E2E coverage added or modified

- `e2e/host-time-zones.spec.ts` — AC-1, AC-2, AC-3 (10 `it.each` rows), AC-6
- `e2e/app-clock.spec.ts` — AC-4, AC-5
- ~49 existing specs and helpers moved onto `E2E_TODAY` / `e2eDate` (mechanical rename)

## Areas 10–11 refactor (e2e helpers)

### 6. Simplify — `fakeNow: null` branch removed

**Files**: `e2e/pmcc-close-helpers.ts`, `pmcc-timeline-helpers.ts`, `pmcc-cockpit-helpers.ts`,
`pmcc-assignment-helpers.ts`, plus seven call sites
**Before**: `fakeNow?: string | null`, where `null` meant "leave `WHEELBASE_FAKE_NOW` unset" (a
run on the real clock) and later "the suite default", with an `if (fakeNow !== null)` per helper.
**After**: `fakeNow?: string`; the helpers always set `WHEELBASE_FAKE_NOW`, and the classic-wheel
"unchanged" tests pass `E2E_NOW`.
**Reason**: Once `setup.ts` pins the suite clock, `null` and `E2E_NOW` meant the same thing.

### 7. Shared fixture builder (already in place)

`host-time-zones.spec.ts` and `app-clock.spec.ts` both use `e2e/host-clock-helpers.ts`
(`launchAt`, `seedBackground`, `expectCardDte`, `expectCockpitDte`, `openCcFillDate`,
`submitCcDated`, `disposeClockApp`); nothing was left to extract.

Not run: the `code-simplifier` agent for this pass, because the change is a mechanical type narrowing.
`pnpm lint` is clean. `pnpm typecheck` does not include `e2e/`. A scratch `tsc` over `e2e/` reported
only errors that were already there (`provider-split`, `live-underlying-price`, `alert-helpers`,
`screener-helpers`, `pmcc-cockpit-helpers:74`, `open-pmcc-position:744`), none in lines this story touched.

## Remaining Tech Debt

Cleared on 2026-12-11, except the last item, which needs no change.

- [x] `CalendarPage.tsx` computed `startOfMonth(parseISO(marketToday()))` twice and `useToday.ts`
      had a private `parseISO(marketToday())` helper. `app-clock.ts` now exports
      `marketTodayDate()`; those two, `date-picker.tsx` and `useCallChain.ts` use it.
- [x] `src/main/ipc/positions.ts`: the comment above `easternToday` now says every service takes
      the day, and `registerParsedPositionHandler` no longer takes a `db` parameter that shadowed
      the outer one.
- [x] `screener.ts` / `pmcc-screener.ts` read `etDateOf(currentDate)` once per ticker run and pass
      the day down as `today`. `earningsWithinHolding`, `candidateEarnings` and `FilterInput` take
      the Eastern day string, so `screener.zones.test.ts` now proves the day through `screenTicker`.
- [x] `earnings-dates.ts` `getEarningsCalendar` derives `etDateOf(now)` once per call.
- `CallContractPicker.tsx` was deleted by US-129. Its successor, `ExpirationStrikePicker.tsx`,
  passes the same `now: new Date()` to the chain-staleness check. That is an instant compared with
  quote timestamps, not a calendar day, so it stays on the system clock.
