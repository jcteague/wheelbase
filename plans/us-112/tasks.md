# US-112 — Display IVR on the PMCC position card for the LEAPS and short-call contexts — Tasks

## How to Use

- Check off tasks as they complete: change `[ ]` to `[x]`
- Tasks within each area run **sequentially**: Red → Green → Refactor
- Areas in the same layer run **in parallel** — dispatch separate agents for each
- Cross-area dependencies are noted inline; do not start a task until its dependency is checked off

---

## Layer 1 — Foundation (no dependencies)

> These areas can be started immediately and run in parallel.

### Area 1 — `ivr` on every `positions:list` item and on the created PMCC's list row

- [x] **[Red]** Write failing tests — `src/main/services/list-positions.test.ts`, `src/main/services/create-pmcc-position.test.ts`, `src/main/ipc/positions.test.ts`
  - Test cases (clock `2026-11-06T21:00:00Z`, calendar 2025-05-01..2027-12-31, XYZ series ranked 62 ending 2026-11-05):
    - XYZ PMCC → `ivr` = `{ ivRank: objectContaining({ value: '62', state: 'fresh', ageTradingDays: 1 }), ivRankAbsence: null }`
    - XYZ PMCC + XYZ wheel → both carry the reading; DEBUG `list_positions_ivr_joined` once with `{ tickers: 1, withReading: 1 }`
    - MSFT wheel without a series → `{ ivRank: null, ivRankAbsence: { reason: 'not_collected' } }`
    - `runState.markPending('MSFT')` → `{ reason: 'pending' }`
    - stored `last_earnings = '2026-11-06'` → `state: 'predates_earnings'`
    - no calendar, no series → every item returned, `ivr.ivRank === null`, one WARN "Trading calendar has never been fetched"
    - wheel item keys = pre-story keys + `ivr`
    - `createPmccPosition` → `listItem.ivr` deep-equals `listPositions(db, sameRead)`'s
    - IPC: `positions:list` passes the injected clock + shared `runState`; `positions:create-pmcc` reads `getCurrentDate` once and its `listItem.ivr` reflects the run state
  - Run `pnpm test` on those files — all new tests must fail
- [x] **[Green]** Implement — `src/main/schemas.ts`, `src/main/services/list-positions.ts`, `src/main/services/create-pmcc-position.ts`, `src/main/ipc/positions.ts` _(depends on: Area 1 Red ✓)_
  - `PositionListItemBase.ivr: IvRankPair`
  - `export type ListIvrRead = Pick<IvRankLookupOptions, 'now' | 'runState'>`; `listPositions(db, read)`, `readPmccListItem(db, id, read)`
  - `toListItems` joins `readIvRankLookup(db, tickers, { ...read, calendar: readTradingCalendar(db, now), lastEarnings: readStoredLastEarnings(db, tickers, now) })`; no outer catch
  - `createPmccPosition(db, payload, clock: ServiceToday & ListIvrRead, ivrOnDemand?)`
  - Handlers pass `{ now: getCurrentDate(), runState }` / `{ today: etDateOf(now), now, runState }`
  - Fix existing call sites (`LIST_READ` constant per file)
  - Run `pnpm test` — all tests must pass
- [x] **[Refactor]** `/refactor` _(depends on: Area 1 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Consider a shared store-only `readStoredIvRanks` used by `get-position.ts` and the list; fold `LIST_READ` into `test-utils.ts` if 3+ files define it
  - Run `pnpm test && pnpm lint && pnpm typecheck`

### Area 2 — LEAPS context registry in `lib/ivr-context.ts`

- [x] **[Red]** Write failing tests — `src/renderer/src/lib/ivr-context.test.ts`, `src/renderer/src/lib/ivr-context.property.test.ts`
  - Test cases: `'62'` → `PRICEY TO ROLL` gold; `'62'` + window → `PRICEY · WINDOW OPEN` gold; `'22'` → `CHEAP TO ROLL` green; `'22'` + window → `ROLL NOW` green; `'45'` (± window) → `FAIR` neutral; edges `29.9` / `30` / `60` / `60.1`
  - Withheld parity `it.each` (NO_IVR, stale 5, expired 12, predates_earnings, `value: null`) vs `shortCallContext`, with the stale literal
  - Property: opposite tones (short vs LEAPS) for any 4-dp rank in 0..100, against an independent `< 30` / `> 60` oracle (renderer lib — optional under CLAUDE.md, kept as the story's core claim)
  - Run `pnpm test` on those files — all new tests must fail
- [x] **[Green]** Implement — `src/renderer/src/lib/ivr-context.ts` _(depends on: Area 2 Red ✓)_
  - `LeapsContextInput`, `LEAPS_CONTEXT` (five rows), `leapsContext`; shared private `withheldOrZone`; generic `RegistryRow<I>`; row 3 interpolates `PMCC_LEAPS_ROLL_WINDOW_MAX_DTE`
  - Keep `ContextTone` / `CONTEXT_TONE_CLASS` exports unchanged (US-113 imports them)
  - Run `pnpm test` — all tests must pass
- [x] **[Refactor]** `/refactor` _(depends on: Area 2 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Run `pnpm test && pnpm lint && pnpm typecheck`

---

## Layer 2 — Card display derivation (depends on Layer 1)

### Area 3 — `ivrContext` on the open PMCC display

**Requires:** Area 1 Green ✓, Area 2 Green ✓

- [x] **[Red]** Write failing tests — `src/renderer/src/lib/pmcc-card-display.test.ts` _(depends on: Area 1 Green ✓, Area 2 Green ✓)_
  - Test cases: `XYZ_BACKGROUND` + `'62'` → short `RICH` green (up-and-out text), LEAPS `PRICEY TO ROLL`; ⚑ fires (asserted) → `RICH · EVENT-DRIVEN`, print after short expiry → `RICH`; LEAPS 59 DTE (◆ asserted) + `'22'` → `ROLL NOW`, 61 DTE → `CHEAP TO ROLL`; LEAPS-only + `'62'` → `sell the next short call into it`; closed display has no `ivrContext`
  - `test-fixtures/wheel-cards.ts` list items gain `ivr: NO_IVR`
  - Run `pnpm test` — all new tests must fail
- [x] **[Green]** Implement — `src/renderer/src/lib/pmcc-card-display.ts` _(depends on: Area 3 Red ✓)_
  - `PmccIvrContext`; `OpenPmccDisplay.ivrContext` built in `deriveOpen` from `signals` (⚑ / ◆) and short legs
  - Run `pnpm test` — all tests must pass
- [x] **[Refactor]** `/refactor` _(depends on: Area 3 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Run `pnpm test && pnpm lint && pnpm typecheck`

---

## Layer 3 — Card components (depends on Layer 2)

### Area 4 — Face cell and IV context row on the PMCC card

**Requires:** Area 3 Green ✓

- [x] **[Red]** Write failing tests — `components/position-card/IvrFaceCell.test.tsx`, `IvrContextRow.test.tsx`, `CardHeader.test.tsx`, `PmccCard.test.tsx` _(depends on: Area 3 Green ✓)_
  - Face: rich/thin/fair/event-driven zone + tone; aging `62 · 2d`; stale `62 · 5d` + `Stale` muted; expired `exp`; predates earnings; `NO_IVR` → `n/a`; closed → `—` with eyebrow; tooltip `Fresh` on hover
  - Context row: two list items, labels, test ids, `data-status` / `data-tone`, tone class, no `tier2-cell`, no inline style
  - Header `context` slot after spacer and before price; first three children unchanged
  - PmccCard: face inside header before price; Detail bar name `… · extrinsic · IV`; seven `tier2-cell`s then IV row; closed → `—`, no Detail bar
  - Run `pnpm test` — all new tests must fail
- [x] **[Green]** Implement — `IvrFaceCell.tsx`, `IvrContextRow.tsx`, `CardHeader.tsx`, `DetailBar.tsx`, `PmccCard.tsx` _(depends on: Area 4 Red ✓)_
  - Tailwind + `wb-*` tokens only
  - Run `pnpm test` — all tests must pass
- [x] **[Refactor]** `/refactor` _(depends on: Area 4 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Consider sharing the face markup with `IvrRollContext` and the cell box with `Tier2Panel`
  - Run `pnpm test && pnpm lint && pnpm typecheck`

### Area 5 — Dashboard refresh and the wheel-card boundary

**Requires:** Area 1 Green ✓ (fixtures), Area 4 Green ✓ (positive control)

- [x] **[Red]** Write failing tests — `src/renderer/src/pages/PositionsListPage.test.tsx` _(depends on: Area 4 Green ✓)_
  - Subscribes via `window.api.ivr.onSnapshotUpdated` once, unsubscribes on unmount; firing the callback triggers a second `listPositions` call
  - MSFT wheel with `'62'` renders no `pmcc-ivr-face` / `ivr-cell`; XYZ PMCC in the same render does (positive control)
  - Run `pnpm test` — new tests must fail (the wheel test pins existing behaviour and may pass)
- [x] **[Green]** Implement — `src/renderer/src/pages/PositionsListPage.tsx` _(depends on: Area 5 Red ✓)_
  - `useIvrSnapshotUpdates()` at the top of the page
  - Run `pnpm test` — all tests must pass
- [x] **[Refactor]** `/refactor` _(depends on: Area 5 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Widen `useIvrSnapshotUpdates` doc comment
  - Run `pnpm test && pnpm lint && pnpm typecheck`

---

## Layer 4 — E2E Tests

**Requires:** All Green tasks from previous layers ✓

### E2E Tests

- [x] **[Red]** Write failing e2e tests — `e2e/pmcc-card-ivr.spec.ts` _(depends on: all Green tasks ✓)_
  - One `it()` per Linear scenario — test names mirror the scenario titles
  - AC coverage:
    - AC-1: The card face shows the underlying's IV rank with its freshness and a one-word read → `it('The card face shows the underlying's IV rank with its freshness and a one-word read')`
    - AC-2: Tier 2 shows the two context readings → `it('Tier 2 shows the two context readings')`
    - AC-3: The short-call context reads the zone for the income leg → `it('The short-call context reads the zone for the income leg')`
    - AC-4: The LEAPS context reads the same number the other way → `it('The LEAPS context reads the same number the other way')`
    - AC-5: Zone edges → `it('Zone edges')` (e2e uses 29 / 30 / 60 / 61: the collector publishes integer ranks; 29.9 / 60.1 are unit-tested)
    - AC-6: The roll window sharpens the LEAPS reading → `it('The roll window sharpens the LEAPS reading')`
    - AC-7: An event-driven rich reading is qualified → `it('An event-driven rich reading is qualified')`
    - AC-8: LEAPS only — the short-call context speaks to the next sale → `it('LEAPS only — the short-call context speaks to the next sale')`
    - AC-9: Only a usable reading gets a context sentence → `it('Only a usable reading gets a context sentence')`
    - AC-10: A PMCC with no IV rank collected reads n/a → `it('A PMCC with no IV rank collected reads n/a')`
    - AC-11: A reading that lands out of band refreshes the card without a reload → `it('A reading that lands out of band refreshes the card without a reload')`
    - AC-12: A closed PMCC shows no IVR → `it('A closed PMCC shows no IVR')`
    - AC-13: The IVR tooltip is the existing freshness tooltip → `it('The IVR tooltip is the existing freshness tooltip')`
    - AC-14: Every position list item carries the underlying's IV rank; wheel cards are unchanged → `it('Every position list item carries the underlying's IV rank; wheel cards are unchanged')`
    - AC-15: A failed IV-rank read leaves the dashboard intact → `it('A failed IV-rank read leaves the dashboard intact')`
    - US-114 AC-3: un-skip `it('the card and the sheet say the same thing')` in `e2e/pmcc-roll-ivr-context.spec.ts` (open the Detail bar first)
  - Update `e2e/pmcc-position-card.spec.ts` Detail bar name; readers in `e2e/pmcc-card-readers.ts`; shared harness lifted out of `pmcc-roll-ivr-context.spec.ts`
  - Run `pnpm test:e2e` — all new tests must fail
- [x] **[Green]** Make e2e tests pass _(depends on: E2E Red ✓)_
  - Run `pnpm test:e2e` — all tests must pass
- [x] **[Refactor]** `/refactor` e2e tests _(depends on: E2E Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Fixture offsets in one commented block at the top of the spec

---

## Completion Checklist

- [x] All Red tasks complete (tests written and failing for right reason)
- [x] Core-engine areas have property tests, or a stated "no property" reason — no core engine changes in this story; the renderer `ivr-context` property test covers the opposite-tone claim
- [x] All Green tasks complete (all tests passing)
- [x] All Refactor tasks complete (lint + typecheck clean)
- [x] E2E tests cover every AC
- [x] `pnpm test && pnpm lint && pnpm typecheck` — all clean
