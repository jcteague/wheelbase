---
story: us-112
kind: feature
parent: null
topics: [ipc-handlers, market-data, position-card, pmcc]
status: planned
---

# Implementation Plan: US-112 — IV rank on the PMCC position card, read for the short call and the LEAPS

## Summary

Every `positions:list` item gains `ivr`, the US-121 `IvRankPair`, read from the store only through
one new shared helper (`readStoredIvRankPairs`) that the detail read moves onto too. The PMCC card
header gains an IVR cell between the glyphs and the price: `IvrCell` (numeral, ring, tooltip) plus
the zone word in the short-call reading's tone. Tier 2 gains a row of two cells after Entry net
debit, **Short-call IV context** and **LEAPS IV context**, read from the registry US-114 shipped in
`lib/ivr-context.ts`, to which this story adds the LEAPS half. The Detail bar label gains ` · IV`,
and the dashboard refreshes when a reading lands. US-114's skipped "card and sheet say the same
thing" test is enabled. When done, every OPT-20 scenario passes, the wheel card is unchanged, and
no non-IVR figure on any card changes with the reading.

## Supporting Documents

- **User Story & Acceptance Criteria:** Linear [OPT-20 — US-112](https://linear.app/optionswheel/issue/OPT-20)
- **Research & Design Decisions:** `plans/us-112/research.md` (read the "story vs code" table first: the story's Technical Notes predate US-121, US-114 and US-128; two product calls with defaults)
- **Data Model & Selection Logic:** `plans/us-112/data-model.md` (§ 11 holds every test literal)
- **API Contract:** `plans/us-112/contracts/positions-list.md`
- **Quickstart & Verification:** `plans/us-112/quickstart.md`
- **Mockup:** `mockups/us-112-pmcc-card-ivr-context.mdx` (15 presets; inline styles are viewer-only)
- **Spec:** `docs/spec/features/us-121-iv-rank-from-own-iv-history.md`, `docs/spec/features/us-107-pmcc-leaps-roll-window-alert.md` (◆),
  `docs/spec/features/us-118-pmcc-detail-cockpit.md`; ADRs `iv-rank-absence-reason-in-memory-run-state.md`,
  `earnings-invalidates-ivr-before-expiry.md`, `eastern-civil-dates.md`,
  `usable-ivr-only-reaches-the-engine.md`
- **Previous plan:** `plans/us-114/` (the registry, the `ivr` field on `positions:get`, the e2e harness this plan reuses)

## Prerequisites

All shipped: US-108 (the PMCC card, `pmcc-card-display.ts`, `Tier2Panel`, `DetailBar`, ◆ and ⚑),
US-121 (`readIvRankLookup`, `IvRankPair`, `IvRunState`, `IvrCell` taking `ivr`), US-114
(`lib/ivr-context.ts` short half, `readStoredLastEarnings`, `ivr` on `positions:get`,
`useIvrSnapshotUpdates` invalidating `['positions']`, `runState` in `registerPositionsHandlers`),
US-116 (`readTradingCalendar`), US-98 (`ivr-tooltip.ts`), US-128 (one clock, pinned e2e time).

Product calls 1 and 2 in research.md have defaults; the areas below follow them. If John picks the
alternative for call 1, only area 6's `earningsBeforeShortExpiry` line and its tests change.

## Implementation Areas

### 1. Shared stored IV-rank read

**Files to create or modify:**

- `src/main/services/stored-iv-ranks.ts` (new): `readStoredIvRankPairs`
- `src/main/services/stored-iv-ranks.test.ts` (new)
- `src/main/services/get-position.ts`: `readIvContext` calls the new helper

**Red — tests to write** (`stored-iv-ranks.test.ts`, real in-memory DB via `makeTestDb`, `now = TEST_NOW`, trading sessions seeded through the `test-utils` calendar helper):

- Two tickers, XYZ with a rank-62 series anchored at the previous session and MSFT with a rank-22 series → the map holds `XYZ` with `ivRank.value === '62'`, `state: 'fresh'`, `ageTradingDays: 1`, and `MSFT` with `'22'`.
- `['xyz', 'XYZ']` → one entry under `XYZ` (case and duplicates folded).
- A ticker with no rows and an empty run state → `lookupOf(map, 'ABC')` is `{ ivRank: null, ivRankAbsence: { reason: 'not_collected' } }`; with the run state marking ABC pending → `{ reason: 'pending' }`.
- An `earnings_date` row whose `last_earnings` is after the reading's session → `state: 'predates_earnings'` (proves `readStoredLastEarnings` is wired in).
- No `trading_session` rows and three tickers with stored readings → every pair has `ivRank: null`, and `logger.warn` was called exactly **once** with `'Trading calendar has never been fetched; IVR freshness is unavailable'` (one calendar read per call, not per ticker).
- Never fetches: injected provider spies (calendar, earnings) have zero calls.
- `get-position.test.ts`: the existing US-114 IV-context cases pass unchanged (regression for the refactor).

**Green — implementation:**

- `readStoredIvRankPairs(db, tickers, { now, runState })` per data-model § 2. No `try/catch`.
- `readIvContext` → `lookupOf(readStoredIvRankPairs(db, [ticker], { now, runState }), ticker)`, DEBUG lines unchanged.

**Refactor — cleanup to consider:**

- `screener-shared.ts`'s `readIvRanks` assembles a similar trio from inputs the screener already fetched. Leave it unless it reads from the store the same way; note the decision in the phase results.

**Acceptance criteria covered:** "A failed IV-rank read leaves the dashboard intact" (one warning, service half); data for every scenario.

### 2. Every list item carries the pair

**Files to create or modify:**

- `src/main/schemas.ts`: `PositionListItemBase.ivr: IvRankPair`
- `src/main/services/list-positions.ts`: `ListReadClock`; `listPositions(db, clock)`; `readPmccListItem(db, id, clock)`; private `toListItems(db, rows, clock)` and `toListItemBase(row, { nextEarnings, ivr })`
- `src/main/test-utils.ts`: `TEST_IVR_READ`
- `src/main/services/list-positions.test.ts`, `list-positions.zones.test.ts`, `snapshot-order-pmcc.test.ts`: new cases and the mechanical clock change

**Red — tests to write** (`list-positions.test.ts`, `describe('listPositions — IV rank')`, `now = TEST_NOW`):

- An XYZ PMCC and an MSFT covered call, both underlyings with a rank-62 series → both items' `ivr.ivRank.value` is `'62'`, `state: 'fresh'`.
- Two XYZ positions and one MSFT → `readIvRankLookup` sees two distinct tickers (spy on the lookup module or assert the DEBUG `list_positions_ivr_joined` carries `tickers: ['MSFT', 'XYZ']` in either order, `readings: 2`).
- A closed PMCC carries `ivr` too (the field is status-agnostic).
- No series for XYZ → `ivr` equals `{ ivRank: null, ivRankAbsence: { reason: 'not_collected' } }`; an injected `runState` marking XYZ `no_market_data` → that reason.
- No `trading_session` rows → the list returns every item with every non-IVR field `toEqual` to the same read with a cached calendar, every `ivr.ivRank` is `null`, and `logger.warn` was called once with the calendar message across three tickers.
- `readPmccListItem(db, id, TEST_IVR_READ)` `toEqual`s the matching `listPositions` item, `ivr` included.
- Every existing case in these files passes after the mechanical change (`{ today: X }` → `{ now, runState }` built from `TEST_IVR_READ`, or a pinned `now` whose Eastern day is X).

**Green — implementation:**

- Data-model §§ 1, 3. One `readStoredIvRankPairs` call per `toListItems`; `lookupOf` per row.

**Refactor — cleanup to consider:**

- `toListItems` now joins three store reads per call (summaries, next earnings, IVR). If it reads as a list, fold the two earnings-store reads into one `tickers` pass.

**Acceptance criteria covered:** "Every position list item carries the underlying's IV rank; wheel cards are unchanged" (payload half); "A failed IV-rank read leaves the dashboard intact" (service half).

### 3. The new-PMCC row and the handler wiring

**Files to create or modify:**

- `src/main/services/create-pmcc-position.ts`: `PmccCreateClock`; collect before reading the row
- `src/main/ipc/positions.ts`: `positions:list` and `positions:create-pmcc` pass `{ now, runState }` from one `getCurrentDate()` read
- `src/main/services/create-pmcc-position.test.ts` and the other test files that call `createPmccPosition` (mechanical: spread `TEST_IVR_READ` into the clock)
- `src/main/ipc/positions.test.ts`: new cases

**Red — tests to write:**

- `create-pmcc-position.test.ts`: with an `ivrOnDemand` whose `collect` marks the shared `runState` pending synchronously (the real `createIvrOnDemand` over fakes, as `watchlist` tests do) and no stored series, the returned `listItem.ivr` is `{ ivRank: null, ivRankAbsence: { reason: 'pending' } }`.
- Same, with a stored rank-62 series for the ticker → `listItem.ivr.ivRank.value === '62'`.
- Without `ivrOnDemand` → `listItem.ivr.ivRankAbsence.reason === 'not_collected'`.
- `positions.test.ts`: `positions:list returns the service result unwrapped` still passes; with `getCurrentDate` pinned and an injected `runState` marking XYZ `failed`, the XYZ item's `ivr.ivRankAbsence` is `{ reason: 'failed' }`; `positions:create-pmcc` returns `listItem.ivr`.

**Green — implementation:**

- Data-model §§ 4, 5. Move `void ivrOnDemand?.collect(ticker)` above `readPmccListItem`. The handler builds `{ today: etDateOf(now), now, runState }` from one `now`.

**Refactor — cleanup to consider:**

- `easternToday()` in the handler is now used by fewer paths; keep it only if other handlers still need a bare day.

**Acceptance criteria covered:** wiring for every scenario; Product call 2.

### 4. Renderer list rows carry the pair

**Files to create or modify:**

- `src/renderer/src/lib/position-list-items.ts`: `toWheelListItem` sets `ivr: NOT_COLLECTED_PAIR`
- `src/renderer/src/lib/position-list-items.test.ts`
- `src/renderer/src/test-fixtures/wheel-cards.ts` and every renderer test that builds a `PositionListItem` literal (`nextEarnings: null` marks them): add `ivr`, using `NO_IVR` / `ivrReading(...)` from `test-fixtures/ivr-pairs.ts`

**Red — tests to write:**

- `position-list-items.test.ts`: `toWheelListItem(res, '2026-11-06').ivr` equals `{ ivRank: null, ivRankAbsence: { reason: 'not_collected' } }`.

**Green — implementation:**

- Data-model § 9. Fixtures: XYZ PMCC fixtures default to `ivrReading({ value: '62', state: 'fresh', ageTradingDays: 1 })` only where a card test needs a reading; everything else `NO_IVR`.

**Refactor — cleanup to consider:**

- If several fixture files build the same base item, give `wheel-cards.ts` one `listItemBase()` builder and use it.

**Acceptance criteria covered:** prerequisite for every renderer area (`pnpm typecheck` is green again after this area).

### 5. The LEAPS half of `lib/ivr-context.ts`

**Files to create or modify:**

- `src/renderer/src/lib/ivr-context.ts`: `LeapsContextInput`, `LEAPS_CONTEXT`, `leapsContext`, `IvrFaceWord`, `ivrFaceWord`, private `withheldReading`, generic `RegistryRow<I>`
- `src/renderer/src/lib/ivr-context.test.ts`: new cases

**Red — tests to write** (`describe('leapsContext')`, `describe('ivrFaceWord')`; literals from data-model § 11; no property tests, this is a renderer module):

- `leapsContext` at 62 / 45 / 22, out of window → `PRICEY TO ROLL` gold, `FAIR` neutral, `CHEAP TO ROLL` green, each with its literal sentence.
- In window → 62 `PRICEY · WINDOW OPEN` gold "the window beats IV — roll on DTE, not on price"; 22 `ROLL NOW` green "cheap time inside the 60-day window — a roll locks in low IV"; 45 `FAIR` neutral.
- Zone edges through `leapsContext`: 29.9 → CHEAP TO ROLL, 30 → FAIR, 60 → FAIR, 60.1 → PRICEY TO ROLL.
- Opposite tones: for 62 and 22, `leapsContext(...).tone !== shortCallContext(...).tone` and neither is neutral; for 45 both are neutral.
- Withheld parity: for stale 5d, expired 12d, predates, flat window, `not_collected`, `pending` → `leapsContext` and `shortCallContext` return `toEqual` readings (same title, status, text, `tone: 'muted'`); stale text "5 trading days old — collect a fresh reading before acting on it".
- Aging 2d at 62 → `PRICEY TO ROLL` (usable).
- `ivrFaceWord`: RICH read → `{ word: 'rich', tone: 'green' }`; RICH · EVENT-DRIVEN → `{ word: 'rich', tone: 'gold' }`; THIN → `{ word: 'thin', tone: 'gold' }`; stale → `{ word: 'Stale', tone: 'muted' }`; absence → `{ word: 'n/a', tone: 'muted' }`.
- The existing `shortCallContext` cases pass unchanged (regression for the extraction).

**Green — implementation:**

- Data-model § 6. `LEAPS_CONTEXT` is an ordered array resolved with `find`, closed by `LEAPS_FAIR_ROW`. Update the module header comment: the LEAPS half has landed.

**Refactor — cleanup to consider:**

- `readZone` becomes `resolve(rows, fairRow, input)` shared by both registries. Check the result reads as two tables and one resolver, with no if/return chain.

**Acceptance criteria covered:** "The LEAPS context reads the same number the other way", "Zone edges", "The roll window sharpens the LEAPS reading", "Only a usable reading gets a context sentence" (registry halves).

### 6. The card display derives the IVR read

**Files to create or modify:**

- `src/renderer/src/lib/pmcc-card-display.ts`: `PmccIvrDisplay`, `OpenPmccDisplay.ivr`
- `src/renderer/src/lib/pmcc-card-display.test.ts`: new cases

**Red — tests to write** (`describe('derivePmccCardDisplay — IV rank')`, injected `today`, fixtures from data-model § 11):

- Background, 62 fresh, today `2026-11-06` → `ivr.face` `{ word: 'rich', tone: 'green' }`, `ivr.short.status === 'RICH'` with the "roll up-and-out" sentence, `ivr.leaps.status === 'PRICEY TO ROLL'`, and `ivr.pair` is the item's `ivr` by reference.
- today `2027-07-20`, LEAPS `2027-09-17` (59 DTE) → `leaps.status` ROLL NOW at 22, PRICEY · WINDOW OPEN at 62; with the LEAPS at 61 DTE, CHEAP TO ROLL at 22.
- today `2026-11-16`, `nextEarnings '2026-11-18'` → `short.status === 'RICH · EVENT-DRIVEN'`, `face.tone === 'gold'`, `leaps.status === 'PRICEY TO ROLL'`, and `signals.awareness` holds the ⚑ tag (one fixture, both facts). `nextEarnings '2026-11-20'` (on expiry) → still event-driven. `'2026-11-21'` → plain `RICH`, face green.
- LEAPS-only (short expired, none open) at 62 → `short.text === 'premium is rich — sell the next short call into it'`; at 22 → `'premium is thin — wait, or go longer DTE, before selling the next short'`; with `nextEarnings` 2 days out → still plain RICH.
- Two shorts with different expirations → the qualifier is judged against the nearer one.
- Closed and neutral displays have no `ivr` key.
- Every non-IVR field of the open display `toEqual`s the same item with `ivr: NO_IVR` (the reading changes nothing else).

**Green — implementation:**

- Data-model § 7, in `deriveOpen`. Import `isInLeapsRollWindow` from `main/core/alerts` as `pmcc-card.ts` does.

**Refactor — cleanup to consider:**

- Keep the three booleans in one small `ivrInputs(...)` helper so `deriveOpen` reads as before plus one line.

**Acceptance criteria covered:** "Tier 2 shows the two context readings", "The short-call context reads the zone for the income leg", "The roll window sharpens the LEAPS reading", "An event-driven rich reading is qualified", "LEAPS only — the short-call context speaks to the next sale", "A closed PMCC shows no IVR" (derivation halves).

### 7. `IvrFaceCell` and `IvrContextRow`

**Files to create or modify:**

- `src/renderer/src/components/pmcc/IvrFaceCell.tsx` and `IvrFaceCell.test.tsx` (new)
- `src/renderer/src/components/pmcc/IvrContextRow.tsx` and `IvrContextRow.test.tsx` (new)

**Red — tests to write** (Testing Library, readings built with `ivrReading`):

- `IvrFaceCell` open at 62 fresh: eyebrow `IVR`, `ivr-cell` reads `62` with `data-ivr-state="fresh"`, the word `rich` has class `text-wb-green`, `data-zone="rich"`.
- At 22: word `thin` in `text-wb-gold`. Event-driven gold rich: `rich` in `text-wb-gold`.
- Stale 5d: `ivr-cell` reads `62 · 5d`, word `Stale` in `text-wb-text-muted`, `data-zone="withheld"`. Expired: `exp`. Absent: `IvrCell` reads `n/a` with title "No IV rank collected" and **no** second `n/a` word. Pending: `…`.
- `null`: reads `—` in `text-wb-text-muted`, no `ivr-cell`, no ring, `data-zone="none"`.
- `IvrContextRow`: both cells in order, `Short-call IV context` then `LEAPS IV context`, each with `data-status`, `data-tone`, the status in its tone class and the literal sentence. Withheld: `Stale · —` in `text-wb-text-muted` on both.
- Parity with the sheet: for the 22 fixture, `IvrContextRow`'s short cell and `IvrRollContext` (current expiration, no replacement) render the same status, tone and sentence.

**Green — implementation:**

- Data-model § 8. Tailwind `wb-*` tokens only; reuse `IvrCell` unchanged.

**Refactor — cleanup to consider:**

- `IvrRollContext` renders its own face word; switch it to `ivrFaceWord` so the sheet and the card share the rule, if the diff stays small.

**Acceptance criteria covered:** "The card face shows the underlying's IV rank…", "Only a usable reading gets a context sentence", "A PMCC with no IV rank collected reads n/a", "A closed PMCC shows no IVR", "The IVR tooltip is the existing freshness tooltip" (component halves).

### 8. Mount on the PMCC card and extend the Detail bar label

**Files to create or modify:**

- `src/renderer/src/components/position-card/PmccCard.tsx`: `IvrFaceCell` after `SignalTags`; `IvrContextRow` after `Tier2Panel`
- `src/renderer/src/components/position-card/DetailBar.tsx`: label ` · IV`
- `src/renderer/src/components/position-card/PmccCard.test.tsx`: new cases
- `src/renderer/src/components/position-card/WheelCard.test.tsx`: new case

**Red — tests to write:**

- Header order: ticker, `PMCC`, glyphs, `pmcc-ivr-face`, then the price block (DOM order via `compareDocumentPosition`).
- The Detail bar reads `Detail · breakeven · max if called · Δ · extrinsic · IV`. Opening it shows the seven tier-2 cells, then `pmcc-ivr-context-short` and `pmcc-ivr-context-leaps` after Entry net debit, outside `Tier2Panel`'s list.
- Closed card: `pmcc-ivr-face` reads `—`, no Detail bar, no context cells.
- With no reading, Net P&L, both leg blocks, cost basis and credits collected render the same text as with a 62 reading.
- The wheel card given an item whose `ivr` is a 62 reading renders no `pmcc-ivr-face`, no `ivr-cell` and no text `62`.

**Green — implementation:**

- Data-model § 8.

**Refactor — cleanup to consider:**

- None expected beyond keeping `PmccCard` a composition of display fields.

**Acceptance criteria covered:** "The card face shows…", "Tier 2 shows the two context readings", "A closed PMCC shows no IVR", "…wheel cards are unchanged" (render halves).

### 9. Refresh the dashboard when a reading lands

**Files to create or modify:**

- `src/renderer/src/pages/PositionsListPage.tsx`: call `useIvrSnapshotUpdates()`
- `src/renderer/src/pages/PositionsListPage.test.tsx`: new case and `vi.mock('../hooks/useIvrSnapshotUpdates')`

**Red — tests to write:**

- Rendering `PositionsListPage` calls `useIvrSnapshotUpdates` once (mocked hook, as `PositionDetailPage.test.tsx` does).
- `useIvrSnapshotUpdates.test.ts`: the existing case that `positionQueryKeys.all` is invalidated passes unchanged.

**Green — implementation:**

- One call at the top of `PositionsListPage`.

**Refactor — cleanup to consider:** none.

**Acceptance criteria covered:** "A reading that lands out of band refreshes the card without a reload" (renderer half).

### 10. E2e Tests

**Files to create or modify:**

- `e2e/pmcc-ivr-fixtures.ts` (new): `launch`, `dispose`, `leg`, `seedXyz`, `background`, `xyzAt`, `OFFSET`, `RANK`, `AGE`, `calendarWarnings` moved out of `e2e/pmcc-roll-ivr-context.spec.ts`, with `OFFSET` extended for this story (data-model § 11's dates as offsets from `BASE_DAY`, research ADR). Plus card readers: `ivrFace(card)` and `ivrContext(card, 'short' | 'leaps')` returning `{ status, tone, text, toneClass }`.
- `e2e/pmcc-card-ivr-context.spec.ts` (new)
- `e2e/pmcc-roll-ivr-context.spec.ts`: import from the fixtures file; `it.skip` → `it` for "the card and the sheet say the same thing", with `await detailBar(xyzCard(page)).click()` before it reads the card's row

**Red — tests to write (one per scenario, names mirror OPT-20; each asserts a value a fallback cannot satisfy):**

- `it("the card face shows the underlying's IV rank with its freshness and a one-word read")`: XYZ at 62 and a second PMCC (DEF) at 22. XYZ's `pmcc-ivr-face` sits after the glyphs and before the price, reads `62` with `data-ivr-state="fresh"`, word `rich` in `text-wb-green`; DEF's reads `thin` in `text-wb-gold`.
- `it('tier 2 shows the two context readings')`: the Detail bar text, then the two cells after Entry net debit with RICH green and its sentence, PRICEY TO ROLL gold and its sentence.
- `it('the short-call context reads the zone for the income leg')`: loops 62 / 45 / 22 (`setIvSeries` + `collectIvrNow`), asserting face word, short status and tone per row.
- `it('the LEAPS context reads the same number the other way')`: same loop, asserting the LEAPS status and tone **and** that the short cell's tone in the same fixture is the opposite (both neutral at 45).
- `it('zone edges')`: ranks 29, 30, 60, 61 read thin, fair, fair, rich (stored ranks are whole numbers; the 29.9 / 60.1 literals are unit-tested in area 5).
- `it('the roll window sharpens the LEAPS reading')`: LEAPS expiring `BASE_DAY + 59`; the ◆ glyph shows; 22 → ROLL NOW green, 62 → PRICEY · WINDOW OPEN gold, 45 → FAIR.
- `it('an event-driven rich reading is qualified')`: short expiring `BASE_DAY + 4`, earnings `+2`, 62. The ⚑ glyph shows, the face `rich` is `text-wb-gold`, the short cell reads RICH · EVENT-DRIVEN gold naming the print date, the LEAPS cell reads PRICEY TO ROLL. Relaunched with earnings `+5`: face green, plain RICH.
- `it('LEAPS only — the short-call context speaks to the next sale')`: seeded with `LEAPS_ONLY`; 62 → RICH "premium is rich — sell the next short call into it"; 22 → THIN with its sentence.
- `it('only a usable reading gets a context sentence')`: aging 2 → `62 · 2d`, RICH and PRICEY TO ROLL; stale 5 → `62 · 5d`, word `Stale` muted, both cells `Stale · —` with the 5-day sentence; expired 12 → `exp`, `Expired · —`; predates (stored last print after the reading's session) → `62` muted, `Predates earnings · —`.
- `it('a PMCC with no IV rank collected reads n/a')`: no series. Face `n/a`, no ring, title "No IV rank collected"; both cells n/a "no IV rank collected"; Net P&L, leg blocks, cost basis and credits equal the Background literals `pmcc-position-card.spec.ts` asserts.
- `it('a reading that lands out of band refreshes the card without a reload')`: no series, face `n/a`; `setIvSeries` 62 and `collectIvrNow`; the face reads `62` with no navigation or reload.
- `it('a closed PMCC shows no IVR')`: `setPmccStatus(dbPath, id, 'CLOSED')`, `reloadPositionsList`; the closed card's `pmcc-ivr-face` reads `—` with no `ivr-cell`, and `detailBar` count is 0.
- `it('the IVR tooltip is the existing freshness tooltip')`: XYZ also on the watchlist. Hover the card's `ivr-cell` and read `ivr-tooltip`; hover the bench's (`hoverIvrRing`); the two texts are equal and start with "Fresh".
- `it("every position list item carries the underlying's IV rank; wheel cards are unchanged")`: an MSFT covered call and XYZ, both at 62. `page.evaluate(() => window.api.listPositions())` shows `ivr.ivRank.value === '62'` on both items; the MSFT card has no `pmcc-ivr-face`, no `ivr-cell` and no text "IVR".
- `it('a failed IV-rank read leaves the dashboard intact')`: launch without credentials and with no cached calendar. Every card renders its price block, legs, basis and credits; XYZ's face reads `n/a`; one more `listPositions` call adds exactly one calendar WARN to the main-process log (`calendarWarnings` before and after).
- Carried over: `it('the card and the sheet say the same thing')` in `pmcc-roll-ivr-context.spec.ts` passes.

**Green — implementation:**

- The spec, the fixtures module and the readers. No production code beyond areas 1–9.

**Refactor — cleanup to consider:**

- Keep the offsets in one block at the top of the fixtures module, each with a comment naming the story's literal date it stands for.

**Acceptance criteria covered:** every scenario in OPT-20, plus US-114's AC-3.

## AC Audit

| # | Scenario (OPT-20) | E2e test |
| --- | --- | --- |
| 1 | The card face shows the underlying's IV rank with its freshness and a one-word read | ✓ |
| 2 | Tier 2 shows the two context readings | ✓ |
| 3 | The short-call context reads the zone for the income leg (outline) | ✓ |
| 4 | The LEAPS context reads the same number the other way (outline) | ✓ |
| 5 | Zone edges (outline) | ✓ at 29 / 30 / 60 / 61; 29.9 and 60.1 unit-tested (stored ranks are whole) |
| 6 | The roll window sharpens the LEAPS reading | ✓ |
| 7 | An event-driven rich reading is qualified | ✓ |
| 8 | LEAPS only — the short-call context speaks to the next sale | ✓ |
| 9 | Only a usable reading gets a context sentence (outline) | ✓ |
| 10 | A PMCC with no IV rank collected reads n/a | ✓ |
| 11 | A reading that lands out of band refreshes the card without a reload | ✓ |
| 12 | A closed PMCC shows no IVR | ✓ |
| 13 | The IVR tooltip is the existing freshness tooltip | ✓ |
| 14 | Every position list item carries the underlying's IV rank; wheel cards are unchanged | ✓ |
| 15 | A failed IV-rank read leaves the dashboard intact | ✓ |
| — | Carried over from US-114: the card and the sheet say the same thing | ✓ (enabled in `pmcc-roll-ivr-context.spec.ts`) |
