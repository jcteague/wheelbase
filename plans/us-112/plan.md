---
story: us-112
kind: feature
parent: null
topics: [market-data, ipc-handlers, pmcc, position-list]
status: planned
---

# Implementation Plan: US-112 — Display IVR on the PMCC position card for the LEAPS and short-call contexts

## Summary

Put the underlying's IV rank pair (`ivr: IvRankPair`) on every `positions:list` item, read once
per ticker from the store, and let US-108's PMCC card read it twice: a compact `IVR 62 ◉ rich`
cell on the face (the weekly short-call question) and a second tier-2 row whose two cells say what
the same number means for the short call and for the LEAPS, in opposite directions. The
short-call registry already exists (US-114); this story adds the LEAPS half beside it. Done when
the fifteen Linear scenarios pass end to end, US-114's skipped card-vs-sheet test runs, wheel
items differ only by carrying `ivr`, and a failed IVR read costs the dashboard nothing but the cell.

Estimated at **3 points** (unchanged). The first plan's store-only earnings read, the
`['positions']` invalidation, the short-call registry, the tone map and the zone constants are
already on `main` (US-114), and US-108 is no longer a blocker. That is offset by work the first
plan did not have: the run-state plumbing into the list and the PMCC create path, mechanical test
churn once `ivr` is required (≈40 `listPositions` and ≈30 `createPmccPosition` call sites, plus
renderer list-item fixtures), and a refactor of `ivr-context.ts` so both resolvers share one
withheld path.

Refreshed 2026-12-11 against `main` at `cd16353`. See `research.md` § "What changed since the
first plan" for every symbol that moved.

## Supporting Documents

Read these before starting implementation — they contain the decisions, data model, and API contract:

- **User Story & Acceptance Criteria:** Linear [OPT-20](https://linear.app/optionswheel/issue/OPT-20/us-112-display-ivr-on-pmcc-position-card-for-leaps-underlying-and) — there is no archived markdown story for US-112. Its Technical Notes predate US-114/US-121/US-128; where they disagree with the code, `research.md` records the resolution.
- **Mockup:** `mockups/us-112-pmcc-card-ivr-context.mdx` (`IvrFace`, `ContextCells`, the `PmccCard` header and tier-2 bar). Its inline styles are viewer-only.
- **Research & Design Decisions:** `plans/us-112/research.md`
- **Data Model, Registries, Type Design & Fixture Numbers:** `plans/us-112/data-model.md`
- **API Contracts:** `plans/us-112/contracts/positions-list.md`, `plans/us-112/contracts/positions-create-pmcc.md`
- **Quickstart & Verification:** `plans/us-112/quickstart.md`
- **Precedent:** `plans/us-114/research.md`, `docs/us-114-implementation.md`, `e2e/pmcc-roll-ivr-context.spec.ts`

## Prerequisites

All on `main`, reused as-is unless an area says otherwise:

- **IVR read path (US-121):** `readIvRankLookup`, `lookupOf`, `IvRankPair`, `IvRankLookupOptions`
  (`src/main/services/iv-rank-lookup.ts`); `IvRunState` / `createIvRunState`
  (`src/main/services/iv-run-state.ts`); `readTradingCalendar`
  (`src/main/services/trading-calendar-store.ts`).
- **Store-only earnings (US-114, US-70):** `readStoredLastEarnings`, `readStoredNextEarnings`
  (`src/main/services/earnings-dates.ts`). The list already joins `nextEarnings`.
- **Clock (US-128):** `listPositions(db, { now })` takes the injected clock; `etDateOf`
  (`src/main/core/trading-calendar.ts`); `registerPositionsHandlers` already receives
  `getCurrentDate` and the shared `runState`; renderer `marketToday()` (`lib/app-clock.ts`) is
  `derivePmccCardDisplay`'s default `today`.
- **Renderer IVR (US-121, US-114):** `IvrCell` (`components/IvrCell.tsx`, takes `ivr: IvRankPair`),
  `lib/ivr-tooltip.ts` (`TIER_TITLE`, `isUsableIvrState`, `tradingDaysLabel`),
  `lib/ivr-context.ts` (`ivrZone`, `IVR_THIN_BELOW`, `IVR_RICH_ABOVE`, `ContextTone`,
  `CONTEXT_TONE_CLASS`, `ContextReading`, `shortCallContext`), `components/pmcc/IvrRollContext.tsx`,
  `useIvrSnapshotUpdates` (already invalidates `positionQueryKeys.all`),
  `test-fixtures/ivr-pairs.ts` (`ivrReading`, `NO_IVR`).
- **PMCC card (US-108):** `components/position-card/PmccCard.tsx`, `CardHeader`, `DetailBar`,
  `Tier2Panel`, `lib/pmcc-card-display.ts` (`derivePmccCardDisplay`, `OpenPmccDisplay.signals`),
  `lib/pmcc-card-tier2.ts`, `evaluatePmccSignals` (`src/main/core/pmcc-card.ts` — ◆ is the
  `ROLL WINDOW` action, ⚑ the `EARNINGS` awareness tag).
- **Service test helpers:** `seedTradingCalendar`, `seedRankedIv30Series`, `makeTradingCalendar`,
  `TEST_NOW`, `TEST_TODAY` (`src/main/test-utils.ts`).

## Implementation Areas

### 1. `ivr` on every `positions:list` item, and on the created PMCC's list row

**Files to create or modify:**

- `src/main/schemas.ts` — `PositionListItemBase.ivr: IvRankPair`.
- `src/main/services/list-positions.ts` — `ListIvrRead`; `listPositions(db, read)`;
  `readPmccListItem(db, positionId, read)`; the IVR join in `toListItems`.
- `src/main/services/create-pmcc-position.ts` — clock argument `ServiceToday & ListIvrRead`;
  pass `{ now, runState }` to `readPmccListItem`.
- `src/main/ipc/positions.ts` — `positions:list` passes `{ now: getCurrentDate(), runState }`;
  `positions:create-pmcc` reads the clock once and passes `{ today: etDateOf(now), now, runState }`.
- `src/main/services/list-positions.test.ts`, `list-positions.zones.test.ts`,
  `create-pmcc-position.test.ts`, `src/main/ipc/positions.test.ts` — new cases; existing call
  sites gain `runState` (one shared `LIST_READ = { now: TEST_NOW, runState: createIvRunState() }`
  constant per file).

**Red — tests to write:**

- `list-positions.test.ts` › "IV rank on the list (US-112)", with the clock at
  `new Date('2026-11-06T21:00:00Z')`, `seedTradingCalendar(db, '2025-05-01', '2027-12-31')` and
  `seedRankedIv30Series(db, 'XYZ', …, '2026-11-05', 62)` (the US-114 `get-position.test.ts` setup):
  - an XYZ PMCC → `item.ivr` equals `{ ivRank: objectContaining({ value: '62', state: 'fresh', ageTradingDays: 1 }), ivRankAbsence: null }`.
  - an XYZ PMCC and an XYZ wheel → both items carry that reading, and a `logger.debug` spy on
    `list_positions_ivr_joined` is called once with `{ tickers: 1, withReading: 1 }`.
  - an MSFT wheel with no stored series → `ivr` equals `{ ivRank: null, ivRankAbsence: { reason: 'not_collected' } }`.
  - `runState.markPending('MSFT')` passed in → MSFT's `ivRankAbsence` is `{ reason: 'pending' }` (the list reads the run state it is given).
  - an `earnings_date` row with `last_earnings = '2026-11-06'` → XYZ's `ivr.ivRank.state` is `'predates_earnings'` (the store-only last print is wired).
  - no trading calendar and no series stored (the no-credentials install) → every item is returned with `ivr.ivRank === null`, the item count is unchanged, and `logger.warn` was called once with the "Trading calendar has never been fetched" message.
  - a wheel item's keys equal the pre-story key list plus exactly `ivr` (`Object.keys(item).sort()`), so nothing else moved.
- `create-pmcc-position.test.ts` › with a seeded 62 series for the payload's ticker, the result's `listItem.ivr` deep-equals the `ivr` that `listPositions(db, sameRead)` returns for that position.
- `positions.test.ts` (IPC) › `positions:list` hands the service the injected clock's instant and the registered `runState` (a pending mark on the shared run state shows up as `pending` in the response); `positions:create-pmcc` reads `getCurrentDate` once (spy call count 1) and its `listItem.ivr` reflects the shared run state.

**Green — implementation:**

- `ivr: IvRankPair` on `PositionListItemBase` in `src/main/schemas.ts` (`IvRankPair` is already imported there). No change to `preload/index.d.ts` or `api/positions.ts`; they import the type.
- `export type ListIvrRead = Pick<IvRankLookupOptions, 'now' | 'runState'>` in `list-positions.ts` (data-model § Type Design).
- `toListItems(db, rows, read)`: derive `today = etDateOf(read.now)`; after the existing `readStoredNextEarnings` join, build `lookups = readIvRankLookup(db, tickers, { ...read, calendar: readTradingCalendar(db, read.now), lastEarnings: readStoredLastEarnings(db, tickers, read.now) })`; set `ivr: lookupOf(lookups, row.ticker)` in `toListItemBase`. DEBUG `list_positions_ivr_joined` `{ tickers, withReading }`. No `try/catch` (research ADR "No outer catch").
- `listPositions(db, read: ListIvrRead)`; `readPmccListItem(db, positionId, read: ListIvrRead)`.
- `createPmccPosition(db, payload, { today, now, runState }: ServiceToday & ListIvrRead, ivrOnDemand?)` passes `{ now, runState }` to `readPmccListItem`.
- Handlers in `src/main/ipc/positions.ts` as listed above; still one service call each.

**Refactor — cleanup to consider:**

- `docs/us-114-implementation.md` notes three places assemble "calendar + last earnings → IV rank lookup" (`screener-shared.ts`, `watchlist-snapshot.ts`, `get-position.ts`) and says a shared helper is worth it "once a fourth caller appears". This is the fourth. If `get-position.ts`'s `readIvContext` and the list's join read identically, lift a store-only `readStoredIvRanks(db, tickers, read: ListIvrRead): Map<string, IvRankPair>` into `iv-rank-lookup.ts` (or a sibling service) and use it in both. Leave the screener and watchlist (live earnings knowledge) alone.
- Fold the per-file `LIST_READ` test constants into `src/main/test-utils.ts` if three or more files define the same one.

**Acceptance criteria covered:**

- "Every position list item carries the underlying's IV rank; wheel cards are unchanged" (data half).
- "A failed IV-rank read leaves the dashboard intact" (the list returns in full; one WARN).
- "A PMCC with no IV rank collected reads n/a" (data half: `not_collected`).
- "Only a usable reading gets a context sentence" — the predates-earnings row (state reaches the renderer).

### 2. LEAPS context registry beside the short-call registry

**Files to create or modify:**

- `src/renderer/src/lib/ivr-context.ts` — `LeapsContextInput`, `LEAPS_CONTEXT`, `leapsContext`; shared withheld gate; generic `RegistryRow<I>`.
- `src/renderer/src/lib/ivr-context.test.ts` — new `describe('leapsContext')`, shared withheld table.
- `src/renderer/src/lib/ivr-context.property.test.ts` — new.

**Red — tests to write:**

- `leapsContext` with `ivrReading('62')`: → `{ kind: 'read', zone: 'rich', status: 'PRICEY TO ROLL', tone: 'gold', text: 'IV inflates the LEAPS mark and any roll — some of this P&L is vega' }`.
- `'62'` + `leapsInRollWindow: true` → `PRICEY · WINDOW OPEN`, gold, `the window beats IV — roll on DTE, not on price`.
- `'22'` → `CHEAP TO ROLL`, green, `extending the LEAPS is cheap while IV is low`; `'22'` + roll window → `ROLL NOW`, green, `cheap time inside the 60-day window — a roll locks in low IV`.
- `'45'` → `FAIR`, neutral, `no IV edge either way on the LEAPS`; `'45'` + roll window → still `FAIR` (the window alone changes nothing).
- Zone edges through `leapsContext`: `'29.9'` → `CHEAP TO ROLL`; `'30'` and `'60'` → `FAIR`; `'60.1'` → `PRICEY TO ROLL`.
- Withheld parity, one `it.each` over `NO_IVR`, `ivrReading('62', 'stale', 5)`, `ivrReading('62', 'expired', 12)`, `ivrReading('62', 'predates_earnings')`, `ivrReading(null)`: `leapsContext({ ivr, leapsInRollWindow: true })` deep-equals `shortCallContext({ ivr, hasShortCall: true, earningsBeforeShortExpiry: true, nextEarnings: '2026-11-18' })`, and the stale case reads `{ kind: 'withheld', title: 'Stale', status: 'Stale · —', tone: 'muted', text: '5 trading days old — collect a fresh reading before acting on it' }` (literal, so parity cannot pass on two equal wrong answers).
- The existing `shortCallContext` suite stays green unchanged (proves the withheld refactor kept behaviour).
- Property (`ivr-context.property.test.ts`, fast-check; renderer lib, so optional under CLAUDE.md, but it is the story's core claim): for any 4-dp rank in 0..100 and any `leapsInRollWindow`, `hasShortCall`, with `earningsBeforeShortExpiry: false`, the two readings' tones are opposite — `{ short: 'green', leaps: 'gold' }`, `{ short: 'gold', leaps: 'green' }` or both `neutral` — checked against an independent oracle on the rank (`< 30`, `> 60`) rather than `ivrZone`. Stress once with `numRuns: 500` across a few seeds per CLAUDE.md before trusting it.

**Green — implementation:**

- `LeapsContextInput = { ivr: IvRankPair; leapsInRollWindow: boolean }` (plain type, data-model § Type Design).
- Private `withheldOrZone(ivr): Withheld | IvrZone` holding today's three checks (absent → unusable tier → `value: null`); `shortCallContext` and `leapsContext` both call it.
- `RegistryRow<I>` generic; `SHORT_CALL_CONTEXT: readonly RegistryRow<ShortRegistryInput>[]` unchanged in content; `LEAPS_CONTEXT: readonly RegistryRow<LeapsRegistryInput>[]` with the five rows in `data-model.md §3`, each closed by its own `FAIR` row; resolved with `find`. Row 3's text interpolates `PMCC_LEAPS_ROLL_WINDOW_MAX_DTE` from `src/main/core/alerts.ts`.
- Update the file's header comment: US-112 added the LEAPS half.

**Refactor — cleanup to consider:**

- One `readZone`-style helper for both registries rather than two near-copies.
- Fix the stale comment on `isUsableIvrState` in `lib/ivr-tooltip.ts` only if this area touches that file; otherwise mention it (pre-existing).

**Acceptance criteria covered:**

- "The LEAPS context reads the same number the other way", "Zone edges", "The roll window sharpens the LEAPS reading", "Only a usable reading gets a context sentence" (LEAPS cell).

### 3. The card's IV context, derived from the signals it already evaluates

**Files to create or modify:**

- `src/renderer/src/lib/pmcc-card-display.ts` — `PmccIvrContext`; `OpenPmccDisplay.ivrContext`.
- `src/renderer/src/lib/pmcc-card-display.test.ts` — new describe block.
- `src/renderer/src/test-fixtures/wheel-cards.ts` — `ivr: NO_IVR` on every list-item fixture (`AAPL`, `MSFT`, `NVDA`, `TSLA`, `XYZ`, `XYZ_BACKGROUND`); other renderer list-item literals the typecheck flags get the same.

**Red — tests to write (`pmcc-card-display.test.ts`, `today` injected as a literal):**

- `XYZ_BACKGROUND` with `ivr: ivrReading('62')` → `display.kind === 'open'` and `ivrContext.short` is `RICH` green with `a roll up-and-out` text; `ivrContext.leaps` is `PRICEY TO ROLL` gold.
- Same item with `nextEarnings` two days out and the short 4 DTE out (so ⚑ fires — assert `display.signals.awareness` contains `⚑` in the same test) → `ivrContext.short.status === 'RICH · EVENT-DRIVEN'` with the date in the text; with `nextEarnings` after the short's expiration (no ⚑) → plain `RICH`.
- LEAPS leg at 59 DTE (◆ fires — assert an action with `statusWord: 'ROLL WINDOW'` in the same test) and `ivrReading('22')` → `ivrContext.leaps.status === 'ROLL NOW'`; LEAPS at 61 DTE → `CHEAP TO ROLL`.
- A LEAPS-only item (`pmcc.legs = [XYZ_LEAPS_LEG]`) with `'62'` → `ivrContext.short.text === 'premium is rich — sell the next short call into it'`.
- A closed item → `display.kind === 'closed'`, and the type has no `ivrContext` (compile-time; the runtime assertion is `'ivrContext' in display === false`).

**Green — implementation:**

- `export type PmccIvrContext = { short: ContextReading; leaps: ContextReading }` and `ivrContext: PmccIvrContext` on `OpenPmccDisplay` only (data-model § Type Design).
- In `deriveOpen`: `shortCallContext({ ivr: item.ivr, hasShortCall: shortLegs.length > 0, earningsBeforeShortExpiry: signals.awareness.some((t) => t.glyph === '⚑'), nextEarnings: item.nextEarnings })` and `leapsContext({ ivr: item.ivr, leapsInRollWindow: signals.actions.some((a) => a.statusWord === 'ROLL WINDOW') })`.

**Refactor — cleanup to consider:**

- If the ⚑ / ◆ lookups read awkwardly, add two tiny named helpers in `pmcc-card-display.ts` (`firesEarnings`, `firesRollWindow`); do not move them into core.

**Acceptance criteria covered:**

- "An event-driven rich reading is qualified", "The roll window sharpens the LEAPS reading", "LEAPS only — the short-call context speaks to the next sale" (the flags are the card's own).

### 4. Face cell and IV context row on the PMCC card

**Files to create or modify:**

- `src/renderer/src/components/position-card/IvrFaceCell.tsx` + `.test.tsx` — new.
- `src/renderer/src/components/position-card/IvrContextRow.tsx` + `.test.tsx` — new.
- `src/renderer/src/components/position-card/CardHeader.tsx` + `CardHeader.test.tsx` — optional `context` slot.
- `src/renderer/src/components/position-card/DetailBar.tsx` — label appends `· IV`.
- `src/renderer/src/components/position-card/PmccCard.tsx` + `PmccCard.test.tsx` — mount both; update `DETAIL_BAR` regex.

**Red — tests to write:**

- `IvrFaceCell` with `ivrReading('62')` and its short-call reading → `getByTestId('pmcc-ivr-face')` has `data-zone="rich"`, contains the eyebrow `IVR`, `IvrCell`'s numeral `62` with `data-ivr-state="fresh"`, and the sub-line `rich` with class `text-wb-green`.
- `'22'` → `data-zone="thin"`, `thin` in `text-wb-gold`; `'45'` → `fair` in `text-wb-text-secondary`; `'62'` with an event-driven reading → `rich` in `text-wb-gold`.
- Aging `'62'`, age 2 → numeral text `62 · 2d`, sub still `rich`. Stale age 5 → `62 · 5d`, sub `Stale` in `text-wb-text-muted`, `data-zone="none"`. Expired → `exp`, sub `Expired`. Predates earnings → sub `Predates earnings`.
- `NO_IVR` → `n/a` with `title="No IV rank collected"` and no `freshness-ring`; sub `n/a`; `data-zone="none"`.
- `reading={null}` (closed) → `—`, no `IvrCell`, no sub-line (positive control: the eyebrow `IVR` renders).
- Hovering the numeral shows the existing `ivr-tooltip` with `Fresh` (reuse, not a new tooltip).
- `IvrContextRow` → two list items labelled `Short-call IV context` and `LEAPS IV context` with `data-testid` `pmcc-ivr-context-short` / `-leaps`, `data-status` / `data-tone` from the readings, status text in the `CONTEXT_TONE_CLASS` class, the sentence as the note; no element with `data-testid="tier2-cell"`; no inline `style`.
- `CardHeader` with `context` → the node renders after the spacer and before `price`; the first three children are still ticker, badge, tags.
- `PmccCard` with `XYZ_BACKGROUND` + `ivrReading('62')`: the face cell is inside the header, before the price block; the Detail bar button's name is `Detail · breakeven · max if called · Δ · extrinsic · IV`; after clicking it, the seven `tier2-cell`s are unchanged and the IV row follows them with `RICH` / `PRICEY TO ROLL`.
- `PmccCard` closed → face reads `—`, no Detail bar.

**Green — implementation:**

- `IvrFaceCell({ ivr, reading }: { ivr: IvRankPair; reading: ContextReading | null })` — mirrors the mockup's `IvrFace`: `flex flex-col` cell, `EYEBROW` `IVR`, `<IvrCell ivr={ivr} />`, sub-line `reading.kind === 'read' ? reading.zone : reading.title` in `CONTEXT_TONE_CLASS[reading.tone]`; `data-zone = reading?.kind === 'read' ? reading.zone : 'none'`; `reading === null` → muted `—` only.
- `IvrContextRow({ context }: { context: PmccIvrContext })` — mirrors the mockup's `ContextCells` (`t2 ctxrow`): a `role="list"` grid in `Tier2Panel`'s cell classes, two `role="listitem"` cells.
- `CardHeader` `context?: ReactNode` rendered between the `ml-auto` spacer and `price`.
- `PmccCard`: `context={<IvrFaceCell ivr={item.ivr} reading={open?.ivrContext.short ?? null} />}`; under `{tier2Open && …}` render `<Tier2Panel cells={open.tier2} />` then `<IvrContextRow context={open.ivrContext} />`.
- Tailwind and `wb-*` tokens only.

**Refactor — cleanup to consider:**

- `IvrRollContext`'s left column (eyebrow, `IvrCell`, zone-or-title sub-line) is the same markup as `IvrFaceCell`. Extract one shared piece (e.g. `IvrZoneFace` in `components/pmcc/`) used by both, keeping `IvrRollContext.test.tsx` green.
- Extract the tier-2 cell markup shared by `Tier2Panel` and `IvrContextRow` into one `Tier2CellBox` (label / value / note, optional `testId`, `valueClassName`), keeping `data-testid="tier2-cell"` on `Tier2Panel`'s cells only.

**Acceptance criteria covered:**

- "The card face shows the underlying's IV rank with its freshness and a one-word read", "Tier 2 shows the two context readings", "Only a usable reading gets a context sentence" (face half), "A PMCC with no IV rank collected reads n/a", "A closed PMCC shows no IVR", "The IVR tooltip is the existing freshness tooltip".

### 5. Dashboard refresh and the wheel-card boundary

**Files to create or modify:**

- `src/renderer/src/pages/PositionsListPage.tsx` — call `useIvrSnapshotUpdates()`.
- `src/renderer/src/pages/PositionsListPage.test.tsx` — two tests; the page's `window.api` mock gains `ivr.onSnapshotUpdated`.
- `src/renderer/src/hooks/useIvrSnapshotUpdates.ts` — doc comment only.

**Red — tests to write:**

- Rendering `PositionsListPage` subscribes through `window.api.ivr.onSnapshotUpdated` once and calls the returned unsubscribe on unmount; firing the captured callback triggers a second `window.api.listPositions` call (observable refetch, not a spy on `invalidateQueries`).
- A wheel item (`MSFT` fixture) with `ivr: ivrReading('62')` renders no `pmcc-ivr-face` and no `ivr-cell` inside its card, while the XYZ PMCC card in the same render shows `pmcc-ivr-face` (positive control).

**Green — implementation:**

- One hook call at the top of `PositionsListPage`. The wheel test pins existing behaviour; no wheel code changes.

**Refactor — cleanup to consider:**

- Widen the hook's doc comment to "every surface that renders IV rank, the dashboard included".

**Acceptance criteria covered:**

- "A reading that lands out of band refreshes the card without a reload", "Every position list item carries the underlying's IV rank; wheel cards are unchanged" (render half).

### 6. E2e Tests

**Files to create or modify:**

- `e2e/pmcc-card-ivr.spec.ts` — new; one `it()` per Linear scenario, named in the scenario's words.
- `e2e/pmcc-roll-ivr-context.spec.ts` — `it.skip` → `it` for "the card and the sheet say the same thing"; add the Detail-bar click (`detailBar(xyzCard(page)).click()`) before reading `pmcc-ivr-context-short`, which only renders in tier 2.
- `e2e/pmcc-position-card.spec.ts` — `closedName` becomes `Detail · breakeven · max if called · Δ · extrinsic · IV`.
- `e2e/pmcc-card-readers.ts` — `ivrFace(card)`, `ivrContextFacts(card, 'short' | 'leaps')` returning `{ status, tone, text, valueClass }`.
- Shared harness: lift `launch` / `background` / `seedXyz` / `leg` from `pmcc-roll-ivr-context.spec.ts` into an `e2e/pmcc-ivr-helpers.ts` both specs import (or extend `pmcc-roll-helpers.ts`), rather than copying them.

Harness per `quickstart.md`: `buildIvrLaunchEnv` + `seriesForRank(rank, { endingSessionsAgo })`
per ticker, `collectIvrNow`, `WHEELBASE_MOCK_EARNINGS` + `runAlertEvaluation`, `seedPmcc`, offsets
from `BASE_DAY` with the story's literal date in a comment. Outlines that need several readings
seed several PMCC tickers in **one** launch (each with its own series) instead of relaunching.

**Red — tests to write (each maps to exactly one Linear scenario):**

- `The card face shows the underlying's IV rank with its freshness and a one-word read` — XYZ at 62 (age 1), a second PMCC at 22: XYZ face numeral `62`, ring `fresh`, word `rich` in `text-wb-green`, and the face sits between the header tags and the price block (DOM order); the second card reads `thin` in `text-wb-gold`.
- `Tier 2 shows the two context readings` — before opening, the Detail bar is named `Detail · breakeven · max if called · Δ · extrinsic · IV`; after: the IV row follows `Entry net debit`, short cell `RICH` green with `premium is rich — a roll up-and-out collects more than usual`, LEAPS cell `PRICEY TO ROLL` gold with `IV inflates the LEAPS mark and any roll — some of this P&L is vega`.
- `The short-call context reads the zone for the income leg` — three PMCCs at 62 / 45 / 22 in one launch: face `rich` / `fair` / `thin`, short cell `RICH` green / `FAIR` neutral / `THIN` gold.
- `The LEAPS context reads the same number the other way` — same three: LEAPS `PRICEY TO ROLL` gold / `FAIR` neutral / `CHEAP TO ROLL` green, each asserted beside the short cell's opposite tone on the same card.
- `Zone edges` — four PMCCs at 29.9 / 30 / 60 / 60.1 → face `thin` / `fair` / `fair` / `rich`.
- `The roll window sharpens the LEAPS reading` — LEAPS 59 DTE (story 2027-07-20 → 2027-09-17), ◆ asserted via `stripFacts` / the LEAPS leg's action in the same test; 22 → `ROLL NOW` green with `cheap time inside the 60-day window — a roll locks in low IV`; 62 → `PRICEY · WINDOW OPEN` gold; 45 → `FAIR`.
- `An event-driven rich reading is qualified` — print 2 days out, short 4 days out (story 2026-11-16 / -18 / -20), 62: ⚑ in `tagFacts`, face `rich` in `text-wb-gold`, short cell `RICH · EVENT-DRIVEN` gold with the print date, LEAPS cell `PRICEY TO ROLL`; then a second PMCC whose print is a day after its short expires: no ⚑, face `rich` green, short cell plain `RICH`.
- `LEAPS only — the short-call context speaks to the next sale` — LEAPS-only PMCC (US-108's state, `LEAPS_ONLY`-style seed) at 62 → short cell `RICH` with `sell the next short call into it`; a second at 22 → `THIN` with `wait, or go longer DTE, before selling the next short`.
- `Only a usable reading gets a context sentence` — four PMCCs: aging (2 sessions) → face `62 · 2d`, ring `aging`, cells `RICH` / `PRICEY TO ROLL`; stale (5) → face `62 · 5d` muted, both cells `Stale · —` with `5 trading days old — collect a fresh reading before acting on it`; expired (12) → face `exp`, both cells `Expired · —` with `last reading 12 trading days ago — collection has been failing`; predates earnings (stored last print after the observation) → ring `predates_earnings`, both cells `Predates earnings · —` with `observed before the last print — IV has re-priced since`.
- `A PMCC with no IV rank collected reads n/a` — no series: face `n/a` with `title="No IV rank collected"` and no ring; both cells `n/a` with `no IV rank collected`; Net P&L, both leg blocks, cost basis and credits equal US-108's Background values (`BACKGROUND_LEDGER` / the US-108 spec's literals).
- `A reading that lands out of band refreshes the card without a reload` — launch without collecting; face `n/a`; `collectIvrNow(page)`; without navigating, the face polls to `62`.
- `A closed PMCC shows no IVR` — `setPmccStatus(dbPath, id, 'CLOSED')`: in the Closed section the face reads `—` with no ring and no word, and the card has no Detail bar.
- `The IVR tooltip is the existing freshness tooltip` — hover the face numeral → `ivr-tooltip` shows `Fresh` and the same body text the watchlist bench shows for a fresh reading (read both in the same test).
- `Every position list item carries the underlying's IV rank; wheel cards are unchanged` — MSFT covered call and XYZ PMCC, both at 62: the MSFT card has no `pmcc-ivr-face` and no `ivr-cell`; `window.api.listPositions()` returns `ivr.ivRank.value === '62'` on both the MSFT and the XYZ items.
- `A failed IV-rank read leaves the dashboard intact` — `withoutBrokerCredentials: true`, nothing collected, calendar never fetched: every card renders its non-IVR figures, the XYZ face reads `n/a`, and one explicit `window.api.listPositions()` adds exactly one "Trading calendar has never been fetched" WARN line (the US-114 `calendarWarnings` pattern).

**Green — implementation:**

- Nothing new in `src/`; the specs drive the packaged app. Every outline asserts two opposite fixtures where one could pass by accident.

**Refactor — cleanup to consider:**

- Keep all fixture offsets in one commented block at the top of the spec, as US-114 did.

**Acceptance criteria covered:**

- All fifteen Linear scenarios, one test each, plus US-114's carried-over AC-3.

## AC Audit

| Linear scenario                                                                      | Unit/integration area | E2e test       |
| ------------------------------------------------------------------------------------ | --------------------- | -------------- |
| The card face shows the underlying's IV rank with its freshness and a one-word read  | 4                     | ✓              |
| Tier 2 shows the two context readings                                                | 3, 4                  | ✓              |
| The short-call context reads the zone for the income leg                             | 3 (US-114 unit tests) | ✓              |
| The LEAPS context reads the same number the other way                                | 2                     | ✓              |
| Zone edges                                                                           | 2                     | ✓              |
| The roll window sharpens the LEAPS reading                                           | 2, 3                  | ✓              |
| An event-driven rich reading is qualified                                            | 3, 4                  | ✓              |
| LEAPS only — the short-call context speaks to the next sale                          | 3                     | ✓              |
| Only a usable reading gets a context sentence                                        | 1, 2, 4               | ✓              |
| A PMCC with no IV rank collected reads n/a                                           | 1, 4                  | ✓              |
| A reading that lands out of band refreshes the card without a reload                 | 5                     | ✓              |
| A closed PMCC shows no IVR                                                           | 3, 4                  | ✓              |
| The IVR tooltip is the existing freshness tooltip                                    | 4                     | ✓              |
| Every position list item carries the underlying's IV rank; wheel cards are unchanged | 1, 5                  | ✓              |
| A failed IV-rank read leaves the dashboard intact                                    | 1                     | ✓              |
| _Carried over from US-114:_ the card and the sheet say the same thing                | 2, 4                  | ✓ (un-skipped) |
