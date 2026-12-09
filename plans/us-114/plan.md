---
story: us-114
kind: feature
parent: null
topics: [ipc-handlers, market-data, position-detail, pmcc]
status: planned
---

# Implementation Plan: US-114 — Surface IVR context inside the PMCC short-call roll sheet

## Summary

The Roll Short Call sheet (US-104) gains a read-only **IV context** section between "Current
short call" and "Replacement short call". It shows the underlying's IV rank through the existing
`IvrCell`, the zone word, and one status-plus-sentence read from a new `SHORT_CALL_CONTEXT`
registry. The earnings qualifier is re-judged live against the replacement expiration as the
trader types it. `positions:get` gains `ivr` (the US-121 `IvRankPair`) and `nextEarnings`, both
read from the store only. When done, every story scenario passes except the card-parity
half that waits on US-112, and the Net preview, label, warning, rejection and recorded roll are
identical for every reading.

## Supporting Documents

- **User Story & Acceptance Criteria:** Linear [OPT-22 — US-114](https://linear.app/optionswheel/issue/OPT-22)
- **Research & Design Decisions:** `plans/us-114/research.md` (read the "story vs code" table first: US-112 never shipped, and US-121 reshaped the IVR read)
- **Data Model & Selection Logic:** `plans/us-114/data-model.md`
- **API Contract:** `plans/us-114/contracts/positions-get.md`
- **Quickstart & Verification:** `plans/us-114/quickstart.md`
- **Mockup:** `mockups/epic-09-pmcc-position-detail.mdx`: `IvrRollContext`, `shortCallContext`, presets `rs-entry`, `ivr-*`
- **Spec:** `docs/spec/features/us-104-roll-pmcc-short-call.md`, `docs/spec/features/us-121-iv-rank-from-own-iv-history.md`,
  ADRs `iv-rank-absence-reason-in-memory-run-state.md`, `earnings-invalidates-ivr-before-expiry.md`, `eastern-civil-dates.md`

## Prerequisites

All shipped: US-104 (`RollPmccShortCallSheet` / `RollPmccShortCallForm`, `positions:roll-pmcc-short`),
US-121 (`readIvRankLookup`, `IvRankPair`, `IvRunState`, `IvrCell` taking `ivr`), US-98
(`ivr-tooltip.ts`: `TIER_TITLE`, `tradingDaysLabel`, `isUsableIvrState`), US-100
(`ivr:snapshot-updated` push, `useIvrSnapshotUpdates`), US-116 (`readTradingCalendar`), US-56/70/108
(`earnings_date` store, `readStoredNextEarnings`, the card's ⚑). **US-112 is not implemented.**
This story creates `lib/ivr-context.ts` (short-call half) per the story's whichever-ships-first rule.

## Implementation Areas

### 1. Store-only last-print read

**Files to create or modify:**

- `src/main/services/earnings-dates.ts`: add the `readStoredLastEarnings` export
- `src/main/services/earnings-dates.test.ts`: new cases

**Red — tests to write** (`earnings-dates.test.ts`, `describe('readStoredLastEarnings')`, clock pinned with a literal `now`):

- A row with `last_earnings '2026-10-22'` and a future `next_earnings '2026-12-02'` maps the ticker to `'2026-10-22'` (now 2026-11-06T15:00Z).
- A row whose `next_earnings '2026-11-04'` is already before Eastern today and whose `last_earnings '2026-08-01'` maps to `'2026-11-04'` (a passed next print counts as the last).
- Boundary: `next_earnings` equal to Eastern today (`'2026-11-06'`) is **not** treated as passed. It maps to `last_earnings`.
- A row with both null maps to `null`. A ticker with no row is absent from the map (`has` is false).
- Never fetches: an injected fetcher spy is not called. Call only `readStoredLastEarnings` and assert the spy has zero calls.
- A read failure (drop the table) returns an empty map, and `logger.warn` is called once with `'earnings_date_read_failed'`.

**Green — implementation:**

- `readStoredLastEarnings(db, tickers: readonly string[], now: Date): Map<string, string | null>`, built from the private `readRows(db, [...new Set(tickers)])` and `storedLastPrint(row, now)`, the same shape as `readStoredNextEarnings` (data-model §3).

**Refactor — cleanup to consider:**

- `readStoredNextEarnings` and `readStoredLastEarnings` share the dedupe-and-`readRows` prologue. Fold it into one private helper only if both read more clearly.

**Acceptance criteria covered:** prerequisite for "Only a usable reading gets a context sentence" (the `observed before the last earnings print` row).

### 2. `positions:get` service joins the IVR pair and the next earnings date

**Files to create or modify:**

- `src/main/schemas.ts`: `PositionDetailResult` gains `ivr: IvRankPair` and `nextEarnings: string | null` (type-import `IvRankPair` from `./services/iv-rank-lookup`)
- `src/main/services/get-position.ts`: `getPositionDetail(db, positionId, { valuationDate, now, runState })`
- `src/main/services/get-position.test.ts`: new cases

**Red — tests to write** (`get-position.test.ts`, `describe('getPositionDetail — IV context')`, real in-memory DB via the existing test utils, `now = new Date('2026-11-06T21:00:00Z')`, trading sessions seeded through the `test-utils` calendar helper):

- XYZ with an IV30 series whose anchor is the previous session's close and whose rank is 62 → `ivr` equals `{ ivRank: expect.objectContaining({ value: '62', state: 'fresh', ageTradingDays: 1 }), ivRankAbsence: null }`.
- XYZ with no IV30 rows and an empty run state → `ivr` equals `{ ivRank: null, ivRankAbsence: { reason: 'not_collected' } }`.
- The run state marks XYZ pending and there are no rows → `ivRankAbsence: { reason: 'pending' }` (proves the shared `runState` is the one read).
- The earnings row has `last_earnings` after the reading's session day → `ivr.ivRank.state === 'predates_earnings'` (proves `readStoredLastEarnings` is wired in).
- The earnings row has `next_earnings '2026-12-02'` → `nextEarnings === '2026-12-02'`. No row → `null`. A `next_earnings` before Eastern today → `null`.
- No `trading_session` rows (calendar never fetched) and a stored reading → the result has `ivr.ivRank === null`, every non-IVR field `toEqual`s the same position read without IVR rows, and `logger.warn` is called with the message `'Trading calendar has never been fetched; IVR freshness is unavailable'`.
- A wheel position also carries `ivr` and `nextEarnings` (the fields are strategy-agnostic).
- The existing `pmccTimeline` and ledger assertions in this file pass unchanged (regression).

**Green — implementation:**

- `PositionDetailOptions` plain type in `get-position.ts` (data-model §2).
- After the timeline fold: `readTradingCalendar(db, now)` → `readStoredLastEarnings(db, [ticker], now)` → `lookupOf(readIvRankLookup(db, [ticker], { now, calendar, lastEarnings, runState }), ticker)`; `nextEarnings = readStoredNextEarnings(db, [ticker], now).get(ticker) ?? null`.
- DEBUG `position_ivr_joined` and `position_next_earnings_store_read` (contract § Logging). No outer `try/catch` (research ADR "No outer catch").

**Refactor — cleanup to consider:**

- Keep the IVR join in one small private function (`readDetailIvContext(db, ticker, now, runState)`) so `getPositionDetail` reads as fold + join.
- Check for duplication and naming consistency with `readIvRanks` in `screener-shared.ts`. If the calendar-plus-lastEarnings assembly is now identical in three places, extract one helper in `iv-rank-lookup.ts`.

**Acceptance criteria covered:** data for every scenario; "A failed IV-rank read leaves the detail page and the sheet intact" (service half); "No reading collected reads n/a" (service half).

### 3. Handler and app wiring pass the clock and the shared run state

**Files to create or modify:**

- `src/main/ipc/positions.ts`: `registerPositionsHandlers` deps gain `runState?: IvRunState` (default `createIvRunState()`). `positions:get` passes `{ valuationDate: etDateOf(now), now, runState }` from one `getCurrentDate()` read.
- `src/main/index.ts`: pass the existing `ivRunState` to `registerPositionsHandlers`.
- `src/main/ipc/positions.test.ts`: new cases

**Red — tests to write** (`positions.test.ts`, existing `positions:get` block):

- With `getCurrentDate` pinned to `2026-11-06T21:00:00Z` and a stored 62 reading, `positions:get` returns `ok: true` with `ivr.ivRank.value === '62'` and `nextEarnings` from the store.
- With an injected `runState` that marks XYZ `no_market_data`, the envelope's `ivr.ivRankAbsence` equals `{ reason: 'no_market_data' }`.
- The existing envelope tests (`not_found`, `internal_error`, invalid id) still pass unchanged.

**Green — implementation:**

- Thread `runState` through the deps object. The handler stays a Zod parse plus one service call inside `handleIpcCall`.

**Refactor — cleanup to consider:**

- `easternToday()` and the new `now` should come from one `getCurrentDate()` call per request. Make sure a midnight-straddling request cannot pair the two.

**Acceptance criteria covered:** wiring for all scenarios.

### 4. Pure renderer registry `lib/ivr-context.ts`

**Files to create or modify:**

- `src/renderer/src/lib/ivr-context.ts` (new)
- `src/renderer/src/lib/ivr-context.test.ts` (new)

**Red — tests to write** (`ivr-context.test.ts`, inputs as literal `IvRankPair` fixtures from data-model §8):

- `ivrZone`: `'29.9'` → thin, `'30'` → fair, `'60'` → fair, `'60.1'` → rich, `'22'` → thin, `'45'` → fair, `'62'` → rich.
- `shortCallContext` with `hasShortCall: true`, one `it.each` row per registry row 1, 2, 4 and 6: asserts `{ kind: 'read', zone, status, tone, text }` with the literal story copy (62 → RICH/green/"premium is rich — a roll up-and-out collects more than usual", 22 → THIN/gold, 45 → FAIR/neutral, 62 + `earningsBeforeShortExpiry` + `nextEarnings '2026-12-02'` → `RICH · EVENT-DRIVEN`/gold/"IV re-prices after the 2026-12-02 print — don't anchor on it").
- Rows 3 and 5 with `hasShortCall: false` → their literal sentences (the registry is complete for US-112).
- Order: a thin reading with `earningsBeforeShortExpiry: true` reads THIN (row 1 needs rich).
- Withheld, in precedence order: absence (any reason) → `{ kind: 'withheld', title: 'n/a', status: 'n/a', tone: 'muted', text: 'no IV rank collected' }`. Stale 5d → `Stale · —` / "5 trading days old — collect a fresh reading before acting on it". Expired 12d → `Expired · —` / "last reading 12 trading days ago — collection has been failing". `predates_earnings` → `Predates earnings · —` / "observed before the last print — IV has re-priced since". Fresh with `value: null` → `n/a` / "rank withheld — flat 52-week window".
- Aging (2d) 62 → `RICH`/green, which shows aging is usable.
- `earningsInsideWindow`: `('2026-12-02','2026-11-27')` false, `('2026-12-02','2026-12-02')` true (inclusive), `('2026-12-02','2026-12-18')` true, `(null,'2026-12-18')` false, `('2026-12-02','')` false, `('2026-12-02','2026-12')` false.
- `CONTEXT_TONE_CLASS` maps green/gold/neutral/muted to `text-wb-green` / `text-wb-gold` / `text-wb-text-secondary` / `text-wb-text-muted`.
- No property file: the module is a renderer lookup table, not a `src/main/core/` engine. The zone edges and the inclusive window are covered by boundary examples.

**Green — implementation:**

- The module as data-model §5: `IvrZone`, `ContextTone`, `CONTEXT_TONE_CLASS` (`as const satisfies Record<ContextTone, string>`), `ContextReading` discriminated union on `kind`, the ordered `SHORT_CALL_CONTEXT` array resolved with `find`, a withheld-reading resolver ahead of it, `earningsInsideWindow` using `isIsoDay` from `../../../main/core/trading-calendar`. Reuse `TIER_TITLE`, `tradingDaysLabel` and `isUsableIvrState` from `lib/ivr-tooltip.ts`. Decimal comparisons through `decimal.js`.

**Refactor — cleanup to consider:**

- Check that no tone class string is duplicated elsewhere for this purpose. `RecordPmccAssignmentResultCard`'s `TONE_CLASS` is a different vocabulary, so leave it.

**Acceptance criteria covered:** "The context reads the zone for the leg being rolled", "Entering a replacement expiration re-judges the qualifier…" (window rule), "Only a usable reading gets a context sentence", "No reading collected reads n/a…" (context half), "The card and the sheet say the same thing" (single-registry half).

### 5. `IvrRollContext` component

**Files to create or modify:**

- `src/renderer/src/components/pmcc/IvrRollContext.tsx` (new)
- `src/renderer/src/components/pmcc/IvrRollContext.test.tsx` (new)

**Red — tests to write** (`IvrRollContext.test.tsx`, React Testing Library, query by role/text):

- Rich fresh 62, no earnings, replacement `''`: the region headed "IV context" shows "IVR", the `IvrCell` value "62", the face word "rich" with class `text-wb-green`, the status "RICH" with `text-wb-green`, and the literal sentence. `data-status="RICH"`, `data-tone="green"`.
- Judged-against selection: `nextEarnings '2026-12-02'`, current `'2026-11-20'`. Replacement `''` → RICH. Replacement `'2026-11-27'` → RICH. Replacement `'2026-12-02'` → `RICH · EVENT-DRIVEN` and the face word "rich" in `text-wb-gold`. Replacement `'2026-12-1'` (partial) → falls back to the current expiration → RICH.
- Current-window qualifier: current `'2026-11-20'`, `nextEarnings '2026-11-18'`, replacement `''` → `RICH · EVENT-DRIVEN`, sentence names 2026-11-18.
- Stale 5d: the cell reads "62 · 5d", the face reads "Stale" muted, the status reads "Stale · —", and the tone is muted. Expired: the cell reads "exp". Predates: the cell reads "62" muted.
- Absent (`not_collected`): the cell reads "n/a" with title "No IV rank collected", and the context reads "n/a" / "no IV rank collected". Positive control: the "IV context" heading is present.
- `value: null`: the context reads "rank withheld — flat 52-week window".

**Green — implementation:**

- `IvrRollContext({ ivr, nextEarnings, currentExpiration, replacementExpiration })` per data-model §6: `SectionCard header="IV context"`, a two-column grid as the mockup's `IvrRollContext` (without its annotation caption), `IvrCell` reused as is, tone classes from `CONTEXT_TONE_CLASS`, data attributes `data-testid="pmcc-roll-ivr-context"`, `data-status`, `data-tone`, `data-ivr-state`.

**Refactor — cleanup to consider:**

- Keep the judged-against choice in the component (one line) unless the form needs it too. Make sure no PMCC-only prop crept in (US-89 must be able to mount it).

**Acceptance criteria covered:** "The roll sheet shows the underlying's IV rank as decision context", "Only a usable reading gets a context sentence", "No reading collected reads n/a…", "A print inside the current short call's window qualifies the reading before any input".

### 6. Mount the section in the Roll Short Call sheet

**Files to create or modify:**

- `src/renderer/src/components/RollPmccShortCallForm.tsx`: new props `ivr`, `nextEarnings`; render `<IvrRollContext … replacementExpiration={newExpiration} />` between the "Current short call" `SectionCard` and `RollPmccShortCallFields`
- `src/renderer/src/components/RollPmccShortCallSheet.tsx`: accept and pass through `ivr`, `nextEarnings`
- `src/renderer/src/pages/PositionDetailPage.tsx`: pass `data.ivr` and `data.nextEarnings` to the sheet
- `RollPmccShortCallForm.test.tsx`, `RollPmccShortCallSheet.test.tsx`, `PositionDetailPage.test.tsx`: new cases plus fixture updates (`PositionDetail` fixtures gain `ivr` and `nextEarnings`)

**Red — tests to write:**

- `RollPmccShortCallForm.test.tsx`: the section order is Coverage → Current short call → IV context → Replacement short call (assert by heading order).
- `RollPmccShortCallForm.test.tsx`: typing `2026-12-02` into the replacement expiration with `nextEarnings '2026-12-02'` flips the section to `RICH · EVENT-DRIVEN` without a submit.
- `RollPmccShortCallForm.test.tsx`, `it.each` over four readings (62 fresh, 22 fresh, 62 stale 5d, absent). With cost to close 3.00, replacement $112.00 · 2026-12-18 at 2.40 and today `2026-11-06`, the Net section text reads "Net Debit: $0.60 per share ($60.00 total)", the label reads "Roll Up & Out: $108 to $112 strike, Nov to Dec expiration", and "Confirm roll" is enabled. The strings are identical across the four readings.
- `RollPmccShortCallForm.test.tsx`: reading 22, replacement $98.00 · 2026-12-18 at 2.50, cost 3.00 → the US-104 shortfall warning (`pmcc-roll-warning`) shows with US-104's literal text, and confirm is enabled. Reading 62, replacement expiration `2027-09-17` → US-102's rejection message shows, and confirm is disabled.
- `RollPmccShortCallSheet.test.tsx`: the submitted payload (mocked `window.api`) for the 62-reading case equals the payload for the absent case. IV rank never reaches the payload.
- `PositionDetailPage.test.tsx`: opening Roll Short Call on a PMCC detail whose `ivr` is 62 renders the "IV context" section. A wheel CC_OPEN detail opening Roll CC renders no "IV context" heading (positive control: the Roll CC sheet heading is present).

**Green — implementation:**

- Thread the two props. `newExpiration` is already in the form's `useWatch` tuple. Nothing in the schema, `valid`, preview, label, warning or payload changes.

**Refactor — cleanup to consider:**

- Check for duplication and naming consistency (`ivr` everywhere, not `ivRank`/`ivrPair`).

**Acceptance criteria covered:** "The roll sheet shows the underlying's IV rank as decision context" (placement), "Entering a replacement expiration re-judges the qualifier…", "The context never alters the net preview, the label or the confirm state", "A thin reading does not block a debit roll, and a rich reading does not soften a rejection", "The wheel covered-call roll sheet is unchanged".

### 7. Refresh the open sheet when a reading lands

**Files to create or modify:**

- `src/renderer/src/hooks/useIvrSnapshotUpdates.ts`: also invalidate `positionQueryKeys.all`
- `src/renderer/src/pages/PositionDetailPage.tsx`: call `useIvrSnapshotUpdates()`
- `useIvrSnapshotUpdates.test.ts`, `PositionDetailPage.test.tsx`

**Red — tests to write:**

- `useIvrSnapshotUpdates.test.ts`: firing the mocked `window.api.ivr.onSnapshotUpdated` callback invalidates `['positions']`, in addition to the three existing keys. Assert the observable: a seeded `['positions', 'p1']` query is marked stale and refetched (`queryClient.getQueryState(...).isInvalidated`).
- `PositionDetailPage.test.tsx`: with the sheet open, the cost to close typed as `3.00`, and `getPosition` first resolving `ivr` absent then 62, firing the snapshot callback updates the section to "62" and the cost-to-close input still reads `3.00`.

**Green — implementation:**

- One more `invalidateQueries({ queryKey: positionQueryKeys.all })` in the hook. Mount the hook on the detail page.

**Refactor — cleanup to consider:**

- Update the hook's doc comment (US-114: the detail page is a consumer).

**Acceptance criteria covered:** "A reading that lands while the sheet is open refreshes the block".

### 8. E2e Tests

**Files to create or modify:**

- `e2e/pmcc-roll-ivr-context.spec.ts` (new): launch via `buildIvrLaunchEnv` (`ivSeries: { XYZ: seriesForRank(62, { endingSessionsAgo: 1 }) }`, default fake now), seed XYZ PMCC with `_test:pmcc-seed-position` (LEAPS $80, short $108 sold at $1.80, short expiring 14 calendar days after `BASE_DAY`), open the detail page and **Roll Short Call →** with the `pmcc-roll-helpers.ts` locators. The earnings scenarios set `WHEELBASE_MOCK_EARNINGS` and fill the store the way `pmcc-position-card.spec.ts` does. Dates are offsets from `BASE_DAY` (research ADR). Each test asserts a value a fallback cannot satisfy.
- `e2e/pmcc-short-call-roll.spec.ts` and the wheel roll-CC spec: unchanged, and must stay green.

**Red — tests to write (one per AC, names mirror the scenario):**

- `it('the roll sheet shows the underlying\'s IV rank as decision context')`: the section is between "Current short call" and "Replacement short call", `ivr-cell` reads 62 with `data-ivr-state="fresh"`, the face word "rich" has class `text-wb-green`, `data-status="RICH"`, the literal sentence, and no LEAPS context text.
- `it('the context reads the zone for the leg being rolled')`: loops 62/45/22 through `setIvSeries` plus `recomputeIvHistory` and reopens the sheet, asserting word, status, tone class and sentence per row.
- `it.skip('the card and the sheet say the same thing')`: enabled by US-112. The body asserts the card's `pmcc-ivr-context-short` and the sheet's `pmcc-roll-ivr-context` share status, tone and sentence at reading 22.
- `it('before a replacement expiration is entered, the qualifier follows the current short call\'s window')`: earnings 12 days after the current expiry, so the sheet reads plain `RICH` green, and the dashboard XYZ card has no ⚑ glyph.
- `it('entering a replacement expiration re-judges the qualifier against the new window')`: with one fixture, a replacement 5 days before the print reads `RICH`, on the print reads `RICH · EVENT-DRIVEN` gold, and 16 days after reads `RICH · EVENT-DRIVEN`.
- `it('a print inside the current short call\'s window qualifies the reading before any input')`: earnings 2 days before the current expiry. The card shows ⚑. The sheet opens with the face word gold and `RICH · EVENT-DRIVEN`, naming that date.
- `it('the context never alters the net preview, the label or the confirm state')`: over readings 62 fresh, 22 fresh, 62 stale (5 sessions), none. With cost 3.00 and replacement $112 at 2.40 expiring 42 days out, the Net text, label, "42 DTE" and an enabled confirm are identical. Confirming once (62 fresh) records a ROLL_FROM / ROLL_TO pair whose legs carry no IV field.
- `it('a thin reading does not block a debit roll, and a rich reading does not soften a rejection')`: at 22, a $98 replacement shows the US-104 warning and confirm stays enabled. At 62, a replacement expiring on the LEAPS expiration shows the US-102 message and confirm is disabled.
- `it('only a usable reading gets a context sentence')`: aging (2 sessions) → "62 · 2d" and RICH green. Stale (5) → "62 · 5d", `Stale · —` and its sentence. Expired (12) → "exp", `Expired · —`. Predates earnings (stored last print after the reading's session) → "62" muted, `Predates earnings · —`.
- `it('no reading collected reads n/a and the rest of the sheet is US-104\'s')`: no IV series for XYZ. The cell reads "n/a" with title "No IV rank collected", the context reads n/a / "no IV rank collected", and the Current short call, Coverage and Net sections render with US-104's figures.
- `it('a reading that lands while the sheet is open refreshes the block')`: start with no series, type cost 3.00, then `setIvSeries` 62 and `collectIvrNow`. The block reads 62 without reopening, and the input still reads 3.00.
- `it('a failed IV-rank read leaves the detail page and the sheet intact')`: launch `withoutBrokerCredentials` with no cached calendar. The detail page renders its basis, ledger and timeline, the sheet's block reads n/a, and the main-process log holds exactly one IVR-freshness WARN for the read.
- `it('the wheel covered-call roll sheet is unchanged')`: a CC_OPEN wheel on an underlying with a 62 series. The Roll CC sheet is visible and `pmcc-roll-ivr-context` has count 0.

**Green — implementation:**

- The spec file, plus any helper added to `e2e/pmcc-roll-helpers.ts` (`ivrContext(page)` locator). No production code beyond areas 1–7.

**Refactor — cleanup to consider:**

- Keep offsets in one fixture block at the top of the spec with comments mapping each offset to the story's literal date. These become literals when US-128 pins the e2e clock.

**Acceptance criteria covered:** every scenario in OPT-22. The card-parity scenario is written but skipped until US-112 (see research.md § Open Questions).

## AC Audit

| #   | Scenario (OPT-22)                                                                                 | E2e test                                                                     |
| --- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| 1   | The roll sheet shows the underlying's IV rank as decision context                                 | ✓                                                                            |
| 2   | The context reads the zone for the leg being rolled (outline)                                     | ✓                                                                            |
| 3   | The card and the sheet say the same thing                                                         | ✓ written, `it.skip` until US-112. Registry parity is unit-tested in area 4. |
| 4   | Before a replacement expiration is entered, the qualifier follows the current short call's window | ✓                                                                            |
| 5   | Entering a replacement expiration re-judges the qualifier against the new window (outline)        | ✓                                                                            |
| 6   | A print inside the current short call's window qualifies the reading before any input             | ✓                                                                            |
| 7   | The context never alters the net preview, the label or the confirm state (outline)                | ✓                                                                            |
| 8   | A thin reading does not block a debit roll, and a rich reading does not soften a rejection        | ✓                                                                            |
| 9   | Only a usable reading gets a context sentence (outline)                                           | ✓                                                                            |
| 10  | No reading collected reads n/a and the rest of the sheet is US-104's                              | ✓                                                                            |
| 11  | A reading that lands while the sheet is open refreshes the block                                  | ✓                                                                            |
| 12  | A failed IV-rank read leaves the detail page and the sheet intact                                 | ✓                                                                            |
| 13  | The wheel covered-call roll sheet is unchanged                                                    | ✓                                                                            |
