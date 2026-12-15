# Research: US-122 — Review a PMCC screener match in the PMCC entry form

Story: Linear [OPT-28](https://linear.app/optionswheel/issue/OPT-28) (`US-122`), Epic 09. Linear
is the source; there is no story file. The story was reconciled with the shipped US-129
([OPT-34](https://linear.app/optionswheel/issue/OPT-34)) on 2026-12-11, before this plan was
written. This plan builds on the reconciled text.

## Sources read

- OPT-28 (description, AC, UI Changes, Technical Notes; no comments) and OPT-34 (US-129, Done).
- Spec: `docs/spec/features/us-68-promote-result-to-new-wheel.md`,
  `docs/spec/features/us-101-open-pmcc-position.md`, ADRs `new-route-is-list-with-sheet-open.md`,
  `wouter-hash-routing-query-prefill.md`, `call-chain-picker-client-side-delta-band.md`,
  `draft-retention-both-forms-mounted.md`.
- Plans: `plans/us-129/` (research, plan, quickstart), `plans/us-68/` (contract
  `promote-navigation.md`), `plans/us-110/`.
- Source: `PmccEntryForm.tsx`, `PmccLegSection.tsx` (`PmccLegPick` / `PmccLegFill`),
  `ExpirationStrikePicker.tsx`, `FillDetails.tsx`, `PmccStepTabs.tsx`, `PmccCashFlows.tsx`,
  `NewPositionSheet.tsx`, `NewWheelForm.tsx`, `PromotedFormChrome.tsx`, `PromotedQuoteNotice.tsx`,
  `PromoteProvenance.tsx`, `MatchingDiagonalCard.tsx`, `BenchDetailMatch.tsx`, `BenchGrid.tsx`,
  `WatchlistPage.tsx`, `lib/promote.ts`, `lib/pmcc-entry.ts`, `lib/pmcc-entry-steps.ts`,
  `hooks/usePromotedQuote.ts`, `hooks/usePromoteBanner.ts`, `hooks/usePmccLegChain.ts`,
  `hooks/useCallChain.ts`, `schemas/pmcc-entry.ts`, `src/main/core/pmcc-screener.ts`
  (`PmccLeg`, `PmccScoredCandidate`), `src/main/core/pmcc-rules.ts`, `src/shared/option-symbol.ts`.
- E2E: `e2e/promote-to-trade.spec.ts`, `e2e/screener-helpers.ts` (runtime env mutation),
  `e2e/pmcc-screener-helpers.ts` (`BENCH_DIAGONALS`), `e2e/dates.ts` (US-128 pinned clock),
  `e2e/pmcc-entry-steps-helpers.ts`.
- Mockups: there is no `mockups/us-122-*.mdx`. Two consolidated mockups cover the story:
  `mockups/epic-09-pmcc-screener.mdx` (`diagonal detail`, `review trade` presets: the card action)
  and `mockups/epic-09-pmcc-new-position.mdx` (`promoted-*` presets: the strip, every banner, the
  figures). The sheet mockup **predates US-129**: its single-page leg sections, quote blocks and
  empty fill after a re-pick are superseded. Use it for banner copy, tones and figures only; use
  US-129's shipped form for layout.

## What US-129 changed for this story (the reconciliation)

| Story element (before)                                      | Shipped by US-129, and now in OPT-28                                                            |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| One long PMCC form, contract `<select>` per leg             | Steps `1 · LEAPS`, `2 · Short call`, `3 · Fills`; expiration buttons + strike ladder            |
| Per-leg quote block (`Bid · Ask · Mid · Δ`, time)           | Gone. Fills rows show `mid 10.30 · Δ 0.81` from the leg's live chain quote                      |
| `Actual purchase / share`, `Actual sale / share`            | `Bought at / share`, `Sold at / share`                                                          |
| `Total leg fees` + `Fill date` per leg                      | `FillDetails`: one `Filled today · $0.00 fees · Edit` line                                      |
| Re-pick a promoted contract → fill empty                    | A pick writes the new contract's mid into the fill (US-129 `select()`)                          |
| Promoted sheet layout unspecified                           | Opens on `3 · Fills` with both legs set (US-129's own Out of Scope note)                        |
| Short-expiration validation by editing the Expiration input | Manual entry on `2 · Short call`; a failed Record PMCC returns to that step with its tab marked |

## Story facts checked

Valuation date Friday 2026-09-18; XLF last $51.20 (US-110 fixture `BENCH_QUOTES`).

| Fact                                         | Check                                                                                                                                               |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Jan 21 '28 · 490 DTE`                       | 2026-09-18 → 2028-01-21 = 490 days; ≥ 180 (LEAPS preset window)                                                                                     |
| `Oct 23 '26 · 35 DTE`                        | 35 days, inside 20–45                                                                                                                               |
| LEAPS row is in the entry ladder             | Δ 0.81 in 0.70–0.85; strike 42 ≤ 51.20 (`strikeBounds` side `below`)                                                                                |
| Short row is in the entry ladder             | Δ 0.29 in 0.25–0.35; strike 53 ≥ 51.20                                                                                                              |
| Step tab labels                              | `pickLabel` → `Jan 21 '28 $42`, `Oct 23 '26 $53` (`fmtStrikeShort`)                                                                                 |
| Cash flows at 10.30 / 0.64                   | 1,030.00 − 64.00 = **966.00**; width 11.00; 9.66 / 11 = 87.818 → **87.82%**                                                                         |
| Moved, LEAPS 10.85                           | threshold max(0.05, 0.515) = 0.515 < 0.55 → moved; 10.85 − 0.64 = **10.21**; 10.21 / 11 = **92.82%**                                                |
| Moved, short 0.55                            | threshold max(0.05, 0.032) = 0.05 < 0.09 → moved; 10.30 − 0.55 = **9.75**; **88.64%**                                                               |
| Moved, both                                  | 10.85 − 0.55 = **10.30**; **93.64%**                                                                                                                |
| Match, 10.60 / 0.68                          | 0.30 < 0.515 and 0.04 < 0.05 → no move                                                                                                              |
| Edited, 10.40                                | 1,040.00 − 64.00 = **976.00**; 9.76 / 11 = **88.73%**                                                                                               |
| Replacement $54 (Δ 0.26, mid 0.48)           | in the short band, strike ≥ 51.20; fill becomes **0.48**                                                                                            |
| $54 does not displace XLF's $53 on the bench | $54: 0.48 / 9.82 × 365 / 35 ÷ 0.26 = 1.96 < $53's 2.38, so the screener still ranks the $53 diagonal (add the $54 fixture only in that spec anyway) |
| Hand-entered short expiring 2028-01-21       | equal to the LEAPS expiration → `Short call must expire before the LEAPS call.` on `short.expiration`                                               |
| `Filled today · $0.00 fees`                  | `EMPTY_PMCC_DEFAULTS(today)` fill dates are today; fees `0.00`                                                                                      |

**E2E dates.** The e2e suite runs at `E2E_NOW` 2027-07-14 (US-128), and US-110's fixtures are
offset-based (`LEAPS_FAR_OFFSET` 490, `SHORT_OFFSET` 35). Specs derive every date label from the
offsets, as `pmcc-screener-helpers.ts` does. The malformed-handoff examples need offsets too
(`e2eDate(-7)` for the expired short, the LEAPS/short swap for the ordering case), or a literal
2026 date would fail the codec for the wrong reason.

## Architecture Decisions

### ADR: A promoted entry is a ready-made ladder pick that opens on Fills

- **Decision:** `PmccEntryForm` takes an optional `promoted: PmccPromotedCandidate`. When it is set,
  `defaultValues` hold, per leg, the `contractId` (rebuilt with
  `buildOccSymbol({ instrumentType: 'CALL' })`), `strike` (2 dp), `expiration` and `fillPrice` (the
  promoted mark), plus `ticker`, `contracts: '1'` and `thesis`. `step` starts at `'fills'`. Fees and
  fill dates keep `EMPTY_PMCC_DEFAULTS(today)`.
- **Why:** US-129 says a promoted entry should open on `3 · Fills` with both legs set. Seeding
  `contractId` makes the leg exactly what a ladder tap would have made: `usePmccLegChain` keeps and
  holds that contract's quote (`keepContractId`), so the Fills hint shows, the ladder opens on the
  promoted expiration with its row pressed (`defaultExpiration`), and `reachableSteps` already
  allows Fills. No new step logic is needed.
- **Alternatives considered:** Seed the legs as manual entries (no `contractId`). Rejected: no
  Fills hint, the pick step would open in manual mode, and AC "opening the 1 · LEAPS step shows …
  the $42.00 row selected" would fail. Open on `1 · LEAPS`. Rejected by US-129's note and the AC.

### ADR: "Still promoted" is derived from the leg's contract, not stored

- **Decision:** A leg is promoted while `${leg}.contractId === promotedContractId(promoted, leg)`.
  Nothing else tracks it.
- **Why:** Every way of replacing a contract already changes `contractId`: a ladder pick of another
  row (`select()`), `Not listed?` (`enterManually` clears it), `Pick from the chain` (clears it),
  and a ticker edit (`restartLegs` clears it). Re-picking the same promoted row keeps the leg
  promoted, which is right: it is the same option, and its fill now differs from the promoted mark,
  so the `edited` banner names it. A stored flag would need a writer at each of those four places.
- **Alternatives considered:** A `promotedLegs` state set from `onPicked`. Rejected: `onPicked`
  fires for a same-row re-pick too, and manual entry and ticker edits do not call it.

### ADR: A re-pick fills in the new contract's mid (reconciled with US-129)

- **Decision:** Replacing a promoted contract runs US-129's `select()` unchanged: the fill becomes
  the new contract's mid, and the leg stops being promoted, so the banner stops comparing it.
- **Why:** That is what every pick does since US-129 (its ADR "A pick fills in the mid"). The
  story's domain rule still holds: the promoted $0.64 never survives under a $54 strike. OPT-28's
  scenario was updated to this on 2026-12-11.
- **Alternatives considered:** Clear the fill on a promoted leg's re-pick only. Rejected: a special
  case that contradicts every other pick in the same form.

### ADR: PMCC promote lives beside US-68's, not inside its functions

- **Decision:** A new module `src/renderer/src/lib/pmcc-promote.ts` holds the PMCC codec
  (`buildPmccPromoteSearch`, `parsePmccPromotedParams`), `promotedContractId`, the banner state
  machine (`derivePmccPromoteBanner`) and all its copy (`pmccPromoteBannerMessage`). It reuses
  US-68's `markMovedMaterially` and `isPremiumOverridden` from `lib/promote.ts`, which only gains
  exports for `instantSchema`. `buildPromoteSearch`, `parsePromotedParams`, `derivePromoteBanner`
  and `promoteBannerMessage` are unchanged.
- **Why:** The story requires the wheel codec byte-for-byte unchanged and the promote-to-trade e2e
  unmodified. The PMCC banner differs in shape (per-leg lists, a `missing` kind, plural copy:
  "Couldn't refresh quotes"), so growing `derivePromoteBanner`'s input would change a shipped,
  fully tested function for no wheel benefit. The story's intent, "all copy in one place so
  component, unit tests and e2e assert the same literals", holds per strategy.
- **Alternatives considered:** Extend `derivePromoteBanner` with a per-leg input, as the Technical
  Notes sketch. Rejected for the reasons above; this is an implementation choice, not a behaviour
  change.

### ADR: One one-shot snapshot query for both legs; `missing` is per leg

- **Decision:** `hooks/usePromotedQuote.ts` gains `usePromotedSnapshots(symbols)`: one TanStack
  query over `getOptionSnapshots(symbols)` with US-68's settings (`staleTime: Infinity`,
  `gcTime: 0`, `retry: false`, no polling, no focus refetch) under a new key
  `marketDataQueryKeys.promotedQuotes(symbols)`. A rejected query or `unavailable: true` is
  `'failed'` for every leg; a fulfilled answer with no snapshot for a symbol is `'missing'` for that
  leg. `usePromotedQuote` (wheel) becomes a wrapper that maps `'missing'` to `'failed'`, which is
  what it returns today.
- **Why:** The story's Technical Notes ask for this. One request means one outcome for an outage,
  and "missing" can only be told apart from "outage" when the provider answered.
- **Alternatives considered:** Two `usePromotedQuote` calls. Rejected: two requests could disagree
  (one failed, one landed), a state the banner has no copy for.

### ADR: The banner reads the one-shot snapshot; the Fills hint reads the polled chain

- **Decision:** The banner and the strip's instant come from `usePromotedSnapshots`. The Fills
  rows' `mid · Δ` hint stays US-129's: `usePmccLegChain`'s held quote, polled every 60 s.
- **Why:** US-68 deliberately made the banner a point-in-time confirmation, because a polled source
  would keep flipping it while the trader types. The hint is US-129's live reference and must not
  change behaviour for non-promoted entries. In the e2e fake both read the same fixture, so the AC
  values agree. In production they can differ by up to one poll, and each says what it is.
- **Alternatives considered:** Feed the banner from the chain. Rejected: the chain is filtered to
  the entry presets' DTE and delta windows, so an out-of-band promoted contract would read as
  "missing" when it is merely filtered, and the banner would re-evaluate every minute. Feed the hint
  from the snapshot. Rejected: it changes US-129's hint for one entry path.

### ADR: The PMCC codec normalises like a pick and rejects impossible pairs

- **Decision:** `buildPmccPromoteSearch` writes `promoted=1&strategy=PMCC&ticker=…&longStrike=…`
  `&longExpiration=…&longMark=…&shortStrike=…&shortExpiration=…&shortMark=…&quotedAt=…[&thesis=…]`.
  Strikes are `Decimal#toString` (`'42.0000'` → `'42'`, as US-68). Marks are 2 dp `ROUND_HALF_UP`,
  the format `toContractSelection` gives a picked fill. `quotedAt` is the candidate's `timestamp`
  (already the newer leg's). `parsePmccPromotedParams(search, today)` returns `null` unless
  `promoted=1` and `strategy=PMCC` and every field parses, both expirations are after `today`, the
  short expires before the long (`shortExpiresBeforeLeaps`) and the short strike is above the long
  (`shortStrikeAboveLeaps`), both from `src/main/core/pmcc-rules.ts`. `today` is `marketToday()`.
- **Why:** Story Technical Notes; the pure `pmcc-rules` predicates are the same ones US-101's
  validation uses, so the codec cannot disagree with them.
- **Alternatives considered:** Carry `contractId`s instead of strike + expiration. Rejected: the
  form needs strike and expiration anyway, and `buildOccSymbol` rebuilds the id from them.

### ADR: The sheet honours `strategy=PMCC` and passes the ticker to the PMCC form

- **Decision:** `NewPositionSheetContent` reads `strategy` once with the other params: initial
  `strategy` state is `'PMCC'` when `strategy=PMCC`; `pmccPromoted` comes from
  `parsePmccPromotedParams(search, marketToday())`; `PmccEntryForm` receives `defaultTicker` (today
  only `NewWheelForm` does) and `promoted`. The consume-on-mount `replaceState` is unchanged; it
  already keys off the raw `promoted` param.
- **Why:** AC "A malformed or expired handoff opens a plain PMCC entry … Ticker XLF". Today a
  `?ticker=` never reaches the PMCC form.
- **Alternatives considered:** None worth recording.

### ADR: Promoted fills carry US-68's "from screener — editable" hint

- **Decision:** `PmccLegFill` gains an optional `hint` prop, passed to its fill `Field`. The entry
  form passes `from screener — editable` while the leg is promoted.
- **Why:** UI Changes asks for "accented editable defaults"; US-68's form marks its promoted premium
  the same way. No AC asserts the hint, so it is a pattern match, not a new rule.
- **Alternatives considered:** A gold border on the input. Rejected: `NumberInput` has no accent
  variant, and the hint already exists in the design system.

## Open Questions

<!-- NEEDS CLARIFICATION: Where does Cancel return? AC "Review trade never records a position" says
"returns to the bench with XLF still selected", and UI Changes says the sheet "opens over the
bench". Shipped US-101 (ADR new-route-is-list-with-sheet-open) renders `#/new` as the positions list
with the sheet open, and Cancel navigates to `#/`. The wheel's US-68 promote behaves the same way
today. WatchlistPage also unmounts on navigation, so its `selected` state cannot survive. This
predates US-129, so it was not changed in Linear. Options: (a) amend the AC to "closes the sheet,
records nothing, and returns to the positions list", matching the wheel; (b) new work: the sheet
returns to the page that opened it and the bench restores its selection, which also changes the
wheel path. The plan assumes (a): Area 7 changes nothing about closing, and the e2e asserts the
sheet closes and nothing is recorded, with the destination assertion pending this answer. -->

<!-- NEEDS CLARIFICATION: Banner copy for states the AC does not spell out. (1) After a contract
replacement, only promoted legs are compared: the plan lists only those legs in the moved / edited
/ match copy ("Fresh quotes LEAPS $10.60 — no material move from the promoted marks.") and drops
the "net debit at fresh marks" clause from moved, because the promoted strike width no longer
describes the pair. With no promoted leg left, the banner is `none` (the strip stays). The mockup's
`promoted-replaced` preset ("the banner compares the LEAPS only") supports this. (2) Both legs
missing: "The $42.00 LEAPS expiring Jan 21, 2028 and the $53.00 short call expiring Oct 23, 2026
are no longer in XLF's chain — pre-filled from the 10:42:15 screener snapshot. Choose contracts or
enter your fills manually." (3) Edited on both legs: "(LEAPS $10.40 vs $10.30 · short $0.60 vs
$0.64)", joined like moved. Confirm or replace the copy; the plan builds these defaults in Area 2. -->

**Story contradiction (not blocking).** OPT-28's Technical Notes say `pmcc-screener.spec.ts` must
pass unmodified, but that spec (lines ~236–244) and `MatchingDiagonalCard.test.tsx` ("offers no
Review trade action") assert US-110's _absence_ of the action this story adds. Both assertions
flip in Area 8; every other line of those files stays as is.

Assumptions the plan makes without asking (mechanical, from shipped behaviour):

1. The strip reads `⊞ Promoted from Screener · PMCC` and `Quoted HH:mm:ss`, where the time is the
   newest fresh leg timestamp that landed, else the screener's `quotedAt`.
2. `missing` names the leg that is missing; when the LEAPS is missing and the short landed, the
   short's fresh mark still feeds no `moved`/`match` banner, because `missing` outranks them.
3. Re-picking the same promoted row keeps the leg promoted (see ADR above).
4. No logging: renderer only, as US-68.
