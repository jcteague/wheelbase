# US-114 — Surface IVR context inside the PMCC short-call roll sheet — Tasks

## How to Use

- Check off tasks as they complete: change `[ ]` to `[x]`
- Tasks within each area run **sequentially**: Red → Green → Refactor
- Areas in the same layer run **in parallel** — dispatch separate agents for each
- Cross-area dependencies are noted inline; do not start a task until its dependency is checked off

**Confirmed decisions (product owner, 2026-12-09):**

1. **Card parity waits on US-112.** The e2e test `the card and the sheet say the same thing` is written now as `it.skip`, with its body asserting against US-112's card test ids, and US-112 turns it on. Until then the shared-rules unit tests (area 4 registry, area 5 sheet-vs-registry parity) cover the scenario.
2. **US-114's withheld wording is canonical.** The statuses `Stale · —`, `Expired · —` and `Predates earnings · —` and their sentences are the copy that ships in `lib/ivr-context.ts`. US-112 consumes this module and follows it. Do not use US-112 data-model's bare `Stale` / `Expired` / `Predates earnings` statuses.

No migration and no `src/main/core/` change in this story, so no property file and no mutation run are required (quickstart § Gates).

---

## Layer 1 — Foundation (no dependencies)

> These areas can be started immediately and run in parallel.

### Area 1 — Store-only last-print read

- [ ] **[Red]** Write failing tests — `src/main/services/earnings-dates.test.ts` (`describe('readStoredLastEarnings')`, clock pinned with a literal `now`)
  - Test cases:
    - `last_earnings '2026-10-22'` with a future `next_earnings '2026-12-02'` maps the ticker to `'2026-10-22'` (now `2026-11-06T15:00Z`)
    - `next_earnings '2026-11-04'` already before Eastern today with `last_earnings '2026-08-01'` maps to `'2026-11-04'` (a passed next print counts as the last)
    - Boundary: `next_earnings` equal to Eastern today (`'2026-11-06'`) is **not** passed and maps to `last_earnings`
    - Both null → `null`. A ticker with no row is absent from the map (`has` is false)
    - Never fetches: an injected fetcher spy has zero calls when only `readStoredLastEarnings` is called
    - Read failure (table dropped) → empty map, and `logger.warn` called once with `'earnings_date_read_failed'`
  - No property file: a service read, not a `src/main/core/` engine
  - Run `pnpm test src/main/services/earnings-dates.test.ts` — all new tests must fail
- [ ] **[Green]** Implement — `src/main/services/earnings-dates.ts` _(depends on: Area 1 Red ✓)_
  - `export function readStoredLastEarnings(db: Database.Database, tickers: readonly string[], now: Date): Map<string, string | null>`
  - Built from the private `readRows(db, [...new Set(tickers)])` and `storedLastPrint(row, now)`, the same shape as `readStoredNextEarnings` (data-model §3)
  - Run `pnpm test src/main/services/earnings-dates.test.ts` — all tests must pass
- [ ] **[Refactor]** `/refactor` — `src/main/services/earnings-dates.ts` _(depends on: Area 1 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Consider: `readStoredNextEarnings` and `readStoredLastEarnings` share the dedupe-and-`readRows` prologue. Fold it into one private helper only if both read more clearly
  - Run `pnpm test && pnpm lint && pnpm typecheck`

### Area 4 — Pure renderer registry `lib/ivr-context.ts`

- [ ] **[Red]** Write failing tests — `src/renderer/src/lib/ivr-context.test.ts` (inputs are literal `IvRankPair` fixtures from data-model §8)
  - Test cases:
    - `ivrZone`: `'29.9'` → thin, `'30'` → fair, `'60'` → fair, `'60.1'` → rich, `'22'` → thin, `'45'` → fair, `'62'` → rich
    - `shortCallContext` with `hasShortCall: true`, one `it.each` row per registry row 1, 2, 4 and 6, asserting `{ kind: 'read', zone, status, tone, text }` with the literal story copy: 62 → `RICH` / green / "premium is rich — a roll up-and-out collects more than usual"; 22 → `THIN` / gold; 45 → `FAIR` / neutral; 62 + `earningsBeforeShortExpiry` + `nextEarnings '2026-12-02'` → `RICH · EVENT-DRIVEN` / gold / "IV re-prices after the 2026-12-02 print — don't anchor on it"
    - Rows 3 and 5 with `hasShortCall: false` → their literal sentences (the registry is complete for US-112)
    - Order: a thin reading with `earningsBeforeShortExpiry: true` reads `THIN` (row 1 needs rich)
    - Withheld, in precedence order, using **US-114's canonical wording** (confirmed decision 2):
      - absence (any reason) → `{ kind: 'withheld', title: 'n/a', status: 'n/a', tone: 'muted', text: 'no IV rank collected' }`
      - stale 5d → `Stale · —` / "5 trading days old — collect a fresh reading before acting on it"
      - expired 12d → `Expired · —` / "last reading 12 trading days ago — collection has been failing"
      - `predates_earnings` → `Predates earnings · —` / "observed before the last print — IV has re-priced since"
      - fresh with `value: null` → `n/a` / "rank withheld — flat 52-week window"
    - Aging (2d) 62 → `RICH` / green (aging is usable)
    - `earningsInsideWindow`: `('2026-12-02','2026-11-27')` false, `('2026-12-02','2026-12-02')` true (inclusive), `('2026-12-02','2026-12-18')` true, `(null,'2026-12-18')` false, `('2026-12-02','')` false, `('2026-12-02','2026-12')` false
    - `CONTEXT_TONE_CLASS` maps green / gold / neutral / muted to `text-wb-green` / `text-wb-gold` / `text-wb-text-secondary` / `text-wb-text-muted`
  - These registry tests are the single-registry half of "The card and the sheet say the same thing" (confirmed decision 1)
  - No property — the module is a renderer lookup table, not a `src/main/core/` engine; the zone edges and the inclusive window are covered by boundary examples
  - Run `pnpm test src/renderer/src/lib/ivr-context.test.ts` — all new tests must fail
- [ ] **[Green]** Implement — `src/renderer/src/lib/ivr-context.ts` (new) _(depends on: Area 4 Red ✓)_
  - Per data-model §5: `IVR_THIN_BELOW = 30`, `IVR_RICH_ABOVE = 60`, `IvrZone`, `ivrZone(value: string): IvrZone` (Decimal compare via `decimal.js`), `ZONE_WORD`, `ContextTone`, `CONTEXT_TONE_CLASS` (`as const satisfies Record<ContextTone, string>`), `ShortCallContextInput`, `ContextReading` discriminated union on `kind: 'read' | 'withheld'`
  - Withheld-reading resolver evaluated first (absence → stale → expired → predates → null value), then the ordered six-row `SHORT_CALL_CONTEXT` array resolved with `find`
  - `shortCallContext(input: ShortCallContextInput): ContextReading`
  - `earningsInsideWindow(nextEarnings: string | null, expiration: string): boolean` = `nextEarnings !== null && isIsoDay(expiration) && nextEarnings <= expiration`, `isIsoDay` from `../../../main/core/trading-calendar`
  - Reuse `TIER_TITLE`, `tradingDaysLabel` and `isUsableIvrState` from `lib/ivr-tooltip.ts`; do not retype titles
  - Leave out `LEAPS_CONTEXT`, `leapsContext`, `faceZoneLabel` and `leapsInRollWindow` (US-112 adds them)
  - Withheld statuses ship as `Stale · —` / `Expired · —` / `Predates earnings · —`; a doc comment notes this copy is canonical and US-112 follows it
  - Run `pnpm test src/renderer/src/lib/ivr-context.test.ts` — all tests must pass
- [ ] **[Refactor]** `/refactor` — `src/renderer/src/lib/ivr-context.ts` _(depends on: Area 4 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Consider: check that no tone class string is duplicated elsewhere for this purpose. `RecordPmccAssignmentResultCard`'s `TONE_CLASS` is a different vocabulary, so leave it
  - Run `pnpm test && pnpm lint && pnpm typecheck`

---

## Layer 2 — Service read + context component (depends on Layer 1)

> These areas can run in parallel with each other **after** their Layer 1 dependencies are complete.

### Area 2 — `positions:get` service joins the IVR pair and the next earnings date

**Requires:** Area 1 Green ✓

- [ ] **[Red]** Write failing tests — `src/main/services/get-position.test.ts` (`describe('getPositionDetail — IV context')`, real in-memory DB, `now = new Date('2026-11-06T21:00:00Z')`, trading sessions seeded through the `test-utils` calendar helper) _(depends on: Area 1 Green ✓)_
  - Test cases:
    - XYZ with an IV30 series anchored on the previous session's close, rank 62 → `ivr` equals `{ ivRank: expect.objectContaining({ value: '62', state: 'fresh', ageTradingDays: 1 }), ivRankAbsence: null }`
    - No IV30 rows, empty run state → `ivr` equals `{ ivRank: null, ivRankAbsence: { reason: 'not_collected' } }`
    - Run state marks XYZ pending, no rows → `ivRankAbsence: { reason: 'pending' }` (the shared `runState` is the one read)
    - Earnings row `last_earnings` after the reading's session day → `ivr.ivRank.state === 'predates_earnings'` (`readStoredLastEarnings` is wired in)
    - `next_earnings '2026-12-02'` → `nextEarnings === '2026-12-02'`; no row → `null`; `next_earnings` before Eastern today → `null`
    - No `trading_session` rows and a stored reading → `ivr.ivRank === null`, every non-IVR field `toEqual`s the same position read without IVR rows, and `logger.warn` called with `'Trading calendar has never been fetched; IVR freshness is unavailable'`
    - A wheel position also carries `ivr` and `nextEarnings` (strategy-agnostic)
    - Existing `pmccTimeline` and ledger assertions pass unchanged (regression)
  - Run `pnpm test src/main/services/get-position.test.ts` — all new tests must fail
- [ ] **[Green]** Implement — `src/main/schemas.ts`, `src/main/services/get-position.ts` _(depends on: Area 2 Red ✓)_
  - `schemas.ts`: `PositionDetailResult` gains `ivr: IvRankPair` (type-import from `./services/iv-rank-lookup`) and `nextEarnings: string | null`. `preload/index.d.ts` and `api/positions.ts` follow by type derivation; no hand mirror
  - `get-position.ts`: `export type PositionDetailOptions = { valuationDate: string; now: Date; runState: IvRunState }`; `getPositionDetail(db, positionId, options: PositionDetailOptions)`
  - After the timeline fold: `readTradingCalendar(db, now)` → `readStoredLastEarnings(db, [ticker], now)` → `lookupOf(readIvRankLookup(db, [ticker], { now, calendar, lastEarnings, runState }), ticker)`; `nextEarnings = readStoredNextEarnings(db, [ticker], now).get(ticker) ?? null`
  - DEBUG `position_ivr_joined { positionId, ticker, state, absence }` and `position_next_earnings_store_read { positionId, ticker, nextEarnings }`
  - No outer `try/catch` (research ADR "No outer catch"); never calls `ensureTradingCalendar`; `getPosition` unchanged
  - Update existing `getPositionDetail` callers to pass the new options so `pnpm typecheck` stays clean
  - Run `pnpm test src/main/services/get-position.test.ts` — all tests must pass
- [ ] **[Refactor]** `/refactor` — `src/main/services/get-position.ts` _(depends on: Area 2 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Consider: keep the IVR join in one small private `readDetailIvContext(db, ticker, now, runState)` so `getPositionDetail` reads as fold + join
  - Consider: duplication and naming against `readIvRanks` in `screener-shared.ts`; if the calendar-plus-lastEarnings assembly is identical in three places, extract one helper in `iv-rank-lookup.ts`
  - Run `pnpm test && pnpm lint && pnpm typecheck`

### Area 5 — `IvrRollContext` component

**Requires:** Area 4 Green ✓

- [ ] **[Red]** Write failing tests — `src/renderer/src/components/pmcc/IvrRollContext.test.tsx` (React Testing Library, query by role/text) _(depends on: Area 4 Green ✓)_
  - Test cases:
    - Rich fresh 62, no earnings, replacement `''`: region headed "IV context" shows "IVR", `IvrCell` value "62", face word "rich" with `text-wb-green`, status "RICH" with `text-wb-green`, the literal sentence; `data-status="RICH"`, `data-tone="green"`
    - Judged-against selection with `nextEarnings '2026-12-02'`, current `'2026-11-20'`: replacement `''` → RICH; `'2026-11-27'` → RICH; `'2026-12-02'` → `RICH · EVENT-DRIVEN` and face word "rich" in `text-wb-gold`; `'2026-12-1'` (partial) → falls back to the current expiration → RICH
    - Current-window qualifier: current `'2026-11-20'`, `nextEarnings '2026-11-18'`, replacement `''` → `RICH · EVENT-DRIVEN`, sentence names 2026-11-18
    - Stale 5d: cell "62 · 5d", face "Stale" muted, status "Stale · —", tone muted. Expired: cell "exp". Predates: cell "62" muted
    - Absent (`not_collected`): cell "n/a" with title "No IV rank collected"; context "n/a" / "no IV rank collected"; positive control: the "IV context" heading is present
    - `value: null`: context reads "rank withheld — flat 52-week window"
    - Sheet-vs-registry parity (research § Open Questions; covers "The card and the sheet say the same thing" until US-112, confirmed decision 1): at reading 22 the rendered `data-status`, `data-tone` and sentence equal `shortCallContext` for the same input, so the sheet cannot carry its own copy
  - Run `pnpm test src/renderer/src/components/pmcc/IvrRollContext.test.tsx` — all new tests must fail
- [ ] **[Green]** Implement — `src/renderer/src/components/pmcc/IvrRollContext.tsx` (new) _(depends on: Area 5 Red ✓)_
  - `IvrRollContext({ ivr, nextEarnings, currentExpiration, replacementExpiration }: IvrRollContextProps)` per data-model §6
  - Judged-against expiration: `isIsoDay(replacementExpiration) ? replacementExpiration : currentExpiration`; calls `shortCallContext({ ivr, hasShortCall: true, earningsBeforeShortExpiry: earningsInsideWindow(nextEarnings, judged), nextEarnings })`
  - `SectionCard header="IV context"`, two-column grid as the mockup's `IvrRollContext` (without its annotation caption); left: `IVR` eyebrow, `<IvrCell ivr={ivr} />`, face word in its tone class; right: bold status in tone class, text in `text-wb-text-secondary`
  - Tone classes from `CONTEXT_TONE_CLASS`; data attributes `data-testid="pmcc-roll-ivr-context"`, `data-status`, `data-tone`, `data-ivr-state` (state, or `empty` when absent)
  - Run `pnpm test src/renderer/src/components/pmcc/IvrRollContext.test.tsx` — all tests must pass
- [ ] **[Refactor]** `/refactor` — `src/renderer/src/components/pmcc/IvrRollContext.tsx` _(depends on: Area 5 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Consider: keep the judged-against choice in the component (one line) unless the form needs it too; make sure no PMCC-only prop crept in (US-89 must be able to mount it)
  - Run `pnpm test && pnpm lint && pnpm typecheck`

---

## Layer 3 — IPC wiring + sheet mount (depends on Layer 2)

> These areas can run in parallel with each other **after** their Layer 2 dependencies are complete.

### Area 3 — Handler and app wiring pass the clock and the shared run state

**Requires:** Area 2 Green ✓

- [ ] **[Red]** Write failing tests — `src/main/ipc/positions.test.ts` (existing `positions:get` block) _(depends on: Area 2 Green ✓)_
  - Test cases:
    - `getCurrentDate` pinned to `2026-11-06T21:00:00Z` and a stored 62 reading → `ok: true`, `ivr.ivRank.value === '62'`, `nextEarnings` from the store
    - Injected `runState` marking XYZ `no_market_data` → `ivr.ivRankAbsence` equals `{ reason: 'no_market_data' }`
    - Existing envelope tests (`not_found`, `internal_error`, invalid id) pass unchanged
  - Run `pnpm test src/main/ipc/positions.test.ts` — all new tests must fail
- [ ] **[Green]** Implement — `src/main/ipc/positions.ts`, `src/main/index.ts` _(depends on: Area 3 Red ✓)_
  - `registerPositionsHandlers` deps gain `runState?: IvRunState` (default `createIvRunState()`)
  - `positions:get` passes `{ valuationDate: etDateOf(now), now, runState }` from one `getCurrentDate()` read; handler stays a Zod parse + one service call inside `handleIpcCall`
  - `src/main/index.ts` passes the existing `ivRunState` to `registerPositionsHandlers`
  - Run `pnpm test src/main/ipc/positions.test.ts` — all tests must pass
- [ ] **[Refactor]** `/refactor` — `src/main/ipc/positions.ts` _(depends on: Area 3 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Consider: `easternToday()` and `now` come from one `getCurrentDate()` call per request, so a midnight-straddling request cannot pair the two
  - Run `pnpm test && pnpm lint && pnpm typecheck`

### Area 6 — Mount the section in the Roll Short Call sheet

**Requires:** Area 2 Green ✓ (the `PositionDetail` type carries `ivr` / `nextEarnings`), Area 5 Green ✓

- [ ] **[Red]** Write failing tests — `src/renderer/src/components/RollPmccShortCallForm.test.tsx`, `src/renderer/src/components/RollPmccShortCallSheet.test.tsx`, `src/renderer/src/pages/PositionDetailPage.test.tsx` _(depends on: Area 2 Green ✓, Area 5 Green ✓)_
  - Fixture updates: `PositionDetail` fixtures gain `ivr` and `nextEarnings`
  - Test cases:
    - Form: section order is Coverage → Current short call → IV context → Replacement short call (heading order)
    - Form: typing `2026-12-02` into the replacement expiration with `nextEarnings '2026-12-02'` flips the section to `RICH · EVENT-DRIVEN` without a submit
    - Form, `it.each` over 62 fresh, 22 fresh, 62 stale 5d, absent: cost to close 3.00, replacement $112.00 · 2026-12-18 at 2.40, today `2026-11-06` → Net reads "Net Debit: $0.60 per share ($60.00 total)", label reads "Roll Up & Out: $108 to $112 strike, Nov to Dec expiration", "Confirm roll" enabled; identical across the four readings
    - Form: reading 22, replacement $98.00 · 2026-12-18 at 2.50, cost 3.00 → US-104 shortfall warning (`pmcc-roll-warning`) with its literal text, confirm enabled. Reading 62, replacement expiration `2027-09-17` → US-102's rejection message, confirm disabled
    - Sheet: submitted payload (mocked `window.api`) for the 62 reading equals the payload for the absent case; IV rank never reaches the payload
    - Page: opening Roll Short Call on a PMCC detail with `ivr` 62 renders the "IV context" section. A wheel CC_OPEN detail opening Roll CC renders no "IV context" heading (positive control: the Roll CC sheet heading is present)
  - Run `pnpm test src/renderer/src/components/RollPmccShortCallForm.test.tsx src/renderer/src/components/RollPmccShortCallSheet.test.tsx src/renderer/src/pages/PositionDetailPage.test.tsx` — all new tests must fail
- [ ] **[Green]** Implement — `src/renderer/src/components/RollPmccShortCallForm.tsx`, `src/renderer/src/components/RollPmccShortCallSheet.tsx`, `src/renderer/src/pages/PositionDetailPage.tsx` _(depends on: Area 6 Red ✓)_
  - Form: new props `ivr`, `nextEarnings`; render `<IvrRollContext … replacementExpiration={newExpiration} />` between the "Current short call" `SectionCard` and `RollPmccShortCallFields` (`newExpiration` is already in the `useWatch` tuple)
  - Sheet: accept and pass through `ivr`, `nextEarnings`
  - Page: pass `data.ivr` and `data.nextEarnings` to the sheet
  - Nothing in the schema, `valid`, preview, label, warning or payload changes
  - Run the three test files — all tests must pass
- [ ] **[Refactor]** `/refactor` — the three files above _(depends on: Area 6 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Consider: duplication and naming consistency (`ivr` everywhere, not `ivRank` / `ivrPair`)
  - Run `pnpm test && pnpm lint && pnpm typecheck`

---

## Layer 4 — Live refresh (depends on Layer 3)

> Starts after Area 6 Green (it extends the same `PositionDetailPage` files and needs the mounted section).

### Area 7 — Refresh the open sheet when a reading lands

**Requires:** Area 6 Green ✓

- [ ] **[Red]** Write failing tests — `src/renderer/src/hooks/useIvrSnapshotUpdates.test.ts`, `src/renderer/src/pages/PositionDetailPage.test.tsx` _(depends on: Area 6 Green ✓)_
  - Test cases:
    - Hook: firing the mocked `window.api.ivr.onSnapshotUpdated` callback invalidates `['positions']` in addition to the three existing keys; assert the observable: a seeded `['positions', 'p1']` query is marked stale and refetched (`queryClient.getQueryState(...).isInvalidated`)
    - Page: sheet open, cost to close typed as `3.00`, `getPosition` first resolving `ivr` absent then 62; firing the snapshot callback updates the section to "62" and the cost-to-close input still reads `3.00`
  - Run `pnpm test src/renderer/src/hooks/useIvrSnapshotUpdates.test.ts src/renderer/src/pages/PositionDetailPage.test.tsx` — all new tests must fail
- [ ] **[Green]** Implement — `src/renderer/src/hooks/useIvrSnapshotUpdates.ts`, `src/renderer/src/pages/PositionDetailPage.tsx` _(depends on: Area 7 Red ✓)_
  - Hook: one more `invalidateQueries({ queryKey: positionQueryKeys.all })`
  - Page: call `useIvrSnapshotUpdates()`
  - Run the two test files — all tests must pass
- [ ] **[Refactor]** `/refactor` — `src/renderer/src/hooks/useIvrSnapshotUpdates.ts` _(depends on: Area 7 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Consider: update the hook's doc comment (US-114: the detail page is a consumer)
  - Run `pnpm test && pnpm lint && pnpm typecheck`

---

## Layer 5 — E2E Tests

**Requires:** All Green tasks from previous layers ✓

### E2E Tests

- [ ] **[Red]** Write failing e2e tests — `e2e/pmcc-roll-ivr-context.spec.ts` _(depends on: all Green tasks ✓)_
  - Setup: launch via `buildIvrLaunchEnv` (`ivSeries: { XYZ: seriesForRank(62, { endingSessionsAgo: 1 }) }`, default fake now); seed XYZ PMCC with `_test:pmcc-seed-position` (LEAPS $80, short $108 sold at $1.80, short expiring 14 calendar days after `BASE_DAY`); open the detail page and **Roll Short Call →** with the `pmcc-roll-helpers.ts` locators (add an `ivrContext(page)` locator there if useful). Earnings scenarios set `WHEELBASE_MOCK_EARNINGS` and fill the store as `pmcc-position-card.spec.ts` does. Dates are offsets from `BASE_DAY` (research ADR). Each test asserts a value a fallback cannot satisfy
  - One `it()` per AC scenario in OPT-22 — test names mirror AC language
  - AC coverage:
    - AC-1: The roll sheet shows the underlying's IV rank as decision context → `it('the roll sheet shows the underlying\'s IV rank as decision context')` — section between "Current short call" and "Replacement short call"; `ivr-cell` reads 62 with `data-ivr-state="fresh"`; face word "rich" `text-wb-green`; `data-status="RICH"`; literal sentence; no LEAPS context text
    - AC-2: The context reads the zone for the leg being rolled → `it('the context reads the zone for the leg being rolled')` — loops 62 / 45 / 22 through `setIvSeries` + `recomputeIvHistory`, reopening the sheet; asserts word, status, tone class and sentence per row
    - AC-3: The card and the sheet say the same thing → `it.skip('the card and the sheet say the same thing')` — **skipped until US-112 ships** (confirmed decision 1); a comment names US-112 as the story that enables it. Body asserts the card's `pmcc-ivr-context-short` and the sheet's `pmcc-roll-ivr-context` share status, tone and sentence at reading 22. Covered meanwhile by the area 4 registry tests and the area 5 sheet-vs-registry parity test
    - AC-4: Before a replacement expiration is entered, the qualifier follows the current short call's window → `it('before a replacement expiration is entered, the qualifier follows the current short call\'s window')` — earnings 12 days after the current expiry; sheet reads plain `RICH` green; dashboard XYZ card has no ⚑
    - AC-5: Entering a replacement expiration re-judges the qualifier against the new window → `it('entering a replacement expiration re-judges the qualifier against the new window')` — one fixture: replacement 5 days before the print → `RICH`; on the print → `RICH · EVENT-DRIVEN` gold; 16 days after → `RICH · EVENT-DRIVEN`
    - AC-6: A print inside the current short call's window qualifies the reading before any input → `it('a print inside the current short call\'s window qualifies the reading before any input')` — earnings 2 days before the current expiry; card shows ⚑; sheet opens with face word gold and `RICH · EVENT-DRIVEN` naming that date
    - AC-7: The context never alters the net preview, the label or the confirm state → `it('the context never alters the net preview, the label or the confirm state')` — over 62 fresh, 22 fresh, 62 stale (5 sessions), none: cost 3.00, replacement $112 at 2.40 expiring 42 days out; Net text, label, "42 DTE" and enabled confirm identical. Confirming once (62 fresh) records a ROLL_FROM / ROLL_TO pair whose legs carry no IV field
    - AC-8: A thin reading does not block a debit roll, and a rich reading does not soften a rejection → `it('a thin reading does not block a debit roll, and a rich reading does not soften a rejection')` — at 22 a $98 replacement shows the US-104 warning and confirm stays enabled; at 62 a replacement expiring on the LEAPS expiration shows the US-102 message and confirm is disabled
    - AC-9: Only a usable reading gets a context sentence → `it('only a usable reading gets a context sentence')` — aging (2) → "62 · 2d" and RICH green; stale (5) → "62 · 5d", `Stale · —` and its sentence; expired (12) → "exp", `Expired · —`; predates earnings (stored last print after the reading's session) → "62" muted, `Predates earnings · —` (US-114 wording is canonical, confirmed decision 2)
    - AC-10: No reading collected reads n/a and the rest of the sheet is US-104's → `it('no reading collected reads n/a and the rest of the sheet is US-104\'s')` — no IV series for XYZ; cell "n/a" with title "No IV rank collected"; context n/a / "no IV rank collected"; Current short call, Coverage and Net render with US-104's figures
    - AC-11: A reading that lands while the sheet is open refreshes the block → `it('a reading that lands while the sheet is open refreshes the block')` — no series, type cost 3.00, then `setIvSeries` 62 + `collectIvrNow`; block reads 62 without reopening; input still reads 3.00
    - AC-12: A failed IV-rank read leaves the detail page and the sheet intact → `it('a failed IV-rank read leaves the detail page and the sheet intact')` — launch `withoutBrokerCredentials` with no cached calendar; detail page renders basis, ledger and timeline; sheet block reads n/a; main-process log holds exactly one IVR-freshness WARN for the read
    - AC-13: The wheel covered-call roll sheet is unchanged → `it('the wheel covered-call roll sheet is unchanged')` — CC_OPEN wheel on an underlying with a 62 series; Roll CC sheet visible; `pmcc-roll-ivr-context` has count 0
  - `e2e/pmcc-short-call-roll.spec.ts` and the wheel roll-CC spec stay unmodified and must stay green
  - Run `pnpm rebuild:electron`, then `pnpm test:e2e -- e2e/pmcc-roll-ivr-context.spec.ts` — all new tests must fail (the AC-3 test reports skipped; AC-13 is a regression guard and may pass immediately)
- [ ] **[Green]** Make e2e tests pass _(depends on: E2E Red ✓)_
  - No production code beyond areas 1–7; only the spec and any `e2e/pmcc-roll-helpers.ts` helper
  - Run `pnpm test:e2e` — all tests must pass (AC-3 remains `it.skip`), including `pmcc-short-call-roll.spec.ts` and the wheel roll-CC spec
  - Run `pnpm rebuild:node` before returning to `pnpm test`
- [ ] **[Refactor]** `/refactor` e2e tests _(depends on: E2E Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Consider: keep offsets in one fixture block at the top of the spec, with comments mapping each offset to the story's literal date (these become literals when US-128 pins the e2e clock)

---

## Completion Checklist

- [ ] All Red tasks complete (tests written and failing for right reason)
- [ ] Core-engine areas have property tests, or a stated "no property" reason (no `src/main/core/` change; area 4 states its "no property" reason)
- [ ] All Green tasks complete (all tests passing)
- [ ] All Refactor tasks complete (lint + typecheck clean)
- [ ] E2E tests cover every AC (AC-3 written as `it.skip` until US-112; covered meanwhile by the shared-rules unit tests)
- [ ] Withheld statuses ship as `Stale · —` / `Expired · —` / `Predates earnings · —` (canonical; US-112 follows)
- [ ] `pnpm test && pnpm lint && pnpm typecheck` — all clean
