# Research: US-112 — Display IVR on the PMCC position card for the LEAPS and short-call contexts

Story: Linear [OPT-20](https://linear.app/optionswheel/issue/OPT-20) · Epic 09 — PMCC Strategy End-to-End · refined 2026-09-21 · **plan refreshed 2026-12-11** against `main` at `cd16353` (US-128)

OPT-20 has no comments. Its state history shows it marked Done from 2026-10-01 to 2026-12-09
by mistake; it is back in Backlog, which matches the code: nothing of US-112 is built.

The first version of this plan (2026-09-26) was written before US-108, US-118, US-121, US-114
and US-128 landed. This pass re-verifies every symbol the plan cites against `src/` and drops
what other stories already built.

## What changed since the first plan (verified 2026-12-11)

| First plan assumed                                                                                                                           | Code today                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Consequence for this plan                                                                                                                                                                                                                                                          |
| -------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `getAssessedIvrByUnderlying` in `services/ivr-snapshots.ts`                                                                                  | Gone (US-121). `readIvRankLookup(db, tickers, { now, calendar, lastEarnings, runState })` and `lookupOf(map, ticker)` in `src/main/services/iv-rank-lookup.ts`, returning `IvRankPair` per ticker.                                                                                                                                                                                                                                                                                 | The list join calls `readIvRankLookup` and needs the app's `IvRunState`.                                                                                                                                                                                                           |
| New `readLastEarningsFromStore(db, tickers, now)` (old Area 1)                                                                               | **Built by US-114** as `readStoredLastEarnings(db, tickers, now)` in `src/main/services/earnings-dates.ts`, with tests.                                                                                                                                                                                                                                                                                                                                                            | Old Area 1 is dropped. Reuse it.                                                                                                                                                                                                                                                   |
| `PositionListItem.ivRank: AssessedIvRank \| null`, mirrored by hand in `preload/index.d.ts` and `api/positions.ts`                           | US-121 made `IvRankPair` the contract for every IVR surface; `IvrCell` takes `ivr: IvRankPair`. `positions:get` carries `ivr: IvRankPair` (US-114). `preload/index.d.ts` and `api/positions.ts` import `PositionListItem` straight from `src/main/schemas.ts`.                                                                                                                                                                                                                     | The field is `ivr: IvRankPair` on `PositionListItemBase`. Only `schemas.ts` changes; the mirrors follow by import.                                                                                                                                                                 |
| `listPositions(db, { now? })` gains a defaulted clock                                                                                        | US-128: `listPositions(db, { now }: { now: Date })` already takes the injected clock (required); the handler passes `getCurrentDate()`. `readPmccListItem(db, id, { today })` serves `createPmccPosition`'s `listItem`, which the renderer inserts into the cached list as "the row a refetch would return".                                                                                                                                                                       | Widen the options to `{ now, runState }`; `readPmccListItem` and `createPmccPosition` must carry the same `ivr`, so they get the same read context.                                                                                                                                |
| `readIvrOrEmpty` + WARN `positions_ivr_read_failed`                                                                                          | Every read degrades on its own: `readTradingCalendar` returns an empty calendar with its own WARN, `readIvRankLookup` catches its series read (`ivr_assessment_series_read_failed`), `readRows` catches earnings reads. US-114 and `screener-shared.ts` deliberately add no outer catch.                                                                                                                                                                                           | No wrapper. ADR updated below.                                                                                                                                                                                                                                                     |
| `lib/ivr-context.ts` is new: `IVR_LOW_MAX`, `IVR_HIGH_MIN`, zones `low/mid/high`, `ZONE_WORD`, `ZONE_TONE`, `faceZoneLabel`, both registries | **US-114 built the module** (owner rule: whichever ships first). It holds `IVR_THIN_BELOW = 30`, `IVR_RICH_ABOVE = 60`, `IvrZone = 'thin' \| 'fair' \| 'rich'`, `ivrZone`, `ContextTone`, `CONTEXT_TONE_CLASS`, the `ContextReading` union (`read` with `zone`, or `withheld` with `title`), the six-row short-call registry, `shortCallContext({ ivr, hasShortCall, earningsBeforeShortExpiry, nextEarnings })` and `earningsInsideWindow`. **No LEAPS registry.**                | Add only the LEAPS half (`leapsContext`) to the existing file. No second zone constant, tone map or unusable table. `faceZoneLabel` is not needed: a `read` reading's `zone` _is_ the face word and its `tone` is the face tone; a `withheld` reading's `title` is the muted word. |
| Unusable statuses `Stale` / `Expired` / `Predates earnings`                                                                                  | US-114 shipped `Stale · —`, `Expired · —`, `Predates earnings · —` as canonical (matches OPT-20's AC).                                                                                                                                                                                                                                                                                                                                                                             | The LEAPS cell uses the same withheld path, so both cells read the same.                                                                                                                                                                                                           |
| `useIvrSnapshotUpdates` must also invalidate `['positions']`                                                                                 | **Done by US-114** (`positionQueryKeys.all`). Mounted on `WatchlistPage` and `PositionDetailPage`, **not** `PositionsListPage`.                                                                                                                                                                                                                                                                                                                                                    | Old Area 3 shrinks to mounting the hook on `PositionsListPage`.                                                                                                                                                                                                                    |
| US-108 card `PmccPositionCard` under `components/pmcc/`, blocking                                                                            | **Shipped** as `src/renderer/src/components/position-card/PmccCard.tsx`. Display derivation in `lib/pmcc-card-display.ts` (`derivePmccCardDisplay` → `ClosedPmccDisplay \| NeutralPmccDisplay \| OpenPmccDisplay`), tier 2 in `lib/pmcc-card-tier2.ts` (`pmccTier2Cells`, seven cells, last is `Entry net debit`), `Tier2Panel`, `DetailBar` (label `Detail · breakeven · max if called · Δ · extrinsic`), `CardHeader` (ticker → children → `ml-auto` spacer → price → `Open ↗`). | No longer blocked. Components go beside the card in `components/position-card/`.                                                                                                                                                                                                   |
| The card "computes three booleans for its glyphs"                                                                                            | `evaluatePmccSignals` (`src/main/core/pmcc-card.ts`) returns `{ actions, awareness }`. ◆ is the `ROLL WINDOW` action (`isInLeapsRollWindow`, 60 DTE); ⚑ is the `EARNINGS` awareness tag (print on or before the nearest short's expiry **and** within `EARNINGS_PROXIMITY_MAX_DAYS = 10`). `OpenPmccDisplay.signals` carries both.                                                                                                                                                 | Read the flags from `display.signals`, not by re-running the predicates.                                                                                                                                                                                                           |
| "The renderer cannot import `src/main/core`"                                                                                                 | False today: `lib/ivr-context.ts` imports `isIsoDay`, `lib/pmcc-card-tier2.ts` imports `main/core/pmcc-card`. (The comment on `isUsableIvrState` in `lib/ivr-tooltip.ts` is stale.)                                                                                                                                                                                                                                                                                                | The renderer-lib placement still holds, but for a different reason (ADR below).                                                                                                                                                                                                    |
| `localToday()`, `newYorkToday()`, e2e offsets from a real-clock `BASE_DAY`                                                                   | US-128: `localToday()` deleted. Main: `etDateOf(now)` from the injected clock. Renderer: `marketToday()` in `lib/app-clock.ts` (`derivePmccCardDisplay` defaults `today` to it). e2e: `E2E_NOW = 2027-07-14T16:00Z`, `E2E_TODAY`, `e2eDate(offset)` in `e2e/dates.ts`; `BASE_DAY` is the most recent weekday on or before `E2E_TODAY`.                                                                                                                                             | No new date code in this story. e2e fixtures use `daysAfterBaseDay(offset)` with the story's literal date in a comment, as `pmcc-roll-ivr-context.spec.ts` does.                                                                                                                   |
| e2e seam `WHEELBASE_FAKE_IVR`, `_test:ivr-set-outcomes`, `setIvrNow`, `okOutcome`                                                            | US-121 seam: `buildIvrLaunchEnv`, `seriesForRank(rank, { endingSessionsAgo })`, `collectIvrNow` in `e2e/ivr-helpers.ts`; earnings via `WHEELBASE_MOCK_EARNINGS` + `buildEarningsFixtures` + `runAlertEvaluation`; PMCC seeding via `seedPmcc` (`e2e/pmcc-timeline-helpers.ts`); card readers in `e2e/pmcc-card-readers.ts`.                                                                                                                                                        | e2e area rewritten against these.                                                                                                                                                                                                                                                  |
| US-114 leaves the card-vs-sheet scenario for later                                                                                           | `e2e/pmcc-roll-ivr-context.spec.ts` has `it.skip('the card and the sheet say the same thing')`. Its body reads `xyzCard(page).getByTestId('pmcc-ivr-context-short')` **without opening tier 2**.                                                                                                                                                                                                                                                                                   | Enable it in this story, and add the Detail-bar click it needs (the row only renders while tier 2 is open).                                                                                                                                                                        |

## Architecture Decisions

### ADR: The IVR reading rides on `positions:list` for every item, assessed once per underlying

- **Decision:** `listPositions` reads `readIvRankLookup` once for the distinct tickers in the
  list and puts `ivr: IvRankPair` on **every** `PositionListItem`, wheel and PMCC alike. The wheel
  card ignores it until US-88.
- **Why:** The join is by underlying, not by strategy — a strategy branch in the service would be
  a lie about the data. This mirrors the `nextEarnings` precedent already on the list item. One
  read serves the whole grid, so a dashboard of twenty positions costs one series read, not
  twenty IPC calls.
- **Alternatives considered:** A separate `ivr:get-for-positions` channel — a second round trip
  and a second cache to invalidate. Reading per card from the renderer — twenty calls. Only on
  PMCC items — the wheel card would need a second seam for US-88.

### ADR: Carry the `IvRankPair` as `ivr`, not `ivRank: AssessedIvRank | null` (changed 2026-12-11)

- **Decision:** `PositionListItemBase` gains `ivr: IvRankPair` (nested), the same field and type
  `PositionDetailResult` carries since US-114. The read passes the app's shared `IvRunState`.
- **Why:** _Changed from the first plan._ US-121 replaced the bare reading with the pair as the
  contract for every IVR surface, and `IvrCell` now takes `ivr: IvRankPair`. A bare
  `AssessedIvRank | null` would force the renderer to invent `{ reason: 'not_collected' }`, and a
  ticker mid-backfill would read "No IV rank collected" on the card while the bench shows `…`.
  Nesting keeps the union intact through `<IvrCell ivr={item.ivr} />`. The context **sentence**
  for any absence is still the story's single `n/a` row (true for every absence reason); the
  cell's tooltip says why.
- **Alternatives considered:** The story's `ivRank: AssessedIvRank | null` — see above. Spreading
  the pair flat like the bench rows — turns `PositionListItem` (already a union on
  `strategyType`) into a product of two unions for one field.

### ADR: `positions:list` stays synchronous and offline — earnings come from the store (amended 2026-12-11)

- **Decision:** Feed the lookup `readStoredLastEarnings(db, tickers, now)` — the store-only read
  US-114 added to `earnings-dates.ts` — and `readTradingCalendar(db, now)`. Never fetch; never
  refresh the calendar from the list.
- **Why:** A list call that could block on Finnhub or the market-data provider would gate the
  home screen on credentials the journal does not need (CLAUDE.md: the broker is optional;
  market facts must not gate features). The alert evaluator and the screener keep the
  `earnings_date` store warm for position tickers. A ticker the store has never seen is absent
  from the map, which the freshness engine reads as "no known print". _Amended:_ the first plan
  created `readLastEarningsFromStore`; US-114 built the same function as `readStoredLastEarnings`,
  so this story reuses it and adds nothing to `earnings-dates.ts`.
- **Alternatives considered:** Making `listPositions` async and calling `getEarningsCalendar` —
  adds network to every dashboard render. Skipping earnings — a reading that predates a print
  would show as fresh, the trap US-98 built the state to prevent.

### ADR: No outer catch around the list's IVR read (changed 2026-12-11)

- **Decision:** `listPositions` calls `readTradingCalendar`, `readStoredLastEarnings` and
  `readIvRankLookup` directly, with no `try/catch` of its own and no `positions_ivr_read_failed`
  log.
- **Why:** _Changed from the first plan's `readIvrOrEmpty`._ Each of those reads already
  degrades to "unknown" and logs its own WARN (`readTradingCalendar`: "Trading calendar has never
  been fetched; IVR freshness is unavailable" / `trading_calendar_read_failed`;
  `readIvRankLookup`: `ivr_assessment_series_read_failed`; `readRows`:
  `earnings_date_read_failed`). That satisfies CLAUDE.md's batch rule (boundary I/O degrades to
  empty + log). A second catch could only be reached by a test mock. US-114's detail read and
  `screener-shared.ts` made the same choice. The story's failure scenario (no credentials, so the
  calendar was never fetched) is met by `readTradingCalendar`'s one WARN, and every item's `ivr`
  reads `not_collected`.
- **Alternatives considered:** The story's `readIvrOrEmpty` — unreachable code that the repo's
  precedent explicitly refuses.

### ADR: The created PMCC's list row carries the same IVR join (new 2026-12-11)

- **Decision:** The read context is one type, `ListIvrRead = Pick<IvRankLookupOptions, 'now' | 'runState'>`,
  exported from `list-positions.ts`. `listPositions(db, read)` and `readPmccListItem(db, id, read)`
  take it and derive `today = etDateOf(read.now)`. `createPmccPosition` keeps US-128's
  `{ today }` and widens its clock argument to `ServiceToday & ListIvrRead`; the
  `positions:create-pmcc` handler builds `{ today: etDateOf(now), now, runState }` from one
  `getCurrentDate()` read, as `positions:get` does.
- **Why:** `useCreatePmccPosition` inserts the response's `listItem` into the cached list instead
  of refetching, on the promise that it is "the row a refetch would return". Once list items
  carry `ivr`, that row must carry the same `ivr`, or a new PMCC on an already-collected ticker
  reads `n/a` until something else refetches. One clock read per handler keeps `today` and the
  freshness instant from disagreeing.
- **Alternatives considered:** A placeholder `ivr` on the create row — a lie the list would show.
  Refetching the list after create — undoes US-129's no-refetch insert. Dropping `{ today }` from
  `createPmccPosition` for `{ now, runState }` — breaks US-128's "every writing service takes
  `{ today }`" convention that `service-today.test.ts` pins.

### ADR: The context readings live in `lib/ivr-context.ts`, which US-114 owns; this story adds only the LEAPS half (changed 2026-12-11)

- **Decision:** Extend `src/renderer/src/lib/ivr-context.ts` with `LeapsContextInput`,
  the five-row LEAPS registry and `leapsContext(input): ContextReading`. Share the existing
  withheld path (absent → unusable tier → flat-window `value: null`) between both resolvers and
  share one generic registry-row type. Reuse `ivrZone`, `IVR_THIN_BELOW`, `IVR_RICH_ABOVE`,
  `ContextTone`, `CONTEXT_TONE_CLASS` and `ContextReading` as they are.
- **Why:** _Changed from the first plan,_ which created the module. The story's own carry-over
  note says US-112 adds the LEAPS half and does not create the file. One registry per leg, both
  in one file, keeps the card and the roll sheet from disagreeing. The renderer placement still
  holds, but the first plan's reason ("the renderer cannot import `src/main/core`") is no longer
  true; the reason now is that nothing in the main process reads the zone or the copy, so
  shipping derived UI wording over IPC would put presentation in the contract.
- **Alternatives considered:** The first plan's `IVR_LOW_MAX` / `IVR_HIGH_MIN`, `low/mid/high`
  zones, `ZONE_WORD` / `ZONE_TONE` and `faceZoneLabel` — duplicates of what US-114 shipped. A
  `zone` field on the IPC reading — every consumer carries a field two surfaces read.

### ADR: The card's three flags come from the signals it already evaluated (new 2026-12-11)

- **Decision:** `deriveOpen` in `lib/pmcc-card-display.ts` builds the context input from the
  `PmccSignals` it already computes: `hasShortCall` = the item has an open `SHORT` leg;
  `leapsInRollWindow` = an action with `statusWord === 'ROLL WINDOW'` (◆); `earningsBeforeShortExpiry`
  = an awareness tag with `glyph === '⚑'`; `nextEarnings` = `item.nextEarnings`. The open display
  gains `ivrContext: { short: ContextReading; leaps: ContextReading }`.
- **Why:** The story says the booleans are "referenced, not redefined". Reading them off the
  signal result guarantees the qualifier and the glyph can never disagree, and keeps the logic in
  the pure, already-tested display derivation instead of the component.
- **Alternatives considered:** Calling `isInLeapsRollWindow` / `isEarningsProximate` again in the
  card — a second evaluation that could drift. `earningsInsideWindow` (the roll sheet's
  predicate) — it has no 10-day limit, so it is not the ⚑ predicate the story names. **Known,
  story-specified divergence:** for a rich reading with a print 11+ days out but before the
  short's expiry, the sheet reads `RICH · EVENT-DRIVEN` and the card reads `RICH`. The US-114
  card-vs-sheet test uses a thin reading, so it is unaffected.

### ADR: One number, two readings — "context" means the decision, not a second IV figure

- **Decision:** The card shows the underlying's IV rank once on the face and reads it twice in
  tier 2: what it means for the short call and what it means for the LEAPS. Per-contract IV of
  each leg (term structure) is **not** on the card.
- **Why:** IV rank is defined per underlying; there is no "short-call IVR". Rich IV is good for the
  leg you sell and bad for the leg you buy. A card that showed the number without saying which
  way it cuts for each leg would invite celebrating high IV while rolling the LEAPS into it.
  Term structure is US-113's; US-114 owns the roll-dialog panel.
- **Alternatives considered:** Each leg's contract IV from the option snapshot — that _is_ term
  structure and would pre-empt US-113.

### ADR: The face carries the number and the short-call word; tier 2 carries both sentences (placement amended 2026-12-11)

- **Decision:** Tier 1 gets one compact cell: eyebrow `IVR`, `IvrCell`, and the short-call
  reading's sub-line (`zone` word in its tone, or the withheld `title` muted). It sits after the
  header's `ml-auto` spacer, immediately left of the price block, through a new optional
  `CardHeader` slot. Tier 2 gains a second row with two cells, `Short-call IV context` and
  `LEAPS IV context`, below the seven US-108 cells. The Detail bar label appends `· IV`.
- **Why:** Whether the short call's premium is rich is a weekly question, so it earns the face;
  the LEAPS read is quarterly and belongs in tier 2. _Amended:_ placing the cell after the spacer
  keeps it "between the glyph row and the price" while leaving the header's first three children
  (ticker, badge, tags) unchanged, which US-108's e2e `headerLead` reader depends on. The context
  cells use their own test ids rather than `tier2-cell`, so US-108's "seven tier-2 cells"
  assertions stay true.
- **Alternatives considered:** A new glyph — glyphs are failure signals, silent when healthy.
  IVR only in tier 2 — hides the weekly read. Appending the two cells to `pmccTier2Cells` —
  `Tier2Cell.value` is a plain string with no tone, and it would change US-108's cell count.

### ADR: An event-driven rich reading is qualified, not celebrated

- **Decision:** When the card's ⚑ fires, a rich reading's short-call status is
  `RICH · EVENT-DRIVEN` in gold with "IV re-prices after the {date} print — don't anchor on it",
  and the face word turns gold. This is row 1 of US-114's short-call registry; the card supplies
  the ⚑ flag.
- **Why:** Epic 12 requires IVR displays to flag earnings proximity. A short sold into a
  pre-earnings IV spike collects a fat credit then gaps through the strike, with the LEAPS left to
  cover it.
- **Alternatives considered:** Suppressing the reading near earnings — the number is still true;
  the _read_ changes.

### ADR: Only a decision-usable reading gets a context sentence

- **Decision:** `isUsableIvrState` (fresh, aging) gates both cells through the shared withheld
  path in `ivr-context.ts`. Stale / expired / predates-earnings keep their `IvrCell` treatment on
  the face and read `<Tier> · —` with the one-line reason in both cells. Absent reads `n/a` ·
  "no IV rank collected"; a flat-window `value: null` reads `n/a` · "rank withheld — flat
  52-week window".
- **Why:** The bench refuses to score on an unusable reading; the card refuses to advise on one,
  with the same rule.
- **Alternatives considered:** Caveated advice on stale readings — a caveated "rich" still reads
  as rich at a glance.

### ADR: The dashboard refreshes when a reading lands out of band (amended 2026-12-11)

- **Decision:** `PositionsListPage` mounts `useIvrSnapshotUpdates()`.
- **Why:** _Amended:_ US-114 already made the hook invalidate `positionQueryKeys.all`
  (`['positions']`), which covers the list. The list page is the one surface that does not mount
  it yet.
- **Alternatives considered:** A positions-specific listener — a duplicate subscription.

## Domain review (options-expert pass, applied — unchanged)

- **Two clocks, one regime number.** The short call is checked every cycle, the LEAPS only when a
  roll is on the table; the same number answers both in opposite directions.
- **High IV flatters the LEAPS mark.** A deep-ITM LEAPS carries real vega; in rich IV some of the
  Net P&L is vega that tends to give back. The LEAPS sentence says so.
- **The roll window changes the LEAPS read.** Inside US-107's 60-day window DTE dominates: thin IV
  is "ROLL NOW", rich IV is "roll on DTE, not on price". Outside it, the read is advisory.
- **LEAPS-only is when the short-call read matters most.** Same zone, different verb.
- **Earnings-driven richness is the trap.** Qualify it whenever ⚑ fires.
- **Thresholds are conventional.** 30 / 60 are Epic 12's fixed defaults (`IVR_THIN_BELOW`,
  `IVR_RICH_ABOVE`); US-88 references them.
- **Per-leg contract IV is term structure** — US-113.

## Resolved questions

- **Does "short call context" mean the short call's own IV?** No — see the one-number ADR.
- **Does US-112 cover the PMCC detail cockpit?** No. US-118 excludes it. (`positions:get` now
  carries `ivr` for US-114's roll sheet, so a later cockpit cell has its data.)
- **Is US-108 still blocking?** No — shipped.
- **`ContextStrip`'s unused `ivRank` prop** (`components/position-cockpit/ContextStrip.tsx`)
  is pre-existing and untouched; US-88 owns the wheel badge.

## Open Questions

None blocking. Conflicts between the Linear story's Technical Notes and the code, resolved here
in favour of the code (Linear not edited — the product owner may want to update OPT-20):

- Technical Notes name `getAssessedIvrByUnderlying`, `readLastEarningsFromStore`,
  `readIvrOrEmpty` / `positions_ivr_read_failed`, `PositionListItem.ivRank: AssessedIvRank | null`,
  hand mirrors in `preload/index.d.ts` / `api/positions.ts`, `IVR_LOW_MAX` / `IVR_HIGH_MIN`,
  `faceZoneLabel`, `IvrFaceCell` / `IvrContextCells` under `components/pmcc/` mounted by
  `PmccPositionCard`, and "the `positions:list` handler is unchanged". All superseded above (the
  handler now passes `runState`).
- Out of Scope says "IV rank on `positions:get`"; US-114 already put it there. Nothing in this
  story touches it.
- The story's "renderer cannot import `src/main/core`" rationale is no longer true.

For the epic (unchanged): where the PMCC detail page shows IV rank; whether US-88's wheel badge
adopts the same face cell.
