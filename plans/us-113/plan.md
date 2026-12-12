---
story: us-113
kind: feature
parent: null
topics: [pmcc, market-data, dates-and-time]
status: planned
---

# Implementation Plan: US-113 — Show IV term-structure context on the PMCC entry form

## Summary

The PMCC entry form's **3 · Fills** step gains a read-only **IV term structure** block between the
fees / fill-dates line and **Opening cash flows**. It shows the short call's and the LEAPS's
per-contract implied volatility (each with `quoted HH:mm ET`), the spread in vol points, the ratio,
and one `SHAPE · STATUS` read with a sentence in US-112's tone vocabulary. The inputs are the
quotes the form already holds through `usePmccLegChain`. The block withholds its read, and says why,
when quotes are unavailable or stale, when a leg was entered by hand, or when a quote carries no IV.
When done, every OPT-21 scenario passes as adapted in `research.md`, and the PMCC payload,
validation, cash flows and the Standard form are unchanged.

## Supporting Documents

- **User Story & Acceptance Criteria:** Linear [OPT-21 — US-113](https://linear.app/optionswheel/issue/OPT-21)
- **Research & Design Decisions:** `plans/us-113/research.md`. Read the "story vs code" table and the first two ADRs first: the story predates US-129's three steps.
- **Data Model & Selection Logic:** `plans/us-113/data-model.md`
- **Quickstart & Verification:** `plans/us-113/quickstart.md`
- **Mockup:** `mockups/epic-09-pmcc-new-position.mdx`: `IvTermStructureBlock`, `readTermStructure`, `fmtSpread`, presets `pmcc-review`, `iv-front-thin`, `iv-flat`, `iv-missing`, `iv-manual`, `stale`, `quotes-unavailable`, `standard`. The mockup draws the pre-US-129 single-screen form; follow its block, not its placement.
- **Spec:** `docs/spec/features/us-101-open-pmcc-position.md`, `docs/spec/features/us-117-position-implied-volatility.md`, `docs/spec/domain/dates-and-time.md`, ADR `market-data-stale-detection.md`

No `contracts/`: the story adds no IPC surface.

## Prerequisites

All shipped: US-101 (PMCC entry, `createPmccPosition`), US-129 (`PmccEntryForm` steps,
`usePmccLegChain` returning each leg's held `quote`, `ExpirationStrikePicker`, `PmccLegFill`,
`FillDetails`, `PmccCashFlows`), US-117 (`impliedVolatility?: string` on `OptionChainQuote`),
US-114 (`ContextTone` and `CONTEXT_TONE_CLASS` in `lib/ivr-context.ts`) and US-128 (pinned e2e clock,
`E2E_NOW`). No schema, IPC or main-process work is required.

## Implementation Areas

### 1. One chain-notice rule for the picker and the block

**Files to create or modify:**

- `src/renderer/src/lib/pmcc-entry.ts`: add the `chainNoticeFor` export (data-model §2)
- `src/renderer/src/lib/pmcc-entry.test.ts`: new cases
- `src/renderer/src/components/ExpirationStrikePicker.tsx`: call `chainNoticeFor` in place of the inline `deriveChainNotice({...})`

**Red — tests to write** (`pmcc-entry.test.ts`, `describe('chainNoticeFor')`, literal `now = new Date('2026-12-05T14:45:00Z')`, quotes from `test-fixtures/pmcc-entry-steps.ts`):

- Status `success`, chain `[JAN_110, JAN_112_50]`, `contractId` JAN_110's id, JAN_110 overridden to `timestamp: '2026-12-05T14:39:00Z'` (6 min old) → `'stale'`.
- The same chain with `contractId` `undefined` → `null`. A 6-minute-old quote that is not selected never makes the leg stale.
- `contractId` set to an id that is not in `contracts` → `null`. The selection is not found, so there is no age to judge.
- Status `error` with the stale selected quote still in `contracts` → `'unavailable'` (the precedence comes from `deriveChainNotice` and is asserted once here, not re-tested).
- `ExpirationStrikePicker.test.tsx`: the existing notice tests pass unchanged (regression). No new case.

**Green — implementation:**

- `chainNoticeFor(chain: Pick<ChainNoticeInput, 'status' | 'contracts'>, contractId: string | undefined, now: Date): ChainNotice`. It finds the selected quote and delegates to `deriveChainNotice`.
- `ExpirationStrikePicker` computes `chainNoticeMessage(chainNoticeFor(chain, selectedContractId, new Date()))`. It keeps the picker's wall clock (research ADR "One notice rule, the picker's clock").

**Refactor — cleanup to consider:**

- Check that `deriveChainNotice` still needs to be exported. If `chainNoticeFor` is now its only caller outside tests, keep the export only if `pmcc-entry.test.ts` still exercises it directly. Otherwise move those tests onto `chainNoticeFor`.

**Acceptance criteria covered:** "The block inherits the pickers' quote notices rather than inventing its own" (one shared rule).

### 2. Pure term-structure module `lib/iv-term-structure.ts`

**Files to create or modify:**

- `src/renderer/src/lib/iv-term-structure.ts` (new)
- `src/renderer/src/lib/iv-term-structure.test.ts` (new)
- `src/renderer/src/lib/iv-term-structure.zones.test.ts` (new)

**Red — tests to write** (`iv-term-structure.test.ts`, all inputs literal; `chain(iv)` builds `{ source: 'chain', quote: { impliedVolatility: iv, timestamp: '2026-09-14T14:12:00Z' } }`):

- Registry, `it.each` over the story's three shape rows. Each asserts the whole reading with `toEqual`:
  - short `'0.3400'` / LEAPS `'0.2800'` → `{ kind: 'read', shape: 'BACKWARDATION', status: 'FRONT RICH', tone: 'green', spread: '+6.0 pts', ratio: '1.21', text: <story sentence> }`
  - `'0.2800'` / `'0.3400'` → `CONTANGO` / `FRONT THIN` / gold / `'−6.0 pts'` (U+2212) / `'0.82'`
  - `'0.3000'` / `'0.2900'` → `FLAT` / `FLAT` / neutral / `'+1.0 pt'` / `'1.03'`
- Edges on the unrounded ratio, `it.each` over the story's four rows: `0.3300/0.3000` → FLAT; `0.3315/0.3000` → BACKWARDATION · FRONT RICH with `ratio '1.11'`; `0.2700/0.3000` → FLAT; `0.2685/0.3000` → CONTANGO · FRONT THIN with `ratio '0.90'`. The last case shows a displayed 0.90 that still reads FRONT THIN.
- Ratio rounding at a tie: `0.3315/0.3000` = 1.105 → `'1.11'` (HALF_UP; half-even would give `1.10`). This is the same row as above. Assert the literal once there and name the test for it.
- Spread rounding at a tie: `0.3105/0.3000` → `'+1.1 pts'` (1.05 HALF_UP). Spread `0.3000/0.3000` → `'0.0 pts'` and FLAT. The refresh scenario's figures: `0.2900/0.2800` → `'+1.0 pt'`, `'1.04'`, FLAT.
- Withheld precedence. One test per adjacent pair proves the earlier row wins:
  - `quoteState 'unavailable'` with both legs manual → `{ kind: 'withheld', status: 'Quotes unavailable · —', tone: 'muted', text: 'no live quote to read IV from' }`
  - `'unavailable'` beats `'stale'` cannot be expressed in one input (a single `quoteState`), so assert it in `termQuoteState` below.
  - `'stale'` with a manual short leg → `Stale · —` / "a quote is stale — verify against a live quote before reading it"
  - `'ok'`, short manual, LEAPS chain without IV → `n/a` / "manual entry — no quote to read the short call's IV" (manual beats missing)
  - LEAPS manual, short chain `'0.3400'` → `n/a` / "manual entry — no quote to read the LEAPS IV"
  - both manual → `n/a` / "manual entry — no quote to read either call's IV"
  - short chain with `impliedVolatility` omitted, LEAPS `'0.2800'` → "IV not quoted for the short call". LEAPS omitted → "IV not quoted for the LEAPS". Both omitted → "IV not quoted for either call".
  - chain leg with `quote: undefined` → treated as not quoted ("IV not quoted for the short call").
- Never divides by zero: LEAPS `'0.0000'`, short `'0.3400'` → "IV not quoted for the LEAPS" (no throw, no `Infinity`). Short `'0.0000'` → "IV not quoted for the short call".
- `termQuoteState`: `['unavailable', 'stale']` → `'unavailable'`. `[null, 'stale']` → `'stale'`. `['loading', 'empty']` → `'ok'`. `[null, null]` → `'ok'`.
- `termLegOf('XYZ…', quote)` → `{ source: 'chain', quote }`. `termLegOf(undefined, quote)` → `{ source: 'manual' }`.
- `legIvText`: `'0.2800'` → `'28.0%'`; `'0.2845'` → `'28.5%'` (HALF_UP at the tie); omitted, `'0.0000'` and manual → `'—'`.
- `legQuotedText`: a chain leg with a quote → `'quoted 10:12 ET'`; a manual leg → `null`; a chain leg with no quote → `null`.
- No property file: this is a renderer lookup table, not a `src/main/core/` engine. Its edges and rounding are pinned by the boundary examples above, and the registry is a three-row `find`.

**Red — zones test** (`iv-term-structure.zones.test.ts`, runs in every `renderer-zones:*` project):

- `quoteTimeEt('2026-09-14T14:12:00Z')` → `'10:12 ET'` (EDT).
- `quoteTimeEt('2026-12-05T14:42:00Z')` → `'09:42 ET'` (EST, which proves there is no fixed offset).
- `quoteTimeEt('2026-09-14T03:05:00Z')` → `'23:05 ET'`. This is the previous New York day, and it is a UTC date that Tokyo and London would misread.

**Green — implementation:**

- The module as in data-model §3: the `IV_RATIO_RICH_MIN` / `IV_RATIO_THIN_MAX` constants; `TermLeg` as a discriminated union on `source`; `LegQuoteSlice` as a `Pick` of `OptionChainQuote`; `TermStructureReading` as a discriminated union on `kind`; `TERM_STRUCTURE_READS` as an `as const satisfies readonly TermReadRow[]` array resolved with `find`; `TermShape` / `TermStatus` derived from it; and an ordered `WITHHELD` rule list (data-model §3.2) resolved with `find` before the registry, so there are no if/return chains.
- The arithmetic in data-model §3.4 with `decimal.js` (`ROUND_HALF_UP`). Percent through `fmtPct1` from `lib/format.ts`.
- Tone types are imported from `lib/ivr-context.ts` (`ContextTone`). `quoteTimeEt` uses one module-scope `Intl.DateTimeFormat` (`America/New_York`, `hourCycle: 'h23'`).

**Refactor — cleanup to consider:**

- The withheld rows and the read rows are both `{ test, … }` registries. Check that they read as two lists, not one interleaved list.
- Check for duplication with `ivr-tooltip.ts`'s module-scope formatters. Do not merge them: they format different fields.

**Acceptance criteria covered:** "The read follows the shape of the two IVs", "Shape edges are decided on the unrounded ratio and the edges are flat", "A contract with no quoted IV withholds the read and says which leg", "A manually entered contract has no quote to read" (reason), "The block inherits the pickers' quote notices" (status and reason), "A refreshed quote updates the read" (figures 29.0 / 28.0).

### 3. `IvTermStructureBlock` component

**Files to create or modify:**

- `src/renderer/src/components/pmcc/IvTermStructureBlock.tsx` (new)
- `src/renderer/src/components/pmcc/IvTermStructureBlock.test.tsx` (new)

**Red — tests to write** (React Testing Library; query by role `region` named "IV term structure" and by visible text):

- FRONT RICH (34.0 / 28.0, both chain, `ok`): the region shows the heading "IV term structure", the sub-label "short-call IV vs LEAPS IV, the contracts you selected", "Short-call IV" with "34.0%" and "quoted 10:12 ET", "LEAPS IV" with "28.0%" and "quoted 10:12 ET", "Spread" "+6.0 pts", "Ratio" "1.21", and "BACKWARDATION · FRONT RICH" with class `text-wb-green` plus the story sentence. The figure "34.0%" has class `text-wb-text-primary`. The block carries `data-shape="BACKWARDATION"`, `data-status="FRONT RICH"` and `data-tone="green"`.
- Column order: "Short-call IV" precedes "LEAPS IV" in document order.
- FRONT THIN: "CONTANGO · FRONT THIN" has `text-wb-gold`. FLAT: "FLAT · FLAT" has `text-wb-text-secondary`.
- Stale with both quotes present: "34.0%" and "28.0%" are still shown with class `text-wb-text-muted`, Spread and Ratio read "—", the status is "Stale · —" with `text-wb-text-muted`, and there is no `data-shape` attribute and no "BACKWARDATION" text. Positive control: the "Short-call IV" caption is present.
- Unavailable with both legs manual: both figures read "—", there is no "quoted" text, and the status is "Quotes unavailable · —" with "no live quote to read IV from".
- Manual LEAPS, short chain 34.0: LEAPS figure "—" with no quote line, short "34.0%" muted with "quoted 10:12 ET", and `n/a` with "manual entry — no quote to read the LEAPS IV".
- Missing short IV: short "—" but **with** "quoted 10:12 ET" (the quote exists, its IV does not), LEAPS "28.0%" muted, and "IV not quoted for the short call".
- No form controls: `queryAllByRole('textbox')` and `queryAllByRole('button')` inside the region are empty, with the heading as the positive control.

**Green — implementation:**

- `IvTermStructureBlock({ short, leaps, quoteState })` per data-model §4: `SectionCard header="IV term structure" aria-label="IV term structure"` and the mockup's three rows (two IV columns, Spread/Ratio, the read line with its sentence) without the mockup's empty branch. Tone classes come from `CONTEXT_TONE_CLASS`. Data attributes are `data-testid="pmcc-iv-term-structure"`, `data-status`, `data-tone`, and `data-shape` on reads only. Tailwind and `wb-*` tokens only. Reuse `EYEBROW` from `position-card/styles` for the captions, as `IvrRollContext` does.

**Refactor — cleanup to consider:**

- The two IV columns and the Spread/Ratio pair share a caption-plus-value cell. Extract one local `Figure` component only if it removes real repetition.
- Check that no PMCC form type leaks in (the props are `TermLeg` / `TermQuoteState` only).

**Acceptance criteria covered:** "The block appears once both calls are selected from the chain" (content), "The read follows the shape…" (tone), "A contract with no quoted IV…" (figures), "A manually entered contract…" (no quote time), "The block inherits the pickers' quote notices…" (muted figures, no read word or tone).

### 4. Mount the block on the Fills step

**Files to create or modify:**

- `src/renderer/src/components/PmccEntryForm.tsx`: compute `quoteState` and both `TermLeg`s, and render `<IvTermStructureBlock>` between `<FillDetails>` and the `__pair__` `ErrorAlert` (data-model §5)
- `src/renderer/src/components/PmccEntryForm.test.tsx`: new cases (the existing `vi.mock('../hooks/useCallChain')`, with the clock pinned to `2026-12-05T14:45:00Z` and quotes from `test-fixtures/pmcc-entry-steps.ts` spread with `impliedVolatility`)

**Red — tests to write** (`PmccEntryForm.test.tsx`, `describe('IV term structure (US-113)')`):

- Pick SEP_90 (`impliedVolatility '0.2800'`) and JAN_110 (`'0.3400'`), and land on Fills. The "IV term structure" region reads "BACKWARDATION · FRONT RICH" and "quoted 09:42 ET". In document order it comes after the "Filled today · $0.00 fees" line and before the "Opening cash flows" heading.
- On `1 · LEAPS` and on `2 · Short call` (LEAPS picked) there is no "IV term structure" region. Positive control: the step's ladder group (`LEAPS strikes` / `Short call strikes`) is present.
- The short leg is entered by hand (strike 110, expiration 2027-01-15) and the LEAPS is picked → on Fills the region reads `n/a` and "manual entry — no quote to read the short call's IV".
- The short quote is 6 minutes old (`timestamp '2026-12-05T14:39:00Z'`) → "Stale · —". This proves the form passes the picker's rule, not its own.
- `useCallChain` returns `status: 'error'` for the short leg with the held quote still listed → "Quotes unavailable · —", and "34.0%" is still shown muted.
- A re-render with the mock now returning JAN_110 at `'0.2900'` against SEP_90 `'0.2800'` → the region reads "FLAT · FLAT", "+1.0 pt" and "1.04", while `#long-fill` and `#short-fill` keep "21.30" and "2.40" (or the values the test typed).
- Recording with the block reading CONTANGO · FRONT THIN sends a `createPmccPosition` payload `toEqual` to the same entry's payload when the block reads BACKWARDATION. No key in the payload contains "iv" (case-insensitive).
- Toggling is the sheet's concern (`NewPositionSheet`). See the area 5 e2e. No form-level test is needed.

**Green — implementation:**

- In `PmccEntryForm`, on the Fills branch: `const now = new Date()`; `quoteState = termQuoteState([chainNoticeFor(longChain.chain, longContractId, now), chainNoticeFor(shortChain.chain, shortContractId, now)])`; `<IvTermStructureBlock short={termLegOf(shortContractId, shortChain.quote)} leaps={termLegOf(longContractId, longChain.quote)} quoteState={quoteState} />` placed after `<FillDetails today={today} />`. `longContractId` and `shortContractId` are already watched. The schema, resolver, payload, `previewDebit` and footer are untouched.

**Refactor — cleanup to consider:**

- If computing the three values crowds the JSX, move them into a small `useTermStructureInput(longChain, shortChain, ids)` helper only if it reads better. Otherwise keep them inline beside the existing `legs` / `picks` derivations.
- Update the file header comment with a `[US-113]` line.

**Acceptance criteria covered:** "The block appears once both calls are selected from the chain" (placement), "Before both calls are selected…" (re-expressed: no block before Fills), "A refreshed quote updates the read without touching the fill inputs", "The read never changes validation or what is recorded" (payload half), "A manually entered contract has no quote to read" (wiring), "The block inherits the pickers' quote notices" (wiring).

### 5. E2e Tests

**Files to create or modify:**

- `e2e/pmcc-iv-term-structure.spec.ts` (new): one `launchPmcc(tempDbPath('iv-term'), { fixtures, env })` per test. Open New position → PMCC, type ticker XYZ and contracts 1, pick `LEAPS_SYMBOL()` and `SHORT_SYMBOL()` with `selectContract`, then land on `3 · Fills`. The clock is pinned (`E2E_NOW`). LEAPS is +368 DTE and short is +32 DTE (the story's Background).
- `e2e/pmcc-helpers.ts`: `SnapshotFixture` gains `impliedVolatility?: string`. Add `ivBlock(page)` (`getByTestId('pmcc-iv-term-structure')`), `etClock(iso)` (an independent `Intl` America/New_York `HH:mm` formatter for the expected quote time), and `setChainFixtures(app, fixtures)` / `setMarketDataError(app, code | null)` (the `app.evaluate` env swaps, as in `screener-helpers.ts`).
- Regression guards (unchanged, must stay green): `open-pmcc-position.spec.ts`, `pmcc-entry-steps.spec.ts`, `pmcc-sell-short.spec.ts`.

**Red — tests to write (one per AC; names mirror the scenario; each asserts a value a fallback cannot satisfy):**

- `it('the block appears once both calls are selected from the chain')`: IVs 0.3400 / 0.2800 with one explicit fixture timestamp. The block sits after the fees / fill-dates line and before "Opening cash flows" (bounding-box `y` order). It shows "Short-call IV 34.0%" and "LEAPS IV 28.0%", each with `quoted ${etClock(ts)}`, "Spread +6.0 pts", "Ratio 1.21", "BACKWARDATION · FRONT RICH" with class `text-wb-green`, and the story's sentence.
- `it('before both calls are selected, no IV figure or read is shown')` (re-expressed; research ADR): only the LEAPS is picked. The panel has no `pmcc-iv-term-structure`, no text matching `/\d+\.\d%/` inside the step body, and the `3 · Fills` tab is disabled. Positive control: the short-call ladder is visible. After picking the short, the block reads "BACKWARDATION · FRONT RICH".
- `describe('Scenario Outline: the read follows the shape of the two IVs')` with `it.each` over the three rows (34/28 green, 28/34 gold, 30/29 neutral). Each asserts `Spread`, `Ratio`, `SHAPE · STATUS`, the sentence, `data-tone`, and that the tone class is **not** the other rows' (green row lacks `text-wb-gold`, gold row lacks `text-wb-green`).
- `describe('Scenario Outline: shape edges are decided on the unrounded ratio and the edges are flat')` with `it.each` over the four rows (0.3300, 0.3315, 0.2700, 0.2685 against 0.3000) → FLAT · FLAT, BACKWARDATION · FRONT RICH, FLAT · FLAT, CONTANGO · FRONT THIN. The 0.2685 row also asserts "Ratio 0.90" beside CONTANGO.
- `describe('Scenario Outline: a contract with no quoted IV withholds the read and says which leg')` with `it.each` over short / LEAPS / both (fixture without `impliedVolatility` on that leg). That leg reads "—", the other still reads its %, Spread and Ratio read "—", the status reads "n/a", the row's reason shows, and there is no `data-shape`.
- `describe('Scenario Outline: a manually entered contract has no quote to read')` with `it.each` over short / LEAPS. The leg is entered through `switchLegToManual` / `enterLegManually` with the fixture strike and expiration, and the other leg is picked. The manual leg reads "—" with no "quoted" text, the block reads n/a with the row's reason, and typing the fills 25.00 / 2.00 leaves **Record PMCC** enabled and records one position.
- `describe('Scenario Outline: the block inherits the pickers\' quote notices rather than inventing its own')`:
  - `it('the market-data request failed → "Quotes unavailable · —"')`: pick both, then `setMarketDataError(app, 'unknown')` and wait for the 60 s poll plus retries (`expect.poll`, 90 s). The block reads "Quotes unavailable · —" and "no live quote to read IV from". The last known "34.0%" and "28.0%" are shown with `text-wb-text-muted`, Spread and Ratio read "—", and there is no `data-shape`. Going back to `2 · Short call` shows the picker's "Quotes unavailable. Enter your filled trade manually." notice, which proves the same state drives both.
  - `it('either options quote is stale → "Stale · —"')`: the short fixture's timestamp is 10 minutes old (the US-101 `tenMinutesAgo` pattern). The block reads "Stale · —" with its reason, the figures are muted, and there is no read word. `2 · Short call` shows "Quote is stale. Verify against your actual fill.".
- `it('a refreshed quote updates the read without touching the fill inputs')`: start at 34/28 and type fills 25.00 / 2.00. Then `setChainFixtures` with the short at 0.2900 and a new timestamp, and wait for the poll. The block reads "FLAT · FLAT", "Spread +1.0 pt", "Ratio 1.04" and the new `quoted ${etClock(newTs)}`, while `#long-fill` and `#short-fill` still read "25.00" and "2.00".
- `it('the read never changes validation or what is recorded')`: 28/34 (CONTANGO · FRONT THIN, gold), the US-101 example entry with fills 25.00 / 2.00. `pmcc-initial-net-debit` reads "$2,300.00". **Record PMCC** records one position (`listPositions` length 1) whose recorded debit is "$2,300.00". No visible validation message matches `/IV|term structure|FRONT|CONTANGO/`. The position's detail page has no "IV term structure", "34.0%" or "28.0%" text, with the detail page's header as the positive control.
- `it('changing the ticker clears both selections and no read from the old ticker survives')` (re-expressed): with the block reading BACKWARDATION · FRONT RICH for XYZ, change the ticker to ABC on Fills. The form returns to `1 · LEAPS`, both tab picks are empty, and there is no block. Pick ABC's LEAPS and short (fixture IVs 0.3000 / 0.2900) → the block reads "FLAT · FLAT", "30.0%" and "29.0%", and never "34.0%". The fixture adds ABC calls at the LEAPS and short presets.
- `it('the Standard wheel form is unchanged')`: with the block reading FRONT RICH, select Standard. The panel shows the Standard form (positive control: the Strike Price field), there is no `pmcc-iv-term-structure`, and no text matches "IV term structure" or `/\d+\.\d%/`. Switch back to PMCC: the form is still on `3 · Fills`, both picks and fills are intact, and the block again reads "BACKWARDATION · FRONT RICH" with the same figures.

**Green — implementation:**

- The spec and the helper additions only. No production code beyond areas 1–4.

**Refactor — cleanup to consider:**

- Keep the IV fixtures in one table at the top of the spec, keyed by scenario row, so each `it.each` reads its row's literals. Map each row to the story's Examples table in a comment.

**Acceptance criteria covered:** every scenario in OPT-21. Two scenarios are re-expressed for the three-step form (research.md, ADR "No empty state").

## AC Audit

| #   | Scenario (OPT-21)                                                                             | E2e test                                                                                       |
| --- | --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| 1   | The block appears once both calls are selected from the chain                                 | ✓ (placement adapted: Fills step, after the fees line, before Opening cash flows)              |
| 2   | Before both calls are selected the block only asks for them                                   | ✓ re-expressed: no figures or read before both calls are selected, and Fills unreachable       |
| 3   | The read follows the shape of the two IVs (outline, 3 rows)                                   | ✓ `it.each`                                                                                    |
| 4   | Shape edges are decided on the unrounded ratio and the edges are flat (outline, 4 rows)       | ✓ `it.each`                                                                                    |
| 5   | A contract with no quoted IV withholds the read and says which leg (outline, 3 rows)          | ✓ `it.each`                                                                                    |
| 6   | A manually entered contract has no quote to read (outline, 2 rows)                            | ✓ `it.each`                                                                                    |
| 7   | The block inherits the pickers' quote notices rather than inventing its own (outline, 2 rows) | ✓ two `it`s                                                                                    |
| 8   | A refreshed quote updates the read without touching the fill inputs                           | ✓                                                                                              |
| 9   | The read never changes validation or what is recorded                                         | ✓                                                                                              |
| 10  | Changing the ticker resets the block with the selections                                      | ✓ re-expressed: selections clear, return to step 1, the new ticker's read replaces the old one |
| 11  | The Standard wheel form is unchanged                                                          | ✓                                                                                              |

## Size

About 3 points, matching Linear. It is one pure module (~120 LOC), one presentational component (~90 LOC), a
four-line helper extraction, ~10 lines of form wiring, and an e2e spec of ~20 cases (two of them ~75 s
each because they wait for the chain poll).
