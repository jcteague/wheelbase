# Research: US-130 — Change the delta band the PMCC contract picker lists

Story: Linear [OPT-35](https://linear.app/optionswheel/issue/OPT-35) (`US-130`), Epic 09. Linear
is the source; there is no story file. Blocked by US-129 (OPT-34, shipped in `ec1e30b`); related
to US-110 (OPT-18).

## Status

**Phase 0 stops here.** The story itself marks persistence as an open question to "decide before
planning", and the two options produce different data models, contracts and plan areas. Every
other decision is resolved below. Phase 1 (`data-model.md`, `contracts/`, `quickstart.md`) and
Phase 2 (`plan.md`) wait for the answer to the one `NEEDS CLARIFICATION` under
[Open Questions](#open-questions).

## Sources read

- OPT-35 (description, AC, UI Changes, Technical Notes, Out of Scope). It has no comments.
- `docs/spec/architecture/02-adrs/call-chain-picker-client-side-delta-band.md`.
- US-129 source as shipped (`git show --stat ec1e30b`): `lib/pmcc-entry.ts`,
  `hooks/usePmccLegChain.ts`, `hooks/useCallChain.ts`, `components/PmccLegSection.tsx`
  (`PmccLegPick`, `PmccLegFill`, `PmccLegSection`), `components/PmccEntryForm.tsx`,
  `components/ExpirationStrikePicker.tsx`, `components/SellPmccShortForm.tsx`,
  `test-fixtures/pmcc-entry-steps.ts`, `e2e/pmcc-entry-steps-helpers.ts`,
  `e2e/pmcc-entry-steps.spec.ts`.
- US-110 persistence: `src/main/core/screening-criteria.ts`, `src/main/core/pmcc-screener.ts`
  (`DEFAULT_PMCC_SCREENING_CRITERIA`), `src/main/services/pmcc-screening-criteria.ts`,
  `src/main/services/app-settings.ts`, `src/main/ipc/screener.ts`,
  `src/renderer/src/schemas/pmcc-screening-criteria.ts`,
  `src/renderer/src/hooks/usePmccScreeningCriteria.ts`, `migrations/006_add_credential_settings.sql`.
- Renderer-local persistence precedent: `src/renderer/src/hooks/useCalendarView.ts` (localStorage).

**Mockup.** There is no `mockups/us-130-*.mdx` and no US-129 mockup either. The plan builds from
the story's **UI Changes** section, which names every control and its copy.

## Story facts checked

Background: US-129's chain (today 2026-12-05, XYZ at $104.20) plus a $80.00 call expiring
2027-09-17 with Δ 0.88, mid 28.60.

| Fact                                                                 | Check                                                                                                                                                                    |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Caption `180+ DTE · Δ 0.70–0.85`                                     | `presetCaption(LEAPS_PRESET)` in `PmccLegSection.tsx` builds exactly this today                                                                                          |
| Widened 0.70–0.90 lists $80 above $85, $90, $95                      | Sep 17 '27: Δ 0.88, 0.83, 0.78, 0.72 are in; $100 (Δ 0.65) is out. The ladder sorts strikes ascending (`groupChainByExpiration`), so $80 is first                        |
| $80 survives the strike bound                                        | LEAPS `side: 'below'` → `strikeTo: 104.20`; 80 ≤ 104.20                                                                                                                  |
| $80 does not disturb US-129                                          | Δ 0.88 is outside 0.70–0.85, so every US-129 ladder is unchanged. Add the row only in US-130's launch fixture, not in `CHAIN` / `STEPS_CHAIN`                            |
| Short caption stays `20–45 DTE · Δ 0.25–0.35` after the LEAPS widens | Each leg has its own band                                                                                                                                                |
| Narrow to 0.70–0.80 with $85 (Δ 0.83) picked                         | `filterCallChain`'s `keepContractId` keeps $85 in place; $90 (0.78) and $95 (0.72) stay; $80 (0.88) drops                                                                |
| Reset drops $80                                                      | Back to 0.70–0.85; 0.88 > 0.85                                                                                                                                           |
| `0.90 / 0.70` → `Minimum delta must be less than maximum delta`      | `DELTA_INVERTED_MESSAGE`; `isAscending('0.90','0.70')` is false                                                                                                          |
| `0.00 / 0.85`, `0.70 / 1.00` → `Delta must be between 0.01 and 0.99` | `DELTA_RANGE_MESSAGE` is built from `DELTA_MIN` 0.01 / `DELTA_MAX` 0.99, so the literal matches                                                                          |
| `0.01 / 0.99` applies                                                | Both ends pass `isDeltaInRange` (inclusive) and `isAscending`                                                                                                            |
| Sell Short Call caption `… · 20–45 DTE · Δ 0.15–0.30`                | `presetCaption` with `bounds` prefixes `XYZ calls before …, strikes above … · ` and then the band, so only the band part changes                                         |
| Applying a band does not refetch                                     | The delta band is never in the request (`chainWindow` and `strikeBounds` read only DTE and side), so the query key is unchanged and `select: filterCallChain` re-filters |

## Architecture Decisions

### ADR: The effective band is a `LegPreset` with its delta ends replaced

- **Decision:** A leg's effective preset is `{ ...LEAPS_PRESET, deltaMin, deltaMax }` (or
  `SHORT_PRESET`), built from the saved band when there is one, otherwise the constant preset
  unchanged. The DTE window and `side` always come from the constant. The effective preset is what
  `usePmccLegChain` (and so `useCallChain` / `filterCallChain`) and the caption receive.
  `filterCallChain`, `chainWindow`, `strikeBounds` and `keepContractId` do not change.
- **Why:** The story says only the caller of `filterCallChain` changes, and the code bears it out:
  every consumer already takes a `LegPreset`. Spreading over the constant keeps the DTE window
  fixed, as Out of Scope requires, and needs no new type in the chain path.
- **Alternatives considered:** A separate `DeltaBand` argument to `filterCallChain`. Rejected: it
  duplicates two fields `LegPreset` already has and touches the pure filter and its tests for no
  behaviour change.

### ADR: The band editor is its own small RHF + Zod form, rendered inline under the leg header

- **Decision:** A new `DeltaBandEditor` component holds `useForm({ resolver: zodResolver(deltaBandSchema) })`
  with two string fields, `min` and `max`. `PmccLegPick` renders the caption followed by an
  `Edit band` `LinkButton`. Selecting it opens the inline row under the leg header: `Min Δ` and
  `Max Δ` inputs, `Apply`, `Cancel`, and `Reset to 0.70–0.85` (`0.25–0.35` for the short leg).
  One validation message shows under the row. The row closes on a successful Apply, Reset or
  Cancel. While it is open the ladder keeps the applied band.
- **Why:** The story asks for a form separate from `pmccEntrySchema`, so editing a band never
  changes what gets recorded. CLAUDE.md requires RHF + Zod for every renderer form.
- **Nested-form constraint:** `PmccLegPick` already sits inside `PmccEntryForm`'s `<form>` (and
  the Sell Short Call sheet's). HTML does not allow a nested `<form>`. The editor renders a
  `<div role="group" aria-label="LEAPS delta band">`, its buttons are `type="button"`, and
  `Apply` calls `handleSubmit(apply)()`. Pressing Enter in either input calls `preventDefault`
  and applies, so it can never submit the outer form (Record PMCC).
- **Alternatives considered:** A popover or dialog. Rejected: the story specifies an inline row.
  Adding the band to `pmccEntrySchema`. Rejected by the story.

### ADR: Band validation reuses the screener's predicates and messages; no new copy

- **Decision:** `deltaBandSchema` (new, `src/renderer/src/schemas/delta-band.ts`) is
  `z.object({ min: z.string(), max: z.string() }).superRefine(...)`. Rules in order, first failure
  wins, all from `src/main/core/screening-criteria.ts`:
  1. `!isDeltaInRange(min)` → `DELTA_RANGE_MESSAGE` on `min`.
  2. `!isDeltaInRange(max)` → `DELTA_RANGE_MESSAGE` on `max`.
  3. Both legal and `!isAscending(min, max)` → `DELTA_INVERTED_MESSAGE` on `max`.
     Equal ends (`0.80 / 0.80`) are inverted, since `isAscending` is strict.

  The row shows the first message only, so the trader never sees two copies of the range message.

- **Why:** The story says not to retype the bounds or messages. The screener binds its inverted
  rule to the max field and orders bound checks before the inverted check (a band is only inverted
  once both ends are legal). Following the same order keeps the two surfaces' behaviour the same.
- **Alternatives considered:** Exporting the screener schema's private `bound` / `ascending`
  helpers from `schemas/pmcc-screening-criteria.ts`. That is a refactor candidate, but the helpers
  are keyed to that form's field names. Three inline rules cost less than generalizing them.

### ADR: Applied values pad to two decimals but are never rounded

- **Decision:** Apply stores each end as `new Decimal(v).toFixed(Math.max(2, decimalPlaces(v)))`,
  so `0.7` becomes `0.70` (the caption reads `Δ 0.70–0.90`) and `0.705` stays `0.705`. The inputs
  show the stored strings.
- **Why:** The story's "(2 dp)" describes how the inputs read. Silently rounding a typed band would
  apply a band the trader did not choose. `isDeltaInRange` already rejects anything
  `new Decimal()` cannot parse, so this formatting never throws.
- **Alternatives considered:** Rejecting more than 2 dp. Rejected: that needs a message the
  screener does not have, and the story asks for the screener's messages only.

### ADR: Narrowing past a picked contract keeps it (no new code)

- **Decision:** No change. `useCallChain` passes `selectedContractId` to `filterCallChain` as
  `keepContractId`, and `usePmccLegChain` holds the last-seen quote. A band edit never writes to
  the entry form, so the pick, strike, expiration and fill are untouched.
- **Why:** The story names `keepContractId`, and the code does exactly this already. The plan adds a
  regression test (component level and e2e), not code.

### ADR: The Sell Short Call sheet reads and edits the same short-call band

- **Decision:** `SellPmccShortForm` stops importing `SHORT_PRESET`. It passes the effective short
  preset to `PmccLegSection`, which passes it to `PmccLegPick`, and that renders the same
  `Edit band` control. Applying there saves the same short-call band the entry form reads.
- **Why:** This is the story's last AC and its UI Changes bullet.

## Conflicts between the story and the code

1. **Option 2's cost is overstated.** The story says a separate picker setting needs "a new
   settings row, IPC and migration". `app_settings` (migration 006) is already a key/value table,
   and US-110 stores its criteria as one JSON document under the key `pmcc_screening_criteria`
   (`appSettings.get/set`). A new key needs **no migration**. Option 2 is one service, one or two IPC
   channels, preload and an API adapter.
2. **US-110's DTE windows differ from the picker's.** The screener stores `longDteMin/Max` 180–540
   and `shortDteMin/Max` 20–45, all editable in the screener. The picker's LEAPS window is `180+`
   (no max) and stays fixed (Out of Scope). Under Option 1 the picker would take its delta from the
   screener but not its DTE, so the two would agree on delta only. This doesn't block planning, but
   it weakens Option 1's "always agree" argument.
3. The other Technical Notes hold: `filterCallChain` takes a `LegPreset`, `keepContractId` keeps a
   selection that leaves the band, and the four named exports exist in `screening-criteria.ts` with
   the exact AC copy.

## Assumptions (taken as defaults)

- **The editor is available in manual mode too.** The caption shows in both modes. Editing in
  manual mode is harmless, because no ladder is showing.
- **Cancel discards the typed values**, and reopening the row shows the applied band.
- **The `Edit band` button stays visible while the row is open**, so focus has somewhere to go when
  the row closes. Focus returns to `Edit band` after Apply, Cancel or Reset.
- **Reset applies immediately.** It saves the default band, which is the same as Apply with the
  constant preset's ends, and closes the row. The AC's "Then the caption reads … 0.70–0.85" right
  after Reset requires this.
- **Saved bands load before the picker shows a band.** Until the saved band has loaded, the leg
  uses the constant preset. Because the chain request does not depend on delta, the ladder only
  re-filters when the saved band arrives and nothing is refetched. The e2e "remembered" case waits
  on the caption text, not a timer.

## Open Questions

### Q1. Where is the band persisted?

<!-- NEEDS CLARIFICATION: Persistence for the picker's delta bands. The story leaves this open ("decide before planning"). Option 1 (share the US-110 PMCC screener criteria) or Option 2 (a separate app_settings key)? -->

The story makes this a product decision, and the data model, contract and plan areas all depend on
it.

|                    | **Option 1: share US-110's PMCC criteria**                                                                                                                                                       | **Option 2: a separate `app_settings` key**                                                                                                                                                                                                                |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| What is stored     | Nothing new. Read `longDeltaMin/Max`, `shortDeltaMin/Max` from `screener:get-pmcc-criteria`. Apply sends `screener:save-pmcc-criteria` with the whole document, changing only the two delta ends | A new key, for example `pmcc_picker_bands`: `{ long: { deltaMin, deltaMax }, short: {...} }`                                                                                                                                                               |
| Main process       | No change                                                                                                                                                                                        | New `services/pmcc-picker-bands.ts` (get with fallback to defaults, save with INFO log `leg, min, max`), new IPC channels (`settings:get-pmcc-picker-bands` / `settings:save-pmcc-picker-bands`), a Zod payload schema, preload, API adapter. No migration |
| Renderer           | A hook that maps criteria to two effective presets and saves through `useSavePmccScreeningCriteria` (which also invalidates `pmccResults`)                                                       | The same hook shape over a new query and mutation                                                                                                                                                                                                          |
| Behavioural effect | Editing a band in entry **changes which candidates the screener matches**. A screener edit changes the picker. Reset in entry also resets the screener's delta band                              | The picker and the screener are independent. The screener can find a 0.60-delta LEAPS that the picker does not list                                                                                                                                        |
| Logging            | Already logs `PMCC criteria saved` at INFO, with the whole document                                                                                                                              | New INFO `PMCC picker band saved { leg, min, max }`                                                                                                                                                                                                        |
| Size               | About 3 points (renderer only)                                                                                                                                                                   | About 4–5 points (adds a main-process service, IPC contract and adapter)                                                                                                                                                                                   |

**Recommendation: Option 2.** The screener answers "which tickers are worth a PMCC", and the picker
answers "which contracts do I list while recording one I already traded". A trader recording a
fill at an unusual delta should not quietly re-scope the screener. Option 1's "always agree" holds
for delta only (see Conflict 2). Since no migration is needed, Option 2 costs one small service
and two channels more. Option 1 is the right choice if John wants the two to move together on
purpose.

**Option 3, not in the story and not recommended:** renderer `localStorage`, following
`useCalendarView`. It needs no IPC, but CLAUDE.md makes SQLite the source of truth, and no
e2e helper isolates Electron's `userData`. A band saved in one e2e launch would leak into later
launches, and into the developer's own app.

### Q2. Should "remembered" survive an app restart? (only matters for Option 3 or an in-memory variant)

The AC tests only across closing and reopening the sheet. Options 1 and 2 survive restarts anyway.
The question only arises if the answer to Q1 is a session-only store, and then it needs an answer.

## Testing approach (for the plan, independent of Q1)

- **Pure:** `deltaBandSchema` gets a boundary table for each end: `0.00`, `0.01`, `0.99`, `1.00`,
  min = max, min > max, half-typed `0.`. Also `effectivePreset(constant, saved?)`, which keeps the
  DTE window and side and swaps only the delta ends, plus the 2-dp padding. No `src/main/core/`
  engine changes under either option, so no property file is required. If Option 2 adds a pure
  band normalizer in core, give it a round-trip property (normalize ∘ normalize = normalize).
- **Component:** `DeltaBandEditor` (open, apply, cancel, reset, messages, Enter does not submit the
  outer form, the ladder keeps the old band while open). `PmccLegPick` caption plus `Edit band`.
  `PmccEntryForm` keeps the legs' bands independent and a pick survives narrowing.
  `SellPmccShortForm` reads the short band.
- **Main (Option 2 only):** a service test for get/save/fallback and its INFO log, plus an IPC
  envelope test with `code` and `field`.
- **E2E:** a new `e2e/pmcc-delta-band.spec.ts` with one test per AC row (the Scenario Outline's
  four examples are four tests). The launch fixture is `stepsChain()` plus the Sep 17 '27 $80
  Δ 0.88 row. The fresh DB per launch (`tempDbPath`) isolates saved bands between tests. For the
  "picked contract stays" case: a ladder pick auto-advances to step 2, so the test selects the
  `1 · LEAPS` tab again before editing.
