# Research: US-112 — IV rank on the PMCC position card, read for the short call and the LEAPS

Story: Linear [OPT-20](https://linear.app/optionswheel/issue/OPT-20) (refined 2026-09-21; the
"Carried over from US-114" section added 2026-12-11; no comments). It was marked Done by mistake
on 2026-10-01 and moved back to Backlog on 2026-12-09; it has never been built.
Mockup: `mockups/us-112-pmcc-card-ivr-context.mdx` (15 presets, one per scenario state).

This plan replaces the 2026-09-21 plan that sat in this folder. That plan predates US-108's card,
US-121's IV history, US-114's roll-sheet context and US-128's one clock, and most of what it
planned to build now exists under other names. Re-planned against `main` at `cd16353`
(2026-12-11).

## What the story assumed vs what the code holds (verified 2026-12-12)

| Story assumption | Current code | Consequence |
| --- | --- | --- |
| `PositionListItem.ivRank: AssessedIvRank \| null` | US-121 made the `IvRankPair` (`{ ivRank, ivRankAbsence }`, exactly one non-null) the contract for every IVR surface. `IvrCell` takes `ivr: IvRankPair`. US-114 put `ivr: IvRankPair` on `positions:get`. | The list item carries `ivr: IvRankPair`, named and shaped like the detail's. ADR "Carry the pair". |
| `getAssessedIvrByUnderlying(db, tickers, { now, calendar, lastEarnings })` | Replaced by US-121's `readIvRankLookup(db, tickers, { now, calendar, lastEarnings, runState })` in `services/iv-rank-lookup.ts`. | The list read calls `readIvRankLookup` with the app's shared `IvRunState`. |
| A new store-only `readLastEarningsFromStore` | US-114 shipped it as `readStoredLastEarnings(db, tickers, now)` in `services/earnings-dates.ts`. | Reused as is. |
| A `readIvrOrEmpty` wrapper logging `positions_ivr_read_failed` | US-114 rejected the outer catch: `readTradingCalendar`, the earnings `readRows` and `readIvRankLookup`'s series read each degrade to "unknown" with their own WARN. | No wrapper. The failure WARN is the calendar's own. ADR "No outer catch". |
| `listPositions(db, { now })` gains a defaulted clock | Already done by US-128: `listPositions(db, { now })`; the handler passes `getCurrentDate()`. | Only `runState` is added. |
| `lib/ivr-context.ts` is new, with `IVR_LOW_MAX` / `IVR_HIGH_MIN` and zones `low` / `mid` / `high` | US-114 created it: `IVR_THIN_BELOW = 30`, `IVR_RICH_ABOVE = 60`, `ivrZone` → `thin` / `fair` / `rich` (30 and 60 are fair), `CONTEXT_TONE_CLASS`, `ContextReading` (`read` / `withheld`), the six-row short-call registry, `shortCallContext`, `earningsInsideWindow`. Withheld statuses are `Stale · —`, `Expired · —`, `Predates earnings · —`. | This story adds the LEAPS registry and `leapsContext` to that file. The shipped names stand; the story's names are not introduced. |
| `PmccPositionCard`, a glyph row, and three booleans the card "already computes" | The card is `components/position-card/PmccCard.tsx`, driven by `lib/pmcc-card-display.ts`. Signals come from `evaluatePmccSignals` (`core/pmcc-card.ts`): ◆ is the `ROLL_WINDOW` action (`isInLeapsRollWindow(leaps.dte)`, 0 to 60 DTE); ⚑ is the `EARNINGS` awareness tag (`isEarningsProximate`: the print within **10 days** and on or before the nearest short's expiry). Neither boolean is kept on the display, and `PmccAction` has no `code`. | The display derives the three inputs itself from the same predicates. ADR "The card's three inputs" and Product call 1. |
| A tier-2 "cell primitive" takes the two cells | `Tier2Panel` renders `Tier2Cell { label, value, note }` from `lib/pmcc-card-tier2.ts`; the last cell is **Entry net debit**. A cell has no tone. | The two context cells get their own row component after `Tier2Panel`, styled like its cells, with a toned status word. |
| Detail bar label | `DetailBar.tsx`: `Detail · breakeven · max if called · Δ · extrinsic`. | Append ` · IV`. |
| `useIvrSnapshotUpdates` also invalidates `['positions']`; `PositionsListPage` mounts it | US-114 added `positionQueryKeys.all` to the hook. Only `WatchlistPage` and `PositionDetailPage` mount it. | Mount it on `PositionsListPage`; the hook is unchanged. |
| The list read is the only source of list rows | `createPmccPosition` returns `listItem` from `readPmccListItem` and the renderer inserts it into the cached list without a refetch. `lib/position-list-items.ts` builds a wheel row client-side after `positions:create`. | Both must carry `ivr`. ADR "Every list-row producer carries the pair". |
| e2e on the story's literal dates (2026-11-06, 2027-07-20) | US-128 pinned the e2e clock at `E2E_NOW = 2027-07-14T16:00Z`. IVR specs anchor to `BASE_DAY` and use offsets. | Offsets from `BASE_DAY` that keep every date relationship, as US-114's spec does. |
| Zone edges at 29.9 and 60.1 | `computeIvMetrics` (`core/iv-metrics.ts`) rounds the rank to a whole number with ROUND_HALF_UP, so a stored reading is never 29.9 or 60.1. | The registry tests take the story's exact edges (the `ivrZone` Decimal compare handles them). The e2e outline asserts the nearest whole ranks the app can produce: 29 thin, 30 fair, 60 fair, 61 rich. |
| US-114 left `it.skip('the card and the sheet say the same thing')` | Present in `e2e/pmcc-roll-ivr-context.spec.ts`. Its body reads `pmcc-ivr-context-short` off the card, but the context cells live in tier 2, which starts closed. | Enable it and add one step that opens the card's Detail bar first. |

## Architecture Decisions

### ADR: Carry the pair on every list item as `ivr`

- **Decision:** `PositionListItemBase` gains `ivr: IvRankPair`, the same name and type `PositionDetailResult` carries. Every item, wheel and PMCC, open and closed, carries it.
- **Why:** Since US-121 the pair is the contract for every IVR surface, and `IvrCell` takes it whole. One name on both payloads means the card, the cockpit and the roll sheet pass the same value the same way. The absence reason lets the card show `…` while a collection runs, exactly as the bench does ("exactly as the watchlist bench renders that state").
- **Alternatives considered:** The story's `ivRank: AssessedIvRank | null`. Rejected because the renderer would have to invent an absence to feed `IvrCell`, and "collecting" would read as "never collected".

### ADR: One stored-IVR read, shared by the list and the detail

- **Decision:** New `src/main/services/stored-iv-ranks.ts` exports `readStoredIvRankPairs(db, tickers, { now, runState }): Map<string, IvRankPair>`. It reads `readTradingCalendar(db, now)` once and `readStoredLastEarnings(db, tickers, now)` once for all tickers, then calls `readIvRankLookup`. `listPositions` calls it once per read with the distinct tickers. `getPositionDetail`'s private `readIvContext` moves onto it, with its result and log lines unchanged.
- **Why:** The detail and the list would otherwise assemble the same calendar, last-print and lookup trio twice. One read per list call, not per ticker, is also what makes "one warning is logged for the failed read" true: a never-fetched calendar logs its WARN once per read.
- **Alternatives considered:** Put the helper in `iv-rank-lookup.ts`. Rejected because the screeners call that module with their own calendar and earnings inputs; pulling the two stores into it widens its imports for every caller. Copying `readIvContext` into `list-positions.ts`. Rejected as duplication.

### ADR: No outer catch around the list IVR read

- **Decision:** `listPositions` does not wrap the IVR read in `try/catch` and logs no `positions_ivr_read_failed`. "A failed IV-rank read leaves the dashboard intact" is met by `readTradingCalendar` returning an empty calendar with its own WARN (`Trading calendar has never been fetched; IVR freshness is unavailable`), which `readIvRankLookup` turns into an absence for every ticker.
- **Why:** US-114's ADR, for the same reason: every read underneath already degrades and logs, so an outer catch is reachable only from a mock and would hide a real defect.
- **Alternatives considered:** The story's `readIvrOrEmpty`. Rejected for the reason above.

### ADR: `positions:list` stays synchronous and offline

- **Decision:** The handler becomes `listPositions(db, { now: getCurrentDate(), runState })`, using the `runState` that `registerPositionsHandlers` already receives (US-114). It never calls `ensureTradingCalendar` or the earnings provider.
- **Why:** The dashboard must load with no broker and no market-data credentials. The collector, the alert evaluator and the screener keep the calendar and `earnings_date` stores warm for position tickers.
- **Alternatives considered:** An async handler that refreshes the calendar first. Rejected: the most basic read would depend on a provider.

### ADR: Every list-row producer carries the pair

- **Decision:** `toListItems` takes `{ now, runState }` and does the IVR join, so `listPositions` and `readPmccListItem` both carry it. `readPmccListItem(db, positionId, clock)` takes `ListReadClock = { now, runState }` and derives `today = etDateOf(now)`. `createPmccPosition`'s clock argument becomes `PmccCreateClock = { today, now, runState }`; the handler builds it from one `getCurrentDate()` read. `createPmccPosition` starts the on-demand collection **before** it reads the list row, so a new ticker's row reads `pending` (`…`) rather than `n/a` while its first collection runs; `collect` marks pending synchronously before its first `await` (Product call 2). The renderer's client-built wheel row (`toWheelListItem`) carries `{ ivRank: null, ivRankAbsence: { reason: 'not_collected' } }`; the wheel card never reads it and the next list fetch replaces it.
- **Why:** The renderer inserts the create response's `listItem` into the cached list as-is. A row without `ivr` would break the type and the card. Building it with the list's own code keeps "the row a refetch would return" true.
- **Alternatives considered:** Make `ivr` optional on the base. Rejected because every consumer would then handle "missing" as a third state the pair exists to remove. Cost of the chosen route: the 48 test calls that pass `{ today: … }` to `createPmccPosition` and the 7 that pass it to `readPmccListItem` change mechanically to spread a new `TEST_IVR_READ` from `src/main/test-utils.ts`.

### ADR: The LEAPS half lands in the existing `lib/ivr-context.ts`

- **Decision:** Add `LeapsContextInput`, `LEAPS_CONTEXT` (five ordered rows resolved with `find`), `leapsContext(input): ContextReading` and `ivrFaceWord(reading)` to `src/renderer/src/lib/ivr-context.ts`. The withheld resolution `shortCallContext` does today (absence, then an unusable tier, then a flat window) moves into one private `withheldReading(ivr)` that both resolvers call, so the two cells cannot disagree on what is usable.
- **Why:** The story's "Carried over from US-114" section and the module's own header. One withheld path is the story's "one definition of usable".
- **Alternatives considered:** A second module for the LEAPS read. Rejected: the story asks for one registry file.

### ADR: The card's three inputs come from the predicates the card's signals use

- **Decision:** For an open card only, `derivePmccCardDisplay` computes `hasShortCall = shorts.length > 0`; `leapsInRollWindow = isInLeapsRollWindow(leaps.leg.dte)` (the predicate behind ◆); `earningsBeforeShortExpiry = shorts.length > 0 && earningsInsideWindow(item.nextEarnings, shorts[0].leg.expiration)` (the roll sheet's predicate, judged against the nearest short, the leg ⚑ judges). Product call 1 is the alternative.
- **Why:** "Referenced, not redefined". Reading ◆ back out of `signals.actions` would mean matching on a glyph string, because `PmccAction` has no `code`.
- **Alternatives considered:** Add `code` to `PmccAction` and test `actions.some(a => a.code === 'ROLL_WINDOW')`. Rejected: it changes a core type to get a boolean the predicate already gives.

### ADR: The display carries the IVR read; the components only render it

- **Decision:** `OpenPmccDisplay` gains `ivr: PmccIvrDisplay = { pair, face, short, leaps }`, where `face = ivrFaceWord(short)` and `short` / `leaps` are the two `ContextReading`s. Closed and neutral displays carry none, and the card renders `—` in the face slot for them. New components `components/pmcc/IvrFaceCell.tsx` and `components/pmcc/IvrContextRow.tsx` render it.
- **Why:** The card's rule: every decision and figure lives in `pmcc-card-display.ts`; `PmccCard.tsx` composes. A closed card cannot carry a read by type.
- **Alternatives considered:** Call the resolvers inside the components. Rejected: the face word's tone depends on the short-call reading, so the face and the tier-2 cell would compute it twice.

### ADR: The face word follows the short-call reading

- **Decision:** `ivrFaceWord(short)` returns `{ word: zone, tone: short.tone }` for a read and `{ word: title, tone: 'muted' }` for a withheld one. So an event-driven rich reading shows `rich` in gold, and a stale one shows `Stale` muted; a flat window and an absence show `n/a`, which `IvrFaceCell` drops because `IvrCell` already reads `n/a`.
- **Why:** Story UI Changes ("in the short-call context's tone … or the freshness title in muted"). It is the face word `IvrRollContext` already shows; this names that rule once so the card and the sheet share it.
- **Alternatives considered:** A zone-only tone. Rejected: it would show green over a gold `RICH · EVENT-DRIVEN`.

### ADR: Placement on the card

- **Decision:** `IvrFaceCell` is the last child of `CardHeader`, after `SignalTags`, so the header reads ticker, PMCC badge, glyphs, IVR, spacer, price, Open ↗. `IvrContextRow` renders after `Tier2Panel` inside the tier-2 region: a two-cell row in `Tier2Panel`'s cell styling (eyebrow label, toned status word, muted sentence). `DetailBar` reads `Detail · breakeven · max if called · Δ · extrinsic · IV`.
- **Why:** Story and mockup. A separate row keeps `Tier2Cell` tone-free for the seven existing cells and guarantees "on their own row".
- **Alternatives considered:** An optional `tone` on `Tier2Cell` and two more cells. Rejected: `Tier2Panel`'s auto-fit grid would flow them onto Entry net debit's row.

### ADR: Refresh is the US-114 hook, mounted on the dashboard

- **Decision:** `PositionsListPage` calls `useIvrSnapshotUpdates()`. The hook already invalidates `positionQueryKeys.all`.
- **Why:** One line; the list query key is that prefix.

### ADR: e2e uses offsets from `BASE_DAY` in a new spec, sharing US-114's harness

- **Decision:** New `e2e/pmcc-card-ivr-context.spec.ts`. The launch, seed and offset pieces US-114's spec keeps private (`launch`, `dispose`, `leg`, `seedXyz`, `background`, `xyzAt`, `OFFSET`, `RANK`, `AGE`, `calendarWarnings`) move to a new `e2e/pmcc-ivr-fixtures.ts` and both specs import them. Story dates map to offsets, keeping each relationship: valuation 2026-11-06 → `BASE_DAY`; short expiring 2026-11-20 → `BASE_DAY + 14`; LEAPS at 59 DTE → LEAPS expiring `BASE_DAY + 59`. The event scenario mirrors 2026-11-16 / 11-18 / 11-20 as a short expiring `BASE_DAY + 4` with earnings at `+2` (inside 10 days, so ⚑ shows), then earnings at `+5` (after expiry: plain RICH). Zone edges run 29, 30, 60 and 61 end to end and the exact 29.9 and 60.1 in the unit tests (see the zone-edges row of the story-vs-code table).
- **Why:** US-128 pinned the e2e clock, not to the story's dates. Each scenario asserts relationships (inside or outside the window, 59 vs 60 DTE), not literals.
- **Alternatives considered:** Add the card scenarios to US-114's spec. Rejected: one spec per story is the repo convention, and that spec is already 645 lines.

## Domain review (options pass, carried from the 2026-09-21 plan and re-checked)

- One number, two decisions in opposite directions. The short call is short vega and likes rich IV; the LEAPS is long vega and is dearer to buy or roll in rich IV. The card says which way it cuts for each leg, so the LEAPS cell is never green when the short cell is (except FAIR, which is neutral on both).
- High IV flatters the LEAPS mark. A deep-ITM far-dated call still carries real vega, so the rich LEAPS sentence says "some of this P&L is vega".
- Inside the 60-day roll window DTE dominates: low IV there is the ideal roll (`ROLL NOW`); high IV there is "roll on DTE, not on price". Outside the window the LEAPS read is advisory.
- The LEAPS-only state is when the short-call read matters most (uncovered days are idle capital), which is why short registry rows 3 and 5 speak to the next sale.
- Pre-earnings richness is the trap: a fat credit sold into an IV spike. A short call whose window spans the print has event premium in its price whether the print is 3 or 25 days away. That is the reasoning behind Product call 1's default.
- Only fresh and aging readings get advice (`isUsableIvrState`), the bench's rule.

## Product calls for John

1. **Which earnings rule qualifies a rich reading on the card?**
   - **Default: the whole short-call window** (`earningsInsideWindow`: the print on or before the nearest short's expiration), the rule US-114's roll sheet already uses. The card and the sheet then always agree, which is what the carried-over "card and the sheet say the same thing" test checks. The cost: when the print is 11 or more days out but still before the short expires, the card reads `RICH · EVENT-DRIVEN` (and a gold `rich`) with no ⚑ in the header, because ⚑ fires only within 10 days.
   - **Alternative: the ⚑ rule** (print within 10 days and before the short's expiry), as the story's text says. The glyph and the qualifier then always appear together, but the card can read plain `RICH` while the roll sheet reads `RICH · EVENT-DRIVEN` for the same short and print.
   - Every OPT-20 scenario passes under either rule: its prints are 2 days out or after the expiry.
2. **A new PMCC shows `…` until its first IV reading lands.** Default: yes. The create flow starts the collection before it builds the row, so a brand-new ticker's card reads `…` (collecting) instead of `n/a` (never collected) for the minute or so the first backfill takes. Alternative: keep today's order, and the card reads `n/a` until the reading lands and refreshes it.

## Open Questions

None blocking. The plan and tasks follow the two defaults above. Linear OPT-20's Technical Notes name the pre-US-121 functions; the build follows this document, and the story's notes can be refreshed when it moves to In Progress.
