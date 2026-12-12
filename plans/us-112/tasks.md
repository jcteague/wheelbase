# US-112 — IV rank on the PMCC position card, read for the short call and the LEAPS — Tasks

Story: Linear [OPT-20](https://linear.app/optionswheel/issue/OPT-20) (`US-112`). Linear is the
authority for acceptance criteria. Plan: `plans/us-112/plan.md`. Supporting docs: `research.md`
(read the story-vs-code table first), `data-model.md` (§ 11 holds every test literal),
`contracts/positions-list.md`, `quickstart.md`.

## How to Use

- Check off tasks as they complete: change `[ ]` to `[x]`
- Tasks within each area run **sequentially**: Red → Green → Refactor
- Areas in the same layer run **in parallel** — dispatch separate agents for each
- Cross-area dependencies are noted inline; do not start a task until its dependency is checked off
- No migration. No `src/main/core/` change, so no property test and no mutation run. The
  registries are renderer modules: example tests only
- The field is `ivr: IvRankPair` (not the story's `ivRank`), the zones are `thin` / `fair` /
  `rich`, and there is no `readIvrOrEmpty`. See research.md
- `pnpm typecheck` goes red when Area 2 adds the field and is green again once Areas 3 and 4 are
  done. Vitest does not typecheck, so each area's own tests still run
- Vitest areas (1–9) need the Node ABI (`pnpm rebuild:node`); the e2e area (10) needs the
  Electron ABI (`pnpm rebuild:electron`). Never run both kinds of agent at the same time
- Unit fixtures inject `today` / `now` (never read the clock); main-process tests use
  `TEST_NOW` / `TEST_IVR_READ`. Expected values are the literals in data-model § 11, never the
  output of the helper under test
- Product calls 1 and 2 (research.md) follow their defaults: the event qualifier judges the whole
  nearest-short window (`earningsInsideWindow`), and a new PMCC's row reads `pending`

---

## Layer 1 — Foundation (no dependencies)

> Two areas in different processes and files; start immediately and run in parallel.

### Area 1 — Shared stored IV-rank read

- [ ] **[Red]** Write failing tests — `src/main/services/stored-iv-ranks.test.ts`
  - Real in-memory DB (`makeTestDb`), `now = TEST_NOW`, sessions seeded with the `test-utils`
    calendar helper
  - Test cases:
    - XYZ rank-62 series anchored at the previous session and MSFT rank-22 → `XYZ` value `'62'`,
      `state: 'fresh'`, `ageTradingDays: 1`; `MSFT` value `'22'`
    - `['xyz', 'XYZ']` → one `XYZ` entry
    - ABC with no rows: `lookupOf` → `{ ivRank: null, ivRankAbsence: { reason: 'not_collected' } }`;
      with the run state marking ABC pending → `{ reason: 'pending' }`
    - `earnings_date.last_earnings` after the reading's session → `state: 'predates_earnings'`
    - No `trading_session` rows, three tickers with readings → every `ivRank` null and
      `logger.warn` called exactly once with
      `'Trading calendar has never been fetched; IVR freshness is unavailable'`
    - Calendar and earnings provider spies have zero calls
  - Property cases: none — service read, not a `src/main/core` engine
  - Run `pnpm test src/main/services/stored-iv-ranks.test.ts` — all new tests must fail
- [ ] **[Green]** Implement — `src/main/services/stored-iv-ranks.ts`, `src/main/services/get-position.ts` _(depends on: Area 1 Red ✓)_
  - `readStoredIvRankPairs(db, tickers, { now, runState })` per data-model § 2; no `try/catch`
  - `readIvContext` in `get-position.ts` calls it; its DEBUG lines are unchanged
  - Run `pnpm test src/main/services/stored-iv-ranks.test.ts src/main/services/get-position.test.ts` — all tests must pass
- [ ] **[Refactor]** `/refactor` — `src/main/services/stored-iv-ranks.ts`, `get-position.ts` _(depends on: Area 1 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Compare with `screener-shared.ts`'s `readIvRanks`; record whether it should share the helper
  - Run `pnpm test && pnpm lint`

### Area 5 — The LEAPS half of `lib/ivr-context.ts`

- [ ] **[Red]** Write failing tests — `src/renderer/src/lib/ivr-context.test.ts`
  - Readings built with `ivrReading` / `NO_IVR` from `test-fixtures/ivr-pairs.ts`
  - Test cases:
    - `leapsContext` out of window: 62 → `PRICEY TO ROLL` gold
      "IV inflates the LEAPS mark and any roll — some of this P&L is vega"; 45 → `FAIR` neutral
      "no IV edge either way on the LEAPS"; 22 → `CHEAP TO ROLL` green
      "extending the LEAPS is cheap while IV is low"
    - In window: 62 → `PRICEY · WINDOW OPEN` gold "the window beats IV — roll on DTE, not on
      price"; 22 → `ROLL NOW` green "cheap time inside the 60-day window — a roll locks in low IV";
      45 → `FAIR`
    - Edges: 29.9 → CHEAP TO ROLL, 30 → FAIR, 60 → FAIR, 60.1 → PRICEY TO ROLL
    - Opposite tones at 62 and 22 against `shortCallContext` with `hasShortCall: true`; both
      neutral at 45
    - Withheld parity: stale 5d, expired 12d, predates, flat window (`value: null`),
      `not_collected`, `pending` → `leapsContext` `toEqual` `shortCallContext`; stale text
      "5 trading days old — collect a fresh reading before acting on it"
    - Aging 2d at 62 → `PRICEY TO ROLL`
    - `ivrFaceWord`: RICH → `{ word: 'rich', tone: 'green' }`; RICH · EVENT-DRIVEN →
      `{ word: 'rich', tone: 'gold' }`; THIN → `{ word: 'thin', tone: 'gold' }`; stale →
      `{ word: 'Stale', tone: 'muted' }`; absence → `{ word: 'n/a', tone: 'muted' }`
  - Property cases: no property — renderer module, not a `src/main/core` engine
  - Run `pnpm test src/renderer/src/lib/ivr-context.test.ts` — all new tests must fail
- [ ] **[Green]** Implement — `src/renderer/src/lib/ivr-context.ts` _(depends on: Area 5 Red ✓)_
  - Data-model § 6: `LeapsContextInput`, `LEAPS_CONTEXT` (ordered, `find`, `LEAPS_FAIR_ROW`),
    `leapsContext`, `IvrFaceWord`, `ivrFaceWord`, private `withheldReading`, `RegistryRow<I>`
  - Update the header comment: the LEAPS half has landed
  - Run `pnpm test src/renderer/src/lib/ivr-context.test.ts src/renderer/src/components/pmcc/IvrRollContext.test.tsx` — all tests must pass
- [ ] **[Refactor]** `/refactor` — `src/renderer/src/lib/ivr-context.ts` _(depends on: Area 5 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - One resolver for both registries; no if/return chain in either
  - Run `pnpm test && pnpm lint && pnpm typecheck`

---

## Layer 2 — The list payload (depends on Area 1)

### Area 2 — Every list item carries the pair

- [ ] **[Red]** Write failing tests — `src/main/services/list-positions.test.ts` _(depends on: Area 1 Green ✓)_
  - Add `TEST_IVR_READ` to `src/main/test-utils.ts` first (data-model § 5)
  - Test cases (`describe('listPositions — IV rank')`):
    - XYZ PMCC and MSFT covered call, both rank 62 → both items' `ivr.ivRank.value === '62'`,
      `state: 'fresh'`
    - Two XYZ positions and one MSFT → DEBUG `list_positions_ivr_joined` with two tickers and
      `readings: 2`
    - A closed PMCC carries `ivr`
    - No XYZ series → `{ ivRank: null, ivRankAbsence: { reason: 'not_collected' } }`; run state
      marking XYZ `no_market_data` → that reason
    - No `trading_session` rows, three tickers → every non-IVR field `toEqual` the cached-calendar
      read, every `ivRank` null, the calendar WARN logged once
    - `readPmccListItem(db, id, TEST_IVR_READ)` `toEqual` the matching `listPositions` item
  - Run `pnpm test src/main/services/list-positions.test.ts` — all new tests must fail
- [ ] **[Green]** Implement — `src/main/schemas.ts`, `src/main/services/list-positions.ts` _(depends on: Area 2 Red ✓)_
  - Data-model §§ 1, 3: `PositionListItemBase.ivr`; `ListReadClock`; `toListItems` joins
    `readStoredIvRankPairs` once; `readPmccListItem(db, id, clock)`
  - Mechanical: the existing calls in `list-positions.test.ts`, `list-positions.zones.test.ts`
    and `snapshot-order-pmcc.test.ts` move from `{ today }` to a `ListReadClock`
  - Run `pnpm test src/main/services/list-positions.test.ts src/main/services/list-positions.zones.test.ts src/main/services/snapshot-order-pmcc.test.ts` — all tests must pass
- [ ] **[Refactor]** `/refactor` — `src/main/services/list-positions.ts` _(depends on: Area 2 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Check whether the two earnings-store reads in `toListItems` fold into one pass
  - Run `pnpm test && pnpm lint`

---

## Layer 3 — Producers of list rows (depend on Area 2)

> Main-process and renderer areas in different files; run in parallel.

### Area 3 — The new-PMCC row and the handler wiring

- [ ] **[Red]** Write failing tests — `src/main/services/create-pmcc-position.test.ts`, `src/main/ipc/positions.test.ts` _(depends on: Area 2 Green ✓)_
  - Test cases:
    - `createIvrOnDemand` over fakes sharing a `runState`, no stored series → `listItem.ivr` is
      `{ ivRank: null, ivRankAbsence: { reason: 'pending' } }`
    - Stored rank-62 series → `listItem.ivr.ivRank.value === '62'`
    - No `ivrOnDemand` → `reason: 'not_collected'`
    - Handler: `getCurrentDate` pinned, injected `runState` marking XYZ `failed` →
      `positions:list` XYZ item has `ivr.ivRankAbsence` equal to `{ reason: 'failed' }`;
      `positions:create-pmcc` returns `listItem.ivr`; "positions:list returns the service result
      unwrapped" unchanged
  - Run `pnpm test src/main/services/create-pmcc-position.test.ts src/main/ipc/positions.test.ts` — new tests must fail
- [ ] **[Green]** Implement — `src/main/services/create-pmcc-position.ts`, `src/main/ipc/positions.ts` _(depends on: Area 3 Red ✓)_
  - Data-model §§ 4, 5: `PmccCreateClock`; `collect` before `readPmccListItem`; one `now` per
    request in the handler
  - Mechanical: every `createPmccPosition(...)` test call spreads `TEST_IVR_READ` into its clock
  - Run `pnpm test src/main` — all tests must pass
- [ ] **[Refactor]** `/refactor` — `create-pmcc-position.ts`, `ipc/positions.ts` _(depends on: Area 3 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Keep the handler a parse plus one service call; drop `easternToday()` if nothing uses it
  - Run `pnpm test && pnpm lint`

### Area 4 — Renderer list rows carry the pair

- [ ] **[Red]** Write failing tests — `src/renderer/src/lib/position-list-items.test.ts` _(depends on: Area 2 Green ✓)_
  - Test cases:
    - `toWheelListItem(res, '2026-11-06').ivr` equals
      `{ ivRank: null, ivRankAbsence: { reason: 'not_collected' } }`
  - Run `pnpm test src/renderer/src/lib/position-list-items.test.ts` — the new test must fail
- [ ] **[Green]** Implement — `src/renderer/src/lib/position-list-items.ts`, renderer fixtures _(depends on: Area 4 Red ✓)_
  - `NOT_COLLECTED_PAIR` constant on `toWheelListItem` (data-model § 9)
  - Add `ivr` to `test-fixtures/wheel-cards.ts` and every renderer list-item literal (search
    `nextEarnings: null`): `NO_IVR` by default
  - Run `pnpm test src/renderer && pnpm typecheck` — all tests pass and typecheck is green
    (requires Area 3 Green for the main side)
- [ ] **[Refactor]** `/refactor` — `position-list-items.ts`, `test-fixtures/wheel-cards.ts` _(depends on: Area 4 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - One base-item builder for fixtures if several files repeat it
  - Run `pnpm test && pnpm lint && pnpm typecheck`

---

## Layer 4 — Card derivation, components, refresh

> Three areas in different files; run in parallel once their dependencies are checked.

### Area 6 — The card display derives the IVR read

- [ ] **[Red]** Write failing tests — `src/renderer/src/lib/pmcc-card-display.test.ts` _(depends on: Area 4 Green ✓, Area 5 Green ✓)_
  - Fixtures: data-model § 11; inject `today`
  - Test cases:
    - Background 62, today `2026-11-06` → face `{ word: 'rich', tone: 'green' }`, short RICH
      "premium is rich — a roll up-and-out collects more than usual", LEAPS PRICEY TO ROLL,
      `ivr.pair` is the item's `ivr`
    - Today `2027-07-20`, LEAPS `2027-09-17` (59 DTE): 22 → ROLL NOW; 62 → PRICEY · WINDOW OPEN;
      LEAPS at 61 DTE, 22 → CHEAP TO ROLL
    - Today `2026-11-16`, earnings `2026-11-18` → RICH · EVENT-DRIVEN with "IV re-prices after the
      2026-11-18 print — don't anchor on it", face gold, LEAPS PRICEY TO ROLL, ⚑ in
      `signals.awareness`; earnings `2026-11-20` → still event-driven; `2026-11-21` → plain RICH,
      face green
    - LEAPS-only 62 → "premium is rich — sell the next short call into it"; 22 → "premium is thin —
      wait, or go longer DTE, before selling the next short"; earnings 2 days out → still plain RICH
    - Two shorts → judged against the nearer expiration
    - Closed and neutral displays have no `ivr`
    - Every non-IVR field equals the same item with `ivr: NO_IVR`
  - Run `pnpm test src/renderer/src/lib/pmcc-card-display.test.ts` — all new tests must fail
- [ ] **[Green]** Implement — `src/renderer/src/lib/pmcc-card-display.ts` _(depends on: Area 6 Red ✓)_
  - Data-model § 7 in `deriveOpen`; `isInLeapsRollWindow` from `main/core/alerts`
  - Run `pnpm test src/renderer/src/lib/pmcc-card-display.test.ts` — all tests must pass
- [ ] **[Refactor]** `/refactor` — `src/renderer/src/lib/pmcc-card-display.ts` _(depends on: Area 6 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - The three booleans in one small helper; `deriveOpen` grows by one line
  - Run `pnpm test && pnpm lint && pnpm typecheck`

### Area 7 — `IvrFaceCell` and `IvrContextRow`

- [ ] **[Red]** Write failing tests — `src/renderer/src/components/pmcc/IvrFaceCell.test.tsx`, `IvrContextRow.test.tsx` _(depends on: Area 5 Green ✓)_
  - Test cases:
    - Face at 62 fresh: eyebrow `IVR`, `ivr-cell` `62` `data-ivr-state="fresh"`, `rich` in
      `text-wb-green`, `data-zone="rich"`; 22 → `thin` in `text-wb-gold`; event-driven → `rich`
      in `text-wb-gold`
    - Stale 5d → `62 · 5d`, `Stale` in `text-wb-text-muted`, `data-zone="withheld"`; expired →
      `exp`; absent → `n/a` with title "No IV rank collected" and no second `n/a`; pending → `…`
    - `ivr={null}` → `—` muted, no `ivr-cell`, `data-zone="none"`
    - Row: `Short-call IV context` then `LEAPS IV context`, each with `data-status`, `data-tone`,
      tone class and literal sentence; stale → `Stale · —` muted on both
    - Parity: at 22, the row's short cell and `IvrRollContext` (no replacement typed) show the same
      status, tone and sentence
  - Run `pnpm test src/renderer/src/components/pmcc` — all new tests must fail
- [ ] **[Green]** Implement — `src/renderer/src/components/pmcc/IvrFaceCell.tsx`, `IvrContextRow.tsx` _(depends on: Area 7 Red ✓)_
  - Data-model § 8; reuse `IvrCell` unchanged; `wb-*` tokens only
  - Run `pnpm test src/renderer/src/components/pmcc` — all tests must pass
- [ ] **[Refactor]** `/refactor` — the two components and `IvrRollContext.tsx` _(depends on: Area 7 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Move `IvrRollContext`'s face word onto `ivrFaceWord` if the diff stays small
  - Run `pnpm test && pnpm lint && pnpm typecheck`

### Area 9 — Refresh the dashboard when a reading lands

- [ ] **[Red]** Write failing tests — `src/renderer/src/pages/PositionsListPage.test.tsx` _(depends on: Area 4 Green ✓)_
  - `vi.mock('../hooks/useIvrSnapshotUpdates')`
  - Test cases:
    - Rendering the page calls `useIvrSnapshotUpdates` once
  - Run `pnpm test src/renderer/src/pages/PositionsListPage.test.tsx` — the new test must fail
- [ ] **[Green]** Implement — `src/renderer/src/pages/PositionsListPage.tsx` _(depends on: Area 9 Red ✓)_
  - One `useIvrSnapshotUpdates()` call at the top of the page
  - Run `pnpm test src/renderer/src/pages/PositionsListPage.test.tsx src/renderer/src/hooks/useIvrSnapshotUpdates.test.ts` — all tests must pass
- [ ] **[Refactor]** `/refactor` — `PositionsListPage.tsx` _(depends on: Area 9 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Run `pnpm test && pnpm lint`

---

## Layer 5 — Mount on the card (depends on Areas 6 and 7)

### Area 8 — Mount on the PMCC card and extend the Detail bar label

- [ ] **[Red]** Write failing tests — `src/renderer/src/components/position-card/PmccCard.test.tsx`, `WheelCard.test.tsx` _(depends on: Area 6 Green ✓, Area 7 Green ✓)_
  - Test cases:
    - Header DOM order: ticker, `PMCC`, glyphs, `pmcc-ivr-face`, price block
    - Detail bar reads `Detail · breakeven · max if called · Δ · extrinsic · IV`; open → seven
      tier-2 cells, then `pmcc-ivr-context-short` and `pmcc-ivr-context-leaps` after Entry net
      debit, outside the `Position detail` list
    - Closed: face `—`, no Detail bar, no context cells
    - No reading vs 62: Net P&L, both leg blocks, cost basis and credits render identical text
    - Wheel card with a 62 `ivr`: no `pmcc-ivr-face`, no `ivr-cell`, no text `62`
  - Run `pnpm test src/renderer/src/components/position-card` — all new tests must fail
- [ ] **[Green]** Implement — `PmccCard.tsx`, `DetailBar.tsx` _(depends on: Area 8 Red ✓)_
  - Data-model § 8
  - Run `pnpm test src/renderer/src/components/position-card` — all tests must pass
- [ ] **[Refactor]** `/refactor` — `PmccCard.tsx`, `DetailBar.tsx` _(depends on: Area 8 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - `PmccCard` stays a composition of display fields
  - Run `pnpm test && pnpm lint && pnpm typecheck`

---

## Layer 6 — E2e (depends on every other area)

### Area 10 — E2e Tests

- [ ] **[Red]** Write failing e2e tests — `e2e/pmcc-ivr-fixtures.ts`, `e2e/pmcc-card-ivr-context.spec.ts`, `e2e/pmcc-roll-ivr-context.spec.ts` _(depends on: Areas 1–9 Refactor ✓)_
  - Move US-114's private harness pieces into `e2e/pmcc-ivr-fixtures.ts` first; run
    `e2e/pmcc-roll-ivr-context.spec.ts` and confirm it is still green before adding tests
  - One `it` per OPT-20 scenario, named as in plan.md area 10, plus enabling
    `the card and the sheet say the same thing` (open the Detail bar before reading the card)
  - Offsets from `BASE_DAY` per research.md: short `+14`; LEAPS `+59` for the window; event
    short `+4` with earnings `+2`, then earnings `+5`; zone edges at ranks 29 / 30 / 60 / 61
  - Run `pnpm rebuild:electron && pnpm test:e2e -- e2e/pmcc-card-ivr-context.spec.ts e2e/pmcc-roll-ivr-context.spec.ts` — the new tests must fail before Green (run Red against `main`'s card if the areas above are already merged locally)
- [ ] **[Green]** Make e2e tests pass _(depends on: Area 10 Red ✓)_
  - No production code beyond Areas 1–9; fix the area that is wrong if a test exposes a gap
  - Run `pnpm test:e2e -- e2e/pmcc-card-ivr-context.spec.ts e2e/pmcc-roll-ivr-context.spec.ts e2e/pmcc-position-card.spec.ts e2e/pmcc-short-call-roll.spec.ts` — all tests must pass
- [ ] **[Refactor]** `/refactor` — `e2e/pmcc-ivr-fixtures.ts`, `e2e/pmcc-card-ivr-context.spec.ts` _(depends on: Area 10 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Offsets in one commented block, each naming the story date it stands for
  - Run `pnpm test:e2e`, then `pnpm rebuild:node`

---

## Completion Checklist

- [ ] All Red tasks complete (tests written and failing)
- [ ] All Green tasks complete (all tests passing)
- [ ] All Refactor tasks complete (`/refactor` skill invoked for each area)
- [ ] `pnpm rebuild:node && pnpm test` — all unit and integration tests pass
- [ ] `pnpm rebuild:electron && pnpm test:e2e` — every e2e test passes, US-114's skipped test
      included
- [ ] `pnpm lint && pnpm typecheck && pnpm format` — clean
- [ ] Every OPT-20 scenario has a named e2e test (plan.md AC Audit)
- [ ] Linear OPT-20's Technical Notes refreshed to the names in research.md
